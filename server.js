'use strict';
/*
 * clearcollab server. No npm packages needed: Node 22.5+ only.
 * - SQLite database (node:sqlite) in DATA_DIR
 * - Passwords hashed with scrypt, sessions in HttpOnly cookies
 * - Members can use the site only after an admin approves them
 * - Members only ever see the minimum about each other (never email or phone)
 * - Admin can upload collaboration data once; only totals are stored and shown
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const { DatabaseSync } = require('node:sqlite');
const payments = require('./payments');
const mail = require('./mail');
const PUBLIC_URL = (process.env.PUBLIC_URL || '').replace(/\/$/, '');
const MIN_SIDE = Number(process.env.MIN_PUBLIC_GROUP) || 5, MIN_CELL = 3;

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const PUBLIC_DIR = path.join(__dirname, 'public');
const SESSION_DAYS = 30;
const MAX_BODY = 3 * 1024 * 1024;
const scrypt = promisify(crypto.scrypt);

/* ---------- Allowed values ---------- */
const NICHES = ['Food', 'Fitness', 'Beauty', 'Tech', 'Travel', 'Education', 'Fashion', 'Gaming', 'Other'];
const LANGS = ['English', 'Hindi', 'Telugu', 'Tamil', 'Other'];
const PLATFORMS = ['Instagram', 'YouTube', 'Other'];
const INDUSTRIES = ['D2C skincare', 'Snacks', 'Apparel', 'Gadgets', 'Fitness', 'Edtech', 'Local restaurant', 'Home decor', 'Other'];

/* ---------- Database ---------- */
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'clearcollab.db'));
db.exec(`
PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS users(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  role TEXT NOT NULL CHECK(role IN('creator','brand','admin')),
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  phone TEXT,
  pw_salt TEXT NOT NULL,
  pw_hash TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN('pending','approved','rejected','suspended')),
  status_note TEXT,
  profile TEXT NOT NULL DEFAULT '{}',
  listed INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  decided_at TEXT,
  decided_by INTEGER
);
CREATE TABLE IF NOT EXISTS sessions(
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS stats(
  id INTEGER PRIMARY KEY CHECK(id=1),
  collabs INTEGER NOT NULL,
  brands INTEGER NOT NULL,
  creators INTEGER NOT NULL,
  total_amount REAL,
  as_of TEXT,
  source_name TEXT,
  rows_skipped INTEGER NOT NULL DEFAULT 0,
  uploaded_by INTEGER,
  uploaded_at TEXT NOT NULL,
  published INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS audit(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  actor_id INTEGER,
  action TEXT NOT NULL,
  target_id INTEGER,
  detail TEXT
);
`);
function addCol(t, c, d) { try { db.exec(`ALTER TABLE ${t} ADD COLUMN ${c} ${d}`); } catch (e) { /* already there */ } }
addCol('users', 'public_bio', 'TEXT'); addCol('users', 'show_public', 'INTEGER NOT NULL DEFAULT 0'); addCol('users', 'logo', 'BLOB'); addCol('users', 'logo_type', 'TEXT');
addCol('users', 'payout_state', 'TEXT'); addCol('users', 'payout_last4', 'TEXT'); addCol('users', 'payout_method', 'TEXT'); addCol('users', 'verified_brand', 'INTEGER NOT NULL DEFAULT 0'); addCol('users', 'gstin', 'TEXT');
addCol('users', 'email_key', 'TEXT'); addCol('users', 'phone_key', 'TEXT'); addCol('users', 'identity_key', 'TEXT'); addCol('users', 'payout_ref', 'TEXT'); addCol('stats', 'kinds_json', 'TEXT');
addCol('sessions', 'remember', 'INTEGER NOT NULL DEFAULT 0'); addCol('sessions', 'created_at', 'INTEGER'); addCol('sessions', 'last_used', 'INTEGER'); addCol('sessions', 'ua', 'TEXT'); addCol('users', 'email_verified_at', 'TEXT');
db.exec('CREATE TABLE IF NOT EXISTS email_tokens(token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0)');
db.exec(`
CREATE UNIQUE INDEX IF NOT EXISTS ux_users_email_key ON users(email_key) WHERE email_key IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_users_phone_key ON users(phone_key) WHERE phone_key IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS ux_users_identity_key ON users(identity_key) WHERE identity_key IS NOT NULL;
CREATE TABLE IF NOT EXISTS reset_tokens(token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, expires_at INTEGER NOT NULL, used INTEGER NOT NULL DEFAULT 0, created_by INTEGER, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS reset_requests(id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE, requested_at TEXT NOT NULL, handled_at TEXT);
`);
const q = {
  userById: db.prepare('SELECT * FROM users WHERE id=?'),
  userByEmail: db.prepare('SELECT * FROM users WHERE email=?'),
  insertUser: db.prepare('INSERT INTO users(role,name,email,phone,pw_salt,pw_hash,status,profile,created_at,email_key,phone_key,identity_key) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)'),
  sessionGet: db.prepare('SELECT rowid AS sid, user_id, expires_at, remember, last_used FROM sessions WHERE token_hash=?'),
  sessionPut: db.prepare('INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,?)'),
  sessionDel: db.prepare('DELETE FROM sessions WHERE token_hash=?'),
  sessionsPurge: db.prepare('DELETE FROM sessions WHERE expires_at<?'),
  audit: db.prepare('INSERT INTO audit(at,actor_id,action,target_id,detail) VALUES(?,?,?,?,?)'),
  statsGet: db.prepare('SELECT * FROM stats WHERE id=1')
};
const now = () => new Date().toISOString();
const log = (actor, action, target, detail) => q.audit.run(now(), actor ?? null, action, target ?? null, detail ? String(detail).slice(0, 300) : null);
setInterval(() => q.sessionsPurge.run(Date.now()), 3600e3).unref();

/* ---------- Passwords and sessions ---------- */
async function hashPassword(pw, salt = crypto.randomBytes(16).toString('hex')) {
  const buf = await scrypt(pw, salt, 64);
  return { salt, hash: buf.toString('hex') };
}
async function checkPassword(pw, salt, hash) {
  const { hash: h } = await hashPassword(pw, salt);
  const a = Buffer.from(h), b = Buffer.from(hash);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
/* Sessions are random 256-bit tokens. Only their SHA-256 is stored, so a copy of the database cannot be used to log in.
   Without "Remember me" the cookie dies with the browser and the session also ends after 12 hours without use.
   With it the session lasts 30 days (7 for admins). Neither the password nor any reusable credential is ever saved in the browser. */
const IDLE_MS = 12 * 3600e3, MAX_SESSIONS = 10;
const sessionDays = (u) => (u && u.role === 'admin' ? 7 : SESSION_DAYS);
function uaLabel(ua) {
  ua = String(ua || '');
  const b = /Edg\//.test(ua) ? 'Edge' : /OPR\/|Opera/.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const o = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad|iOS/.test(ua) ? 'iOS' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : 'unknown device';
  return `${b} on ${o}`;
}
function newSession(userId, remember = false, req = null) {
  const token = crypto.randomBytes(32).toString('hex'), t = Date.now(), u = q.userById.get(userId);
  const exp = remember ? t + sessionDays(u) * 864e5 : t + IDLE_MS;
  db.prepare('INSERT INTO sessions(token_hash,user_id,expires_at,remember,created_at,last_used,ua) VALUES(?,?,?,?,?,?,?)').run(sha(token), userId, exp, remember ? 1 : 0, t, t, uaLabel(req && req.headers['user-agent']));
  db.prepare('DELETE FROM sessions WHERE user_id=? AND token_hash NOT IN (SELECT token_hash FROM sessions WHERE user_id=? ORDER BY last_used DESC LIMIT ?)').run(userId, userId, MAX_SESSIONS);
  return token;
}
const maxAgeFor = (userId, remember) => (remember ? sessionDays(q.userById.get(userId)) * 86400 : null);
function parseCookies(h) {
  const out = {};
  String(h || '').split(';').forEach((p) => { const i = p.indexOf('='); if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim()); });
  return out;
}
function cookieHeader(req, token, maxAge) {
  const secure = req.headers['x-forwarded-proto'] === 'https' || process.env.COOKIE_SECURE === '1';
  return `cc_sid=${token}; HttpOnly; SameSite=Lax; Path=/${maxAge != null ? '; Max-Age=' + maxAge : ''}${secure ? '; Secure' : ''}`;
}
function sessionUser(req) {
  const t = parseCookies(req.headers.cookie).cc_sid;
  if (!t) return null;
  const s = q.sessionGet.get(sha(t));
  if (!s) return null;
  const n = Date.now();
  /* A browser-session login can slide forward while used, but never past 3 days in total. */
  if (s.expires_at < n || (!s.remember && s.created_at && n - s.created_at > 3 * 864e5)) { q.sessionDel.run(sha(t)); return null; }
  const u = q.userById.get(s.user_id) || null;
  if (u && n - (s.last_used || 0) > 300e3) db.prepare('UPDATE sessions SET last_used=?, expires_at=? WHERE token_hash=?').run(n, s.remember ? s.expires_at : n + IDLE_MS, sha(t));
  return u;
}

