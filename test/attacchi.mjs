// Prove di attacco: gira contro il server locale con le stesse funzioni che andranno online.
const U = process.env.U || 'http://localhost:8123'; let ip = '9.9.9.1', ok = 0, ko = 0;
const c = async (f, a, h = {}) => { const r = await fetch(`${U}/rest/v1/rpc/${f}`, { method: 'POST', headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip, ...h }, body: JSON.stringify(a) }); return { s: r.status, j: await r.json() }; };
const t = (n, x, d = '') => { x ? ok++ : ko++; console.log(x ? 'ok ' : 'NO ', n, x ? '' : JSON.stringify(d)?.slice(0, 300)); };
const A = (await c('festa_create', { p_name: 'Host' })).j, k = p => ({ p_code: A.code, p_pid: p.pid, p_token: p.token });
const B = (await c('festa_join', { p_code: A.code, p_name: 'Bea\u202e\u0007  x' })).j, C = (await c('festa_join', { p_code: A.code, p_name: 'Ciro' })).j;
let r = await c('festa_get', k(A)); t('nome ripulito dai caratteri invisibili', r.j.players[1].n === 'Bea x', r.j.players);
t('codice di 5 lettere', /^[A-Z]{5}$/.test(A.code));
// identità
const e1 = await c('festa_get', { ...k(A), p_token: B.token }), e2 = await c('festa_get', { ...k(A), p_code: 'QQQQQ' });
t('chiave di un altro rifiutata', e1.s === 400); t('stesso errore se la lobby non esiste', e1.j.message === e2.j.message, [e1, e2]);
r = await c('festa_get', { ...k(A), p_token: "' or 1=1 --" }); t('SQL injection nella chiave', r.s === 400);
r = await c('festa_join', { p_code: "' or '1'='1", p_name: 'x' }); t('SQL injection nel codice', !!r.j.errore, r);
// permessi
for (const [f, a] of [['festa_kick', { p_who: C.pid }], ['festa_add', { p_name: 'z' }], ['festa_door', { p_open: false }], ['festa_inf_start', { p_lvl: 2, p_every: 10, p_deck: [1, 2, 3, 4, 5, 6] }], ['festa_inf_end', {}], ['festa_host', {}]])
  t(`${f} vietata a chi non comanda`, (await c(f, { ...k(B), ...a })).s === 400);
