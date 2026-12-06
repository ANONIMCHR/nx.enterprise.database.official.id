import { createClient } from "@libsql/client";
import crypto from "node:crypto";
import bcrypt from "bcryptjs";

const databaseUrl = process.env.TURSO_DATABASE_URL;
const authToken = process.env.TURSO_AUTH_TOKEN;
if (!databaseUrl || !authToken) {
  throw new Error("Turso belum dikonfigurasi. Isi TURSO_DATABASE_URL dan TURSO_AUTH_TOKEN di environment.");
}
export const db = createClient({
  url: databaseUrl,
  authToken
});

export const DEFAULT_DEVICE_LIMIT = 2;
export const MAX_DEVICE_LIMIT = 5;

export const ready = (async () => {
  await db.batch([
    { sql: `CREATE TABLE IF NOT EXISTS staff (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE COLLATE NOCASE, password TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('super_owner','owner','reseller')), device_limit INTEGER NOT NULL DEFAULT ${DEFAULT_DEVICE_LIMIT})` },
    { sql: `CREATE TABLE IF NOT EXISTS staff_devices (id INTEGER PRIMARY KEY AUTOINCREMENT, staff_id INTEGER NOT NULL, device_id TEXT NOT NULL, device_name TEXT NOT NULL, user_agent TEXT, ip_address TEXT, is_banned INTEGER NOT NULL DEFAULT 0, banned_by TEXT, banned_at TEXT, first_login_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, last_login_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE(staff_id, device_id), FOREIGN KEY (staff_id) REFERENCES staff(id) ON DELETE CASCADE)` },
    { sql: `CREATE TABLE IF NOT EXISTS license_keys (id INTEGER PRIMARY KEY AUTOINCREMENT, key_code TEXT NOT NULL UNIQUE, user_name TEXT NOT NULL, product TEXT NOT NULL, expired_at TEXT, is_lifetime INTEGER DEFAULT 0, is_muted INTEGER DEFAULT 0, muted_by TEXT, muted_by_role TEXT, created_by TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP)` },
    { sql: `CREATE TABLE IF NOT EXISTS activity_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, staff_id INTEGER, staff_username TEXT NOT NULL, staff_role TEXT NOT NULL, action TEXT NOT NULL, target TEXT, details TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)` },
    { sql: `CREATE TABLE IF NOT EXISTS system_state (id INTEGER PRIMARY KEY CHECK(id=1), revision INTEGER NOT NULL DEFAULT 0, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)` },
    { sql: `INSERT OR IGNORE INTO system_state(id,revision) VALUES(1,0)` },
    { sql: `CREATE INDEX IF NOT EXISTS idx_license_keys_product ON license_keys(product)` },
    { sql: `CREATE INDEX IF NOT EXISTS idx_license_keys_created ON license_keys(created_at)` },
    { sql: `CREATE INDEX IF NOT EXISTS idx_staff_devices_staff_id ON staff_devices(staff_id)` },
    { sql: `CREATE INDEX IF NOT EXISTS idx_staff_devices_last_login ON staff_devices(last_login_at)` }
  ], "write");
  const staffColumns = await db.execute("PRAGMA table_info(staff)");
  const staffColumnNames = new Set(staffColumns.rows.map(column => column.name));
  if (!staffColumnNames.has("device_limit")) {
    await db.execute(`ALTER TABLE staff ADD COLUMN device_limit INTEGER NOT NULL DEFAULT ${DEFAULT_DEVICE_LIMIT}`);
  }
  const logColumns = await db.execute("PRAGMA table_info(activity_logs)");
  const columnNames = new Set(logColumns.rows.map(column => column.name));
  if (!columnNames.has("staff_username")) {
    if (!columnNames.has("actor_username") || !columnNames.has("actor_role")) {
      throw new Error("Struktur activity_logs tidak dikenali; data tidak diubah.");
    }
    const tableResult = await db.execute("SELECT name FROM sqlite_master WHERE type='table'");
    const tableNames = new Set(tableResult.rows.map(row => row.name));
    let legacyTable = "activity_logs_legacy";
    let suffix = 1;
    // Keep older backups intact when multiple schema versions are present.
    while (tableNames.has(legacyTable)) legacyTable = `activity_logs_legacy_${suffix++}`;
    await db.execute(`ALTER TABLE activity_logs RENAME TO "${legacyTable}"`);
    await db.execute("CREATE TABLE activity_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, staff_id INTEGER, staff_username TEXT NOT NULL, staff_role TEXT NOT NULL, action TEXT NOT NULL, target TEXT, details TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)");
    await db.execute(`INSERT OR IGNORE INTO activity_logs(id,staff_username,staff_role,action,details,created_at) SELECT id,actor_username,actor_role,action,detail,COALESCE(created_at,CURRENT_TIMESTAMP) FROM "${legacyTable}"`);
  }
  await db.execute("CREATE INDEX IF NOT EXISTS idx_activity_logs_created_app ON activity_logs(created_at)");
  // Import rows from the previous panel schema once, while preserving existing keys.
  const tables = await db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='licenses'");
  if (tables.rows.length) {
    await db.execute(`INSERT OR IGNORE INTO license_keys(key_code,user_name,product,expired_at,is_lifetime,is_muted,muted_by,created_by,created_at)
      SELECT license_key,username,product,expired_at,is_lifetime,CASE WHEN status='MUTED' THEN 1 ELSE 0 END,
      CAST(muted_by AS TEXT),CAST(created_by AS TEXT),created_at FROM licenses`);
  }
})();
await ready;
const COOKIE = "nx_session";
const DEVICE_COOKIE = "nx_device";
const DEVICE_ID_RE = /^[a-zA-Z0-9_-]{12,80}$/;
const secret = process.env.SESSION_SECRET;
if (process.env.VERCEL && (!secret || secret.length < 32)) {
  console.warn("SESSION_SECRET must be at least 32 characters in production.");
}
function sign(value) {
  if (!secret || secret.length < 32) throw new Error("SESSION_SECRET belum dikonfigurasi dengan benar.");
  return crypto.createHmac("sha256", secret).update(value).digest("base64url");
}
function readCookie(req, name) {
  const raw = req.headers.cookie || "";
  return raw.split(";").map(v => v.trim()).find(v => v.startsWith(`${name}=`))?.slice(name.length + 1) || "";
}
export function resolveDeviceId(req, supplied = "") {
  const candidate = typeof supplied === "string" ? supplied.trim() : "";
  if (DEVICE_ID_RE.test(candidate)) return candidate;
  const fromCookie = readCookie(req, DEVICE_COOKIE).trim();
  if (DEVICE_ID_RE.test(fromCookie)) return fromCookie;
  return crypto.randomUUID();
}
export function parseDeviceName(userAgent = "", clientDeviceName = "") {
  const cleanClient = typeof clientDeviceName === "string"
    ? clientDeviceName.replace(/[\u0000-\u001F\u007F]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80)
    : "";
  if (cleanClient.length >= 3) return cleanClient;
  const ua = String(userAgent || "");
  let os = "Unknown Device";
  if (/iPhone/i.test(ua)) os = "iPhone";
  else if (/iPad/i.test(ua)) os = "iPad";
  else if (/Android/i.test(ua)) {
    const modelMatch = ua.match(/Android[^;)]*;\s*([^;)]+?)(?:\s+Build\/|[;)])/i);
    const model = modelMatch?.[1]?.trim();
    os = model && !/^K$/i.test(model) ? `Android (${model.slice(0, 32)})` : "Android";
  } else if (/Windows NT 10\.0/i.test(ua)) os = "Windows 10/11";
  else if (/Windows/i.test(ua)) os = "Windows";
  else if (/Mac OS X|Macintosh/i.test(ua)) os = "macOS";
  else if (/CrOS/i.test(ua)) os = "ChromeOS";
  else if (/Linux/i.test(ua)) os = "Linux";

  let browser = "";
  if (/EdgA?\/|Edge\//i.test(ua)) browser = "Edge";
  else if (/OPR\/|Opera/i.test(ua)) browser = "Opera";
  else if (/SamsungBrowser\//i.test(ua)) browser = "Samsung Internet";
  else if (/Firefox\/|FxiOS\//i.test(ua)) browser = "Firefox";
  else if (/Chrome\/|CriOS\//i.test(ua)) browser = "Chrome";
  else if (/Safari\//i.test(ua)) browser = "Safari";

  return (browser ? `${os} · ${browser}` : os).slice(0, 80);
}
export function getClientIp(req) {
  const forwarded = req.headers["x-forwarded-for"];
  const raw = typeof forwarded === "string" && forwarded.trim()
    ? forwarded.split(",")[0].trim()
    : (typeof req.headers["x-real-ip"] === "string" && req.headers["x-real-ip"].trim())
      || req.socket?.remoteAddress
      || "";
  return String(raw).replace(/^::ffff:/, "").slice(0, 64);
}
export function setSession(res, staff, deviceId) {
  const payload = Buffer.from(JSON.stringify({ id: Number(staff.id), username: staff.username, role: staff.role, deviceId, exp: Date.now() + 8 * 60 * 60 * 1000 })).toString("base64url");
  const token = `${payload}.${sign(payload)}`;
  const secure = process.env.VERCEL || process.env.NODE_ENV === "production" ? "; Secure" : "";
  const cookies = [`${COOKIE}=${token}; HttpOnly${secure}; SameSite=Lax; Path=/; Max-Age=28800`];
  if (deviceId && DEVICE_ID_RE.test(deviceId)) {
    cookies.push(`${DEVICE_COOKIE}=${deviceId}; HttpOnly${secure}; SameSite=Lax; Path=/; Max-Age=31536000`);
  }
  res.setHeader("Set-Cookie", cookies);
}
export function clearSession(res) {
  const secure = process.env.VERCEL || process.env.NODE_ENV === "production" ? "; Secure" : "";
  res.setHeader("Set-Cookie", `${COOKIE}=; HttpOnly${secure}; SameSite=Lax; Path=/; Max-Age=0`);
}
export function getSession(req) {
  const token = readCookie(req, COOKIE);
  if (!token) return null;
  const [payload, signature] = token.split(".");
  if (!payload || !signature) return null;
  const expected = sign(payload);
  const a = Buffer.from(signature), b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString());
    if (data.exp < Date.now()) return null;
    return data;
  } catch { return null; }
}
export async function verifySession(req) {
  const session = getSession(req);
  if (!session || !session.deviceId) {
    return { ok: false, status: 401, error: "Silakan login kembali.", clear: !!session };
  }
  const result = await db.execute({
    sql: `SELECT d.id AS device_row_id, d.is_banned, d.device_name, s.id AS staff_id, s.username, s.role, s.device_limit
          FROM staff_devices d
          JOIN staff s ON s.id = d.staff_id
          WHERE d.staff_id = ? AND d.device_id = ?
          LIMIT 1`,
    args: [Number(session.id), String(session.deviceId)]
  });
  const row = result.rows[0];
  if (!row) {
    return { ok: false, status: 401, error: "Device ini telah dihapus dari akun. Silakan login kembali.", clear: true };
  }
  if (Number(row.is_banned) === 1) {
    return { ok: false, status: 403, error: "Device ini telah dibanned. Hubungi Owner atau Super Owner.", clear: true };
  }
  return {
    ok: true,
    session: {
      id: Number(row.staff_id),
      username: row.username,
      role: row.role,
      device_limit: Number(row.device_limit ?? DEFAULT_DEVICE_LIMIT),
      deviceId: String(session.deviceId),
      deviceRowId: Number(row.device_row_id),
      deviceName: row.device_name,
      exp: session.exp
    }
  };
}
export async function requireSession(req, res) {
  const verified = await verifySession(req);
  if (!verified.ok) {
    if (verified.clear) clearSession(res);
    res.status(verified.status).json({ error: verified.error });
    return null;
  }
  return verified.session;
}
export function requireRole(session, roles, res) {
  if (!roles.includes(session.role)) { res.status(403).json({ error: "Akses ditolak." }); return false; }
  return true;
}
export async function audit(session, action, target = "", details = "") {
  await db.batch([
    { sql: "INSERT INTO activity_logs(staff_id,staff_username,staff_role,action,target,details) VALUES(?,?,?,?,?,?)", args: [session.id, session.username, session.role, action, String(target), String(details)] },
    { sql: "UPDATE system_state SET revision = revision + 1, updated_at = CURRENT_TIMESTAMP WHERE id = 1", args: [] }
  ], "write");
}
export async function bootstrapOwner() {
  await ready;
  const username = process.env.BOOTSTRAP_OWNER_USERNAME;
  const password = process.env.BOOTSTRAP_OWNER_PASSWORD;
  if (!username || !password) return;
  const existing = await db.execute("SELECT id FROM staff WHERE role='super_owner' LIMIT 1");
  if (existing.rows.length) return;
  const hash = await bcrypt.hash(password, 12);
  await db.execute({ sql: "INSERT INTO staff(username,password,role) VALUES(?,?, 'super_owner')", args: [username, hash] });
}
export { bcrypt };
