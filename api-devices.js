import { db, requireSession, requireRole, audit, DEFAULT_DEVICE_LIMIT, MAX_DEVICE_LIMIT } from "./db.js";

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const session = requireSession(req, res);
  if (!session) return;

  try {
    if (req.method === "GET") {
      const licensesResult = await db.execute(
        `SELECT id, key_code AS license_key, user_name AS username, product, expired_at, is_lifetime, is_muted, device_limit, created_at,
         CASE WHEN is_muted=1 THEN 'MUTED' WHEN is_lifetime=0 AND (expired_at IS NULL OR julianday(expired_at)<=julianday('now')) THEN 'EXPIRED' ELSE 'ACTIVE' END AS status
         FROM license_keys
         ORDER BY id DESC`
      );
      const devicesResult = await db.execute(
        `SELECT id, license_id, device_id, device_name, android_version, app_version, ip_address, is_muted, is_banned, banned_by, banned_at, first_login_at, last_login_at
         FROM license_devices
         ORDER BY last_login_at DESC, id DESC`
      );

      const devicesByLicense = new Map();
      let totalDevices = 0;
      let bannedDevices = 0;

      for (const row of devicesResult.rows) {
        const licenseId = Number(row.license_id);
        const isBanned = Number(row.is_banned) === 1 || Number(row.is_muted) === 1;
        totalDevices++;
        if (isBanned) bannedDevices++;
        const list = devicesByLicense.get(licenseId) || [];
        list.push({
          id: Number(row.id),
          license_id: licenseId,
          device_id: row.device_id,
          device_name: row.device_name,
          android_version: row.android_version || "",
          app_version: row.app_version || "",
          ip_address: row.ip_address || "",
          is_banned: isBanned,
          banned_by: row.banned_by || null,
          banned_at: row.banned_at || null,
          first_login_at: row.first_login_at,
          last_login_at: row.last_login_at
        });
        devicesByLicense.set(licenseId, list);
      }

      const licenses = licensesResult.rows.map(lic => {
        const licenseId = Number(lic.id);
        const devices = devicesByLicense.get(licenseId) || [];
        return {
          id: licenseId,
          username: lic.username,
          license_key: lic.license_key,
          product: lic.product,
          status: lic.status,
          device_limit: Math.max(1, Number(lic.device_limit ?? DEFAULT_DEVICE_LIMIT)),
          device_count: devices.length,
          devices
        };
      });

      return res.status(200).json({
        licenses,
        summary: {
          totalLicenses: licenses.length,
          totalDevices,
          activeDevices: totalDevices - bannedDevices,
          bannedDevices
        }
      });
    }

    if (req.method === "PATCH") {
      if (!requireRole(session, ["super_owner", "owner"], res)) return;
      const body = req.body || {};
      const action = body.action;

      if (action === "ban" || action === "unban") {
        const id = Number(body.id);
        if (!Number.isInteger(id)) return res.status(400).json({ error: "ID device tidak valid." });

        const found = await db.execute({
          sql: `SELECT d.id, d.license_id, d.device_name, k.key_code, k.user_name
                FROM license_devices d
                JOIN license_keys k ON k.id = d.license_id
                WHERE d.id = ?
                LIMIT 1`,
          args: [id]
        });
        const device = found.rows[0];
        if (!device) return res.status(404).json({ error: "Device tidak ditemukan." });

        const ban = action === "ban";
        const bannedAt = ban ? new Date().toISOString() : null;
        await db.execute({
          sql: "UPDATE license_devices SET is_banned = ?, is_muted = ?, banned_by = ?, banned_at = ? WHERE id = ?",
          args: [ban ? 1 : 0, ban ? 1 : 0, ban ? session.username : null, bannedAt, id]
        });
        await audit(session, ban ? "BAN_DEVICE" : "UNBAN_DEVICE", device.key_code, `${device.user_name} · ${device.device_name}`);
        return res.status(200).json({ success: true });
      }

      if (action === "set_limit" || action === "add_limit") {
        const licenseId = Number(body.licenseId);
        if (!Number.isInteger(licenseId)) return res.status(400).json({ error: "ID license tidak valid." });

        const found = await db.execute({
          sql: "SELECT id, key_code, user_name, device_limit FROM license_keys WHERE id = ? LIMIT 1",
          args: [licenseId]
        });
        const target = found.rows[0];
        if (!target) return res.status(404).json({ error: "License tidak ditemukan." });

        let nextLimit;
        if (action === "add_limit") {
          const currentLimit = Math.max(1, Number(target.device_limit ?? DEFAULT_DEVICE_LIMIT));
          const delta = Number(body.delta ?? 1);
          if (!Number.isInteger(delta) || delta === 0 || delta < -MAX_DEVICE_LIMIT || delta > MAX_DEVICE_LIMIT) {
            return res.status(400).json({ error: "Perubahan limit tidak valid." });
          }
          if (delta > 0 && currentLimit >= MAX_DEVICE_LIMIT) {
            return res.status(400).json({ error: `Limit device maksimal adalah ${MAX_DEVICE_LIMIT} device.` });
          }
          nextLimit = Math.max(1, Math.min(MAX_DEVICE_LIMIT, currentLimit + delta));
        } else {
          nextLimit = Number(body.limit);
          if (!Number.isInteger(nextLimit) || nextLimit < 1 || nextLimit > MAX_DEVICE_LIMIT) {
            return res.status(400).json({ error: `Limit device harus antara 1 sampai ${MAX_DEVICE_LIMIT} device.` });
          }
        }

        await db.execute({
          sql: "UPDATE license_keys SET device_limit = ? WHERE id = ?",
          args: [nextLimit, licenseId]
        });
        await audit(session, "SET_DEVICE_LIMIT", target.key_code, `${target.user_name} · ${nextLimit} device`);
        return res.status(200).json({ success: true, device_limit: nextLimit });
      }

      return res.status(400).json({ error: "Aksi device tidak dikenal." });
    }

    if (req.method === "DELETE") {
      if (!requireRole(session, ["super_owner", "owner"], res)) return;
      const id = Number(req.query?.id || req.body?.id);
      if (!Number.isInteger(id)) return res.status(400).json({ error: "ID device tidak valid." });

      const found = await db.execute({
        sql: `SELECT d.id, d.device_name, k.key_code, k.user_name
              FROM license_devices d
              JOIN license_keys k ON k.id = d.license_id
              WHERE d.id = ?
              LIMIT 1`,
        args: [id]
      });
      const device = found.rows[0];
      if (!device) return res.status(404).json({ error: "Device tidak ditemukan." });

      await db.execute({ sql: "DELETE FROM license_devices WHERE id = ?", args: [id] });
      await audit(session, "DELETE_DEVICE", device.key_code, `${device.user_name} · ${device.device_name}`);
      return res.status(200).json({ success: true });
    }

    return res.status(405).json({ error: "Method not allowed" });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: "Operasi device gagal." });
  }
}

