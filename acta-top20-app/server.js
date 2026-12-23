const express = require('express');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const DB_PATH = process.env.DB_PATH || path.join(__dirname, 'data.json');
const PLANT_PASSWORD = process.env.PLANT_PASSWORD || 'marcilla2026';
const KEY_RE = /^[A-Za-z0-9:_.-]{1,100}$/;

/* ---------- Almacén de datos ---------- */
const { createFileStore, createPgStore } = require('./store');
let store;
if (process.env.DATABASE_URL) {
  const { Pool } = require('pg');
  const cs = process.env.DATABASE_URL;
  const local = /@(localhost|127\.0\.0\.1)/.test(cs);
  store = createPgStore(new Pool({ connectionString: cs, ssl: local ? false : { rejectUnauthorized: false }, max: 5 }));
} else {
  store = createFileStore(DB_PATH);
  console.warn('AVISO: sin DATABASE_URL se usa un fichero local; en Render gratuito se borra al reiniciar.');
}
function flushAndExit() { try { store.flush(); } catch (e) {} process.exit(0); }
process.on('SIGTERM', flushAndExit);
process.on('SIGINT', flushAndExit);
const wrap = fn => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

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
app.get('/api/kv/:key', wrap(async (req, res) => {
  if (!KEY_RE.test(req.params.key)) return res.status(400).json({ error: 'bad_key' });
  const value = await store.get(req.params.key);
  if (value === undefined) return res.status(404).json({ error: 'not_found' });
  res.json({ key: req.params.key, value });
}));
app.put('/api/kv/:key', json, wrap(async (req, res) => {
  if (!KEY_RE.test(req.params.key)) return res.status(400).json({ error: 'bad_key' });
  const { value } = req.body || {};
  if (typeof value !== 'string') return res.status(400).json({ error: 'value_must_be_string' });
  await store.set(req.params.key, value);
  res.json({ ok: true });
}));
app.delete('/api/kv/:key', wrap(async (req, res) => {
  if (!KEY_RE.test(req.params.key)) return res.status(400).json({ error: 'bad_key' });
  await store.del(req.params.key);
  res.json({ ok: true });
}));

/* ---------- OEE ligero: solo los % (sin descargar las fotos de cada día) ---------- */
app.get('/api/oee', wrap(async (req, res) => {
  const { from, to } = req.query;
  const D = /^\d{4}-\d{2}-\d{2}$/;
  if (!D.test(from || '') || !D.test(to || '')) return res.status(400).json({ error: 'bad_range' });
  res.json(await store.oee(from, to));
}));

/* ---------- Copia de seguridad / restauración ---------- */
app.get('/api/backup', wrap(async (req, res) => {
  res.set('Content-Disposition', 'attachment; filename="acta-top20-copia.json"');
  res.type('application/json').send(JSON.stringify(await store.all()));
}));
app.post('/api/restore', express.json({ limit: '300mb' }), wrap(async (req, res) => {
  const data = req.body && req.body.data;
  if (!data || typeof data !== 'object' || Array.isArray(data)) return res.status(400).json({ error: 'bad_backup' });
  const entries = Object.entries(data);
  if (!entries.every(([k, v]) => KEY_RE.test(k) && typeof v === 'string')) return res.status(400).json({ error: 'bad_backup' });
  await store.replaceAll(entries);
  res.json({ ok: true, keys: entries.length });
}));

/* ---------- Frontend estático ---------- */
app.use(express.static(path.join(__dirname, 'public')));
app.get('*', (req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

app.use((err, req, res, next) => {
  console.error(err.message);
  res.status(err.status || 500).json({ error: err.type === 'entity.too.large' ? 'too_large' : 'server_error' });
});

store.init().then(() => {
  app.listen(PORT, () => console.log(`Acta TOP 20 escuchando en el puerto ${PORT} (almacén: ${store.kind})`));
}).catch(e => { console.error('No se pudo iniciar el almacén de datos:', e.message); process.exit(1); });
