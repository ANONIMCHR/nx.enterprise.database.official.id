import { db, parseDeviceName, getClientIp, DEFAULT_DEVICE_LIMIT } from "./db.js";
import crypto from "node:crypto";

export default async function handler(req, res) {
  if (!["GET", "POST"].includes(req.method)) return res.status(405).json({ valid: false, error: "Method not allowed" });
  const secret = process.env.CUSTOM_API_SECRET;
  const supplied = req.headers["x-api-key"];
  if (!secret || typeof supplied !== "string" || supplied.length !== secret.length || !crypto.timingSafeEqual(Buffer.from(supplied), Buffer.from(secret))) {
    return res.status(401).json({ valid: false, error: "Unauthorized" });
  }
  const src = req.method === "GET" ? (req.query || {}) : (req.body || {});
  const key = String(src.key || "").trim().toUpperCase();
  const panel = String(src.panel || "").trim().toUpperCase();
  if (!key || !panel) return res.status(400).json({ valid: false, error: "Key dan panel wajib diisi." });

  const rawDeviceId = src.device_id || src.deviceId || src.hwid || req.headers["x-device-id"] || "";
  const rawDeviceName = src.device_name || src.deviceName || src.device || req.headers["x-device-name"] || "";
  let deviceId = String(rawDeviceId).replace(/[\u0000-\u001F\u007F]/g, "").trim().slice(0, 128);
  const deviceName = parseDeviceName(req.headers["user-agent"], String(rawDeviceName));
  if (!deviceId && String(rawDeviceName).trim()) {
    deviceId = `name:${deviceName.toLowerCase()}`.slice(0, 128);
  }

  try {
    const r = await db.execute({
      sql: "SELECT id, key_code AS license_key, user_name, product, is_muted, is_lifetime, expired_at, device_limit FROM license_keys WHERE key_code=? AND UPPER(product)=?",
      args: [key, panel]
    });
    const row = r.rows[0];
    const expired = row && !row.is_lifetime && (!row.expired_at || new Date(row.expired_at).getTime() <= Date.now());
    const status = !row ? "NOT_FOUND" : row.is_muted ? "MUTED" : expired ? "EXPIRED" : "ACTIVE";

    if (!row || status !== "ACTIVE") {
      return res.status(200).json({
        valid: false,
        status,
        product: row?.product || null,
        expiresAt: row?.expired_at || null
      });
    }

    const licenseId = Number(row.id);
    const deviceLimit = Math.max(1, Number(row.device_limit ?? DEFAULT_DEVICE_LIMIT));
    const countResult = await db.execute({
      sql: "SELECT COUNT(*) AS total FROM license_devices WHERE license_id = ?",
      args: [licenseId]
    });
    let deviceCount = Number(countResult.rows[0]?.total || 0);

    if (deviceId) {
      const ipAddress = getClientIp(req);
      const nowIso = new Date().toISOString();
      const existingResult = await db.execute({
        sql: "SELECT id, is_banned FROM license_devices WHERE license_id = ? AND device_id = ? LIMIT 1",
        args: [licenseId, deviceId]
      });
      const existing = existingResult.rows[0];

      if (existing) {
        if (Number(existing.is_banned) === 1) {
          return res.status(200).json({
            valid: false,
            status: "DEVICE_BANNED",
            error: "Device ini telah dibanned.",
            product: row.product,
            expiresAt: row.expired_at || null,
            deviceLimit,
            deviceCount
          });
        }
        await db.batch([
          {
            sql: "UPDATE license_devices SET device_name = ?, ip_address = ?, last_login_at = ? WHERE id = ?",
            args: [deviceName, ipAddress, nowIso, Number(existing.id)]
          },
          { sql: "UPDATE system_state SET revision = revision + 1, updated_at = CURRENT_TIMESTAMP WHERE id = 1", args: [] }
        ], "write");
      } else {
        if (deviceCount >= deviceLimit) {
          return res.status(200).json({
            valid: false,
            status: "DEVICE_LIMIT",
            error: `Batas maksimal device tercapai (${deviceCount}/${deviceLimit}).`,
            product: row.product,
            expiresAt: row.expired_at || null,
            deviceLimit,
            deviceCount
          });
        }
        await db.batch([
          {
            sql: "INSERT INTO license_devices(license_id, device_id, device_name, ip_address, first_login_at, last_login_at) VALUES(?,?,?,?,?,?)",
            args: [licenseId, deviceId, deviceName, ipAddress, nowIso, nowIso]
          },
          { sql: "UPDATE system_state SET revision = revision + 1, updated_at = CURRENT_TIMESTAMP WHERE id = 1", args: [] }
        ], "write");
        deviceCount += 1;
      }
    }

    return res.status(200).json({
      valid: true,
      status: "ACTIVE",
      user: row.user_name,
      product: row.product,
      expiresAt: row.expired_at || null,
      deviceLimit,
      deviceCount,
      deviceName: deviceId ? deviceName : null
    });
  } catch (e) {
    console.error(e);
    return res.status(500).json({ valid: false, error: "Verification unavailable" });
  }
}
