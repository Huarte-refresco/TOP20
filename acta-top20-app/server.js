const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data.json');
const PLANT_PASSWORD = process.env.PLANT_PASSWORD || 'marcilla2026';
const KEY_RE = /^[A-Za-z0-9:_.-]{1,100}$/;

/* ---------- Almacén JSON: en memoria + escritura atómica con retardo ---------- */
function loadDB() {
  const db = Object.create(null);
  if (!fs.existsSync(DB_PATH)) return db;
  try {
    Object.assign(db, JSON.parse(fs.readFileSync(DB_PATH, 'utf8')));
  } catch (e) {
    // Fichero corrupto: se aparta (NO se sobrescribe con un tablero vacío) y se arranca limpio.
    const bad = DB_PATH + '.corrupt-' + Date.now();
    try { fs.renameSync(DB_PATH, bad); } catch (_) {}
    console.error('data.json ilegible, guardado como', bad, e.message);
  }
  return db;
}
const db = loadDB();
let writeTimer = null;
function writeNow() {
  clearTimeout(writeTimer); writeTimer = null;
  const tmp = DB_PATH + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db));
  fs.renameSync(tmp, DB_PATH);                 // reemplazo atómico: nunca queda a medias
}
function saveDB() {
  if (writeTimer) return;
  writeTimer = setTimeout(() => { try { writeNow(); } catch (e) { console.error('Error guardando', e); } }, 400);
}
function flushAndExit() { try { if (writeTimer) writeNow(); } catch (e) {} process.exit(0); }
process.on('SIGTERM', flushAndExit);
process.on('SIGINT', flushAndExit);

const app = express();
app.set('trust proxy', 1);
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set({ 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'SAMEORIGIN', 'Referrer-Policy': 'same-origin' });
  next();
});
app.get('/healthz', (req, res) => res.send('ok'));

/* ---------- Contraseña compartida (Basic Auth) con límite de intentos ---------- */
const sha = s => crypto.createHash('sha256').update(String(s)).digest();
const PASS_HASH = sha(PLANT_PASSWORD);
const fails = new Map(); // ip -> { n, t }
function checkAuth(req, res, next) {
  const f = fails.get(req.ip);
  if (f && Date.now() - f.t < 10 * 60 * 1000 && f.n >= 20) return res.status(429).send('Demasiados intentos. Espera unos minutos.');
  const [scheme, encoded] = (req.headers.authorization || '').split(' ');
  if (scheme === 'Basic' && encoded) {
    const decoded = Buffer.from(encoded, 'base64').toString('utf8');
    const idx = decoded.indexOf(':');
    const pass = idx >= 0 ? decoded.slice(idx + 1) : decoded;
    if (crypto.timingSafeEqual(sha(pass), PASS_HASH)) { fails.delete(req.ip); return next(); }
    const cur = f && Date.now() - f.t < 10 * 60 * 1000 ? f : { n: 0, t: Date.now() };
    cur.n++; fails.set(req.ip, cur);
  }
  res.set('WWW-Authenticate', 'Basic realm="Acta TOP 20 Marcilla"');
  res.status(401).send('Autenticación requerida');
}
app.use(checkAuth);

const json = express.json({ limit: '10mb' });

/* ---------- API clave-valor ---------- */
app.get('/api/kv/:key', (req, res) => {
  if (!KEY_RE.test(req.params.key)) return res.status(400).json({ error: 'bad_key' });
  const value = db[req.params.key];
  if (value === undefined) return res.status(404).json({ error: 'not_found' });
  res.json({ key: req.params.key, value });
});
app.put('/api/kv/:key', json, (req, res) => {
  if (!KEY_RE.test(req.params.key)) return res.status(400).json({ error: 'bad_key' });
  const { value } = req.body || {};
  if (typeof value !== 'string') return res.status(400).json({ error: 'value_must_be_string' });
  db[req.params.key] = value;
  saveDB();
  res.json({ ok: true });
});
app.delete('/api/kv/:key', (req, res) => {
  if (!KEY_RE.test(req.params.key)) return res.status(400).json({ error: 'bad_key' });
  delete db[req.params.key];
  saveDB();
  res.json({ ok: true });
});

/* ---------- OEE ligero: solo los % (sin descargar las fotos de cada día) ---------- */
app.get('/api/oee', (req, res) => {
  const { from, to } = req.query;
  const D = /^\d{4}-\d{2}-\d{2}$/;
  if (!D.test(from || '') || !D.test(to || '')) return res.status(400).json({ error: 'bad_range' });
  const out = {};
  for (const k of Object.keys(db)) {
    const m = /^acta:(\d{4}-\d{2}-\d{2}):produccion$/.exec(k);
    if (!m || m[1] < from || m[1] > to) continue;
    try {
      const f = (JSON.parse(db[k]).fields) || {};
      out[m[1]] = { oee_l29: f.oee_l29 ?? '', oee_l28: f.oee_l28 ?? '' };
    } catch (e) { /* entrada ilegible: se ignora */ }
  }
  res.json(out);
});

/* ---------- Copia de seguridad / restauración ---------- */
app.get('/api/backup', (req, res) => {
  res.set('Content-Disposition', 'attachment; filename="acta-top20-copia.json"');
  res.type('application/json').send(JSON.stringify(db));
});
app.post('/api/restore', express.json({ limit: '300mb' }), (req, res) => {
  const data = req.body && req.body.data;
  if (!data || typeof data !== 'object' || Array.isArray(data)) return res.status(400).json({ error: 'bad_backup' });
  const entries = Object.entries(data);
  if (!entries.every(([k, v]) => KEY_RE.test(k) && typeof v === 'string')) return res.status(400).json({ error: 'bad_backup' });
  for (const k of Object.keys(db)) delete db[k];
  for (const [k, v] of entries) db[k] = v;
  try { writeNow(); } catch (e) { return res.status(500).json({ error: 'write_failed' }); }
  res.json({ ok: true, keys: entries.length });
});

/* ---------- Frontend estático ---------- */
app.use(express.static(path.join(__dirname, 'public')));
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.use((err, req, res, next) => {
  console.error(err.message);
  res.status(err.status || 500).json({ error: err.type === 'entity.too.large' ? 'too_large' : 'server_error' });
});

app.listen(PORT, () => console.log(`Acta TOP 20 escuchando en el puerto ${PORT}`));