/* ---------- Rate limiting (kept in the database, so a restart does not reset it) ---------- */
db.exec('CREATE TABLE IF NOT EXISTS rate(key TEXT PRIMARY KEY, n INTEGER NOT NULL, reset INTEGER NOT NULL)');
const rGet = db.prepare('SELECT n, reset FROM rate WHERE key=?'), rSet = db.prepare('INSERT OR REPLACE INTO rate(key,n,reset) VALUES(?,?,?)');
function limited(key, max, windowMs) {
  const t = Date.now(), h = rGet.get(key);
  if (!h || h.reset < t) { rSet.run(key, 1, t + windowMs); return false; }
  rSet.run(key, h.n + 1, h.reset);
  return h.n + 1 > max;
}
setInterval(() => { try { db.prepare('DELETE FROM rate WHERE reset<?').run(Date.now()); } catch (e) { /* ignore */ } }, 600e3).unref();
const clientIp = (req) => (process.env.TRUST_PROXY === '1' ? String(req.headers['x-forwarded-for'] || '').split(',')[0].trim() : '') || req.socket.remoteAddress || 'unknown';

/* Optional alert: set ERROR_WEBHOOK_URL to a Slack-style incoming webhook. At most one alert per minute. */
let lastAlert = 0;
function reportError(where, e) {
  const url = process.env.ERROR_WEBHOOK_URL; if (!url || Date.now() - lastAlert < 60e3) return; lastAlert = Date.now();
  fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: `clearcollab error at ${where}: ${String(e && e.message).slice(0, 300)}` }), signal: AbortSignal.timeout(8000) }).catch(() => {});
}
process.on('unhandledRejection', (e) => { console.error('[unhandled]', e && e.message); reportError('unhandledRejection', e); });

