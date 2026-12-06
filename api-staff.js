import { db, requireSession, requireRole, audit, DEFAULT_DEVICE_LIMIT, MAX_DEVICE_LIMIT } from "./db.js";

function canManageDevices(session, targetStaff) {
  if (session.role === "super_owner") return true;
  if (session.role === "owner") {
    return targetStaff.role === "reseller" || Number(targetStaff.id) === session.id;
  }
  return false;
}

function canManageLimit(session, targetStaff) {
  if (session.role === "super_owner") return true;
  if (session.role === "owner") return targetStaff.role === "reseller";
  return false;
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const session = await requireSession(req, res);
  if (!session) return;

  try {
    if (req.method === "GET") {
      const isAdmin = ["super_owner", "owner"].includes(session.role);
      const staffResult = isAdmin
        ? await db.execute(
            `SELECT id, username, role, device_limit
             FROM staff
             ORDER BY CASE role WHEN 'super_owner' THEN 0 WHEN 'owner' THEN 1 ELSE 2 END, username COLLATE NOCASE ASC`
          )
        : await db.execute({
            sql: "SELECT id, username, role, device_limit FROM staff WHERE id = ?",
            args: [session.id]
          });

      const devicesResult = isAdmin
        ? await db.execute(
            `SELECT id, staff_id, device_id, device_name, ip_address, is_banned, banned_by, banned_at, first_login_at, last_login_at
             FROM staff_devices
             ORDER BY last_login_at DESC, id DESC`
          )
        : await db.execute({
            sql: `SELECT id, staff_id, device_id, device_name, ip_address, is_banned, banned_by, banned_at, first_login_at, last_login_at
                  FROM staff_devices
                  WHERE staff_id = ?
                  ORDER BY last_login_at DESC, id DESC`,
            args: [session.id]
          });

      const devicesByStaff = new Map();
      let totalDevices = 0;
      let bannedDevices = 0;

      for (const row of devicesResult.rows) {
        const staffId = Number(row.staff_id);
        const isBanned = Number(row.is_banned) === 1;
        totalDevices++;
        if (isBanned) bannedDevices++;
        const list = devicesByStaff.get(staffId) || [];
        list.push({
          id: Number(row.id),
          staff_id: staffId,
          device_name: row.device_name,
          ip_address: row.ip_address || "",
          is_banned: isBanned,
          banned_by: row.banned_by || null,
          banned_at: row.banned_at || null,
          first_login_at: row.first_login_at,
          last_login_at: row.last_login_at,
          is_current: staffId === session.id && String(row.device_id) === session.deviceId
        });
        devicesByStaff.set(staffId, list);
      }

      const accounts = staffResult.rows.map(staff => {
        const staffId = Number(staff.id);
        const devices = devicesByStaff.get(staffId) || [];
        return {
          id: staffId,
          username: staff.username,
          role: staff.role,
          device_limit: Number(staff.device_limit ?? DEFAULT_DEVICE_LIMIT),
          device_count: devices.length,
          is_self: staffId === session.id,
          can_manage_devices: canManageDevices(session, staff),
          can_manage_limit: canManageLimit(session, staff),
          devices
        };
      });

      return res.status(200).json({
        accounts,
        summary: {
          totalAccounts: accounts.length,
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
          sql: `SELECT d.id, d.staff_id, d.device_id, d.device_name, d.is_banned, s.username, s.role
                FROM staff_devices d
                JOIN staff s ON s.id = d.staff_id
                WHERE d.id = ?
                LIMIT 1`,
          args: [id]
        });
        const device = found.rows[0];
        if (!device) return res.status(404).json({ error: "Device tidak ditemukan." });

        const targetStaff = { id: Number(device.staff_id), username: device.username, role: device.role };
        if (!canManageDevices(session, targetStaff)) {
          return res.status(403).json({
            error: targetStaff.role === "super_owner"
              ? "Device Super Owner dilindungi."
              : "Owner hanya dapat mengelola device Reseller atau device sendiri."
          });
        }
        const isCurrentDevice = targetStaff.id === session.id && String(device.device_id) === session.deviceId;
        if (action === "ban" && isCurrentDevice) {
          return res.status(400).json({ error: "Tidak dapat membanned device yang sedang kamu gunakan." });
        }

        const ban = action === "ban";
        const bannedAt = ban ? new Date().toISOString() : null;
        await db.execute({
          sql: "UPDATE staff_devices SET is_banned = ?, banned_by = ?, banned_at = ? WHERE id = ?",
          args: [ban ? 1 : 0, ban ? session.username : null, bannedAt, id]
        });
        await audit(session, ban ? "BAN_DEVICE" : "UNBAN_DEVICE", targetStaff.username, device.device_name);
        return res.status(200).json({ success: true });
      }

      if (action === "set_limit" || action === "add_limit") {
        const staffId = Number(body.staffId);
        if (!Number.isInteger(staffId)) return res.status(400).json({ error: "ID akun tidak valid." });

        const found = await db.execute({
          sql: "SELECT id, username, role, device_limit FROM staff WHERE id = ? LIMIT 1",
          args: [staffId]
        });
        const target = found.rows[0];
        if (!target) return res.status(404).json({ error: "Akun tidak ditemukan." });

        if (!canManageLimit(session, target)) {
          return res.status(403).json({
            error: target.role === "super_owner"
              ? "Limit akun Super Owner hanya dapat diubah oleh Super Owner."
              : "Owner hanya dapat mengubah limit device akun Reseller."
          });
        }

        let nextLimit;
        if (action === "add_limit") {
          const currentLimit = Number(target.device_limit ?? DEFAULT_DEVICE_LIMIT);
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
          sql: "UPDATE staff SET device_limit = ? WHERE id = ?",
          args: [nextLimit, staffId]
        });
        await audit(session, "SET_DEVICE_LIMIT", target.username, `${nextLimit} device`);
        return res.status(200).json({ success: true, device_limit: nextLimit });
      }

      return res.status(400).json({ error: "Aksi device tidak dikenal." });
    }

    if (req.method === "DELETE") {
      if (!requireRole(session, ["super_owner", "owner"], res)) return;
      const id = Number(req.query?.id || req.body?.id);
      if (!Number.isInteger(id)) return res.status(400).json({ error: "ID device tidak valid." });

      const found = await db.execute({
        sql: `SELECT d.id, d.staff_id, d.device_id, d.device_name, s.username, s.role
              FROM staff_devices d
              JOIN staff s ON s.id = d.staff_id
              WHERE d.id = ?
              LIMIT 1`,
        args: [id]
      });
      const device = found.rows[0];
      if (!device) return res.status(404).json({ error: "Device tidak ditemukan." });

      const targetStaff = { id: Number(device.staff_id), username: device.username, role: device.role };
      if (!canManageDevices(session, targetStaff)) {
        return res.status(403).json({
          error: targetStaff.role === "super_owner"
            ? "Device Super Owner dilindungi."
            : "Owner hanya dapat menghapus device Reseller atau device sendiri."
        });
      }
      if (targetStaff.id === session.id && String(device.device_id) === session.deviceId) {
        return res.status(400).json({ error: "Tidak dapat menghapus device yang sedang kamu gunakan." });
      }

      await db.execute({ sql: "DELETE FROM staff_devices WHERE id = ?", args: [id] });
      await audit(session, "DELETE_DEVICE", targetStaff.username, device.device_name);
      return res.status(200).json({ success: true });
    }

    return res.status(405).json({ error: "Method not allowed" });
  } catch (error) {
    console.error(error);
    return res.status(500).json({ error: "Operasi device gagal." });
  }
}
