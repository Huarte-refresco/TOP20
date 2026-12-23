/* Almacenes de datos con la misma interfaz asíncrona:
   - Postgres (si hay DATABASE_URL): los datos sobreviven a reinicios y despliegues.
   - Fichero JSON (si no): solo para pruebas o con disco persistente (DB_PATH). */
const fs = require('fs');

const OEE_KEY = /^acta:(\d{4}-\d{2}-\d{2}):produccion$/;
function oeeFrom(entries, from, to){
  const out = {};
  for (const [k, v] of entries) {
    const m = OEE_KEY.exec(k);
    if (!m || m[1] < from || m[1] > to) continue;
    try {
      const f = (JSON.parse(v).fields) || {};
      out[m[1]] = { oee_l29: f.oee_l29 ?? '', oee_l28: f.oee_l28 ?? '' };
    } catch (e) { /* entrada ilegible: se ignora */ }
  }
  return out;
}

function createFileStore(DB_PATH) {
  const db = Object.create(null);
  if (fs.existsSync(DB_PATH)) {
    try { Object.assign(db, JSON.parse(fs.readFileSync(DB_PATH, 'utf8'))); }
    catch (e) {
      const bad = DB_PATH + '.corrupt-' + Date.now();
      try { fs.renameSync(DB_PATH, bad); } catch (_) {}
      console.error('data.json ilegible, guardado como', bad, e.message);
    }
  }
  let timer = null;
  function writeNow() {
    clearTimeout(timer); timer = null;
    const tmp = DB_PATH + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(db));
    fs.renameSync(tmp, DB_PATH);
  }
  const schedule = () => { if (!timer) timer = setTimeout(() => { try { writeNow(); } catch (e) { console.error('Error guardando', e); } }, 400); };
  return {
    kind: 'file',
    async init() {},
    async get(k) { return db[k]; },
    async set(k, v) { db[k] = v; schedule(); },
    async del(k) { delete db[k]; schedule(); },
    async oee(from, to) { return oeeFrom(Object.entries(db), from, to); },
    async all() { return { ...db }; },
    async replaceAll(entries) { for (const k of Object.keys(db)) delete db[k]; for (const [k, v] of entries) db[k] = v; writeNow(); },
    flush() { if (timer) writeNow(); },
  };
}

function createPgStore(pool) {
  pool.on && pool.on('error', e => console.error('pg pool error', e.message));
  return {
    kind: 'postgres',
    async init() {
      await pool.query('CREATE TABLE IF NOT EXISTS kv (key text PRIMARY KEY, value text NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())');
    },
    async get(k) {
      const r = await pool.query('SELECT value FROM kv WHERE key = $1', [k]);
      return r.rows.length ? r.rows[0].value : undefined;
    },
    async set(k, v) {
      await pool.query('INSERT INTO kv (key, value, updated_at) VALUES ($1, $2, now()) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()', [k, v]);
    },
    async del(k) { await pool.query('DELETE FROM kv WHERE key = $1', [k]); },
    async oee(from, to) {
      const r = await pool.query("SELECT key, value FROM kv WHERE key >= $1 AND key <= $2", ['acta:' + from, 'acta:' + to + ':~']);
      return oeeFrom(r.rows.map(x => [x.key, x.value]), from, to);
    },
    async all() {
      const r = await pool.query('SELECT key, value FROM kv');
      const o = {}; for (const x of r.rows) o[x.key] = x.value; return o;
    },
    async replaceAll(entries) {
      const c = await pool.connect();
      try {
        await c.query('BEGIN');
        await c.query('DELETE FROM kv');
        for (const [k, v] of entries) await c.query('INSERT INTO kv (key, value) VALUES ($1, $2)', [k, v]);
        await c.query('COMMIT');
      } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; }
      finally { c.release(); }
    },
    flush() {},
  };
}

module.exports = { createFileStore, createPgStore };
