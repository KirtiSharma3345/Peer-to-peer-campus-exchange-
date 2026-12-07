#!/usr/bin/env node
/* ============================================================
   Campus Exchange - the whole back-end in ONE file.
   Node.js 22.13+ and its built-in SQLite. Nothing to npm install.
   Run:  node server.js     then open http://localhost:3000
   It also serves index.html, style.css and script.js from this folder.
   Each "MODULE" block below is one piece of the server, in plain order.
   ============================================================ */
'use strict';
const __path = require('node:path');
const __defs = {}, __cache = {};
function __load(key) {
  if (__cache[key]) return __cache[key].exports;
  const m = __cache[key] = { exports: {} };
  __defs[key](m, m.exports, __makeRequire(key, m));
  return m.exports;
}
function __makeRequire(from, m) {
  const dir = __path.posix.dirname(from);
  const r = id => (id.startsWith('.') ? __load(__path.posix.join(dir, id)) : require(id));
  r.main = require.main === module ? __cache['index'] : undefined;
  return r;
}

/* ======================== MODULE: Settings (from environment variables / .env) ======================== */
__defs['config'] = function (module, exports, require) {
'use strict';
const path = require('node:path');

const ROOT = __dirname; // server.js, index.html, style.css and script.js all live in this folder

/** Reads settings from environment variables (and the optional .env file). `overrides` is used by the tests. */
function loadConfig(overrides = {}) {
  try { process.loadEnvFile(path.join(ROOT, '.env')); } catch { /* no .env file - defaults are fine */ }
  const e = process.env;
  const bool = (v, d) => (v === undefined || v === '' ? d : /^(1|true|yes|on)$/i.test(v));
  const num = (v, d) => (v === undefined || v === '' || !Number.isFinite(+v) ? d : +v);

  const production = e.NODE_ENV === 'production';
  const smtp = { host: e.SMTP_HOST || '', port: num(e.SMTP_PORT, 587), user: e.SMTP_USER || '', pass: e.SMTP_PASS || '', from: e.SMTP_FROM || '' };

  return {
    root: ROOT,
    production,
    port: num(e.PORT, 3000),
    host: e.HOST || '127.0.0.1',
    dbFile: e.DB_FILE === ':memory:' ? ':memory:' : path.resolve(ROOT, e.DB_FILE || 'data/campus.db'),
    publicDir: path.resolve(ROOT, e.PUBLIC_DIR || '.'),
    appSecret: e.APP_SECRET || '',
    sessionDays: num(e.SESSION_DAYS, 14),
    cookieSecure: bool(e.COOKIE_SECURE, production),
    corsOrigins: (e.CORS_ORIGINS || '').split(',').map(x => x.trim()).filter(Boolean),
    trustProxy: bool(e.TRUST_PROXY, false),
    requireCollegeEmail: bool(e.REQUIRE_COLLEGE_EMAIL, false),
    seedDemo: bool(e.SEED_DEMO_DATA, true),
    demoAutoReply: bool(e.DEMO_AUTOREPLY, true),
    demoReplyDelayMs: num(e.DEMO_REPLY_DELAY_MS, 1200),
    showOtp: bool(e.DEV_SHOW_OTP, !production && !smtp.host),
    logRequests: bool(e.LOG_REQUESTS, !production),
    otp: { ttlMs: 5 * 60e3, maxTries: 5, resendWaitMs: 30e3 },
    smtp,
    razorpay: { keyId: e.RAZORPAY_KEY_ID || '', keySecret: e.RAZORPAY_KEY_SECRET || '', apiBase: e.RAZORPAY_API_BASE || 'https://api.razorpay.com/v1' },
    ...overrides,
  };
}

module.exports = { loadConfig };
};