const bd = (g, turn) => ({ g, st: 'on', order: [A.pid, B.pid, C.pid], turn, pos: {}, card: null, rules: [], virus: [], used: [] });
t('non avvia il tabellone', (await c('festa_board', { ...k(B), p_bv: 0, p_board: bd(1, 1) })).s === 400);
r = await c('festa_board', { ...k(A), p_bv: 0, p_board: bd(1, 1) }); t('chi comanda avvia', r.j.bv === 1, r);
t('fuori turno rifiutato', (await c('festa_board', { ...k(C), p_bv: 1, p_board: bd(1, 2) })).s === 400);
t('chi è di turno gioca', (await c('festa_board', { ...k(B), p_bv: 1, p_board: bd(1, 2) })).j.bv === 2);
t('partita sostituita rifiutata', (await c('festa_board', { ...k(C), p_bv: 2, p_board: bd(99, 2) })).s === 400);
t('versione vecchia ignorata', (await c('festa_board', { ...k(C), p_bv: 1, p_board: bd(1, 0) })).j.bv === 2);
t('tabellone enorme rifiutato', (await c('festa_board', { ...k(C), p_bv: 2, p_board: { ...bd(1, 0), x: 'a'.repeat(30000) } })).s === 400);
t('tabellone non oggetto rifiutato', (await c('festa_board', { ...k(A), p_bv: 2, p_board: [1] })).s === 400);
// segreti
await c('festa_inf_start', { ...k(A), p_lvl: 99, p_every: -5, p_deck: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] });
const ga = (await c('festa_get', k(A))).j, gb = (await c('festa_get', k(B))).j;
t('livello e tempo entro i limiti', ga.inf.lvl === 3 && ga.inf.every === 3, ga.inf);
t('non vedo le missioni degli altri', !gb.mine.some(m => ga.mine.some(x => x.id === m.id)) && !JSON.stringify({ ...gb, mine: 0 }).includes('"mid"'), gb);
t('nessuna chiave nelle risposte', !JSON.stringify(gb).match(/token|hash|[0-9a-f]{8}-[0-9a-f]{4}/));
r = await c('festa_mission', { ...k(B), p_id: ga.mine[0].id, p_what: 'fatta' }); t('non completo la missione di un altro', !(r.j.inf.pts[B.pid] > 0), r.j.inf);
t('stato missione inventato', (await c('festa_mission', { ...k(B), p_id: gb.mine[0].id, p_what: 'via' })).s === 400);
const dop = await Promise.all(Array.from({ length: 8 }, () => c('festa_mission', { ...k(B), p_id: gb.mine[0].id, p_what: 'fatta' })));
t('8 tocchi insieme valgono una volta', (await c('festa_get', k(A))).j.inf.pts[B.pid] === 2, dop);
t('non mi accuso da solo', (await c('festa_accuse', { ...k(B), p_who: B.pid })).s === 400);
r = await c('festa_round', { ...k(B), p_k: 'punta', p_i: 0 }); t('round prima del tempo vietato', r.j.inf.round === null, r.j.inf);
r = await c('festa_round', { ...k(A), p_k: 'quanti', p_i: 0 }); const q = r.j.inf.round;
const an = (p, v) => c('festa_answer', { ...k(p), p_rid: q.id, p_ph: 1, p_val: v });
await an(B, { y: true, g: 999, extra: '<script>' }); await an(B, { y: false, g: 0 });
r = await c('festa_get', k(A)); t('risposte invisibili a round aperto', !JSON.stringify(r.j.inf).includes('999') && r.j.inf.round.res === undefined);
await an(A, { y: false, g: 1 }); r = await an(C, { y: false, g: 1 });
t('sì anonimi, voto doppio ignorato, numero limitato', r.j.inf.last.res.yes === 1 && r.j.inf.last.res.g[B.pid] === 20 && !JSON.stringify(r.j.inf.last).match(/"y"|script/), r.j.inf.last);
// funzioni e tabelle interne
for (const f of ['festa__save', 'festa__in', 'festa__close', 'festa__pts', 'festa__clean']) t(`${f} non raggiungibile`, (await c(f, {})).s === 400);
// porta chiusa ed espulsione
await c('festa_door', { ...k(A), p_open: false }); t('porta chiusa', !!(await c('festa_join', { p_code: A.code, p_name: 'Tizio' })).j.errore);
await c('festa_door', { ...k(A), p_open: true }); await c('festa_kick', { ...k(A), p_who: C.pid }); t('espulso senza accesso', (await c('festa_get', k(C))).s === 400);
// limiti
ip = '9.9.9.2'; let n = 0; for (let i = 0; i < 40; i++) if ((await c('festa_join', { p_code: 'ZZZZ' + 'ABCDE'[i % 5], p_name: 'x' }, { 'x-forwarded-for': '1.1.1.' + i })).j.errore.startsWith('Troppi')) n++;
t('codici a caso bloccati dopo 30, anche fingendo altri indirizzi', n === 10, n); t('chi è bloccato non entra nemmeno col codice giusto', !!(await c('festa_join', { p_code: A.code, p_name: 'y' })).j.errore);
ip = '9.9.9.3'; t('gli altri entrano lo stesso', !!(await c('festa_join', { p_code: A.code, p_name: 'Dario' })).j.token);
n = 0; for (let i = 0; i < 25; i++) if ((await c('festa_create', { p_name: 'x' })).j.errore) n++; t('lobby in serie bloccate dopo 20', n === 5, n);
n = 0; for (let i = 0; i < 15; i++) if ((await c('festa_card', { ...k(B), p_k: 'voto', p_t: 'c' + i })).s === 400) n++; t('massimo 10 carte a testa', n === 5, n);
const cs = (await c('festa_get', k(A))).j.carte; ip = '9.9.9.5'; const Z = (await c('festa_join', { p_code: A.code, p_name: 'Zed' })).j;
await c('festa_uncard', { ...k(Z), p_id: cs[0].id }); t('non tolgo le carte altrui', (await c('festa_get', k(A))).j.carte.length === cs.length);
await c('festa_uncard', { ...k(B), p_id: cs[0].id }); await c('festa_uncard', { ...k(A), p_id: cs[1].id }); t('tolgo le mie, e chi comanda tutte', (await c('festa_get', k(A))).j.carte.length === cs.length - 2);
t('chiudere la lobby vietato agli altri', (await c('festa_end', k(B))).s === 400);
await c('festa_end', k(A)); t('lobby chiusa per tutti', (await c('festa_get', k(A))).s === 400 && (await c('festa_get', k(B))).s === 400);
console.log(`${ok} superate, ${ko} fallite`);
