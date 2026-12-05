import { db, requireSession, requireRole, audit, bcrypt, DEFAULT_DEVICE_LIMIT } from "./db.js";
export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  const session = await requireSession(req, res); if (!session) return;
  if (!requireRole(session, ["super_owner", "owner"], res)) return;
  try {
    if (req.method === "GET") {
      const r = await db.execute(`SELECT s.id, s.username, s.role, s.device_limit,
        (SELECT COUNT(*) FROM staff_devices d WHERE d.staff_id = s.id) AS device_count
        FROM staff s ORDER BY s.id DESC`);
      return res.status(200).json({ data: r.rows });
    }
    if (req.method === "POST") {
      const { username, password, role, deviceLimit } = req.body || {};
      const name = String(username || "").trim();
      if (!/^[a-zA-Z0-9_.-]{3,32}$/.test(name)) return res.status(400).json({ error: "Username harus 3–32 karakter." });
      if (typeof password !== "string" || password.length === 0) return res.status(400).json({ error: "Password wajib diisi." });
      const allowed = session.role === "super_owner" ? ["owner", "reseller"] : ["reseller"];
      if (!allowed.includes(role)) return res.status(403).json({ error: "Role tersebut tidak boleh dibuat." });
      const limit = deviceLimit === undefined || deviceLimit === "" || deviceLimit === null
        ? DEFAULT_DEVICE_LIMIT
        : Number(deviceLimit);
      if (!Number.isInteger(limit) || limit < 0 || limit > 100) {
        return res.status(400).json({ error: "Limit device harus berupa angka 0–100 (0 = Unlimited)." });
      }
      const hash = await bcrypt.hash(password, 12);
      await db.execute({ sql: "INSERT INTO staff(username,password,role,device_limit) VALUES(?,?,?,?)", args: [name, hash, role, limit] });
      await audit(session, "ADD_STAFF", name, `${role} · limit ${limit === 0 ? "UNLIMITED" : `${limit} device`}`);
      return res.status(201).json({ success: true });
    }
    if (req.method === "DELETE") {
      const id = Number(req.query?.id); if (!Number.isInteger(id)) return res.status(400).json({ error: "ID tidak valid." });
      const r = await db.execute({ sql: "SELECT id,username,role FROM staff WHERE id=?", args: [id] });
      const target = r.rows[0]; if (!target) return res.status(404).json({ error: "Staff tidak ditemukan." });
      if (target.role === "super_owner" || target.id === session.id) return res.status(403).json({ error: "Akun ini dilindungi." });
      if (session.role === "owner" && target.role !== "reseller") return res.status(403).json({ error: "Owner hanya dapat menghapus reseller." });
      await db.batch([
        { sql: "DELETE FROM staff_devices WHERE staff_id=?", args: [id] },
        { sql: "DELETE FROM staff WHERE id=?", args: [id] }
      ], "write");
      await audit(session, "DELETE_STAFF", target.username, target.role);
      return res.status(200).json({ success: true });
    }
    return res.status(405).json({ error: "Method not allowed" });
  } catch (e) { console.error(e); return res.status(500).json({ error: "Operasi staff gagal. Username mungkin sudah digunakan." }); }
}