/* ======================== MODULE: Database (SQLite schema + helpers) ======================== */
__defs['db'] = function (module, exports, require) {
'use strict';
/* SQLite database (Node's built-in node:sqlite module - nothing to install). */
const fs = require('node:fs');
const path = require('node:path');

let DatabaseSync;
try { ({ DatabaseSync } = require('node:sqlite')); } catch {
  console.error(`\n✖ This project needs Node.js 22.13 or newer (it uses the built-in SQLite module).\n  You are running ${process.version}. Download the LTS version from https://nodejs.org\n`);
  process.exit(1);
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT NOT NULL,
  email       TEXT NOT NULL UNIQUE COLLATE NOCASE,
  pass_hash   TEXT NOT NULL,
  hostel      TEXT NOT NULL DEFAULT '',
  branch      TEXT NOT NULL DEFAULT '',
  sem         INTEGER NOT NULL DEFAULT 0,
  is_demo     INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash  TEXT PRIMARY KEY,
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS password_resets (
  user_id           INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  code_hash         TEXT NOT NULL,
  expires_at        INTEGER NOT NULL,
  tries             INTEGER NOT NULL DEFAULT 0,
  reset_token_hash  TEXT,
  sent_at           INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS books (
  id         TEXT PRIMARY KEY,
  title      TEXT NOT NULL,
  author     TEXT NOT NULL,
  publisher  TEXT NOT NULL DEFAULT '',
  subject    TEXT NOT NULL DEFAULT 'General',
  sem        INTEGER NOT NULL,
  branches   TEXT NOT NULL,                       -- JSON array, e.g. ["CSE","AI"] or ["ALL"]
  custom     INTEGER NOT NULL DEFAULT 0,          -- 1 = added by a student
  added_by   INTEGER REFERENCES users(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS listings (
  id           TEXT PRIMARY KEY,
  title        TEXT NOT NULL,
  category     TEXT NOT NULL,
  type         TEXT NOT NULL,                     -- SELL | RENT | SWAP | FREE
  price        INTEGER NOT NULL DEFAULT 0,
  description  TEXT NOT NULL DEFAULT '',
  location     TEXT NOT NULL,
  seller_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status       TEXT NOT NULL DEFAULT 'AVAILABLE', -- AVAILABLE | SOLD
  book_id      TEXT REFERENCES books(id) ON DELETE SET NULL,
  branch       TEXT NOT NULL DEFAULT '',
  sem          INTEGER NOT NULL DEFAULT 0,
  rent_unit    TEXT,
  deposit      INTEGER NOT NULL DEFAULT 0,
  is_demo      INTEGER NOT NULL DEFAULT 0,
  created_at   INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_listings_created ON listings(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_listings_seller  ON listings(seller_id);
CREATE INDEX IF NOT EXISTS idx_listings_book    ON listings(book_id);

CREATE TABLE IF NOT EXISTS chats (
  id          TEXT PRIMARY KEY,
  listing_id  TEXT REFERENCES listings(id) ON DELETE SET NULL,
  title       TEXT NOT NULL,
  buyer_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  seller_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at  INTEGER NOT NULL,
  UNIQUE (listing_id, buyer_id)
);
CREATE TABLE IF NOT EXISTS messages (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  chat_id     TEXT NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  sender_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  text        TEXT NOT NULL,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_messages_chat ON messages(chat_id, id);

CREATE TABLE IF NOT EXISTS orders (
  id          TEXT PRIMARY KEY,
  ref         TEXT NOT NULL,
  listing_id  TEXT REFERENCES listings(id) ON DELETE SET NULL,
  title       TEXT NOT NULL,                      -- snapshot, so the order survives if the listing is deleted
  type        TEXT NOT NULL,
  price       INTEGER NOT NULL,
  qty         INTEGER NOT NULL DEFAULT 1,
  unit        TEXT,
  deposit     INTEGER NOT NULL DEFAULT 0,
  amount      INTEGER NOT NULL,
  method      TEXT NOT NULL,                      -- label only, e.g. "UPI · name@okaxis" (never card numbers)
  status      TEXT NOT NULL,                      -- PAID | PAY_ON_MEETUP
  buyer_id    INTEGER NOT NULL REFERENCES users(id),
  seller_id   INTEGER NOT NULL REFERENCES users(id),
  location    TEXT NOT NULL,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_orders_buyer  ON orders(buyer_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_orders_seller ON orders(seller_id, created_at DESC);

CREATE TABLE IF NOT EXISTS payments (               -- Razorpay orders created by this server
  id          TEXT PRIMARY KEY,                   -- Razorpay order id
  listing_id  TEXT NOT NULL,
  user_id     INTEGER NOT NULL REFERENCES users(id),
  qty         INTEGER NOT NULL,
  amount      INTEGER NOT NULL,                   -- rupees
  used        INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS reviews (
  id          TEXT PRIMARY KEY,
  order_id    TEXT REFERENCES orders(id) ON DELETE SET NULL,
  listing_id  TEXT,
  title       TEXT NOT NULL,
  seller_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  buyer_id    INTEGER REFERENCES users(id) ON DELETE SET NULL,
  buyer_name  TEXT NOT NULL,
  rating      INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  text        TEXT NOT NULL DEFAULT '',
  is_demo     INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_review_order ON reviews(order_id) WHERE order_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_reviews_seller ON reviews(seller_id);
`;

function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const raw = new DatabaseSync(file);
  raw.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
  raw.exec(SCHEMA);

  const cache = new Map();
  const stmt = sql => { let s = cache.get(sql); if (!s) { s = raw.prepare(sql); cache.set(sql, s); } return s; };
  const bind = p => p.map(v => (v === undefined ? null : typeof v === 'boolean' ? +v : v));

  return {
    raw,
    get: (sql, ...p) => stmt(sql).get(...bind(p)),
    all: (sql, ...p) => stmt(sql).all(...bind(p)),
    run: (sql, ...p) => stmt(sql).run(...bind(p)),
    exec: sql => raw.exec(sql),
    /** Runs fn() atomically. fn must be synchronous so no other request can interleave. */
    tx(fn) {
      raw.exec('BEGIN IMMEDIATE');
      try { const out = fn(); raw.exec('COMMIT'); return out; }
      catch (err) { try { raw.exec('ROLLBACK'); } catch { /* already rolled back */ } throw err; }
    },
    close: () => raw.close(),
  };
}

module.exports = { openDb };
};

/* ======================== MODULE: Seed data (catalog + demo listings) ======================== */
__defs['seed'] = function (module, exports, require) {
'use strict';
/* Fills an empty database with the textbook catalog and (optionally) demo listings, so the site is never empty. */
const fs = require('node:fs');
const vm = require('node:vm');
const { newId } = require('./lib/security');

/** The book catalog lives in script.js (between the CATALOG-START and CATALOG-END markers), shared with the browser. We read it here instead of copying it. */
function loadCatalogFile(file) {
  if (!fs.existsSync(file)) throw new Error(`Catalog file not found: ${file}\nKeep script.js next to server.js.`);
  const all = fs.readFileSync(file, 'utf8');
  const i = all.indexOf('/*CATALOG-START*/'), j = all.indexOf('/*CATALOG-END*/');
  if (i < 0 || j < i) throw new Error('script.js is missing its CATALOG-START / CATALOG-END markers.');
  const src = all.slice(i, j);
  const out = vm.runInNewContext(`${src}\n;({ BRANCHES, BOOKS_SEED, BOOKS_VERSION })`, Object.create(null), { filename: file, timeout: 2000 });
  return JSON.parse(JSON.stringify(out));
}

/** Loads / refreshes the built-in textbooks whenever BOOKS_VERSION in books-db.js changes. Student-added books are kept. */
function seedCatalog(db, catalog) {
  const version = String(catalog.BOOKS_VERSION);
  const cur = db.get("SELECT value FROM meta WHERE key = 'books_version'");
  if (cur && cur.value === version) return;
  db.tx(() => {
    for (const b of catalog.BOOKS_SEED) {
      db.run(`INSERT INTO books (id, title, author, publisher, subject, sem, branches, custom) VALUES (?,?,?,?,?,?,?,0)
              ON CONFLICT(id) DO UPDATE SET title = excluded.title, author = excluded.author, publisher = excluded.publisher,
              subject = excluded.subject, sem = excluded.sem, branches = excluded.branches WHERE books.custom = 0`,
        b.id, b.title, b.author, b.publisher || '', b.subject || 'General', b.sem, JSON.stringify(b.branches));
    }
    const keep = new Set(catalog.BOOKS_SEED.map(b => b.id));
    for (const { id } of db.all('SELECT id FROM books WHERE custom = 0')) {
      if (!keep.has(id) && !db.get('SELECT 1 FROM listings WHERE book_id = ?', id)) db.run('DELETE FROM books WHERE id = ?', id);
    }
    db.run("INSERT INTO meta (key, value) VALUES ('books_version', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", version);
  });
}

const SELLERS = ['Aman Verma', 'Neha Singh', 'Rohit Das', 'Priya Nair', 'Karan Mehta', 'Sneha Roy', 'Vikas Jha', 'Isha Gupta'];
const demoEmail = name => name.toLowerCase().replace(/\W/g, '') + '@demo.campus';

function seedDemo(db, catalog) {
  if (db.get("SELECT 1 FROM meta WHERE key = 'demo_seeded'")) return;
  const book = title => catalog.BOOKS_SEED.find(b => b.title === title);
  const now = Date.now(), ago = () => Math.floor(now - Math.random() * 6e8);

  db.tx(() => {
    const uid = {};
    for (const name of SELLERS) {
      // pass_hash "!" can never match a real hash, so nobody can log in as a demo seller
      uid[name] = db.run('INSERT INTO users (name, email, pass_hash, is_demo, created_at) VALUES (?,?,?,1,?)', name, demoEmail(name), '!', now).lastInsertRowid;
    }
    const add = (title, category, type, price, desc, location, seller, x = {}) => db.run(
      `INSERT INTO listings (id, title, category, type, price, description, location, seller_id, status, book_id, branch, sem, rent_unit, deposit, is_demo, created_at)
       VALUES (?,?,?,?,?,?,?,?, 'AVAILABLE', ?,?,?,?,?,1,?)`,
      newId('l'), title, category, type, price, desc, location, uid[seller], x.bookId || null, x.branch || '', x.sem || 0, x.rentUnit || null, x.deposit || 0, ago());

    add('Engineering Mathematics – B.S. Grewal', 'Books', 'SELL', 350, 'Latest edition, no markings. Very good condition.', 'Library Gate', 'Aman Verma', { bookId: book('Higher Engineering Mathematics').id });
    add('Casio fx-991EX Calculator', 'Electronics', 'RENT', 20, 'Rent for exam days. Refundable deposit.', 'Hostel Block B', 'Neha Singh', { rentUnit: 'day', deposit: 200 });
    add('Hostel Study Table', 'Furniture', 'SELL', 1200, 'Sturdy wooden table, 2 drawers. Pickup only.', 'Hostel Block A', 'Rohit Das');
    add('Hero Sprint Cycle', 'Cycles', 'SELL', 2800, '21-gear cycle, recently serviced. Lock included.', 'Main Gate', 'Priya Nair');
    add('Arduino Uno Starter Kit', 'Lab Gear', 'RENT', 60, 'Board + sensors + jumper wires.', 'ECE Department', 'Karan Mehta', { rentUnit: 'week', deposit: 300 });
    add('Data Structures Handwritten Notes', 'Notes', 'FREE', 0, 'Complete semester notes, scanned + hard copy.', 'CSE Block', 'Sneha Roy', { branch: 'CSE', sem: 3 });
    add('Physics Lab Coat (M)', 'Lab Gear', 'SWAP', 0, 'Swap for a size L coat or a drawing board.', 'Hostel Block C', 'Vikas Jha');
    add('Boat Bluetooth Headphones', 'Electronics', 'SELL', 900, 'Works perfectly, 6 months old, box available.', 'Canteen', 'Isha Gupta');

    const addBook = (title, type, price, location, seller, desc, x = {}) => {
      const b = book(title); if (b) add(b.title, 'Books', type, price, desc, location, seller, { bookId: b.id, ...x });
    };
    addBook('Concepts of Physics', 'SELL', 300, 'Hostel Block A', 'Aman Verma', 'Both volumes, good condition.');
    addBook('Engineering Chemistry', 'FREE', 0, 'Hostel Block C', 'Vikas Jha', 'Giving away – just collect it from the hostel.');
    addBook('Data Structures Using C', 'SELL', 280, 'CSE Block', 'Sneha Roy', 'Clean copy, a few pencil notes.');
    addBook('Discrete Mathematics and Its Applications', 'SELL', 450, 'Library Gate', 'Aman Verma', 'Indian edition, no torn pages.');
    addBook('Database System Concepts', 'SELL', 600, 'CSE Block', 'Karan Mehta', 'Semester 4 DBMS book, like new.');
    addBook('Operating System Concepts', 'RENT', 40, 'Hostel Block B', 'Isha Gupta', 'Rent for the exam month.', { rentUnit: 'week', deposit: 200 });
    addBook('Introduction to Algorithms', 'SELL', 700, 'Library Gate', 'Vikas Jha', 'Hardbound, light highlighting.');
    addBook('Computer Networks', 'SELL', 500, 'Canteen', 'Rohit Das', 'Tanenbaum, 5th semester.');
    addBook('Artificial Intelligence: A Modern Approach', 'SELL', 650, 'Library Gate', 'Neha Singh', 'Excellent condition.');
    addBook('Hands-On Machine Learning with Scikit-Learn, Keras and TensorFlow', 'SELL', 900, 'Hostel Block B', 'Priya Nair', 'Useful for AI/ML projects.');
    addBook('Signals and Systems', 'SELL', 400, 'ECE Department', 'Karan Mehta', 'Oppenheim, some notes in margins.');
    addBook('Electronic Devices and Circuit Theory', 'SELL', 350, 'ECE Department', 'Karan Mehta', 'Boylestad, clean copy.');
    addBook('Engineering Thermodynamics', 'SELL', 380, 'Workshop', 'Rohit Das', 'P.K. Nag, good condition.');
    addBook('Surveying, Vol. 1', 'SELL', 300, 'Civil Block', 'Priya Nair', 'Punmia, third semester.');

    const review = (seller, buyer, rating, title, text) => db.run(
      'INSERT INTO reviews (id, order_id, listing_id, title, seller_id, buyer_id, buyer_name, rating, text, is_demo, created_at) VALUES (?,NULL,NULL,?,?,NULL,?,?,?,1,?)',
      newId('r'), title, uid[seller], buyer, rating, text, Math.floor(now - Math.random() * 3e8));
    review('Aman Verma', 'Rahul K.', 5, 'Engineering Mathematics – B.S. Grewal', 'Book was exactly as described. Met at the library gate on time.');
    review('Aman Verma', 'Ananya S.', 4, 'Concepts of Physics', 'Good condition, a little highlighting inside. Fair price.');
    review('Neha Singh', 'Mohit T.', 5, 'Casio fx-991EX Calculator', 'Worked perfectly for the exam and the deposit came back right away.');
    review('Priya Nair', 'Dev P.', 4, 'Hero Sprint Cycle', 'Well maintained cycle. Slight delay in meeting but very polite.');
    review('Karan Mehta', 'Simran K.', 5, 'Arduino Uno Starter Kit', 'Kit had everything I needed for my mini project.');
    review('Sneha Roy', 'Arjun M.', 5, 'Data Structures Handwritten Notes', 'Neat and complete notes. Very helpful before exams!');
    review('Isha Gupta', 'Kabir S.', 3, 'Boat Bluetooth Headphones', 'Headphones are fine but the box was missing.');
    review('Rohit Das', 'Nikhil R.', 4, 'Hostel Study Table', 'Sturdy table and a smooth pickup.');

    db.run("INSERT INTO meta (key, value) VALUES ('demo_seeded', '1')");
  });
}

module.exports = { loadCatalogFile, seedCatalog, seedDemo };
};

/* ======================== MODULE: Passwords, tokens, hashing ======================== */
__defs['lib/security'] = function (module, exports, require) {
'use strict';
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const scrypt = promisify(crypto.scrypt);

const OPTS = { N: 16384, r: 8, p: 1 };

/** Passwords are stored as scrypt hashes with a random salt (never in plain text). */
async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const key = await scrypt(password, salt, 64, OPTS);
  return `scrypt$${salt.toString('hex')}$${key.toString('hex')}`;
}
async function verifyPassword(password, stored) {
  const [alg, saltHex, keyHex] = String(stored).split('$');
  if (alg !== 'scrypt' || !saltHex || !keyHex) return false;
  const expected = Buffer.from(keyHex, 'hex');
  const key = await scrypt(password, Buffer.from(saltHex, 'hex'), expected.length, OPTS);
  return crypto.timingSafeEqual(key, expected);
}

const sha256 = s => crypto.createHash('sha256').update(String(s)).digest('hex');
const hmac = (secret, s) => crypto.createHmac('sha256', secret).update(String(s)).digest('hex');
const newToken = () => crypto.randomBytes(32).toString('base64url');
const newId = prefix => prefix + crypto.randomBytes(6).toString('hex');
function safeEqual(a, b) {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

module.exports = { hashPassword, verifyPassword, sha256, hmac, newToken, newId, safeEqual };
};

/* ======================== MODULE: HTTP toolkit: router, cookies, JSON bodies, serving the front-end, rate limiter ======================== */
__defs['lib/http'] = function (module, exports, require) {
'use strict';
/* Tiny HTTP toolkit: router, JSON body reader, cookies, static files, rate limiter. */
const fs = require('node:fs');
const path = require('node:path');

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const bad = message => new HttpError(400, message);

/* ---------- router ---------- */
class Router {
  constructor() { this.routes = []; }
  add(method, pattern, handler, opts = {}) {
    const keys = [];
    const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '/?$');
    this.routes.push({ method, re, keys, handler, opts });
  }
  /** Public routes: r.get(path, handler). Logged-in only: r.get(path, handler, { auth: true }). */
  get(p, h, o) { this.add('GET', p, h, o); }
  post(p, h, o) { this.add('POST', p, h, o); }
  patch(p, h, o) { this.add('PATCH', p, h, o); }
  delete(p, h, o) { this.add('DELETE', p, h, o); }
  find(method, pathname) {
    let pathMatched = false;
    for (const route of this.routes) {
      const m = route.re.exec(pathname);
      if (!m) continue;
      pathMatched = true;
      if (route.method !== method) continue;
      const params = {};
      route.keys.forEach((k, i) => { params[k] = decodeURIComponent(m[i + 1]); });
      return { route, params };
    }
    return pathMatched ? { methodNotAllowed: true } : null;
  }
}

/* ---------- cookies ---------- */
function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) { try { out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* ignore bad cookie */ } }
  }
  return out;
}
function serializeCookie(name, value, { maxAge, secure = false } = {}) {
  let c = `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax`;
  if (maxAge !== undefined) c += `; Max-Age=${Math.floor(maxAge)}`;
  if (secure) c += '; Secure';
  return c;
}

/* ---------- responses ---------- */
function sendJson(res, status, data, cookies = []) {
  const body = JSON.stringify(data);
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body), 'Cache-Control': 'no-store' };
  if (cookies.length) headers['Set-Cookie'] = cookies;
  res.writeHead(status, headers);
  res.end(body);
}
function sendText(res, status, text) {
  res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Length': Buffer.byteLength(text) });
  res.end(text);
}
function secureHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
}

/* ---------- request body ---------- */
function readJson(req, max = 100_000) {
  return new Promise((resolve, reject) => {
    if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) return reject(new HttpError(415, 'Requests must be sent as JSON.'));
    if (+req.headers['content-length'] > max) return reject(new HttpError(413, 'Request is too large.'));
    const chunks = []; let size = 0, tooBig = false;
    req.on('data', c => { size += c.length; if (size > max) tooBig = true; else chunks.push(c); });
    req.on('error', reject);
    req.on('end', () => {
      if (tooBig) return reject(new HttpError(413, 'Request is too large.'));
      const text = Buffer.concat(chunks).toString('utf8').trim();
      if (!text) return resolve({});
      try {
        const data = JSON.parse(text);
        if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('not an object');
        resolve(data);
      } catch { reject(new HttpError(400, 'Invalid JSON.')); }
    });
  });
}

/* ---------- the front-end: index.html (every page), style.css, script.js ---------- */
const PAGES = new Set(['index', 'books', 'post', 'chat', 'orders', 'dashboard', 'login', 'register', 'item', 'checkout']);
const SITE_FILES = { '/style.css': ['style.css', 'text/css; charset=utf-8'], '/script.js': ['script.js', 'text/javascript; charset=utf-8'] };
async function serveStatic(req, res, pathname, publicDir) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return sendText(res, 405, 'Method not allowed');
  let name, type = 'text/html; charset=utf-8';
  const page = /^\/([a-z]+)\.html$/.exec(pathname);
  if (pathname === '/' || (page && PAGES.has(page[1]))) name = 'index.html';   // every page address shows index.html; script.js picks the page
  else if (SITE_FILES[pathname]) [name, type] = SITE_FILES[pathname];
  else return sendText(res, 404, 'Not found');
  const file = path.join(publicDir, name);
  const st = await fs.promises.stat(file).catch(() => null);
  if (!st || !st.isFile()) return sendText(res, 404, 'Not found');
  res.writeHead(200, { 'Content-Type': type, 'Content-Length': st.size, 'Cache-Control': 'no-cache' });
  if (req.method === 'HEAD') return res.end();
  fs.createReadStream(file).pipe(res);
}

/* ---------- in-memory rate limiter (per process) ---------- */
function createLimiter() {
  const hits = new Map();
  const recent = (key, windowMs) => { const now = Date.now(); const a = (hits.get(key) || []).filter(t => now - t < windowMs); hits.set(key, a); return a; };
  const tooMany = () => new HttpError(429, 'Too many attempts. Please wait a few minutes and try again.');
  const limit = (key, max, windowMs) => { limit.check(key, max, windowMs); limit.hit(key); };
  limit.check = (key, max, windowMs) => { if (recent(key, windowMs).length >= max) throw tooMany(); };
  limit.hit = key => { (hits.get(key) || hits.set(key, []).get(key)).push(Date.now()); };
  limit.reset = key => hits.delete(key);
  const timer = setInterval(() => { const now = Date.now(); for (const [k, a] of hits) if (!a.length || now - a[a.length - 1] > 3600e3) hits.delete(k); }, 600e3);
  timer.unref();
  limit.stop = () => clearInterval(timer);
  return limit;
}

module.exports = { HttpError, bad, Router, parseCookies, serializeCookie, sendJson, sendText, secureHeaders, readJson, serveStatic, createLimiter };
};

/* ======================== MODULE: Input validation ======================== */
__defs['lib/validate'] = function (module, exports, require) {
'use strict';
const { bad } = require('./http');

function str(v, label, { min = 1, max = 200, optional = false } = {}) {
  if (v === undefined || v === null || v === '') { if (optional) return ''; throw bad(`${label} is required.`); }
  if (typeof v !== 'string') throw bad(`${label} must be text.`);
  const s = v.trim();
  if (!s && !optional) throw bad(`${label} is required.`);
  if (s.length < min && !(optional && !s)) throw bad(`${label} must be at least ${min} characters.`);
  if (s.length > max) throw bad(`${label} must be at most ${max} characters.`);
  return s;
}
function int(v, label, { min = 0, max = 1e9, optional = false, def = 0 } = {}) {
  if (v === undefined || v === null || v === '') { if (optional) return def; throw bad(`${label} is required.`); }
  const n = Number(v);
  if (!Number.isInteger(n)) throw bad(`${label} must be a whole number.`);
  if (n < min || n > max) throw bad(`${label} must be between ${min} and ${max}.`);
  return n;
}
function oneOf(v, list, label) {
  if (!list.includes(v)) throw bad(`${label} is not valid.`);
  return v;
}
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
function emailOf(v) {
  const s = String(v ?? '').trim().toLowerCase();
  if (!EMAIL.test(s) || s.length > 120) throw bad('Please enter a valid e-mail address.');
  return s;
}
function password(v) {
  if (typeof v !== 'string' || v.length < 6) throw bad('Password must be at least 6 characters.');
  if (v.length > 128) throw bad('Password is too long (max 128 characters).');
  return v;
}

module.exports = { str, int, oneOf, emailOf, password };
};

/* ======================== MODULE: Database rows -> JSON ======================== */
__defs['lib/models'] = function (module, exports, require) {
'use strict';
/* SQL + JSON shapes sent to the browser. Other students' e-mail addresses are never included. */

const round1 = n => Math.round(n * 100) / 100;

const userDto = u => ({ id: u.id, name: u.name, email: u.email, hostel: u.hostel, branch: u.branch, sem: u.sem });

/* ---------- books ---------- */
const BOOK_SQL = `SELECT b.*,
  (SELECT COUNT(*) FROM listings l WHERE l.book_id = b.id AND l.status != 'SOLD') AS copies,
  (SELECT MIN(l.price) FROM listings l WHERE l.book_id = b.id AND l.status != 'SOLD' AND l.price > 0) AS from_price
  FROM books b`;
const bookDto = b => ({
  id: b.id, title: b.title, author: b.author, publisher: b.publisher, subject: b.subject, sem: b.sem,
  branches: JSON.parse(b.branches), custom: !!b.custom, addedBy: b.added_by, copies: b.copies || 0, fromPrice: b.from_price || 0,
});

/* ---------- listings ---------- */
const LISTING_SQL = `SELECT l.*, u.name AS seller_name,
  (SELECT COUNT(*) FROM reviews r WHERE r.seller_id = l.seller_id) AS rating_count,
  (SELECT AVG(r.rating) FROM reviews r WHERE r.seller_id = l.seller_id) AS rating_avg,
  b.branches AS book_branches, b.sem AS book_sem
  FROM listings l JOIN users u ON u.id = l.seller_id LEFT JOIN books b ON b.id = l.book_id`;
const listingDto = l => ({
  id: l.id, title: l.title, category: l.category, type: l.type, price: l.price, desc: l.description, location: l.location,
  status: l.status, created: l.created_at, bookId: l.book_id,
  branches: l.book_id ? JSON.parse(l.book_branches || '[]') : (l.branch ? [l.branch] : []),
  sem: (l.book_id ? l.book_sem : l.sem) || 0,
  rentUnit: l.rent_unit, deposit: l.deposit,
  seller: l.seller_id, sellerName: l.seller_name,
  sellerRating: { count: l.rating_count, avg: l.rating_count ? round1(l.rating_avg) : 0 },
  demo: !!l.is_demo,
});

/** Textbook suggestions: the student's own semester first, then next semester, then the rest of the branch. */
function recommend(db, user, limit = 8) {
  if (!user || (!user.branch && !user.sem)) return [];
  const fits = (l, br) => !br || l.branches.includes('ALL') || l.branches.includes(br);
  const out = [];
  for (const row of db.all(`${LISTING_SQL} WHERE l.status != 'SOLD' AND l.seller_id != ? ORDER BY l.created_at DESC`, user.id)) {
    const l = listingDto(row);
    if (!l.sem && !l.branches.length) continue;
    const fit = fits(l, user.branch), sem = user.sem || 0;
    let score = 0, tag = '';
    if (fit && l.sem && l.sem === sem) { score = 3; tag = 'Your semester'; }
    else if (fit && l.sem && sem && l.sem === sem + 1) { score = 2; tag = 'Next semester'; }
    else if (fit && user.branch && l.branches.length && !l.branches.includes('ALL')) { score = 1; tag = 'Your branch'; }
    if (score) out.push({ l, score, tag });
  }
  return out.sort((a, b) => b.score - a.score || b.l.created - a.l.created).slice(0, limit).map(x => ({ ...x.l, tag: x.tag }));
}

/* ---------- orders ---------- */
const ORDER_SQL = `SELECT o.*, bu.name AS buyer_name, se.name AS seller_name,
  rv.id AS rv_id, rv.rating AS rv_rating, rv.text AS rv_text
  FROM orders o JOIN users bu ON bu.id = o.buyer_id JOIN users se ON se.id = o.seller_id
  LEFT JOIN reviews rv ON rv.order_id = o.id`;
const orderDto = o => ({
  id: o.id, ref: o.ref, listingId: o.listing_id, title: o.title, type: o.type, price: o.price, qty: o.qty, unit: o.unit, deposit: o.deposit,
  amount: o.amount, method: o.method, status: o.status, buyer: o.buyer_id, buyerName: o.buyer_name, seller: o.seller_id, sellerName: o.seller_name,
  location: o.location, created: o.created_at,
  review: o.rv_id ? { id: o.rv_id, rating: o.rv_rating, text: o.rv_text } : null,
});

/* ---------- reviews ---------- */
const REVIEW_SQL = `SELECT r.*, su.name AS seller_name FROM reviews r JOIN users su ON su.id = r.seller_id`;
const reviewDto = r => ({
  id: r.id, orderId: r.order_id, listingId: r.listing_id, title: r.title, seller: r.seller_id, sellerName: r.seller_name,
  buyer: r.buyer_id, buyerName: r.buyer_name, rating: r.rating, text: r.text, created: r.created_at, demo: !!r.is_demo,
});
const ratingOf = (db, sellerId) => {
  const r = db.get('SELECT COUNT(*) AS n, AVG(rating) AS a FROM reviews WHERE seller_id = ?', sellerId);
  return { count: r.n, avg: r.n ? round1(r.a) : 0 };
};

/* ---------- chats ---------- */
const CHAT_SQL = `SELECT c.*, bu.name AS buyer_name, se.name AS seller_name, se.is_demo AS seller_demo,
  (SELECT text FROM messages m WHERE m.chat_id = c.id ORDER BY m.id DESC LIMIT 1) AS last_text,
  (SELECT created_at FROM messages m WHERE m.chat_id = c.id ORDER BY m.id DESC LIMIT 1) AS last_at
  FROM chats c JOIN users bu ON bu.id = c.buyer_id JOIN users se ON se.id = c.seller_id`;
const chatDto = c => ({
  id: c.id, listingId: c.listing_id, title: c.title, buyer: c.buyer_id, buyerName: c.buyer_name, seller: c.seller_id, sellerName: c.seller_name,
  demo: !!c.seller_demo, last: c.last_text == null ? null : { text: c.last_text, t: c.last_at }, created: c.created_at,
});
const messageDto = m => ({ id: m.id, from: m.sender_id, text: m.text, t: m.created_at });

module.exports = {
  userDto, BOOK_SQL, bookDto, LISTING_SQL, listingDto, recommend, ORDER_SQL, orderDto, REVIEW_SQL, reviewDto, ratingOf, CHAT_SQL, chatDto, messageDto,
};
};

/* ======================== MODULE: Login sessions ======================== */
__defs['lib/sessions'] = function (module, exports, require) {
'use strict';
const { sha256, newToken } = require('./security');

const COOKIE = 'cx_sid';

/** Login sessions: a random token in an HttpOnly cookie; only its hash is stored in the database. */
function createSessions(db, config) {
  return {
    COOKIE,
    create(userId) {
      const token = newToken(), now = Date.now();
      db.run('INSERT INTO sessions (token_hash, user_id, created_at, expires_at) VALUES (?,?,?,?)', sha256(token), userId, now, now + config.sessionDays * 864e5);
      return token;
    },
    lookup(token) {
      if (!token) return null;
      return db.get('SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token_hash = ? AND s.expires_at > ?', sha256(token), Date.now()) || null;
    },
    destroy(token) { if (token) db.run('DELETE FROM sessions WHERE token_hash = ?', sha256(token)); },
    destroyAllFor(userId) { db.run('DELETE FROM sessions WHERE user_id = ?', userId); },
    sweep() { db.run('DELETE FROM sessions WHERE expires_at <= ?', Date.now()); },
  };
}

module.exports = { createSessions, COOKIE };
};

/* ======================== MODULE: OTP e-mail ======================== */
__defs['lib/mailer'] = function (module, exports, require) {
'use strict';
/* OTP e-mails. Real delivery needs the optional "nodemailer" package + SMTP_* settings.
   Without them the message is printed in the server console (fine for local development). */
function createMailer(config) {
  let transport = null;
  if (config.smtp.host) {
    try {
      const nodemailer = require('nodemailer');
      const { host, port, user, pass } = config.smtp;
      transport = nodemailer.createTransport({ host, port, secure: port === 465, auth: user ? { user, pass } : undefined });
    } catch {
      console.warn('[mail] SMTP_HOST is set but the "nodemailer" package is not installed. Run:  npm install nodemailer');
    }
  }
  return {
    live: !!transport,
    /** Resolves true when a real e-mail was sent, false when it was only logged. */
    async send({ to, subject, text }) {
      if (transport) {
        await transport.sendMail({ from: config.smtp.from || config.smtp.user, to, subject, text });
        return true;
      }
      console.log(`\n[mail:dev] To: ${to}\n[mail:dev] Subject: ${subject}\n[mail:dev] ${text.replace(/\n/g, '\n[mail:dev] ')}\n`);
      return false;
    },
  };
}

module.exports = { createMailer };
};

/* ======================== MODULE: Razorpay payments ======================== */
__defs['lib/razorpay'] = function (module, exports, require) {
'use strict';
const crypto = require('node:crypto');
const { HttpError, bad } = require('./http');
const { safeEqual } = require('./security');

const enabled = config => !!(config.razorpay.keyId && config.razorpay.keySecret);

/** Creates an order on Razorpay (amount in paise). The browser then opens Checkout with the returned id. */
async function createOrder(config, { amountPaise, receipt, notes }) {
  const { keyId, keySecret, apiBase } = config.razorpay;
  let res, data;
  try {
    res = await fetch(`${apiBase}/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Basic ' + Buffer.from(`${keyId}:${keySecret}`).toString('base64') },
      body: JSON.stringify({ amount: amountPaise, currency: 'INR', receipt, notes }),
    });
    data = await res.json().catch(() => ({}));
  } catch { throw new HttpError(502, 'Could not reach the payment gateway. Please try again.'); }
  if (!res.ok || !data.id) throw new HttpError(502, 'Payment gateway error: ' + ((data.error && data.error.description) || res.status));
  return data;
}

/** Razorpay signs "order_id|payment_id" with your key secret. Only a payment that passes this check is trusted. */
function verifySignature(config, orderId, paymentId, signature) {
  if (!orderId || !paymentId || !signature) throw bad('Payment details are missing.');
  const expected = crypto.createHmac('sha256', config.razorpay.keySecret).update(`${orderId}|${paymentId}`).digest('hex');
  return safeEqual(expected, String(signature));
}

module.exports = { enabled, createOrder, verifySignature };
};

/* ======================== MODULE: API: accounts, login, forgot password ======================== */
__defs['routes/auth'] = function (module, exports, require) {
'use strict';
const crypto = require('node:crypto');
const { HttpError, bad } = require('../lib/http');
const { str, int, emailOf, password } = require('../lib/validate');
const { hashPassword, verifyPassword, sha256, hmac, newToken, safeEqual } = require('../lib/security');
const { userDto } = require('../lib/models');

const COLLEGE_EMAIL = /@[\w.-]+\.(ac\.in|edu|edu\.in)$/i;

module.exports = function authRoutes(r, app) {
  const { db, config, limit, mailer, sessions, secret, catalog } = app;
  const branchCodes = Object.keys(catalog.BRANCHES).filter(k => k !== 'ALL');
  let dummyHash; // used so that "unknown e-mail" and "wrong password" take the same time
  const getDummy = async () => (dummyHash ||= await hashPassword('not-a-real-password'));

  const startSession = (ctx, userId) => {
    const token = sessions.create(userId);
    ctx.setCookie(sessions.COOKIE, token, { maxAge: config.sessionDays * 86400, secure: config.cookieSecure });
  };
  const branchOf = v => {
    if (v === undefined || v === null || v === '') return '';
    if (!branchCodes.includes(v)) throw bad('Please choose a valid branch.');
    return v;
  };

  /* ---------- register / login / logout / me ---------- */
  r.post('/api/auth/register', async ctx => {
    limit(`register:${ctx.ip}`, 200, 3600e3); // generous: a whole campus can share one Wi-Fi IP
    const b = ctx.body;
    const name = str(b.name, 'Name', { max: 80 });
    const email = emailOf(b.email);
    if (config.requireCollegeEmail && !COLLEGE_EMAIL.test(email)) throw bad('Please use your college e-mail ID.');
    const pw = password(b.password);
    const hostel = str(b.hostel, 'Hostel', { max: 40, optional: true });
    const branch = branchOf(b.branch), sem = int(b.sem, 'Semester', { min: 0, max: 8, optional: true });
    if (db.get('SELECT 1 FROM users WHERE email = ?', email)) throw new HttpError(409, 'This e-mail is already registered. Please login.');
    const hash = await hashPassword(pw);
    try {
      db.run('INSERT INTO users (name, email, pass_hash, hostel, branch, sem, created_at) VALUES (?,?,?,?,?,?,?)', name, email, hash, hostel, branch, sem, Date.now());
    } catch { throw new HttpError(409, 'This e-mail is already registered. Please login.'); }
    ctx.status = 201;
    return { ok: true };
  });

  r.post('/api/auth/login', async ctx => {
    const email = String(ctx.body.email || '').trim().toLowerCase(), pw = String(ctx.body.password || '');
    limit.check(`login:ip:${ctx.ip}`, 300, 15 * 60e3); // per-IP is loose (shared campus IP); the strict limit is per account below
    limit.check(`login:${email}`, 8, 15 * 60e3);
    const u = db.get('SELECT * FROM users WHERE email = ?', email);
    const ok = await verifyPassword(pw, u ? u.pass_hash : await getDummy());
    if (!u || !ok) {
      limit.hit(`login:ip:${ctx.ip}`); limit.hit(`login:${email}`);
      throw new HttpError(401, 'Invalid e-mail or password.');
    }
    limit.reset(`login:${email}`);
    startSession(ctx, u.id);
    return { user: userDto(u) };
  });

  r.post('/api/auth/logout', ctx => {
    sessions.destroy(ctx.cookies[sessions.COOKIE]);
    ctx.setCookie(sessions.COOKIE, '', { maxAge: 0, secure: config.cookieSecure });
    return { ok: true };
  });

  r.get('/api/auth/me', ctx => ({ user: ctx.user ? userDto(ctx.user) : null }));

  r.patch('/api/users/me', ctx => {
    const b = ctx.body;
    const branch = branchOf(b.branch), sem = int(b.sem, 'Semester', { min: 0, max: 8, optional: true }), hostel = str(b.hostel, 'Hostel', { max: 40, optional: true });
    db.run('UPDATE users SET branch = ?, sem = ?, hostel = ? WHERE id = ?', branch, sem, hostel, ctx.user.id);
    return { user: userDto(db.get('SELECT * FROM users WHERE id = ?', ctx.user.id)) };
  }, { auth: true });

  /* ---------- forgot password: e-mail -> OTP -> new password ---------- */
  const { ttlMs, maxTries, resendWaitMs } = config.otp;

  r.post('/api/auth/forgot', async ctx => {
    const email = emailOf(ctx.body.email);
    limit(`forgot:ip:${ctx.ip}`, 100, 3600e3);
    limit(`forgot:${email}`, 6, 3600e3);
    const u = db.get('SELECT id, email FROM users WHERE email = ? AND is_demo = 0', email);
    if (!u) throw new HttpError(404, 'No account found with this email. Please check it or register.');
    const prev = db.get('SELECT sent_at FROM password_resets WHERE user_id = ?', u.id);
    if (prev && Date.now() - prev.sent_at < resendWaitMs) {
      throw new HttpError(429, `Please wait ${Math.ceil((resendWaitMs - (Date.now() - prev.sent_at)) / 1000)} seconds before requesting another OTP.`);
    }
    const otp = String(crypto.randomInt(100000, 1000000)), now = Date.now();
    db.run(`INSERT INTO password_resets (user_id, code_hash, expires_at, tries, reset_token_hash, sent_at) VALUES (?,?,?,0,NULL,?)
            ON CONFLICT(user_id) DO UPDATE SET code_hash = excluded.code_hash, expires_at = excluded.expires_at, tries = 0, reset_token_hash = NULL, sent_at = excluded.sent_at`,
      u.id, hmac(secret, otp + email), now + ttlMs, now);
    try {
      await mailer.send({ to: email, subject: 'Your Campus Exchange password reset OTP', text: `Your OTP is ${otp}. It is valid for ${ttlMs / 60000} minutes.\nIf you did not ask for this, you can ignore this e-mail.` });
    } catch (err) {
      console.error('[mail] failed:', err.message);
      db.run('DELETE FROM password_resets WHERE user_id = ?', u.id);
      throw new HttpError(502, 'Could not send the OTP e-mail. Please try again later.');
    }
    return { ok: true, expiresInSec: ttlMs / 1000, resendInSec: resendWaitMs / 1000, ...(config.showOtp ? { demoOtp: otp } : {}) };
  });

  r.post('/api/auth/verify-otp', ctx => {
    const email = emailOf(ctx.body.email), otp = String(ctx.body.otp || '').trim();
    limit.check(`otp:ip:${ctx.ip}`, 300, 15 * 60e3); limit.hit(`otp:ip:${ctx.ip}`);
    const u = db.get('SELECT id FROM users WHERE email = ?', email);
    const row = u && db.get('SELECT * FROM password_resets WHERE user_id = ?', u.id);
    if (!row) throw bad('Session expired. Please request a new OTP.');
    if (Date.now() > row.expires_at) throw bad('This OTP has expired. Tap “Resend OTP”.');
    if (row.tries >= maxTries) throw new HttpError(429, 'Too many wrong attempts. Tap “Resend OTP” for a new one.');
    if (!/^\d{6}$/.test(otp) || !safeEqual(hmac(secret, otp + email), row.code_hash)) {
      db.run('UPDATE password_resets SET tries = tries + 1 WHERE user_id = ?', u.id);
      throw bad(`Incorrect OTP. ${Math.max(0, maxTries - row.tries - 1)} attempt(s) left.`);
    }
    const resetToken = newToken();
    db.run('UPDATE password_resets SET reset_token_hash = ?, expires_at = ? WHERE user_id = ?', sha256(resetToken), Date.now() + ttlMs, u.id);
    return { resetToken };
  });

  r.post('/api/auth/reset-password', async ctx => {
    const email = emailOf(ctx.body.email), token = String(ctx.body.resetToken || ''), pw = password(ctx.body.password);
    const u = db.get('SELECT id FROM users WHERE email = ?', email);
    const row = u && db.get('SELECT * FROM password_resets WHERE user_id = ?', u.id);
    if (!row || !row.reset_token_hash || Date.now() > row.expires_at || !safeEqual(sha256(token), row.reset_token_hash)) {
      throw bad('Your reset session expired. Please start again.');
    }
    const hash = await hashPassword(pw);
    db.tx(() => {
      db.run('UPDATE users SET pass_hash = ? WHERE id = ?', hash, u.id);
      db.run('DELETE FROM password_resets WHERE user_id = ?', u.id);
      sessions.destroyAllFor(u.id); // anyone logged in with the old password is signed out
    });
    return { ok: true };
  });
};
};

/* ======================== MODULE: API: book catalog ======================== */
__defs['routes/books'] = function (module, exports, require) {
'use strict';
const { HttpError, bad } = require('../lib/http');
const { str, int, oneOf } = require('../lib/validate');
const { BOOK_SQL, bookDto } = require('../lib/models');

const slug = s => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

module.exports = function bookRoutes(r, app) {
  const { db, catalog } = app;

  r.get('/api/books', () => db.all(`${BOOK_SQL} ORDER BY b.sem, b.title`).map(bookDto));

  /* a student adds a textbook that is missing from the catalog */
  r.post('/api/books', ctx => {
    const b = ctx.body;
    const title = str(b.title, 'Title', { max: 120 }), author = str(b.author, 'Author', { max: 120 });
    const publisher = str(b.publisher, 'Publisher', { max: 80, optional: true }), subject = str(b.subject, 'Subject', { max: 80, optional: true }) || 'General';
    const branch = oneOf(b.branch, Object.keys(catalog.BRANCHES), 'Branch'), sem = int(b.sem, 'Semester', { min: 1, max: 8 });
    if (db.get('SELECT 1 FROM books WHERE lower(title) = lower(?) AND lower(author) = lower(?)', title, author)) throw new HttpError(409, 'This book is already in the catalog.');
    let id = slug(title) || 'book';
    if (db.get('SELECT 1 FROM books WHERE id = ?', id)) id += '-' + (slug(author) || Date.now().toString(36));
    if (db.get('SELECT 1 FROM books WHERE id = ?', id)) id += '-' + Date.now().toString(36);
    db.run('INSERT INTO books (id, title, author, publisher, subject, sem, branches, custom, added_by) VALUES (?,?,?,?,?,?,?,1,?)',
      id, title, author, publisher, subject, sem, JSON.stringify([branch]), ctx.user.id);
    ctx.status = 201;
    return bookDto(db.get(`${BOOK_SQL} WHERE b.id = ?`, id));
  }, { auth: true });

  r.delete('/api/books/:id', ctx => {
    const b = db.get('SELECT * FROM books WHERE id = ?', ctx.params.id);
    if (!b || !b.custom || b.added_by !== ctx.user.id) throw new HttpError(403, 'You can remove only books that you added.');
    if (db.get('SELECT 1 FROM listings WHERE book_id = ?', b.id)) throw new HttpError(409, 'Cannot remove: listings are linked to this book.');
    db.run('DELETE FROM books WHERE id = ?', b.id);
    return { ok: true };
  }, { auth: true });
};
};

/* ======================== MODULE: API: listings ======================== */
__defs['routes/listings'] = function (module, exports, require) {
'use strict';
const { HttpError, bad } = require('../lib/http');
const { str, int, oneOf } = require('../lib/validate');
const { newId } = require('../lib/security');
const { LISTING_SQL, listingDto, recommend } = require('../lib/models');

const CATEGORIES = ['Books', 'Electronics', 'Lab Gear', 'Furniture', 'Cycles', 'Notes', 'Other'];
const TYPES = ['SELL', 'RENT', 'SWAP', 'FREE'];

module.exports = function listingRoutes(r, app) {
  const { db, catalog } = app;
  const one = id => { const row = db.get(`${LISTING_SQL} WHERE l.id = ?`, id); return row ? listingDto(row) : null; };
  const owned = ctx => {
    const row = db.get('SELECT * FROM listings WHERE id = ?', ctx.params.id);
    if (!row) throw new HttpError(404, 'Item not found.');
    if (row.seller_id !== ctx.user.id) throw new HttpError(403, 'Only the seller can change this listing.');
    return row;
  };

  /* browse + search. Filters: q, category, type, max, branch, sem, book, sort (new | low | high | sem) */
  r.get('/api/listings', ctx => {
    const q = ctx.query, where = [], args = [];
    if (q.q) { where.push("instr(lower(l.title || ' ' || l.description || ' ' || l.location), ?) > 0"); args.push(String(q.q).toLowerCase().slice(0, 100)); }
    if (q.category) { where.push('l.category = ?'); args.push(q.category); }
    if (q.type) { where.push('l.type = ?'); args.push(q.type); }
    if (q.max !== undefined && q.max !== '' && !Number.isNaN(+q.max)) { where.push('l.price <= ?'); args.push(+q.max); }
    if (q.book) { where.push('l.book_id = ?'); args.push(q.book); }
    let rows = db.all(`${LISTING_SQL} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY l.created_at DESC LIMIT 500`, ...args).map(listingDto);
    const sem = +q.sem || 0;
    if (q.branch) rows = rows.filter(l => l.branches.includes('ALL') || l.branches.includes(q.branch));
    if (sem) rows = rows.filter(l => l.sem === sem);
    if (q.sort === 'low') rows.sort((a, b) => a.price - b.price);
    else if (q.sort === 'high') rows.sort((a, b) => b.price - a.price);
    else if (q.sort === 'sem') rows.sort((a, b) => (a.sem || 99) - (b.sem || 99));
    return rows;
  });

  r.get('/api/recommendations', ctx => recommend(db, ctx.user, Math.min(+ctx.query.limit || 8, 24)), { auth: true });

  r.get('/api/listings/:id', ctx => {
    const l = one(ctx.params.id);
    if (!l) throw new HttpError(404, 'Item not found.');
    return l;
  });

  r.post('/api/listings', ctx => {
    const b = ctx.body, u = ctx.user;
    const title = str(b.title, 'Title', { max: 80 });
    const category = oneOf(b.category, CATEGORIES, 'Category'), type = oneOf(b.type, TYPES, 'Listing type');
    const location = str(b.location, 'Campus location', { max: 80 }), desc = str(b.desc, 'Description', { max: 1000, optional: true });
    const price = ['SELL', 'RENT'].includes(type) ? int(b.price, 'Price', { min: 0, max: 1_000_000, optional: true }) : 0;
    let rentUnit = null, deposit = 0;
    if (type === 'RENT') {
      rentUnit = oneOf(b.rentUnit, ['day', 'week', 'semester'], 'Rental period');
      deposit = int(b.deposit, 'Deposit', { min: 0, max: 1_000_000, optional: true });
    }
    let bookId = null, branch = '', sem = 0;
    if (b.bookId) {
      bookId = String(b.bookId);
      if (!db.get('SELECT 1 FROM books WHERE id = ?', bookId)) throw bad('That book is not in the catalog.');
    } else if (['Books', 'Notes'].includes(category)) {
      branch = b.branch ? oneOf(b.branch, Object.keys(catalog.BRANCHES), 'Branch') : '';
      sem = int(b.sem, 'Semester', { min: 0, max: 8, optional: true });
    }
    const id = newId('l');
    db.run(`INSERT INTO listings (id, title, category, type, price, description, location, seller_id, status, book_id, branch, sem, rent_unit, deposit, created_at)
            VALUES (?,?,?,?,?,?,?,?, 'AVAILABLE', ?,?,?,?,?,?)`, id, title, category, type, price, desc, location, u.id, bookId, branch, sem, rentUnit, deposit, Date.now());
    ctx.status = 201;
    return one(id);
  }, { auth: true });

  /* seller marks an item sold / available again */
  r.patch('/api/listings/:id', ctx => {
    const row = owned(ctx);
    const status = oneOf(ctx.body.status, ['AVAILABLE', 'SOLD'], 'Status');
    db.run('UPDATE listings SET status = ? WHERE id = ?', status, row.id);
    return one(row.id);
  }, { auth: true });

  r.delete('/api/listings/:id', ctx => {
    const row = owned(ctx);
    db.run('DELETE FROM listings WHERE id = ?', row.id); // orders and chats keep their own copy of the title
    return { ok: true };
  }, { auth: true });
};
};

/* ======================== MODULE: API: chat ======================== */
__defs['routes/chats'] = function (module, exports, require) {
'use strict';
const { HttpError } = require('../lib/http');
const { str } = require('../lib/validate');
const { newId } = require('../lib/security');
const { CHAT_SQL, chatDto, messageDto } = require('../lib/models');

const DEMO_REPLIES = ['Hi! Yes, it is still available.', 'Sure, we can meet at the campus location mentioned.', 'The price is slightly negotiable. What is your offer?', 'Okay, deal! Message me when you reach.'];

module.exports = function chatRoutes(r, app) {
  const { db, config } = app;

  /* a chat is visible only to its buyer and seller */
  const mine = ctx => {
    const c = db.get(`${CHAT_SQL} WHERE c.id = ?`, ctx.params.id);
    if (!c || (c.buyer_id !== ctx.user.id && c.seller_id !== ctx.user.id)) throw new HttpError(404, 'Conversation not found.');
    return c;
  };
  const messagesOf = (chatId, after = 0) => db.all('SELECT * FROM messages WHERE chat_id = ? AND id > ? ORDER BY id', chatId, after).map(messageDto);

  r.get('/api/chats', ctx => db.all(`${CHAT_SQL} WHERE c.buyer_id = ? OR c.seller_id = ? ORDER BY COALESCE(last_at, c.created_at) DESC`, ctx.user.id, ctx.user.id).map(chatDto), { auth: true });

  /* open (or create) the conversation between the logged-in buyer and a listing's seller */
  r.post('/api/chats', ctx => {
    const u = ctx.user, listingId = str(ctx.body.listingId, 'Listing');
    const l = db.get('SELECT id, title, seller_id FROM listings WHERE id = ?', listingId);
    if (!l) throw new HttpError(404, 'Item not found.');
    if (l.seller_id === u.id) throw new HttpError(400, 'This is your own listing.');
    let c = db.get('SELECT id FROM chats WHERE listing_id = ? AND buyer_id = ?', l.id, u.id);
    if (!c) {
      c = { id: newId('c') };
      db.run('INSERT INTO chats (id, listing_id, title, buyer_id, seller_id, created_at) VALUES (?,?,?,?,?,?)', c.id, l.id, l.title, u.id, l.seller_id, Date.now());
      ctx.status = 201;
    }
    return chatDto(db.get(`${CHAT_SQL} WHERE c.id = ?`, c.id));
  }, { auth: true });

  r.get('/api/chats/:id', ctx => { const c = mine(ctx); return { chat: chatDto(c), messages: messagesOf(c.id) }; }, { auth: true });

  /* polling: only the messages newer than ?after=<message id> */
  r.get('/api/chats/:id/messages', ctx => { const c = mine(ctx); return { messages: messagesOf(c.id, +ctx.query.after || 0) }; }, { auth: true });

  r.post('/api/chats/:id/messages', ctx => {
    const c = mine(ctx), text = str(ctx.body.text, 'Message', { max: 1000 });
    const res = db.run('INSERT INTO messages (chat_id, sender_id, text, created_at) VALUES (?,?,?,?)', c.id, ctx.user.id, text, Date.now());
    const msg = messageDto(db.get('SELECT * FROM messages WHERE id = ?', res.lastInsertRowid));

    // Demo sellers are not real people, so they answer automatically (lets you show the chat with a single account).
    if (config.demoAutoReply && c.seller_demo && ctx.user.id === c.buyer_id) {
      setTimeout(() => {
        try {
          const n = db.get('SELECT COUNT(*) AS n FROM messages WHERE chat_id = ?', c.id).n;
          db.run('INSERT INTO messages (chat_id, sender_id, text, created_at) VALUES (?,?,?,?)', c.id, c.seller_id, DEMO_REPLIES[Math.floor(n / 2) % DEMO_REPLIES.length], Date.now());
        } catch { /* database closed or chat removed - nothing to do */ }
      }, config.demoReplyDelayMs).unref();
    }
    ctx.status = 201;
    return msg;
  }, { auth: true });
};
};

/* ======================== MODULE: API: orders + checkout ======================== */
__defs['routes/orders'] = function (module, exports, require) {
'use strict';
const crypto = require('node:crypto');
const { HttpError, bad } = require('../lib/http');
const { str, int, oneOf } = require('../lib/validate');
const { newId } = require('../lib/security');
const { ORDER_SQL, orderDto } = require('../lib/models');
const rzp = require('../lib/razorpay');

module.exports = function orderRoutes(r, app) {
  const { db, config } = app;

  /* The server always recomputes the price from the listing - the amount sent by the browser is never trusted. */
  function priceFor(listingId, qtyInput, buyerId) {
    const l = db.get('SELECT * FROM listings WHERE id = ?', listingId);
    if (!l) throw new HttpError(404, 'Item not found.');
    if (l.seller_id === buyerId) throw bad('You cannot pay for your own listing.');
    if (!['SELL', 'RENT'].includes(l.type) || !(l.price > 0)) throw bad('This listing has no payable amount. Use chat to arrange it with the seller.');
    if (l.status === 'SOLD') throw new HttpError(409, 'Sorry, this item has already been sold or rented.');
    const rent = l.type === 'RENT';
    const qty = rent ? int(qtyInput, 'Rental duration', { min: 1, max: 30, optional: true, def: 1 }) : 1;
    const deposit = rent ? l.deposit : 0;
    return { l, rent, qty, deposit, amount: l.price * qty + deposit };
  }

  /* Step 1 of a real Razorpay payment: create the order on Razorpay and remember it. */
  r.post('/api/payments/razorpay/order', async ctx => {
    if (!rzp.enabled(config)) throw bad('Online payments are not enabled on this server.');
    const { l, qty, amount } = priceFor(str(ctx.body.listingId, 'Listing'), ctx.body.qty, ctx.user.id);
    const order = await rzp.createOrder(config, { amountPaise: amount * 100, receipt: 'cx_' + crypto.randomBytes(5).toString('hex'), notes: { listingId: l.id, buyerId: String(ctx.user.id) } });
    db.run('INSERT INTO payments (id, listing_id, user_id, qty, amount, used, created_at) VALUES (?,?,?,?,?,0,?)', order.id, l.id, ctx.user.id, qty, amount, Date.now());
    return { keyId: config.razorpay.keyId, orderId: order.id, amount: amount * 100, currency: 'INR' };
  }, { auth: true });

  /* Place an order. Methods: cod (pay on meetup) | online (verified Razorpay payment) | upi / card / nb (DEMO gateway, no real money) */
  r.post('/api/orders', ctx => {
    const u = ctx.user, b = ctx.body;
    const listingId = str(b.listingId, 'Listing');
    const method = oneOf(b.method, ['upi', 'card', 'nb', 'cod', 'online'], 'Payment method');
    const live = rzp.enabled(config);
    if (method === 'online' && !live) throw bad('Online payments are not enabled on this server.');
    if (live && ['upi', 'card', 'nb'].includes(method)) throw bad('Please use the secure online payment option.');

    const { l, rent, qty, deposit, amount } = priceFor(listingId, b.qty, u.id);
    let label = 'Pay on meetup', status = 'PAY_ON_MEETUP', ref = 'CX' + Date.now().toString(36).toUpperCase() + crypto.randomInt(100, 1000), paymentId = null;

    if (method === 'online') {
      const p = b.razorpay || {};
      if (!rzp.verifySignature(config, p.orderId, p.paymentId, p.signature)) throw bad('Payment verification failed. If money was deducted, contact support with your payment id.');
      label = 'Razorpay'; status = 'PAID'; ref = String(p.paymentId).slice(0, 60); paymentId = String(p.orderId);
    } else if (method !== 'cod') {
      // demo gateway: keep only a short label (e.g. "Visa ···· 1111"), never anything that looks like a card number
      label = str(b.label, 'Payment details', { max: 60, optional: true });
      if (!label || /\d{9,}/.test(label.replace(/[\s-]/g, ''))) label = { upi: 'UPI', card: 'Card', nb: 'Net Banking' }[method];
      status = 'PAID';
    }

    const order = db.tx(() => {
      const cur = db.get('SELECT status FROM listings WHERE id = ?', l.id);
      if (!cur) throw new HttpError(404, 'Item not found.');
      if (cur.status === 'SOLD') throw new HttpError(409, method === 'online' ? `Sorry, this item was just sold. Your payment id is ${ref} – please contact support for a refund.` : 'Sorry, someone else just got this item.');
      if (paymentId) {
        const pay = db.get('SELECT * FROM payments WHERE id = ? AND user_id = ? AND listing_id = ? AND used = 0', paymentId, u.id, l.id);
        if (!pay || pay.amount !== amount || pay.qty !== qty) throw bad('This payment does not match your order.');
        db.run('UPDATE payments SET used = 1 WHERE id = ?', paymentId);
      }
      const id = newId('o');
      db.run(`INSERT INTO orders (id, ref, listing_id, title, type, price, qty, unit, deposit, amount, method, status, buyer_id, seller_id, location, created_at)
              VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`, id, ref, l.id, l.title, l.type, l.price, qty, rent ? l.rent_unit : null, deposit, amount, label, status, u.id, l.seller_id, l.location, Date.now());
      db.run("UPDATE listings SET status = 'SOLD' WHERE id = ?", l.id); // reserved / sold
      return db.get(`${ORDER_SQL} WHERE o.id = ?`, id);
    });
    ctx.status = 201;
    return orderDto(order);
  }, { auth: true });

  /* my purchases (role=buy), my sales (role=sell), or both */
  r.get('/api/orders', ctx => {
    const role = ctx.query.role, u = ctx.user.id;
    const where = role === 'buy' ? 'o.buyer_id = ?' : role === 'sell' ? 'o.seller_id = ?' : '(o.buyer_id = ? OR o.seller_id = ?)';
    return db.all(`${ORDER_SQL} WHERE ${where} ORDER BY o.created_at DESC`, ...(role === 'buy' || role === 'sell' ? [u] : [u, u])).map(orderDto);
  }, { auth: true });

  /* seller confirms that cash / UPI was received at the meetup */
  r.post('/api/orders/:id/confirm', ctx => {
    const res = db.run("UPDATE orders SET status = 'PAID' WHERE id = ? AND seller_id = ? AND status = 'PAY_ON_MEETUP'", ctx.params.id, ctx.user.id);
    if (!res.changes) throw new HttpError(404, 'No pending payment found for this order.');
    return orderDto(db.get(`${ORDER_SQL} WHERE o.id = ?`, ctx.params.id));
  }, { auth: true });
};
};

/* ======================== MODULE: API: reviews ======================== */
__defs['routes/reviews'] = function (module, exports, require) {
'use strict';
const { HttpError } = require('../lib/http');
const { str, int } = require('../lib/validate');
const { newId } = require('../lib/security');
const { REVIEW_SQL, reviewDto } = require('../lib/models');

module.exports = function reviewRoutes(r, app) {
  const { db } = app;

  /* public: all reviews for one seller */
  r.get('/api/reviews', ctx => {
    const seller = int(ctx.query.seller, 'Seller', { min: 1 });
    return db.all(`${REVIEW_SQL} WHERE r.seller_id = ? ORDER BY r.created_at DESC`, seller).map(reviewDto);
  });

  /* one review per completed (PAID) order, written by the buyer of that order */
  r.post('/api/reviews', ctx => {
    const u = ctx.user, orderId = str(ctx.body.orderId, 'Order');
    const rating = int(ctx.body.rating, 'Rating', { min: 1, max: 5 }), text = str(ctx.body.text, 'Review', { max: 400, optional: true });
    const o = db.get('SELECT * FROM orders WHERE id = ?', orderId);
    if (!o || o.buyer_id !== u.id || o.status !== 'PAID') throw new HttpError(403, 'You can review only after a completed payment.');
    if (db.get('SELECT 1 FROM reviews WHERE order_id = ?', o.id)) throw new HttpError(409, 'You already reviewed this order.');
    const id = newId('r');
    db.run('INSERT INTO reviews (id, order_id, listing_id, title, seller_id, buyer_id, buyer_name, rating, text, is_demo, created_at) VALUES (?,?,?,?,?,?,?,?,?,0,?)',
      id, o.id, o.listing_id, o.title, o.seller_id, u.id, u.name, rating, text, Date.now());
    ctx.status = 201;
    return reviewDto(db.get(`${REVIEW_SQL} WHERE r.id = ?`, id));
  }, { auth: true });

  r.delete('/api/reviews/:id', ctx => {
    const res = db.run('DELETE FROM reviews WHERE id = ? AND buyer_id = ?', ctx.params.id, ctx.user.id);
    if (!res.changes) throw new HttpError(404, 'Review not found.');
    return { ok: true };
  }, { auth: true });
};
};

/* ======================== MODULE: API: dashboard, config, health, payments ======================== */
__defs['routes/misc'] = function (module, exports, require) {
'use strict';
const rzp = require('../lib/razorpay');
const { LISTING_SQL, listingDto, ORDER_SQL, orderDto, REVIEW_SQL, reviewDto, ratingOf, recommend } = require('../lib/models');

module.exports = function miscRoutes(r, app) {
  const { db, config } = app;

  r.get('/api/health', () => ({ ok: true }));

  /* settings the browser needs (the Razorpay *key id* is public; the secret never leaves the server) */
  r.get('/api/config', () => ({ razorpayKeyId: rzp.enabled(config) ? config.razorpay.keyId : null }));

  /* everything the Dashboard page shows, in one request */
  r.get('/api/dashboard', ctx => {
    const u = ctx.user;
    return {
      mine: db.all(`${LISTING_SQL} WHERE l.seller_id = ? ORDER BY l.created_at DESC`, u.id).map(listingDto),
      sales: db.all(`${ORDER_SQL} WHERE o.seller_id = ? ORDER BY o.created_at DESC`, u.id).map(orderDto),
      buys: db.all(`${ORDER_SQL} WHERE o.buyer_id = ? ORDER BY o.created_at DESC`, u.id).map(orderDto),
      received: db.all(`${REVIEW_SQL} WHERE r.seller_id = ? ORDER BY r.created_at DESC`, u.id).map(reviewDto),
      given: db.all(`${REVIEW_SQL} WHERE r.buyer_id = ? ORDER BY r.created_at DESC`, u.id).map(reviewDto),
      rating: ratingOf(db, u.id),
      recommended: recommend(db, u, 8),
    };
  }, { auth: true });
};
};

/* ======================== MODULE: Server start-up (this is the entry point) ======================== */
__defs['index'] = function (module, exports, require) {
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const { loadConfig } = require('./config');
const { openDb } = require('./db');
const { loadCatalogFile, seedCatalog, seedDemo } = require('./seed');
const { Router, HttpError, parseCookies, serializeCookie, sendJson, sendText, secureHeaders, readJson, serveStatic, createLimiter } = require('./lib/http');
const { createSessions } = require('./lib/sessions');
const { createMailer } = require('./lib/mailer');

const MUTATING = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);

/** The secret used to sign OTPs: APP_SECRET if set, otherwise generated once and kept next to the database. */
function getSecret(config) {
  if (config.appSecret) return config.appSecret;
  if (config.dbFile === ':memory:') return crypto.randomBytes(32).toString('hex');
  const file = path.join(path.dirname(config.dbFile), '.app-secret');
  try { return fs.readFileSync(file, 'utf8').trim(); } catch { /* first run */ }
  const s = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(file, s, { mode: 0o600 });
  return s;
}

function createApp(overrides = {}) {
  const config = loadConfig(overrides);
  const db = openDb(config.dbFile);
  const catalog = loadCatalogFile(path.join(config.publicDir, 'script.js'));
  seedCatalog(db, catalog);
  if (config.seedDemo) seedDemo(db, catalog);

  const app = { config, db, catalog, secret: getSecret(config), limit: createLimiter(), mailer: createMailer(config), sessions: createSessions(db, config) };
  const router = new Router();
  for (const name of ['auth', 'books', 'listings', 'chats', 'orders', 'reviews', 'misc']) require(`./routes/${name}`)(router, app);

  const clientIp = req => (config.trustProxy && String(req.headers['x-forwarded-for'] || '').split(',')[0].trim()) || req.socket.remoteAddress || 'unknown';

  /* Same site, any origin listed in CORS_ORIGINS, or (outside production) any localhost port - e.g. VS Code Live Server on :5500 */
  const originAllowed = (origin, req) => {
    let u; try { u = new URL(origin); } catch { return false; }
    return u.host === req.headers.host || config.corsOrigins.includes(origin) || (!config.production && /^(localhost|127\.0\.0\.1)$/.test(u.hostname));
  };

  async function handleApi(req, res, url) {
    const origin = req.headers.origin, allowed = !!origin && originAllowed(origin, req);
    if (allowed) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Vary', 'Origin');
    }
    if (req.method === 'OPTIONS') { // browser preflight for cross-port requests
      if (!allowed) return sendJson(res, 403, { error: 'Cross-site request blocked.' });
      res.writeHead(204, { 'Access-Control-Allow-Methods': 'GET,POST,PATCH,DELETE,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '600' });
      return res.end();
    }
    const m = router.find(req.method, url.pathname);
    if (!m) return sendJson(res, 404, { error: 'Not found.' });
    if (m.methodNotAllowed) return sendJson(res, 405, { error: 'Method not allowed.' });

    const cookiesOut = [];
    const ctx = {
      req, res, params: m.params, query: Object.fromEntries(url.searchParams), body: {}, user: null, status: 200, ip: clientIp(req),
      cookies: parseCookies(req.headers.cookie),
      setCookie: (name, value, opts) => cookiesOut.push(serializeCookie(name, value, opts)),
    };
    try {
      if (MUTATING.has(req.method)) {
        // CSRF defence: JSON-only bodies + the Origin header (if the browser sends one) must be this site
        if (origin && !allowed) throw new HttpError(403, 'Cross-site request blocked.');
        ctx.body = await readJson(req);
      }
      ctx.user = app.sessions.lookup(ctx.cookies[app.sessions.COOKIE]);
      if (m.route.opts.auth && !ctx.user) throw new HttpError(401, 'Please log in first.');
      const out = await m.route.handler(ctx);
      sendJson(res, ctx.status, out === undefined ? { ok: true } : out, cookiesOut);
    } catch (err) {
      if (err instanceof HttpError) return sendJson(res, err.status, { error: err.message }, cookiesOut);
      console.error(`[error] ${req.method} ${url.pathname}`, err);
      sendJson(res, 500, { error: 'Something went wrong on the server.' });
    }
  }

  const server = http.createServer(async (req, res) => {
    const started = Date.now();
    secureHeaders(res);
    if (config.logRequests) res.on('finish', () => console.log(`${req.method} ${req.url} ${res.statusCode} ${Date.now() - started}ms`));
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname.startsWith('/api/')) await handleApi(req, res, url);
      else await serveStatic(req, res, url.pathname, config.publicDir);
    } catch (err) {
      console.error('[error]', err);
      if (!res.headersSent) sendText(res, 500, 'Server error'); else res.end();
    }
  });

  const sweep = setInterval(() => { try { app.sessions.sweep(); } catch { /* db closed */ } }, 3600e3);
  sweep.unref();
  app.sessions.sweep();

  const close = () => new Promise(resolve => {
    clearInterval(sweep); app.limit.stop();
    server.close(() => { try { db.close(); } catch { /* already closed */ } resolve(); });
    server.closeAllConnections?.();
  });
  return { server, app, config, close };
}

if (require.main === module) {
  const { server, config, app, close } = createApp();
  server.listen(config.port, config.host, () => {
    const shown = config.host === '0.0.0.0' ? 'localhost' : config.host;
    console.log(`\n  Campus Exchange is running →  http://${shown}:${config.port}`);
    console.log(`  Database: ${config.dbFile}`);
    console.log(`  Payments: ${require('./lib/razorpay').enabled(config) ? 'Razorpay (live/test keys)' : 'demo gateway (no real money)'}`);
    console.log(`  OTP e-mail: ${app.mailer.live ? 'SMTP' : config.showOtp ? 'shown on screen + console (development)' : 'NOT configured'}\n`);
  });
  server.on('error', err => { console.error(err.code === 'EADDRINUSE' ? `\n✖ Port ${config.port} is already in use. Set another one, e.g. PORT=3001\n` : err); process.exit(1); });
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => close().then(() => process.exit(0)));
}

module.exports = { createApp };
};

module.exports = __load('index');
