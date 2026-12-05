import {
  db,
  bcrypt,
  setSession,
  clearSession,
  verifySession,
  bootstrapOwner,
  resolveDeviceId,
  parseDeviceName,
  getClientIp,
  DEFAULT_DEVICE_LIMIT
} from "./db.js";
import crypto from "node:crypto";
const BCRYPT_HASH = /^\$2[aby]\$\d{2}\$[./A-Za-z0-9]{53}$/;
export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    if (req.method === "GET") {
      const verified = await verifySession(req);
      if (!verified.ok) {
        if (verified.clear) clearSession(res);
        return res.status(200).json({ authenticated: false, staff: null, reason: verified.clear ? verified.error : null });
      }
      const { session } = verified;
      return res.status(200).json({
        authenticated: true,
        staff: {
          id: session.id,
          username: session.username,
          role: session.role,
          device_limit: session.device_limit,
          deviceId: session.deviceId,
          deviceName: session.deviceName
        }
      });
    }
    if (req.method !== "POST") return res.status(405).json({ error: "Method not allowed" });
    const { action, username, password, deviceId: suppliedDeviceId, deviceName: suppliedDeviceName } = req.body || {};
    if (action === "logout") { clearSession(res); return res.status(200).json({ success: true }); }
    if (action !== "login" || typeof username !== "string" || !username.trim() || typeof password !== "string" || !password) return res.status(400).json({ error: "Data login tidak valid." });
    await bootstrapOwner();
    const result = await db.execute({ sql: "SELECT id, username, password, role, device_limit FROM staff WHERE username = ? COLLATE NOCASE", args: [username.trim()] });
    const staff = result.rows[0];
    if (!staff) return res.status(401).json({ error: "Username atau password salah." });
    const storedPassword = String(staff.password ?? "");
    const isBcryptHash = BCRYPT_HASH.test(storedPassword);
    const passwordMatches = isBcryptHash
      ? await bcrypt.compare(password, storedPassword)
      : (() => {
          const supplied = Buffer.from(password);
          const stored = Buffer.from(storedPassword);
          return supplied.length === stored.length && crypto.timingSafeEqual(supplied, stored);
        })();
    if (!passwordMatches) return res.status(401).json({ error: "Username atau password salah." });
    if (!isBcryptHash) {
      const hash = await bcrypt.hash(password, 12);
      await db.execute({
        sql: "UPDATE staff SET password=? WHERE id=? AND password=?",
        args: [hash, staff.id, storedPassword]
      });
    }

    const deviceId = resolveDeviceId(req, suppliedDeviceId);
    const userAgent = String(req.headers["user-agent"] || "").slice(0, 300);
    const deviceName = parseDeviceName(userAgent, suppliedDeviceName);
    const ipAddress = getClientIp(req);
    const limit = Number(staff.device_limit ?? DEFAULT_DEVICE_LIMIT);
    const nowIso = new Date().toISOString();

    const existingResult = await db.execute({
      sql: "SELECT id, is_banned FROM staff_devices WHERE staff_id = ? AND device_id = ? LIMIT 1",
      args: [Number(staff.id), deviceId]
    });
    const existingDevice = existingResult.rows[0];

    if (existingDevice) {
      if (Number(existingDevice.is_banned) === 1) {
        return res.status(403).json({ error: "Device ini telah dibanned. Hubungi Owner atau Super Owner." });
      }
      await db.batch([
        {
          sql: "UPDATE staff_devices SET device_name = ?, user_agent = ?, ip_address = ?, last_login_at = ? WHERE id = ?",
          args: [deviceName, userAgent, ipAddress, nowIso, Number(existingDevice.id)]
        },
        { sql: "UPDATE system_state SET revision = revision + 1, updated_at = CURRENT_TIMESTAMP WHERE id = 1", args: [] }
      ], "write");
    } else {
      const countResult = await db.execute({
        sql: "SELECT COUNT(*) AS total FROM staff_devices WHERE staff_id = ?",
        args: [Number(staff.id)]
      });
      const currentCount = Number(countResult.rows[0]?.total || 0);
      if (limit > 0 && currentCount >= limit) {
        return res.status(403).json({
          error: `Batas device tercapai (${currentCount}/${limit}). Hubungi Owner atau Super Owner untuk menambah limit atau menghapus device lama.`
        });
      }
      await db.batch([
        {
          sql: "INSERT INTO staff_devices(staff_id, device_id, device_name, user_agent, ip_address, first_login_at, last_login_at) VALUES(?,?,?,?,?,?,?)",
          args: [Number(staff.id), deviceId, deviceName, userAgent, ipAddress, nowIso, nowIso]
        },
        { sql: "UPDATE system_state SET revision = revision + 1, updated_at = CURRENT_TIMESTAMP WHERE id = 1", args: [] }
      ], "write");
    }

    setSession(res, staff, deviceId);
    return res.status(200).json({
      success: true,
      deviceId,
      staff: {
        id: Number(staff.id),
        username: staff.username,
        role: staff.role,
        device_limit: limit,
        deviceId,
        deviceName
      }
    });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: "Autentikasi gagal. Periksa konfigurasi database dan SESSION_SECRET." });
  }
}
