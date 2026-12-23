// Serve il sito e gira le chiamate /rest/v1/rpc/* al Postgres locale, come utente anon.
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path'; import pg from 'pg';
const pool = new pg.Pool({ host: '/tmp', port: 5544, user: 'anon', database: 'festa', max: 8 });
const T = { webmanifest: 'application/manifest+json', png: 'image/png', html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', woff2: 'font/woff2' };
const types = { p_v: 'int', p_bv: 'int', p_board: 'jsonb', p_lvl: 'int', p_every: 'int', p_deck: 'int[]', p_id: 'bigint', p_acc: 'int', p_mission: 'bigint', p_i: 'int', p_open: 'boolean', p_ev: 'int', p_rid: 'int', p_ph: 'int', p_pool: 'jsonb', p_val: 'jsonb' };
http.createServer(async (q, r) => {
  const u = new URL(q.url, 'http://x');
  if (u.pathname.startsWith('/rest/v1/rpc/')) {
    let b = ''; for await (const c of q) b += c; const a = JSON.parse(b || '{}'), k = Object.keys(a), f = u.pathname.split('/').pop();
    try { const cl = await pool.connect(); let x; try { await cl.query('begin'); await cl.query("select set_config('request.headers',$1,true)", [JSON.stringify(q.headers)]); x = await cl.query(`select public.${f}(${k.map((n, i) => `${n} => $${i + 1}::${types[n] || 'text'}`).join(',')}) as o`, k.map(n => types[n] === 'jsonb' ? JSON.stringify(a[n]) : a[n])); await cl.query('commit'); } catch (e) { await cl.query('rollback'); throw e; } finally { cl.release(); }
      r.writeHead(200, { 'content-type': 'application/json' }); r.end(JSON.stringify(x.rows[0].o)); }
    catch (e) { if (e.code !== 'P0001') console.log('SQL', f, e.message, b.slice(0, 200)); r.writeHead(400, { 'content-type': 'application/json' }); r.end(JSON.stringify({ code: e.code, message: e.message })); }
    return;
  }
  const f = path.join(import.meta.dirname, '../site', u.pathname === '/' ? 'index.html' : u.pathname);
  fs.readFile(f, (e, d) => { if (e) { r.writeHead(404); return r.end(); } if (f.endsWith('config.js')) d = "export const URL_DB='';export const CHIAVE='x';"; if (f.endsWith('index.html')) d = d.toString().replace('connect-src ', "connect-src 'self' "); r.writeHead(200, { 'content-type': T[f.split('.').pop()] || 'text/plain' }); r.end(d); });
}).listen(8123, () => console.log('ok'));