/* ---------- Validation ---------- */
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const bad = (msg) => new HttpError(400, msg);
function str(v, label, { min = 1, max = 100, optional = false } = {}) {
  if (v == null || v === '') { if (optional) return ''; throw bad(`${label} is required`); }
  if (typeof v !== 'string') throw bad(`${label} is not valid`);
  const s = v.trim().replace(/[\u0000-\u001f\u007f]/g, '');
  if (s.length < min) throw bad(`${label} is required`);
  if (s.length > max) throw bad(`${label} is too long (max ${max} characters)`);
  return s;
}
function oneOf(v, list, label) { if (!list.includes(v)) throw bad(`Choose a valid ${label}`); return v; }
function cleanEmail(v) {
  const s = str(v, 'Email', { max: 120 }).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s)) throw bad('Enter a valid email address');
  return s;
}
function cleanPhone(v) {
  const s = str(v, 'Phone', { optional: true, max: 20 });
  if (s && !/^[0-9+\-\s()]{7,20}$/.test(s)) throw bad('Enter a valid phone number or leave it empty');
  return s;
}
const COMMON_PW = new Set(['password','password1','password123','12345678','123456789','1234567890','qwertyui','qwerty123','iloveyou','admin123','welcome1','letmein1','abc12345','11111111','00000000','passw0rd','india123','changeme']);
function cleanPassword(v) {
  if (typeof v !== 'string' || v.length < 8) throw bad('Password must be at least 8 characters');
  if (v.length > 200) throw bad('Password is too long');
  if (/^(.)\1+$/.test(v) || COMMON_PW.has(v.toLowerCase())) throw bad('That password is too easy to guess. Choose something less common.');
  return v;
}
function cleanWebsite(v) {
  const s = str(v, 'Website', { optional: true, max: 120 });
  if (!s) return '';
  if (/\s/.test(s) || (/^[a-z][a-z0-9+.\-]*:/i.test(s) && !/^https?:\/\//i.test(s)) || !/^(https?:\/\/)?[^\/\s]+\.[^\/\s]{2,}/i.test(s)) throw bad('Enter your website like yourbrand.com');
  return s;
}
function cleanProfile(role, p) {
  p = p && typeof p === 'object' ? p : {};
  if (role === 'creator') {
    const langs = Array.isArray(p.languages) ? [...new Set(p.languages)] : [];
    if (!langs.length || langs.some((l) => !LANGS.includes(l))) throw bad('Choose at least one language');
    const followers = Math.floor(Number(p.followers));
    if (!Number.isFinite(followers) || followers < 0 || followers > 1e9) throw bad('Enter your follower count as a number');
    return {
      platform: oneOf(p.platform, PLATFORMS, 'platform'),
      handle: str(p.handle, 'Handle', { max: 40 }),
      niche: oneOf(p.niche, NICHES, 'niche'),
      city: str(p.city, 'City', { max: 60 }),
      languages: langs,
      followers
    };
  }
  return {
    website: cleanWebsite(p.website),
    industry: oneOf(p.industry, INDUSTRIES, 'industry'),
    city: str(p.city, 'City', { max: 60 })
  };
}

/* ---------- One person, one account: normalised identity keys ---------- */
function normEmail(e) {
  let [l, d] = String(e).toLowerCase().trim().split('@');
  l = (l || '').split('+')[0];
  if (d === 'gmail.com' || d === 'googlemail.com') { l = l.replace(/\./g, ''); d = 'gmail.com'; }
  return l + '@' + d;
}
function normPhone(p) { const d = String(p || '').replace(/\D/g, ''); return d.length >= 10 ? d.slice(-10) : null; }
function domainOf(w) { try { return new URL(/^https?:\/\//i.test(w) ? w : 'https://' + w).hostname.replace(/^www\./, '').toLowerCase(); } catch { return ''; } }
const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
function identityKey(role, name, p) {
  if (role === 'creator') return `creator:${slug(p.platform)}:${String(p.handle || '').toLowerCase().replace(/^@/, '').replace(/[^a-z0-9._]/g, '')}`;
  if (role === 'brand') { const d = domainOf(p.website); return d ? `brand:${d}` : `brand:${slug(name)}:${slug(p.city)}`; }
  return null;
}
const keysFor = (role, email, phone, name, profile) => ({ email_key: normEmail(email), phone_key: normPhone(phone), identity_key: identityKey(role, name, profile) });
function assertUnique(k, exceptId = 0) {
  const dup = (col, v) => v && db.prepare(`SELECT id FROM users WHERE ${col}=? AND id<>?`).get(v, exceptId);
  if (dup('email_key', k.email_key) || dup('phone_key', k.phone_key) || dup('identity_key', k.identity_key)) throw bad('A member with these details already exists. Log in, or use "Forgot password" if you cannot remember your password.');
}
function backfillKeys() {
  for (const u of db.prepare('SELECT * FROM users WHERE email_key IS NULL').all()) {
    try { const k = keysFor(u.role, u.email, u.phone, u.name, parse(u)); db.prepare('UPDATE users SET email_key=?, phone_key=?, identity_key=? WHERE id=?').run(k.email_key, k.phone_key, u.role === 'admin' ? null : k.identity_key, u.id); } catch (e) { /* leave duplicates unkeyed */ }
  }
}

/* ---------- What each audience may see (data minimisation lives here) ---------- */
const parse = (u) => { try { return JSON.parse(u.profile || '{}'); } catch { return {}; } };
/* Average rating is shown only once there are 3 reviews, so one review never identifies a rater. */
const ratingOf = (id) => { try { const r = db.prepare('SELECT COUNT(*) AS n, AVG(stars) AS a FROM reviews WHERE target_id=?').get(id); return r.n >= 3 ? { avg: Math.round(r.a * 10) / 10, count: r.n } : r.n ? { count: r.n } : null; } catch (e) { return null; } };
const selfView = (u) => ({ id: u.id, role: u.role, name: u.name, email: u.email, phone: u.phone || '', payoutRef: u.payout_ref || '', payoutState: u.payout_ref ? (u.payout_state || 'ready') : '', payoutLast4: u.payout_last4 || '', payoutMethod: u.payout_method || '', gstin: u.gstin || '', verifiedBrand: !!u.verified_brand, publicBio: u.public_bio || '', showPublic: !!u.show_public, hasLogo: !!u.logo_type, status: u.status, statusNote: u.status_note || '', profile: parse(u), listed: !!u.listed, createdAt: u.created_at, emailVerified: !!u.email_verified_at, emailCanVerify: mail.enabled && !!PUBLIC_URL });
const adminView = (u) => ({ ...selfView(u), decidedAt: u.decided_at });
function directoryView(u) {
  const p = parse(u);
  if (u.role === 'creator') return { id: u.id, kind: 'creator', hasLogo: !!u.logo_type, bio: u.public_bio || '', name: u.name, handle: p.handle, platform: p.platform, niche: p.niche, city: p.city, languages: p.languages, followers: p.followers, payReady: !!u.payout_ref && (u.payout_state || 'ready') === 'ready', rating: ratingOf(u.id) };
  return { id: u.id, kind: 'brand', hasLogo: !!u.logo_type, bio: u.public_bio || '', name: u.name, industry: p.industry, city: p.city, website: p.website, verified: !!u.verified_brand, rating: ratingOf(u.id) };
}
/* What a visitor who is not logged in may see: name, logo, category and the public bio the member wrote.
   Built field by field on purpose, so nothing private can slip in. */
function publicView(u) {
  const p = parse(u);
  return { id: u.id, kind: u.role, name: u.name, category: u.role === 'creator' ? p.niche : p.industry, bio: u.public_bio || '', hasLogo: !!u.logo_type, verified: u.role === 'brand' && !!u.verified_brand, rating: ratingOf(u.id) };
}
const PUBLIC_COLS = 'id, role, name, profile, public_bio, logo_type, verified_brand';
const PUBLIC_WHERE = "status='approved' AND show_public=1 AND role IN('creator','brand')";
const sessionView = (u) => ({ id: u.id, role: u.role, name: u.name, status: u.status, statusNote: u.status_note || '' });

/* ---------- Collaboration data upload (admin) ---------- */
function parseCSV(text) {
  const rows = []; let row = [], f = '', inQ = false;
  text = text.replace(/^﻿/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else inQ = false; } else f += c; }
    else if (c === '"') inQ = true;
    else if (c === ',') { row.push(f); f = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(f); f = ''; if (row.some((x) => x.trim() !== '')) rows.push(row); row = []; }
    else f += c;
  }
  row.push(f); if (row.some((x) => x.trim() !== '')) rows.push(row);
  return rows;
}
const ALIASES = {
  brand: ['brand', 'brand_name', 'brandname', 'company', 'business'],
  creator: ['creator', 'creator_name', 'creatorname', 'influencer', 'influencer_name'],
  date: ['date', 'collab_date', 'completed_on', 'completed_at'],
  brandKind: ['brand_industry', 'industry', 'brand_category'],
  creatorKind: ['creator_niche', 'niche', 'creator_category'],
  amount: ['amount', 'deal_amount', 'value', 'amount_inr', 'price']
};
const norm = (s) => String(s).trim().toLowerCase().replace(/[\s\-]+/g, '_');
function summarise(records) {
  const brands = new Set(), creators = new Set(), bk = new Map(), ck = new Map();
  let collabs = 0, skipped = 0, total = 0, hasAmount = false, maxDate = '';
  for (const r of records) {
    const b = String(r.brand ?? '').trim(), c = String(r.creator ?? '').trim();
    if (!b || !c) { skipped++; continue; }
    collabs++; brands.add(b.toLowerCase()); creators.add(c.toLowerCase());
    const bkind = String(r.brandKind ?? '').trim().slice(0, 40), ckind = String(r.creatorKind ?? '').trim().slice(0, 40);
    if (bkind && !bk.has(b.toLowerCase())) bk.set(b.toLowerCase(), bkind);
    if (ckind && !ck.has(c.toLowerCase())) ck.set(c.toLowerCase(), ckind);
    const amt = Number(String(r.amount ?? '').replace(/[₹,\s]/g, ''));
    if (r.amount !== undefined && r.amount !== '' && Number.isFinite(amt) && amt > 0) { total += amt; hasAmount = true; }
    const d = new Date(r.date);
    if (r.date && !isNaN(d) && d.getFullYear() > 2000 && d <= new Date(Date.now() + 864e5)) { const iso = d.toISOString().slice(0, 10); if (iso > maxDate) maxDate = iso; }
  }
  if (!collabs) throw bad('No valid rows found. Each row needs a brand and a creator.');
  return { collabs, brands: brands.size, creators: creators.size, totalAmount: hasAmount ? Math.round(total) : null, asOf: maxDate || now().slice(0, 10), skipped, kinds: { brands: [...tally([...bk.values()], (x) => x)].map(([label, count]) => ({ label, count })), creators: [...tally([...ck.values()], (x) => x)].map(([label, count]) => ({ label, count })) } };
}
function recordsFrom(format, content) {
  if (typeof content !== 'string' || !content.trim()) throw bad('The file is empty');
  const pick = (obj, key) => { for (const a of ALIASES[key]) if (obj[a] !== undefined) return obj[a]; return undefined; };
  let objs;
  if (format === 'json') {
    let data; try { data = JSON.parse(content); } catch { throw bad('That file is not valid JSON'); }
    if (!Array.isArray(data)) throw bad('JSON must be a list of collaborations');
    objs = data.filter((x) => x && typeof x === 'object').map((x) => Object.fromEntries(Object.entries(x).map(([k, v]) => [norm(k), v])));
  } else {
    const rows = parseCSV(content);
    if (rows.length < 2) throw bad('The CSV needs a header row and at least one data row');
    const head = rows[0].map(norm);
    if (!ALIASES.brand.some((a) => head.includes(a)) || !ALIASES.creator.some((a) => head.includes(a))) throw bad('The CSV needs a "brand" column and a "creator" column');
    objs = rows.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
  }
  if (objs.length > 100000) throw bad('Too many rows (max 100,000)');
  return objs.map((o) => ({ brand: pick(o, 'brand'), creator: pick(o, 'creator'), date: pick(o, 'date'), amount: pick(o, 'amount'), brandKind: pick(o, 'brandKind'), creatorKind: pick(o, 'creatorKind') }));
}
const publicKinds = (s) => { let k = {}; try { k = JSON.parse(s.kinds_json || '{}'); } catch (e) {} const f = (a) => { const m = new Map((a || []).map((x) => [x.label, x.count])); const b = bucket(m); return b.reduce((t, x) => t + x.count, 0) >= MIN_SIDE ? b : []; }; return { brands: f(k.brands), creators: f(k.creators) }; };
const statsAdminView = (s) => s ? { collabs: s.collabs, brands: s.brands, creators: s.creators, totalAmount: s.total_amount, asOf: s.as_of, sourceName: s.source_name, rowsSkipped: s.rows_skipped, uploadedAt: s.uploaded_at, published: !!s.published } : null;

const dealHooks = { active: () => false, any: () => false };

/* ---------- Routes ---------- */
const routes = [];
const route = (method, pattern, auth, fn, opts = {}) => routes.push({ method, re: new RegExp('^' + pattern.replace(/:(\w+)/g, '(?<$1>[^/]+)') + '$'), auth, fn, opts });
const needUser = (c) => { if (!c.user) throw new HttpError(401, 'Please log in'); };
function needMember(c) {
  needUser(c);
  if (c.user.status !== 'approved') throw new HttpError(403, 'Your account has not been approved by an admin yet');
}
function needAdmin(c) { needUser(c); if (c.user.role !== 'admin') throw new HttpError(403, 'Admins only'); }
/* Role-based access control. Every route names who may call it:
     none    anyone, including visitors
     user    any logged-in account (even pending ones, for their own data only)
     member  approved creators and brands
     creator approved creators only
     brand   approved brands only
     admin   administrators only */
function needRole(role) { return (c) => { needMember(c); if (c.user.role !== role) throw new HttpError(403, `This is only available to ${role}s`); }; }
const AUTH = { none: () => {}, user: needUser, member: needMember, creator: needRole('creator'), brand: needRole('brand'), admin: needAdmin };

route('GET', '/api/health', 'none', () => ({ ok: true }));

route('GET', '/api/public/stats', 'none', () => {
  const s = q.statsGet.get();
  if (!s || !s.published) return { published: false };
  return { published: true, collabs: s.collabs, brands: s.brands, creators: s.creators, totalAmount: s.total_amount, asOf: s.as_of, kinds: publicKinds(s) };
});

function bucket(map) {
  const out = []; let other = 0;
  for (const [k, n] of map) { if (n >= MIN_CELL) out.push({ label: k, count: n }); else other += n; }
  if (other >= MIN_CELL) out.push({ label: 'Other', count: other });
  return out.sort((a, b) => b.count - a.count);
}
const tally = (arr, f) => { const m = new Map(); arr.forEach((x) => { const ks = [].concat(f(x)); ks.forEach((k) => { if (k) m.set(k, (m.get(k) || 0) + 1); }); }); return m; };
route('GET', '/api/public/community', 'none', () => {
  const rows = db.prepare("SELECT role, profile FROM users WHERE status='approved' AND listed=1 AND role IN('creator','brand')").all();
  const cr = rows.filter((r) => r.role === 'creator').map((r) => JSON.parse(r.profile)), br = rows.filter((r) => r.role === 'brand').map((r) => JSON.parse(r.profile));
  const size = (f) => (f < 10000 ? 'Under 10k followers' : f < 100000 ? '10k to 100k followers' : 'Over 100k followers');
  return {
    creators: cr.length >= MIN_SIDE ? { total: cr.length, niches: bucket(tally(cr, (x) => x.niche)), platforms: bucket(tally(cr, (x) => x.platform)), languages: bucket(tally(cr, (x) => x.languages || [])), sizes: bucket(tally(cr, (x) => size(x.followers || 0))) } : null,
    brands: br.length >= MIN_SIDE ? { total: br.length, industries: bucket(tally(br, (x) => x.industry)) } : null
  };
});
route('GET', '/api/public/config', 'none', () => ({ paymentsMode: payments.mode, minDealInr: Number(process.env.MIN_DEAL_INR) || 2000, creatorFeePct: Number(process.env.CREATOR_FEE_PCT ?? 8), brandFeePct: Number(process.env.BRAND_FEE_PCT ?? 5), maxRevisions: Number(process.env.MAX_REVISIONS) || 2, emailResets: mail.enabled && !!PUBLIC_URL }));

route('POST', '/api/signup', 'none', async (c) => {
  if (limited('signup:' + c.ip, 8, 3600e3)) throw new HttpError(429, 'Too many sign-up attempts. Try again later.');
  const b = c.body, role = oneOf(b.role, ['creator', 'brand'], 'account type');
  const name = str(b.name, role === 'brand' ? 'Brand name' : 'Full name', { max: 80 });
  const email = cleanEmail(b.email), phone = cleanPhone(b.phone), pw = cleanPassword(b.password);
  const profile = cleanProfile(role, b.profile);
  if (b.consent !== true) throw bad('Please confirm that you have read how your data is used');
  const k = keysFor(role, email, phone, name, profile);
  assertUnique(k);
  const { salt, hash } = await hashPassword(pw);
  const r = q.insertUser.run(role, name, email, phone || null, salt, hash, 'pending', JSON.stringify(profile), now(), k.email_key, k.phone_key, k.identity_key);
  const id = Number(r.lastInsertRowid);
  db.prepare('UPDATE users SET show_public=? WHERE id=?').run(b.showPublic === true ? 1 : 0, id);
  log(id, 'signup', id, role);
  if (mail.enabled && PUBLIC_URL) sendVerify(q.userById.get(id)).catch((e) => console.error('[mail]', e.message));
  return { user: sessionView(q.userById.get(id)), _cookie: newSession(id, false, c.req), _maxAge: null };
});

route('POST', '/api/login', 'none', async (c) => {
  if (limited('login:' + c.ip, 15, 600e3)) throw new HttpError(429, 'Too many attempts. Try again in a few minutes.');
  const email = String(c.body.email || '').trim().toLowerCase(), pw = String(c.body.password || '');
  const u = q.userByEmail.get(email) || db.prepare('SELECT * FROM users WHERE email_key=?').get(normEmail(email) || '-');
  if (limited('loginmail:' + email, 8, 600e3)) throw new HttpError(429, 'Too many attempts for this account. Try again in a few minutes.');
  const ok = u ? await checkPassword(pw, u.pw_salt, u.pw_hash) : (await hashPassword(pw), false);
  if (!ok) throw new HttpError(401, 'Email or password is not correct');
  const remember = c.body.remember === true;
  /* A fresh token on every login; any older cookie from this browser is dropped (no session fixation). */
  const old = parseCookies(c.req.headers.cookie).cc_sid; if (old) q.sessionDel.run(sha(old));
  log(u.id, 'login', u.id, remember ? 'remembered' : 'session');
  return { user: sessionView(u), _cookie: newSession(u.id, remember, c.req), _maxAge: maxAgeFor(u.id, remember) };
});

route('POST', '/api/logout', 'none', (c) => {
  const t = parseCookies(c.req.headers.cookie).cc_sid;
  if (t) q.sessionDel.run(sha(t));
  return { ok: true, _clear: true };
});

route('GET', '/api/me', 'none', (c) => ({ user: c.user ? selfView(c.user) : null }));

route('PATCH', '/api/me/profile', 'member', (c) => {
  const u = c.user, b = c.body;
  if (u.role === 'admin') throw bad('Admins have no member profile');
  const name = str(b.name, u.role === 'brand' ? 'Brand name' : 'Full name', { max: 80 });
  const phone = cleanPhone(b.phone), profile = cleanProfile(u.role, b.profile);
  const k = keysFor(u.role, u.email, phone, name, profile); assertUnique(k, u.id);
  const bio = b.bio === undefined ? (u.public_bio || '') : str(b.bio, 'Public bio', { optional: true, max: 200 });
  const showPublic = b.showPublic === undefined ? u.show_public : (b.showPublic ? 1 : 0);
  db.prepare('UPDATE users SET name=?, phone=?, profile=?, listed=?, phone_key=?, identity_key=?, public_bio=?, show_public=? WHERE id=?').run(name, phone || null, JSON.stringify(profile), b.listed === false ? 0 : 1, k.phone_key, k.identity_key, bio || null, showPublic, u.id);
  log(u.id, 'profile-update', u.id);
  return { user: selfView(q.userById.get(u.id)) };
});

route('POST', '/api/me/password', 'user', async (c) => {
  const u = c.user;
  if (!(await checkPassword(String(c.body.current || ''), u.pw_salt, u.pw_hash))) throw new HttpError(403, 'Your current password is not correct');
  if (c.body.next === c.body.current) throw bad('Choose a password different from your current one');
  const { salt, hash } = await hashPassword(cleanPassword(c.body.next));
  db.prepare('UPDATE users SET pw_salt=?, pw_hash=? WHERE id=?').run(salt, hash, u.id);
  notifyPwChanged(u);
  const keep = sha(parseCookies(c.req.headers.cookie).cc_sid);
  db.prepare('DELETE FROM sessions WHERE user_id=? AND token_hash<>?').run(u.id, keep);
  log(u.id, 'password-change', u.id);
  return { ok: true };
});

route('POST', '/api/me/resubmit', 'user', (c) => {
  const u = c.user, b = c.body;
  if (u.status !== 'rejected') throw bad('Only a rejected application can be sent again');
  const name = str(b.name, u.role === 'brand' ? 'Brand name' : 'Full name', { max: 80 });
  const phone = cleanPhone(b.phone), profile = cleanProfile(u.role, b.profile);
  const k = keysFor(u.role, u.email, phone, name, profile); assertUnique(k, u.id);
  db.prepare("UPDATE users SET name=?, phone=?, profile=?, phone_key=?, identity_key=?, status='pending', status_note=NULL, decided_at=NULL WHERE id=?").run(name, phone || null, JSON.stringify(profile), k.phone_key, k.identity_key, u.id);
  log(u.id, 'resubmitted', u.id);
  return { user: selfView(q.userById.get(u.id)) };
});

/* password-change notice and email verification */
function notifyPwChanged(u) {
  if (u && mail.enabled && !String(u.email).endsWith('.invalid')) mail.send({ to: u.email, subject: 'Your clearcollab password was changed', text: 'Hi,\n\nThe password on your clearcollab account was just changed and you were signed out everywhere else.\nIf this was not you, use "Forgot password" right away and contact us.\n\nclearcollab' }).catch((e) => console.error('[mail]', e.message));
}
async function sendVerify(u) {
  if (!u || u.email_verified_at || !mail.enabled || !PUBLIC_URL) return;
  const token = crypto.randomBytes(32).toString('base64url');
  db.prepare('UPDATE email_tokens SET used=1 WHERE user_id=?').run(u.id);
  db.prepare('INSERT INTO email_tokens(token_hash,user_id,expires_at) VALUES(?,?,?)').run(sha(token), u.id, Date.now() + 48 * 3600e3);
  await mail.send({ to: u.email, subject: 'Confirm your email for clearcollab', text: `Hi,\n\nConfirm that this is your email address (link valid for 48 hours):\n${PUBLIC_URL}/#verify-${token}\n\nIf you did not sign up, ignore this email.\n\nclearcollab` });
}
route('POST', '/api/email/verify', 'none', (c) => {
  if (limited('verify:' + c.ip, 20, 3600e3)) throw new HttpError(429, 'Too many attempts. Try again later.');
  const row = db.prepare('SELECT * FROM email_tokens WHERE token_hash=?').get(sha(String(c.body.token || '')));
  if (!row || row.used || row.expires_at < Date.now()) throw bad('This confirmation link is no longer valid. Ask for a new one in your account.');
  db.prepare('UPDATE email_tokens SET used=1 WHERE user_id=?').run(row.user_id);
  db.prepare('UPDATE users SET email_verified_at=? WHERE id=?').run(now(), row.user_id);
  log(row.user_id, 'email-verified', row.user_id);
  return { ok: true };
});
route('POST', '/api/me/email/resend', 'user', async (c) => {
  if (!(mail.enabled && PUBLIC_URL)) throw bad('Email is not set up on this site yet');
  if (c.user.email_verified_at) return { ok: true };
  if (limited('vresend:' + c.user.id, 3, 3600e3)) throw new HttpError(429, 'Please wait before asking again');
  try { await sendVerify(c.user); } catch (e) { throw new HttpError(502, 'We could not send the email. Try again later.'); }
  return { ok: true };
});

/* signed-in devices */
const curSid = (c) => { const t = parseCookies(c.req.headers.cookie).cc_sid; return t ? sha(t) : ''; };
route('GET', '/api/me/sessions', 'user', (c) => {
  const cur = curSid(c);
  return { items: db.prepare('SELECT rowid AS id, token_hash, ua, created_at AS createdAt, last_used AS lastUsed, remember, expires_at AS expiresAt FROM sessions WHERE user_id=? AND expires_at>? ORDER BY last_used DESC').all(c.user.id, Date.now()).map((r) => ({ id: r.id, device: r.ua || 'Unknown device', createdAt: r.createdAt, lastUsed: r.lastUsed, remember: !!r.remember, expiresAt: r.expiresAt, current: r.token_hash === cur })) };
});
route('DELETE', '/api/me/sessions/:id', 'user', (c) => {
  const r = db.prepare('SELECT token_hash FROM sessions WHERE rowid=? AND user_id=?').get(Number(c.params.id), c.user.id);
  if (!r) throw new HttpError(404, 'Session not found');
  db.prepare('DELETE FROM sessions WHERE token_hash=?').run(r.token_hash);
  log(c.user.id, 'session-revoked', c.user.id);
  return r.token_hash === curSid(c) ? { ok: true, _clear: true } : { ok: true };
});
route('POST', '/api/me/sessions/others', 'user', (c) => {
  const n = db.prepare('DELETE FROM sessions WHERE user_id=? AND token_hash<>?').run(c.user.id, curSid(c)).changes;
  log(c.user.id, 'sessions-revoked', c.user.id, String(n));
  return { ok: true, revoked: n };
});

/* password reset */
function makeResetToken(userId, createdBy, hours) {
  const token = crypto.randomBytes(32).toString('base64url');
  db.prepare('INSERT INTO reset_tokens(token_hash,user_id,expires_at,created_by,created_at) VALUES(?,?,?,?,?)').run(sha(token), userId, Date.now() + hours * 3600e3, createdBy || null, now());
  return token;
}
route('POST', '/api/password/forgot', 'none', async (c) => {
  if (limited('forgot:' + c.ip, 8, 3600e3)) throw new HttpError(429, 'Too many requests. Try again later.');
  const email = cleanEmail(c.body.email);
  const generic = { ok: true, emailEnabled: mail.enabled && !!PUBLIC_URL };
  const u = q.userByEmail.get(email) || db.prepare('SELECT * FROM users WHERE email_key=?').get(normEmail(email));
  if (!u || limited('forgotuser:' + u.id, 3, 3600e3)) return generic;
  if (mail.enabled && PUBLIC_URL) {
    db.prepare('UPDATE reset_tokens SET used=1 WHERE user_id=? AND used=0').run(u.id);
    const token = makeResetToken(u.id, null, 1);
    try {
      await mail.send({ to: u.email, subject: 'Reset your clearcollab password', text: `Hi,\n\nUse this link within 1 hour to choose a new password:\n${PUBLIC_URL}/#reset-${token}\n\nIf you did not ask for this, ignore this email. Your password stays the same.\n\nclearcollab` });
      log(u.id, 'reset-email-sent', u.id); return generic;
    } catch (e) { console.error('[mail]', e.message); }
  }
  db.prepare('INSERT INTO reset_requests(user_id,requested_at) VALUES(?,?)').run(u.id, now());
  log(u.id, 'reset-requested', u.id);
  return { ok: true, emailEnabled: false };
});
route('POST', '/api/password/check', 'none', (c) => {
  if (limited('resetchk:' + c.ip, 30, 3600e3)) throw new HttpError(429, 'Too many attempts. Try again later.');
  const row = db.prepare('SELECT used, expires_at FROM reset_tokens WHERE token_hash=?').get(sha(String(c.body.token || '')));
  return { valid: !!row && !row.used && row.expires_at > Date.now() };
});
route('POST', '/api/password/reset', 'none', async (c) => {
  if (limited('reset:' + c.ip, 12, 3600e3)) throw new HttpError(429, 'Too many attempts. Try again later.');
  const row = db.prepare('SELECT * FROM reset_tokens WHERE token_hash=?').get(sha(String(c.body.token || '')));
  if (!row || row.used || row.expires_at < Date.now()) throw bad('This reset link is no longer valid. Ask for a new one.');
  const { salt, hash } = await hashPassword(cleanPassword(c.body.password));
  db.prepare('UPDATE users SET pw_salt=?, pw_hash=? WHERE id=?').run(salt, hash, row.user_id);
  db.prepare('UPDATE reset_tokens SET used=1 WHERE user_id=?').run(row.user_id);
  db.prepare('DELETE FROM sessions WHERE user_id=?').run(row.user_id);
  db.prepare('UPDATE users SET email_verified_at=COALESCE(email_verified_at, ?) WHERE id=? AND ?').run(now(), row.user_id, row.created_by ? 0 : 1);
  notifyPwChanged(db.prepare('SELECT * FROM users WHERE id=?').get(row.user_id));
  db.prepare('UPDATE reset_requests SET handled_at=? WHERE user_id=? AND handled_at IS NULL').run(now(), row.user_id);
  log(row.user_id, 'password-reset', row.user_id);
  return { ok: true };
});
route('GET', '/api/admin/resets', 'admin', () => ({ items: db.prepare("SELECT r.id, r.requested_at AS requestedAt, u.name, u.email, u.phone, u.role FROM reset_requests r JOIN users u ON u.id=r.user_id WHERE r.handled_at IS NULL ORDER BY r.id DESC LIMIT 100").all() }));
route('POST', '/api/admin/resets/:id/link', 'admin', (c) => {
  const r = db.prepare('SELECT * FROM reset_requests WHERE id=? AND handled_at IS NULL').get(Number(c.params.id));
  if (!r) throw new HttpError(404, 'Request not found');
  const token = makeResetToken(r.user_id, c.user.id, 24);
  db.prepare('UPDATE reset_requests SET handled_at=? WHERE id=?').run(now(), r.id);
  log(c.user.id, 'reset-link-created', r.user_id);
  return { path: '/#reset-' + token, hours: 24 };
});

route('GET', '/api/me/export', 'user', (c) => {
  const u = c.user;
  return { _download: 'clearcollab-my-data.json', exportedAt: now(), account: { ...selfView(u), decidedAt: u.decided_at }, note: 'This is everything clearcollab stores about you, except your password (stored only as a one-way hash).' };
});

route('DELETE', '/api/me', 'user', async (c) => {
  const u = c.user;
  if (u.role === 'admin') throw bad('The admin account cannot be deleted here');
  if (!(await checkPassword(String(c.body.password || ''), u.pw_salt, u.pw_hash))) throw new HttpError(403, 'Your password is not correct');
  if (dealHooks.active(u.id)) throw bad('You have a collaboration in progress. Finish it, or ask the admin to resolve it, before deleting your account.');
  if (dealHooks.any(u.id)) {
    db.prepare("UPDATE users SET name='Deleted member', email='deleted-'||id||'@deleted.invalid', phone=NULL, email_key=NULL, phone_key=NULL, identity_key=NULL, profile='{}', payout_ref=NULL, listed=0, show_public=0, public_bio=NULL, logo=NULL, logo_type=NULL, status='suspended', status_note='Account deleted by the member', pw_salt='x', pw_hash='x' WHERE id=?").run(u.id);
    db.prepare('DELETE FROM sessions WHERE user_id=?').run(u.id);
  } else db.prepare('DELETE FROM users WHERE id=?').run(u.id);
  log(null, 'account-deleted', u.id);
  return { ok: true, _clear: true };
});

function directoryFor(c, want) {
  const rows = db.prepare("SELECT * FROM users WHERE role=? AND status='approved' AND listed=1 ORDER BY name COLLATE NOCASE LIMIT 300").all(want).map(directoryView);
  const s = String(c.url.searchParams.get('q') || '').toLowerCase().slice(0, 60);
  const niche = c.url.searchParams.get('niche') || '', city = String(c.url.searchParams.get('city') || '').toLowerCase().slice(0, 60);
  const out = rows.filter((r) => (!s || (r.name + ' ' + (r.handle || '')).toLowerCase().includes(s)) && (!niche || r.niche === niche || r.industry === niche) && (!city || (r.city || '').toLowerCase().includes(city)));
  return { kind: want, items: out };
}
/* creators may only browse brands, brands may only browse creators */
route('GET', '/api/directory/brands', 'creator', (c) => directoryFor(c, 'brand'));
route('GET', '/api/directory/creators', 'brand', (c) => directoryFor(c, 'creator'));
route('GET', '/api/directory', 'member', (c) => {
  if (c.user.role === 'admin') throw bad('Use the admin members list');
  return directoryFor(c, c.user.role === 'creator' ? 'brand' : 'creator');
});

/* ---------- Public community: names, logos, categories and public bios of members who chose to be shown ---------- */
const pubLimit = (c) => { if (limited('pub:' + c.ip, 240, 60e3)) throw new HttpError(429, 'Too many requests. Please slow down.'); };
route('GET', '/api/public/members', 'none', (c) => {
  pubLimit(c);
  const kind = c.url.searchParams.get('kind') || '', cat = c.url.searchParams.get('category') || '', s = String(c.url.searchParams.get('q') || '').toLowerCase().slice(0, 60);
  const all = db.prepare(`SELECT ${PUBLIC_COLS} FROM users WHERE ${PUBLIC_WHERE} ORDER BY name COLLATE NOCASE LIMIT 500`).all().map(publicView);
  const count = (k) => [...tally(all.filter((x) => x.kind === k), (x) => x.category)].map(([label, n]) => ({ label, count: n })).sort((a, b) => b.count - a.count);
  const items = all.filter((x) => (!kind || x.kind === kind) && (!cat || x.category === cat) && (!s || x.name.toLowerCase().includes(s))).slice(0, 200);
  return { items, totals: { creators: all.filter((x) => x.kind === 'creator').length, brands: all.filter((x) => x.kind === 'brand').length }, categories: { creator: count('creator'), brand: count('brand') } };
});
route('GET', '/api/public/members/:id', 'none', (c) => {
  pubLimit(c);
  const u = db.prepare(`SELECT ${PUBLIC_COLS} FROM users WHERE id=? AND ${PUBLIC_WHERE}`).get(Number(c.params.id));
  if (!u) throw new HttpError(404, 'This profile is not public');
  return { member: publicView(u) };
});
const IMG_TYPES = [['image/png', [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]], ['image/jpeg', [0xff, 0xd8, 0xff]]];
function sniffImage(buf) {
  for (const [t, sig] of IMG_TYPES) if (sig.every((b, i) => buf[i] === b)) return t;
  if (buf.length > 12 && buf.slice(0, 4).toString('latin1') === 'RIFF' && buf.slice(8, 12).toString('latin1') === 'WEBP') return 'image/webp';
  return null; /* SVG and everything else is refused on purpose: SVG can carry scripts */
}
route('GET', '/api/public/logo/:id', 'none', (c) => {
  pubLimit(c);
  const u = db.prepare('SELECT id, status, show_public, listed, logo, logo_type FROM users WHERE id=?').get(Number(c.params.id));
  const me = c.user;
  const allowed = u && u.logo_type && (me && (me.id === u.id || me.role === 'admin') || (u.status === 'approved' && (u.show_public || (me && me.status === 'approved' && u.listed))));
  if (!allowed) throw new HttpError(404, 'No logo');
  send(c.res, 200, Buffer.from(u.logo), { 'Content-Type': u.logo_type, 'Cache-Control': 'private, max-age=60', 'Content-Security-Policy': "default-src 'none'; sandbox", 'Cross-Origin-Resource-Policy': 'cross-origin' });
  return { _handled: true };
});
route('POST', '/api/me/logo', 'member', (c) => {
  if (c.user.role === 'admin') throw bad('Admins have no member profile');
  const raw = String(c.body.data || '').replace(/^data:[^,]*,/, '');
  if (!raw || raw.length > 420000) throw bad('Choose an image under 300 KB');
  const buf = Buffer.from(raw, 'base64');
  if (!buf.length || buf.length > 300 * 1024) throw bad('Choose an image under 300 KB');
  const type = sniffImage(buf);
  if (!type) throw bad('Use a PNG, JPEG or WebP image');
  db.prepare('UPDATE users SET logo=?, logo_type=? WHERE id=?').run(buf, type, c.user.id);
  log(c.user.id, 'logo-update', c.user.id);
  return { user: selfView(q.userById.get(c.user.id)) };
});
route('DELETE', '/api/me/logo', 'member', (c) => {
  db.prepare('UPDATE users SET logo=NULL, logo_type=NULL WHERE id=?').run(c.user.id);
  log(c.user.id, 'logo-remove', c.user.id);
  return { user: selfView(q.userById.get(c.user.id)) };
});

/* admin */
route('GET', '/api/admin/summary', 'admin', () => {
  const rows = db.prepare("SELECT status, role, COUNT(*) n FROM users WHERE role<>'admin' GROUP BY status, role").all();
  const out = { pending: 0, approved: 0, rejected: 0, suspended: 0, creators: 0, brands: 0 };
  rows.forEach((r) => { out[r.status] += r.n; if (r.status === 'approved') out[r.role === 'creator' ? 'creators' : 'brands'] += r.n; });
  return out;
});
route('GET', '/api/admin/users', 'admin', (c) => {
  const st = c.url.searchParams.get('status') || '', role = c.url.searchParams.get('role') || '', s = String(c.url.searchParams.get('q') || '').toLowerCase().slice(0, 80);
  let rows = db.prepare("SELECT * FROM users WHERE role<>'admin' ORDER BY (status='pending') DESC, created_at DESC LIMIT 500").all();
  rows = rows.filter((u) => (!st || u.status === st) && (!role || u.role === role) && (!s || (u.name + ' ' + u.email).toLowerCase().includes(s)));
  return { items: rows.map(adminView) };
});
route('POST', '/api/admin/users/:id/status', 'admin', (c) => {
  const id = Number(c.params.id), u = q.userById.get(id);
  if (!u || u.role === 'admin') throw new HttpError(404, 'Member not found');
  const status = oneOf(c.body.status, ['pending', 'approved', 'rejected', 'suspended'], 'status');
  const note = str(c.body.note, 'Note', { optional: true, max: 300 });
  if ((status === 'rejected' || status === 'suspended') && !note) throw bad('Add a short reason. The member will see it.');
  db.prepare('UPDATE users SET status=?, status_note=?, decided_at=?, decided_by=? WHERE id=?').run(status, note || null, now(), c.user.id, id);
  log(c.user.id, 'status:' + status, id, note);
  return { user: adminView(q.userById.get(id)) };
});
route('GET', '/api/admin/stats', 'admin', () => ({ stats: statsAdminView(q.statsGet.get()) }));
route('POST', '/api/admin/stats', 'admin', (c) => {
  const format = oneOf(c.body.format, ['csv', 'json'], 'file type');
  const sum = summarise(recordsFrom(format, c.body.content));
  const name = str(c.body.fileName, 'File name', { optional: true, max: 120 });
  db.prepare('INSERT INTO stats(id,collabs,brands,creators,total_amount,as_of,source_name,rows_skipped,uploaded_by,uploaded_at,published,kinds_json) VALUES(1,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET collabs=excluded.collabs,brands=excluded.brands,creators=excluded.creators,total_amount=excluded.total_amount,as_of=excluded.as_of,source_name=excluded.source_name,rows_skipped=excluded.rows_skipped,uploaded_by=excluded.uploaded_by,uploaded_at=excluded.uploaded_at,published=excluded.published,kinds_json=excluded.kinds_json')
    .run(sum.collabs, sum.brands, sum.creators, sum.totalAmount, sum.asOf, name || null, sum.skipped, c.user.id, now(), c.body.publish === false ? 0 : 1, JSON.stringify(sum.kinds));
  log(c.user.id, 'stats-upload', null, `${sum.collabs} collabs, ${sum.skipped} rows skipped`);
  return { stats: statsAdminView(q.statsGet.get()) };
});
route('POST', '/api/admin/stats/visibility', 'admin', (c) => {
  if (!q.statsGet.get()) throw bad('Upload collaboration data first');
  db.prepare('UPDATE stats SET published=? WHERE id=1').run(c.body.published ? 1 : 0);
  log(c.user.id, c.body.published ? 'stats-show' : 'stats-hide');
  return { stats: statsAdminView(q.statsGet.get()) };
});
route('DELETE', '/api/admin/stats', 'admin', (c) => { db.exec('DELETE FROM stats'); log(c.user.id, 'stats-remove'); return { stats: null }; });
route('GET', '/api/admin/audit', 'admin', () => ({ items: db.prepare('SELECT a.at, a.action, a.target_id AS targetId, a.detail, u.name AS actor FROM audit a LEFT JOIN users u ON u.id=a.actor_id ORDER BY a.id DESC LIMIT 100').all() }));

/* ---------- Admin bootstrap ---------- */
async function ensureAdmin() {
  if (db.prepare("SELECT 1 FROM users WHERE role='admin'").get()) return;
  const email = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase();
  if (!email) { console.log('\n[clearcollab] No admin account exists yet. Set ADMIN_EMAIL (and ADMIN_PASSWORD) and restart to create one.\n'); return; }
  let pw = process.env.ADMIN_PASSWORD, generated = false;
  if (!pw) { pw = crypto.randomBytes(12).toString('base64url'); generated = true; }
  if (pw.length < 8) { console.log('[clearcollab] ADMIN_PASSWORD must be at least 8 characters.'); return; }
  const { salt, hash } = await hashPassword(pw);
  q.insertUser.run('admin', 'Admin', email, null, salt, hash, 'approved', '{}', now(), normEmail(email), null, null);
  console.log(`\n[clearcollab] Admin account created for ${email}.` + (generated ? `\n[clearcollab] One-time password: ${pw}\n[clearcollab] Log in and change it under Account.\n` : '\n'));
}

/* ---------- HTTP ---------- */
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8', '.webmanifest': 'application/manifest+json' };
const rz = payments.mode === 'razorpay';
const securityHeaders = () => ({
  'Content-Security-Policy': `default-src 'self'; script-src 'self'${rz ? ' https://checkout.razorpay.com' : ''}; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:${rz ? ' https://*.razorpay.com' : ''}; media-src 'self'; connect-src 'self'${rz ? ' https://lumberjack.razorpay.com https://api.razorpay.com' : ''}; frame-src ${rz ? 'https://api.razorpay.com https://checkout.razorpay.com' : "'none'"}; frame-ancestors 'none'; base-uri 'none'; form-action 'self'`,
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY', 'Permissions-Policy': 'camera=(), microphone=(), geolocation=()'
});
function send(res, status, body, headers = {}) {
  const data = typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  res.writeHead(status, { ...securityHeaders(), 'Content-Length': Buffer.byteLength(data), ...headers });
  res.end(data);
}
function readRaw(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = []; let n = 0;
    req.on('data', (d) => { n += d.length; if (n > limit) { reject(new HttpError(413, 'Request too large')); req.destroy(); } else chunks.push(d); });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []; let n = 0;
    req.on('data', (d) => { n += d.length; if (n > MAX_BODY) { reject(new HttpError(413, 'That file is too large (max 3 MB)')); req.destroy(); } else chunks.push(d); });
    req.on('end', () => {
      if (!n) return resolve({});
      try { const v = JSON.parse(Buffer.concat(chunks).toString('utf8')); resolve(v && typeof v === 'object' ? v : {}); } catch { reject(bad('Invalid request')); }
    });
    req.on('error', reject);
  });
}
async function handleApi(req, res, url) {
  const r = routes.find((x) => x.method === req.method && x.re.test(url.pathname));
  if (!r) return send(res, 404, { error: 'Not found' }, { 'Content-Type': 'application/json' });
  const J = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
  try {
    if (req.method !== 'GET') {
      const origin = req.headers.origin;
      if (origin) { let h; try { h = new URL(origin).host; } catch { h = ''; } if (h !== req.headers.host) throw new HttpError(403, 'Blocked cross-site request'); }
      if (!r.opts.raw && !r.opts.rawText && !String(req.headers['content-type'] || '').startsWith('application/json') && Number(req.headers['content-length'] || 0) > 0) throw new HttpError(415, 'Send JSON');
    }
    const ctx = { req, res, url, ip: clientIp(req), params: r.re.exec(url.pathname).groups || {}, user: sessionUser(req), body: {} };
    if (req.method !== 'GET' && !r.opts.raw) {
      if (r.opts.rawText) { ctx.rawBody = await readRaw(req, 1024 * 1024); try { ctx.body = JSON.parse(ctx.rawBody.toString('utf8')); } catch (e) { ctx.body = {}; } }
      else ctx.body = await readBody(req);
    }
    AUTH[r.auth](ctx);
    const out = await r.fn(ctx);
    if (out && out._handled) return;
    const headers = { ...J };
    if (out && out._cookie) { headers['Set-Cookie'] = cookieHeader(req, out._cookie, out._maxAge ?? null); delete out._cookie; delete out._maxAge; }
    if (out && out._clear) { headers['Set-Cookie'] = cookieHeader(req, '', 0); delete out._clear; }
    if (out && out._download) { headers['Content-Disposition'] = `attachment; filename="${out._download}"`; delete out._download; }
    send(res, 200, out, headers);
  } catch (e) {
    if (e instanceof HttpError) return send(res, e.status, { error: e.message }, J);
    console.error('[error]', req.method, url.pathname, e.message);
    reportError(req.method + ' ' + url.pathname, e);
    send(res, 500, { error: 'Something went wrong on our side' }, J);
  }
}
/* Absolute origin for canonical links, Open Graph and the sitemap. PUBLIC_URL wins; otherwise the
   request's own host is used so the site is correct on any domain without extra configuration. */
function originFor(req) {
  if (PUBLIC_URL) return PUBLIC_URL;
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  const proto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  if (!/^[a-z0-9.\-:\[\]]+$/i.test(host)) return '';
  return `${proto === 'https' ? 'https' : 'http'}://${host}`;
}
/* Search engines are welcome everywhere except the JSON API. */
function robotsTxt(origin) {
  const lines = ['User-agent: *', 'Allow: /', 'Disallow: /api/', ''];
  if (origin) lines.push('Sitemap: ' + origin + '/sitemap.xml', '');
  return lines.join('\n');
}
function sitemapXml(origin) {
  const today = new Date().toISOString().slice(0, 10);
  const urls = ['/'];
  return '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    urls.map((u) => `  <url><loc>${origin}${u}</loc><lastmod>${today}</lastmod><changefreq>weekly</changefreq><priority>1.0</priority></url>`).join('\n') +
    '\n</urlset>\n';
}
function serveStatic(req, res, url) {
  let p = decodeURIComponent(url.pathname);
  if (p === '/') p = '/index.html';
  const origin = originFor(req);
  if (p === '/robots.txt') return send(res, 200, robotsTxt(origin), { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'public, max-age=3600' });
  if (p === '/sitemap.xml') return send(res, 200, sitemapXml(origin), { 'Content-Type': 'application/xml; charset=utf-8', 'Cache-Control': 'public, max-age=3600' });
  /* Browsers and some crawlers still ask for /favicon.ico even when a PNG icon is declared. */
  if (p === '/favicon.ico') p = '/icon-192.png';
  const file = path.normalize(path.join(PUBLIC_DIR, p));
  if (!file.startsWith(PUBLIC_DIR + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) return send(res, 404, 'Not found', { 'Content-Type': 'text/plain' });
  const ext = path.extname(file);
  let body = fs.readFileSync(file);
  if (ext === '.html') {
    let html = body.toString('utf8').replace(/%ORIGIN%/g, origin);
    /* Set GOOGLE_SITE_VERIFICATION to the token Search Console gives you and the meta tag appears. */
    const token = String(process.env.GOOGLE_SITE_VERIFICATION || '').trim();
    const tag = /^[A-Za-z0-9_-]{10,120}$/.test(token) ? `<meta name="google-site-verification" content="${token}">` : '';
    body = Buffer.from(html.replace('<!--search-console-->', tag));
  }
  send(res, 200, body, { 'Content-Type': TYPES[ext] || 'application/octet-stream', 'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300' });
}
const extCtx = { db, route, HttpError, bad, str, oneOf, log, now, limited, DATA_DIR, securityHeaders, dealHooks, selfView, parse, reportError };
require('./deals').register(extCtx);
require('./extras').register(extCtx);
const server = http.createServer((req, res) => {
  let url; try { url = new URL(req.url, 'http://x'); } catch { return send(res, 400, 'Bad request'); }
  if (url.pathname.startsWith('/api/')) return handleApi(req, res, url);
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');
  try { serveStatic(req, res, url); } catch { send(res, 400, 'Bad request'); }
});
backfillKeys();
const HOST = process.env.HOST || '';
ensureAdmin().then(() => {
  const ready = () => console.log(`[clearcollab] running on http://${HOST || 'localhost'}:${PORT}`);
  if (HOST) server.listen(PORT, HOST, ready); else server.listen(PORT, ready);
});
