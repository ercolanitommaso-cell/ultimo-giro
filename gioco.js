import { SPIEGA, CARTE, PACCHI, MISSIONI, ROUND, LIVELLI } from './contenuti.js';
import { ICONE, DADO, tappo, BICCHIERE } from './disegni.js';
import { URL_DB, CHIAVE } from './config.js';

const $ = (q, e = document) => e.querySelector(q);
const esc = t => String(t ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const caso = a => a[Math.floor(Math.random() * a.length)];
const attendi = ms => new Promise(r => setTimeout(r, ms));
const sorsi = n => n === 1 ? '1 sorso' : `${n} sorsi`;
const calmo = matchMedia('(prefers-reduced-motion:reduce)').matches;
const mem = {
  get(k) { try { return JSON.parse(localStorage.getItem('giro-' + k)); } catch { return null; } },
  set(k, v) { try { v == null ? localStorage.removeItem('giro-' + k) : localStorage.setItem('giro-' + k, JSON.stringify(v)); } catch { /* memoria non disponibile */ } },
};
if (window.top !== window.self && !window.GIRO_DEMO) { document.body.textContent = 'Apri Ultimo Giro in una pagina sua.'; throw new Error('incorniciato'); }
const DEMO = !!window.GIRO_DEMO; // anteprima senza rete

/* ---------- stato ---------- */
let io = mem.get('io');            // { code, pid, token }
let S = null;                      // ultima versione della stanza
let vista = 'home';                // home | crea | entra | locale | lobby | tab | inf
let locale = false;                // un telefono solo, senza rete
let scarto = 0;                    // orologio del server meno il mio
let foglio = null;                 // foglio aperto da me: { t: 'regole' | 'sgama' | ... }
let aperte = new Set();            // missioni scoperte sul mio schermo
let visti = new Set(mem.get('visti') || []);
let rollVisto = null, animando = false, viste = { b: false, i: false };
const livello = { tab: 2, inf: 2 };
let ogni = 10;
const ora = () => Date.now() / 1000 + scarto;
const G = id => S?.players.find(p => p.id === id) || { id, n: 'Qualcuno', c: 12 };
const nome = id => esc(G(id).n);
const me = () => locale ? null : G(io.pid);
const comando = () => locale || S.host === io.pid;

/* ---------- rete ---------- */
async function rpc(f, args = {}) {
  const r = await fetch(`${URL_DB}/rest/v1/rpc/festa_${f}`, { method: 'POST', headers: { apikey: CHIAVE, 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
  const j = await r.json().catch(() => null);
  if (!r.ok) { const e = new Error(j?.code === 'P0001' ? j.message : 'Il server non risponde. Riprova tra un attimo.'); e.regola = j?.code === 'P0001'; throw e; }
  return j;
}
const firma = x => ({ p_code: io.code, p_pid: io.pid, p_token: io.token, ...x });
async function chiama(f, x) {
  try { ricevi(await rpc(f, firma(x))); return true; }
  catch (e) { avvisa(e.regola ? e.message : e instanceof TypeError ? 'Sei senza connessione. Riprova quando torna.' : e.message); return false; }
}
// Il tabellone lo scrivono i telefoni: si tengono solo i campi previsti, nel tipo previsto.
const intero = (x, a, b) => Math.max(a, Math.min(b, Math.trunc(Number(x)) || 0));
function pulisci_tab(b, players) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return null;
  const id = x => (/^p\d{1,6}$/.test(x) ? x : 'p0'), lista = (x, n) => (Array.isArray(x) ? x.slice(0, n) : []);
  const carta = c => c && typeof c === 'object' && Object.hasOwn(NOMI, c.k) ? { id: intero(c.id, 0, 1e15), k: c.k, t: String(c.t ?? '').slice(0, 300), n: intero(c.n, 0, 5), a: id(c.a), b: id(c.b), c: id(c.c),
    ...(c.o ? { o: id(c.o), i: intero(c.i, 0, PACCHI.length - 1) } : {}), ...(c.au ? { au: id(c.au) } : {}) } : null;
  const order = [...new Set(lista(b.order, 40).map(id))]; if (!order.length) order.push(...players.map(p => p.id));
  const o = { g: intero(b.g, 0, 1e15), st: b.st === 'end' ? 'end' : 'on', lvl: intero(b.lvl, 1, 3), order, turn: intero(b.turn, 0, order.length - 1), pos: {}, card: carta(b.card),
    rules: lista(b.rules, 3).map(carta).filter(Boolean), virus: lista(b.virus, 10).map(v => { const c = carta(v); return c && { ...c, p: id(v.p), left: intero(v.left, 0, 9) }; }).filter(Boolean),
    map: Array.isArray(b.map) && b.map.length === FINE && b.map.every(k => Object.hasOwn(NOMI, k)) && b.map[FINE - 1] === 'kebab' ? b.map.slice() : MAPPA0, used: lista(b.used, 400).map(u => String(u).slice(0, 60)), roll: null };
  for (const i of order) o.pos[i] = intero(b.pos?.[i], 0, FINE);
  if (b.roll && typeof b.roll === 'object') o.roll = { id: intero(b.roll.id, 0, 1e15), who: id(b.roll.who), n: intero(b.roll.n, 1, 6), da: intero(b.roll.da, 0, FINE), a: intero(b.roll.a, 0, FINE) };
  if (o.st === 'end') { o.win = id(b.win); if (!o.roll) return null; } if (o.roll && !order.includes(o.roll.who)) o.roll = null;
  return o;
}
function ricevi(n) {
  if (!n || !io) return;
  if (n.now) scarto = n.now - Date.now() / 1000;
  if (n.same || !n.players || (S && n.code === S.code && n.v < S.v)) return;
  n.board = pulisci_tab(n.board, n.players); S = n;
  if (vista === 'lobby' || vista === 'home') {
    if (S.board && !viste.b) vista = 'tab'; else if (S.inf?.st === 'on' && !viste.i) vista = 'inf'; else vista = 'lobby';
  }
  viste = { b: !!S.board, i: S.inf?.st === 'on' };
  if (vista === 'tab' && !S.board) vista = 'lobby';
  if (vista === 'inf' && !S.inf) vista = 'lobby';
  disegna();
}
let muto = 0;
async function ciclo() {
  for (;;) {
    if (io && !locale && !document.hidden) {
      const era = io;
      try {
        const n = await rpc('get', firma({ p_v: S?.v || 0 }));
        muto = 0; if (io === era) { ricevi(n); forseRound(); }
      } catch (e) {
        if (io !== era) { /* uscito nel frattempo */ }
        else if (e.regola) { esci(); avvisa('La lobby è stata chiusa o ti hanno tolto'); }
        else if (++muto === 4) avvisa('Connessione persa. Riprovo da solo.');
      }
    }
    await attendi(document.hidden ? 3000 : 1400);
  }
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) { sveglio(); if (io && !locale) rpc('get', firma({ p_v: S?.v || 0 })).then(ricevi).catch(() => {}); } });
let blocco = null;
async function sveglio() { try { if (S && (!blocco || blocco.released)) blocco = await navigator.wakeLock?.request('screen'); } catch { /* non supportato */ } }

function esci() { pin = null; io = null; S = null; locale = false; mem.set('io', null); vista = 'home'; foglio = null; aperte.clear(); viste = { b: false, i: false }; rollVisto = null; history.replaceState(null, '', location.pathname); disegna(); }

let tv;
function avvisa(t) { $('#avviso').innerHTML = `<div class="toast">${esc(t)}</div>`; clearTimeout(tv); tv = setTimeout(() => { $('#avviso').innerHTML = ''; }, 4200); }

/* ---------- notifiche ---------- */
const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const DAHOME = navigator.standalone === true || matchMedia('(display-mode:standalone)').matches;
const PUSH = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && !DEMO;
let chiave = null, pin = null, avvisiOn = mem.get('avvisi');
const avvisi = () => PUSH && Notification.permission === 'granted' && avvisiOn === `${io?.code}-${io?.pid}`;
if (PUSH) navigator.serviceWorker.register('sw.js').catch(() => {});
async function iscrivi() {
  const reg = await navigator.serviceWorker.ready, b = atob(chiave.replace(/-/g, '+').replace(/_/g, '/')), k = Uint8Array.from(b, c => c.charCodeAt(0));
  let s = await reg.pushManager.getSubscription();
  if (s && s.options?.applicationServerKey && btoa(String.fromCharCode(...new Uint8Array(s.options.applicationServerKey))) !== btoa(b)) { await s.unsubscribe(); s = null; }
  s ||= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: k });
  const j = s.toJSON(); await rpc('sub', firma({ p_endpoint: j.endpoint, p_p256dh: j.keys.p256dh, p_auth: j.keys.auth }));
  avvisiOn = `${io.code}-${io.pid}`; mem.set('avvisi', avvisiOn);
}
const invitoAvvisi = () => locale || DEMO || avvisi() ? '' : '<button class="b c" data-f="avvisi">Attiva le notifiche</button>';
function htmlAvvisi() {
  const passi = l => `<ol class="passi">${l.map(x => `<li>${x}</li>`).join('')}</ol>`;
  if (IOS && !DAHOME) return `<p>Su iPhone le notifiche funzionano solo dalla schermata Home.</p>${passi(['In Safari premi il tasto Condividi.', 'Scegli "Aggiungi alla schermata Home".', 'Apri Ultimo Giro dalla Home.', ...(io ? [`Premi "Sono già in una lobby da Safari" e scrivi <b>${esc(S?.code)}</b> e questo codice:`] : ['Crea la lobby o entra da lì.'])])}${io ? (pin ? `<p class="conto" style="font-size:52px">${pin}</p><p class="attesa">Vale 10 minuti. Dopo continui dall'app e questa pagina si scollega.</p>` : '<button class="b" data-f="pin">Mostra il codice</button>') : ''}`;
  if (!PUSH) return '<p class="frase">Questo browser non supporta le notifiche.</p><p>Apri il link in Chrome su Android, oppure aggiungilo alla schermata Home su iPhone. Se lo hai aperto da Instagram o WhatsApp, scegli "Apri nel browser".</p>';
  if (Notification.permission === 'denied') return '<p class="frase">Le notifiche sono bloccate.</p><p>Riattivale per questo sito nelle impostazioni del telefono, poi torna qui.</p>';
  return `<p class="frase">Ti avvisiamo anche se stai usando un'altra app.</p><p>Quando esce una sfida, quando ti fregano, quando ti accusano e quando serve il tuo voto.</p><button class="b" data-f="attiva" ${chiave ? '' : 'disabled'}>Attiva</button>`;
}

/* ---------- suoni ---------- */
let ac;
function bip(f = 440, d = .08, tipo = 'square', v = .05) {
  try {
    ac ||= new (window.AudioContext || window.webkitAudioContext)(); if (ac.state === 'suspended') ac.resume();
    const o = ac.createOscillator(), g = ac.createGain(); o.type = tipo; o.frequency.value = f;
    g.gain.setValueAtTime(v, ac.currentTime); g.gain.exponentialRampToValueAtTime(.0001, ac.currentTime + d); o.connect(g).connect(ac.destination); o.start(); o.stop(ac.currentTime + d);
  } catch { /* senza audio */ }
}
const vibra = p => { try { navigator.vibrate?.(p); } catch { /* */ } };

/* ---------- tabellone ---------- */
const FINE = 45, FILA = 10;
// Queste allungano la partita e stanno sempre allo stesso posto. Tutte le altre si mescolano a ogni partita.
const FISSE = { 12: 'giacca', 18: 'scambio', 26: 'buttafuori', 33: 'giacca', 38: 'scambio', 41: 'giacca', 43: 'buttafuori', 45: 'kebab' };
const LIBERE = Object.entries({ voto: 4, duello: 5, obbligo: 5, verita: 4, giro: 4, regola: 3, virus: 2, bomba: 3, pacco: 3, bevi: 2, bar: 1, taxi: 1 }).flatMap(([k, n]) => Array(n).fill(k));
function nuovaMappa() {
  let m;
  for (let prova = 0; prova < 300; prova++) {
    const l = [...LIBERE]; for (let i = l.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [l[i], l[j]] = [l[j], l[i]]; }
    m = Array.from({ length: FINE }, (_, i) => FISSE[i + 1] || l.pop());
    if (m.every((k, i) => k !== m[i + 1])) break; // mai due uguali di fila
  }
  return m;
}
const MAPPA0 = nuovaMappa();
const casella = (b, n) => (b.map || MAPPA0)[n - 1];
const NOMI = { duello: 'Duello', voto: 'Al tre', regola: 'Regola', virus: 'Virus', giro: 'Giro', obbligo: 'Obbligo', verita: 'Verità', bomba: 'Bomba', bevi: 'Bevi', pacco: 'Pacco',
  bar: 'Bancone', taxi: 'Passaggio', buttafuori: 'Fuori', giacca: 'Giacca', scambio: 'Scambio', kebab: 'Kebab' };
const ZONE = [['Pre a casa', '21:00'], ['In fila', '23:30'], ['In pista', '01:00'], ['After', '03:30'], ['Kebab', '05:00']];
const SPECIALI = ['taxi', 'buttafuori', 'giacca', 'scambio', 'kebab', 'bar'];

function salva(b) {
  if (locale) { S.board = b; S.v++; mem.set('locale', S); disegna(); return Promise.resolve(true); }
  const bv = S.bv; S.board = b; disegna();
  return chiama('board', { p_bv: bv, p_board: b });
}
const copia = () => { const b = structuredClone(S.board), ids = S.players.map(p => p.id), tocca = b.order[b.turn];
  b.order = b.order.filter(i => ids.includes(i)); for (const i of ids) if (!b.order.includes(i)) { b.order.push(i); b.pos[i] = 0; }
  b.turn = Math.max(0, b.order.indexOf(tocca)); return b; };
const turno = b => { const o = b.order.filter(i => S.players.some(p => p.id === i)); return o.includes(b.order[b.turn]) ? b.order[b.turn] : o[0]; };
const possoGiocare = () => { const t = turno(S.board); return locale || t === io.pid || !G(t).ph || S.host === io.pid; };

function nuovaPartita() {
  const order = S.players.map(p => p.id); for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
  rollVisto = 0; foglio = null; vista = 'tab';
  return salva({ g: Date.now(), map: nuovaMappa(), st: 'on', lvl: livello.tab, order, turn: 0, pos: Object.fromEntries(order.map(i => [i, 0])), roll: null, card: null, rules: [], virus: [], used: [] });
}
function pesca(b, tipo, chi) {
  const liv = b.lvl, k = c => tipo + CARTE[tipo].indexOf(c);
  let m = CARTE[tipo].filter(c => c[0] <= liv && (liv < 3 || c[0] > 1));
  let nuove = m.filter(c => !b.used.includes(k(c)));
  if (!nuove.length) { b.used = b.used.filter(u => !u.startsWith(tipo)); nuove = m; }
  // al livello scelto le carte di quel livello escono più spesso
  const pesate = nuove.flatMap(c => c[0] === liv ? [c, c, c] : [c]);
  const altri = b.order.filter(i => i !== chi).sort(() => Math.random() - .5);
  if (altri.length < 2) { const f = pesate.filter(c => !c[1].includes('{C}')); if (f.length) pesate.splice(0, pesate.length, ...f); }
  // le carte del gruppo escono quasi una volta su due, finché ce ne sono
  const vostre = (S.carte || []).filter(x => x.k === tipo && !b.used.includes('v' + x.k + x.t.slice(0, 40)));
  if (vostre.length && Math.random() < .45) { const x = caso(vostre); b.used.push('v' + x.k + x.t.slice(0, 40)); return { id: Date.now(), k: tipo, t: x.t, n: 3, a: chi, b: altri[0], c: altri[1] || altri[0], au: x.p }; }
  const c = caso(pesate); b.used.push(k(c));
  return { id: Date.now(), k: tipo, t: c[1], n: c[2] || 0, a: chi, b: altri[0], c: altri[1] || altri[0] };
}
async function tira() {
  if (animando || S.board.card || S.board.st !== 'on') return;
  const b = copia(), chi = b.order[b.turn], n = 1 + Math.floor(Math.random() * 6), da = b.pos[chi] || 0, a = Math.min(FINE, da + n);
  b.roll = { id: Date.now(), who: chi, n, da, a }; b.pos[chi] = a;
  const k = casella(b, a);
  if (k === 'kebab') { b.st = 'end'; b.win = chi; }
  else b.card = CARTE[k] ? pesca(b, k, chi) : { id: Date.now(), k, a: chi };
  await salva(b);
}
const muovi = (b, chi, d) => { b.pos[chi] = Math.max(0, Math.min(FINE - 1, (b.pos[chi] || 0) + d)); };
function chiudi(f) {
  const b = copia(), c = b.card; if (!c) return;
  f?.(b, c);
  const chi = b.order[b.turn];
  b.virus = b.virus.map(v => v.p === chi && v.id !== c.id ? { ...v, left: v.left - 1 } : v).filter(v => v.left > 0);
  b.card = null; b.turn = (b.turn + 1) % b.order.length; foglio = null; ferma(); return salva(b);
}
const testo = c => esc(c.t).replace(/\{([ABC])\}/g, (_, x) => `<b>${nome(c[x.toLowerCase()])}</b>`);

function htmlTab() {
  const b = S.board, larga = matchMedia('(min-width:900px)').matches, col = larga ? 9 : 3;
  let h = '';
  for (let z = 0; z < 5; z++) {
    const celle = [];
    for (let r = 0; r < 9 / col; r++) {
      const base = z * 9 + r * col, indietro = (z * 9 / col + r) % 2 === 1;
      const riga = Array.from({ length: col }, (_, i) => {
        const n = base + i + 1, k = casella(b, n), ult = i === col - 1;
        const dir = n === FINE ? 'no' : ult ? 'g' + (n % 9 === 0 ? ' gz' : '') : indietro ? 's' : 'd';
        return `<button class="cella ${dir} ${SPECIALI.includes(k) ? 'sp' : ''}" data-n="${n}" data-f="spiega" data-x="${k}"><i>${n}</i>${ICONE[k]}<b>${NOMI[k]}</b></button>`;
      });
      celle.push(...(indietro ? riga.reverse() : riga));
    }
    h += `<section class="zona z${z}"><header class="${z % 2 ? 'dx' : 'sx'}"><h2>${ZONE[z][0]}</h2><time>${ZONE[z][1]}</time></header><div class="caselle">${celle.join('')}</div></section>`;
  }
  return `<div class="tab"><div class="pista">${h}${b.order.map(i => `<div class="ped" data-p="${i}">${tappo(G(i), esc)}</div>`).join('')}</div></div><div class="banco"><div id="banco"></div></div>`;
}
function posa(finte = {}) {
  const p = $('.pista'); if (!p) return;
  const b = S.board, o = p.getBoundingClientRect(), chi = turno(b), gruppi = {};
  for (const e of p.querySelectorAll('.ped')) { const i = e.dataset.p, n = finte[i] ?? b.pos[i] ?? 0; (gruppi[n] ||= []).push(e); e.classList.toggle('sua', i === chi); e.hidden = !S.players.some(x => x.id === i); }
  for (const [n, es] of Object.entries(gruppi)) {
    const c = p.querySelector(`[data-n="${Math.max(1, n)}"]`).getBoundingClientRect();
    es.forEach((e, k) => {
      const w = e.offsetWidth, passo = es.length > 1 ? Math.min(24, (c.width - w + 10) / (es.length - 1)) : 0;
      const x = c.left - o.left + c.width / 2 - w / 2 + (+n === 0 ? k * Math.min(20, 90 / es.length) - 16 : (k - (es.length - 1) / 2) * passo);
      const x0 = Math.max(2, x), y = +n === 0 ? c.top - o.top - 24 : c.bottom - o.top - w * .62;
      e.style.transform = `translate(${x0.toFixed(1)}px,${y.toFixed(1)}px)`;
    });
  }
  p.querySelectorAll('.ora').forEach(e => e.classList.remove('ora'));
  const q = finte[chi] ?? b.pos[chi] ?? 0; if (q) p.querySelector(`[data-n="${q}"]`).classList.add('ora');
  return p.querySelector(`[data-n="${Math.max(1, q)}"]`);
}
let ultimaVista = null;
function inquadra(c, dolce = true) { if (!c) return; const y = c.getBoundingClientRect().top + scrollY - (innerHeight - 190) / 2 + 40; scrollTo({ top: Math.max(0, y), behavior: dolce && !calmo ? 'smooth' : 'auto' }); }
async function animaTiro(r) {
  animando = true; rollVisto = r.id; banco(true); posa({ [r.who]: r.da }); inquadra(posa({ [r.who]: r.da })); vibra(30);
  for (let i = 0; i < (calmo ? 0 : 7); i++) { bip(200 + i * 30, .04); await attendi(95); }
  const d = $('#banco .dado'); if (d) { d.outerHTML = DADO(r.n); $('#banco .gira')?.classList.remove('gira'); }
  await attendi(480);
  for (let n = r.da + 1; n <= r.a; n++) { const c = posa({ [r.who]: n }); if (c) inquadra(c); bip(320 + n * 9, .05, 'triangle', .09); await attendi(calmo ? 60 : 250); }
  await attendi(260); animando = false; disegna();
}
function banco(rotola) {
  const e = $('#banco'); if (!e) return; const b = S.board, chi = turno(b), n = (b.rules.length + b.virus.length);
  const mio = !locale && chi === io.pid, posso = possoGiocare();
  let su;
  if (b.st === 'end' && !animando) su = `<div class="tocca">${tappo(G(b.win), esc)}<div class="chi">Ha vinto ${nome(b.win)}</div>${comando() ? '<button class="b g tira" data-f="rigioca">Rigioca</button>' : ''}</div>`;
  else if (rotola || animando) su = `<div class="tocca gira">${tappo(G(b.roll.who), esc)}<div class="chi">Tira ${nome(b.roll.who)}</div>${DADO(b.roll.n === 6 ? 1 : 6)}</div>`;
  else su = `<div class="tocca">${tappo(G(chi), esc)}<div class="chi">${mio ? 'Tocca a te' : 'Tocca a ' + nome(chi)}</div>${posso && !b.card ? `<button class="b g tira" data-f="tira">${mio || locale ? 'Tira il dado' : 'Tira tu'}</button>` : ''}</div>`;
  e.innerHTML = su + schede('tab', n);
}
function schede(q, n = S.board ? S.board.rules.length + S.board.virus.length : 0) {
  const t = [];
  if (S.board) t.push(['tab', 'Tabellone']); if (S.board && q === 'tab') t.push(['regole', `Regole${n ? ` <u>${n}</u>` : ''}`]);
  if (S.inf) t.push(['inf', 'Missioni']); t.push(['lobby', locale ? 'Menu' : 'Lobby']);
  return `<nav class="schede">${t.map(([k, v]) => `<button data-f="${k === 'regole' ? 'regole' : 'vai'}" data-x="${k}" aria-current="${k === q}">${v}</button>`).join('')}</nav>`;
}

/* carte del tabellone */
let conto = null; // timer della bomba, solo su questo telefono
function ferma() { if (conto) { clearTimeout(conto.t); conto = null; } }
function accendi() {
  const fine = Date.now() + 14000 + Math.random() * 26000; conto = { st: 'on' };
  const passo = () => {
    if (!conto) return; const m = fine - Date.now();
    if (m <= 0) { conto = { st: 'bum' }; bip(70, .9, 'sawtooth', .3); vibra([400, 80, 400]); disegna(); return; }
    bip(m < 6000 ? 1100 : 800, .04); conto.t = setTimeout(passo, Math.max(140, Math.min(900, m / 22)));
  }; passo(); disegna();
}
let crono = null;
function timer(n) {
  clearInterval(crono); const fine = Date.now() + n * 1000;
  const passo = () => { const e = $('#timer'), m = Math.ceil((fine - Date.now()) / 1000); if (!e) return clearInterval(crono);
    if (m <= 0) { clearInterval(crono); e.textContent = 'Tempo scaduto'; bip(660, .5, 'triangle', .2); vibra([300, 100, 300]); } else { if (m <= 3 && e.textContent !== String(m)) bip(880, .06); e.textContent = String(m); } };
  passo(); crono = setInterval(passo, 200);
}
const elenco = (f, ids, x = '') => `<div class="scelte">${ids.map(i => `<button data-f="${f}" data-x="${i}" ${x}>${tappo(G(i), esc)}${nome(i)}</button>`).join('')}</div>`;
function htmlCarta() {
  const b = S.board, c = b.card, A = nome(c.a), posso = possoGiocare(), altri = b.order.filter(i => i !== c.a && S.players.some(p => p.id === i));
  const testa = `<div class="testa">${ICONE[c.k]}<h2>${NOMI[c.k]}</h2></div>${c.au ? `<p>${locale ? 'Questa è una delle vostre' : `Questa l'ha scritta <b>${nome(c.au)}</b>`}</p>` : ''}`;
  const ok = (t = 'Fatto, avanti') => `<button class="b" data-f="avanti">${t}</button>`;
  const salta = '<button class="testo" data-f="avanti">Salta questa</button>';
  let corpo = '', tasti = '', cl = '';
  const fr = t => `<p class="frase ${t.length > 110 ? 'lunga' : ''}">${t}</p>`, paga = t => `<p class="paga">${t}</p>`;
  if (c.k === 'duello') { corpo = fr(testo(c)) + paga(`Chi perde beve ${sorsi(c.n)} e torna indietro di 2.`);
    tasti = `<p><b>Chi ha perso?</b></p>` + elenco('perde', [c.a, c.b]) + salta; }
  else if (c.k === 'voto') { corpo = fr(testo(c)) + paga('Contate fino a tre e puntate tutti il dito su una persona. Ognuno beve un sorso per ogni dito che ha addosso, massimo 4.'); tasti = ok() + salta; }
  else if (c.k === 'regola') { corpo = fr(testo(c)) + paga('Vale per tutti da subito, finché non escono altre tre regole. La ritrovi in "Regole".'); tasti = '<button class="b" data-f="regolaok">Vale da adesso</button>' + salta; }
  else if (c.k === 'virus') { corpo = fr(testo(c)) + paga(`Vale finché ${A} non ha giocato altri due turni. Gli altri controllano.`); tasti = '<button class="b" data-f="virusok">Contagia</button>' + salta; }
  else if (c.k === 'obbligo' || c.k === 'verita') { corpo = `<p><b>${c.k === 'obbligo' ? 'Tocca a' : 'Risponde'} ${A}</b></p>` + fr(testo(c)) + paga(`${c.k === 'obbligo' ? 'Se lo fai' : 'Se rispondi'} vai avanti di 1 casella. Se non vuoi, bevi 3 sorsi.`);
    tasti = `<button class="b" data-f="coraggio">${c.k === 'obbligo' ? 'L\'ha fatto' : 'Ha risposto'}</button><button class="b v" data-f="avanti">Non vuole: beve 3</button>`; }
  else if (c.k === 'bomba') {
    if (conto?.st === 'on') { cl = 'miccia batte'; return `<div class="velo"><div class="scontrino ${cl}"><div class="testa">${ICONE.bomba}<h2>Passa!</h2></div>${fr(testo(c))}<div class="conto">${ICONE.bomba}</div></div></div>`; }
    if (conto?.st === 'bum') { cl = 'miccia'; corpo = '<p class="conto" style="font-size:72px">Boom</p>' + fr('Chi ha il telefono in mano beve 4 sorsi.'); tasti = '<button class="b c" data-f="avanti">Bevuto, avanti</button>'; }
    else { corpo = fr(testo(c)) + paga(`Accendi la miccia. Comincia ${A}: risponde e passa subito il telefono a chi ha accanto. Quando scoppia, chi lo ha in mano beve 4 sorsi.`); tasti = '<button class="b" data-f="accendi">Accendi la miccia</button>' + salta; } }
  else if (c.k === 'pacco') {
    if (!c.o) { corpo = fr(`C'è un pacco per <b>${A}</b>. Dentro c'è una cosa buona o una cattiva. Lo apre o lo fa aprire a un altro?`); tasti = `<button class="b" data-f="apri" data-x="${c.a}">Lo apre ${A}</button><p><b>Oppure lo dà a</b></p>` + elenco('apri', altri); }
    else { corpo = `<p><b>Apre ${nome(c.o)}</b></p>` + fr(esc(PACCHI[c.i][0])); tasti = ok(); } }
  else if (c.k === 'bevi') { corpo = fr(testo(c)); tasti = ok('Bevuto, avanti') + salta; }
  else if (c.k === 'giro') { corpo = fr(testo(c)) + paga(`Risponde per primo ${A}, poi uno alla volta gli altri in senso orario.`); tasti = ok() + salta; }
  else if (c.k === 'bar') { corpo = fr(`<b>${A}</b> sceglie una persona. Bevono insieme uno shot, o 3 sorsi a testa.`); tasti = elenco('avanti', altri) + salta; }
  else if (c.k === 'taxi') { corpo = fr(`<b>${A}</b> trova un passaggio: avanti di 3. L'ultimo in classifica beve 2.`); tasti = '<button class="b" data-f="sposta" data-x="3">Sali</button>'; }
  else if (c.k === 'giacca') { corpo = fr(`<b>${A}</b> ha perso la giacca: indietro di 3 e beve 2.`); tasti = '<button class="b" data-f="sposta" data-x="-3">Torna a cercarla</button>'; }
  else if (c.k === 'buttafuori') { corpo = fr(`Il buttafuori caccia <b>${A}</b>: beve 2 e torna alla casella ${FILA}.`); tasti = '<button class="b" data-f="fuori">Torna in fila</button>'; }
  else if (c.k === 'scambio') { corpo = fr(`<b>${A}</b> scambia il posto con chi vuole. L'altro beve 2.`); tasti = elenco('scambia', altri) + '<button class="testo" data-f="avanti">Resta dov\'è</button>'; }
  const sec = c.k !== 'virus' && +(/(\d+) secondi/.exec(c.t || '')?.[1] || 0);
  if (sec >= 10 && sec <= 120) corpo += `<button class="b g" data-f="timer" data-x="${sec}"><span id="timer">Fai partire ${sec} secondi</span></button>`;
  if (!posso) tasti = `<p class="attesa">Decide ${A}</p>`;
  return `<div class="velo"><div class="scontrino ${cl}">${testa}${corpo}${tasti}</div></div>`;
}

/* ---------- missioni ---------- */
const miss = (mid, t) => { if (mid >= 1000) { const c = (S.carte || []).find(x => x.id === mid - 1000); return `Con <b>${nome(t)}</b>: ${c ? esc(c.t) : 'missione tolta, cambiala'}`; } const m = MISSIONI[mid]; return m ? esc(m[1]).replace(/\{T\}/g, `<b>${nome(t)}</b>`) : ''; };
function voceLog(e) {
  const b = nome(e.by), w = nome(e.who);
  return { fatta: `<b>${b}</b> ha fregato <b>${w}</b>: ${miss(e.mid, e.who)}`, sgamata: `<b>${b}</b> ha sgamato <b>${w}</b>, che beve 3`, innocente: `<b>${b}</b> ha accusato <b>${w}</b> per niente e beve 2`, cambio: `<b>${b}</b> ha cambiato missione${e.gr ? '' : ' e beve 2'}` }[e.t] || '';
}
const classifica = () => S.players.filter(p => p.ph).map(p => [p.id, S.inf.pts[p.id] || 0]).sort((a, b) => b[1] - a[1]);
const barre = a => `<ul class="barre">${a.map(([i, v]) => `<li>${tappo(G(i), esc)}<span>${nome(i)}</span><span>${v}</span></li>`).join('')}</ul>`;
function htmlInf() {
  const f = S.inf, fine = f.st === 'end';
  let h;
  if (fine) {
    const cl = classifica(), pt = n => n === 1 ? '1 punto' : `${n} punti`, max = cl[0]?.[1], v = cl.filter(x => x[1] === max);
    h = `<h1 style="font-size:40px">${v.length > 1 ? 'Pareggio' : `${nome(v[0][0])} vince la serata`}</h1><p style="margin:12px 0 18px">${v.length > 1 ? 'Chi è in testa distribuisce' : 'Distribuisce'} 5 sorsi come vuole.</p>${barre(cl.map(([i, n]) => [i, pt(n)]))}
    <h2 class="sez">Le missioni di tutti</h2><ul class="log">${(f.reveal || []).map(m => `<li>${tappo(G(m.p), esc)}<span>${miss(m.mid, m.t)} <b>${{ fatta: 'Riuscita.', sgamata: 'Sgamata.', on: 'Mai riuscita.' }[m.s]}</b></span></li>`).join('')}</ul>${comando() ? '<div class="col" style="margin-top:22px"><button class="b g" data-f="infset">Nuova partita</button></div>' : ''}`;
  } else {
    h = `<h1 style="font-size:36px">Le tue missioni</h1><p style="margin:8px 0 16px">Falle senza farti scoprire. Tocca una missione per leggerla.</p>
    ${avvisi() || DEMO ? '' : `<div style="margin-bottom:14px">${invitoAvvisi()}</div>`}<div class="miss">${S.mine.map(m => aperte.has(m.id) ? `<article class="mis ap"><p class="frase">${miss(m.mid, m.t)}</p><button class="b" data-f="fatta" data-x="${m.id}">Ce l'ho fatta</button><div class="riga"><button class="b v" data-f="copri" data-x="${m.id}">Copri</button><button class="b v" data-f="cambia" data-x="${m.id}">${S.gratis ? 'Cambia gratis' : 'Cambia, bevo 2'}</button></div></article>`
      : `<button class="mis chiusa" data-f="scopri" data-x="${m.id}">${tappo(G(m.t), esc)}<span><span class="grosso" style="font-size:21px">Bersaglio: ${nome(m.t)}</span><br>Tocca per leggere</span></button>`).join('')}</div>
    <div class="col" style="margin-top:16px"><button class="b g" data-f="sgama">Ti ho sgamato!</button>${comando() ? '<button class="b v" data-f="lancia">Fai partire un round per tutti</button>' : ''}</div>
    <h2 class="sez">Classifica</h2>${barre(classifica().map(([i, n]) => [i, n === 1 ? '1 punto' : `${n} punti`]))}
    <h2 class="sez">Ultimi colpi bassi</h2>${f.log.length ? `<ul class="log">${f.log.slice(0, 12).map(e => `<li>${tappo(G(e.by), esc)}<span>${voceLog(e)}</span></li>`).join('')}</ul>` : '<p>Ancora niente.</p>'}
    ${comando() ? '<button class="testo" data-f="fineinf" style="margin-top:18px;padding-left:0">Chiudi la partita e svela tutto</button>' : ''}`;
  }
  return `<div class="inf-p"><div class="wrap">${h}</div></div><div class="banco" style="border-radius:0;padding-top:0"><div>${schede('inf')}</div></div>`;
}
let prossimo = 0;
function sceltaRound() {
  const L = S.inf.lvl, usati = S.inf.used || [], tutti = Object.entries(ROUND).flatMap(([k, a]) => a.map((r, i) => [k, i, r[0]])).filter(r => r[2] <= L && (L < 3 || r[2] > 1 || ['patto', 'riflessi'].includes(r[0])));
  const ult = S.inf.last?.k, liberi = tutti.filter(r => !usati.includes(r[0] + r[1]) && r[0] !== ult), tipi = [...new Set((liberi.length ? liberi : tutti).map(r => r[0]))], k = caso(tipi);
  return caso((liberi.length ? liberi : tutti).filter(r => r[0] === k));
}
function forseRound() {
  const f = S?.inf; if (!f || f.st !== 'on' || f.round || ora() < f.next || Date.now() < prossimo || (S.board?.card)) return;
  prossimo = Date.now() + 6000; const [k, i] = sceltaRound(); chiama('round', { p_k: k, p_i: i });
}
const TITOLI = { punta: 'Dito puntato', quanti: 'Quanti di voi', autore: 'Chi l\'ha scritto', patto: 'Il patto', riflessi: 'Riflessi', giuria: 'Giuria' };
const dom = q => q.k === 'giuria' ? '' : esc(ROUND[q.k]?.[q.i]?.[1]);
let bozza = {}, rif = null;
function htmlRound() {
  const q = S.inf.round, altri = S.players.filter(p => p.ph && p.id !== io.pid).map(p => p.id);
  if (bozza.id !== q.id + '-' + q.ph) bozza = { id: q.id + '-' + q.ph, g: Math.round(S.players.length / 2) };
  const testa = `<div class="testa">${ICONE[{ punta: 'voto', quanti: 'giro', autore: 'verita', patto: 'scambio', riflessi: 'obbligo', giuria: 'regola' }[q.k]]}<h2>${TITOLI[q.k]}</h2></div>`;
  const fr = t => `<p class="frase">${t}</p>`; let c;
  const salto = comando() ? '<button class="testo" data-f="ferma">Non aspettare gli altri</button>' : '';
  if (q.ex?.includes(io.pid)) c = fr(q.k === 'giuria' ? 'Gli altri stanno decidendo chi ha ragione.' : 'Questa la fa solo chi aveva il gioco aperto.') + salto;
  else if (S.done) c = fr('Risposta inviata.') + '<p class="attesa">Aspettiamo gli altri</p>' + salto;
  else if (q.k === 'punta') c = fr(dom(q)) + '<p>Il voto è segreto. Il più votato beve un sorso per voto, massimo 4.</p>' + elenco('risp', S.players.filter(p => p.ph).map(p => p.id));
  else if (q.k === 'quanti') c = fr(dom(q)) + `<p>La risposta è anonima. Poi indovina quanti hanno detto sì: chi sbaglia di più beve 3.</p><div class="scelte"><button data-f="si" data-x="1" aria-pressed="${bozza.y === true}">Sì</button><button data-f="si" data-x="0" aria-pressed="${bozza.y === false}">No</button></div>
    <div class="riga" style="align-items:center"><button class="b v" data-f="g" data-x="-1" aria-label="Meno">−</button><span class="conto" style="font-size:56px">${bozza.g}</span><button class="b v" data-f="g" data-x="1" aria-label="Più">+</button></div><button class="b" data-f="quantiok" ${bozza.y == null ? 'disabled' : ''}>Conferma</button>`;
  else if (q.k === 'patto') c = fr('Rispetti o tradisci?') + '<p>Se rispettate tutti, bevete 1 a testa. Se tradisce uno solo, gli altri bevono 3. Se tradite in due o più, chi ha tradito beve 4.</p><button class="b" data-f="patto" data-x="0">Rispetto</button><button class="b v" data-f="patto" data-x="1">Tradisco</button>';
  else if (q.k === 'autore' && q.ph === 1) c = fr(dom(q)) + '<p>Ne esce una a caso e gli altri devono indovinare di chi è.</p><input id="frase" maxlength="140" autocomplete="off" aria-label="La tua risposta" placeholder="Scrivi qui"><button class="b" data-f="scritto">Invia in segreto</button>';
  else if (q.k === 'autore') c = `<p>${dom(q)}</p>` + fr(`«${esc(q.said)}»`) + '<p>Di chi è? Se è tua, vota un altro.</p>' + elenco('risp', altri);
  else if (q.k === 'giuria') c = `<p><b>${nome(q.ev.who)}</b> dice che non è andata così.</p>` + fr(`<b>${nome(q.ev.by)}</b>: ${miss(q.ev.mid, q.ev.who)}`) + '<button class="b" data-f="giuria" data-x="1">Missione valida</button><button class="b v" data-f="giuria" data-x="0">Non vale</button>';
  else if (q.k === 'riflessi') return `<div class="velo"><div class="scontrino">${testa}<p>Tocca appena diventa verde. L'ultimo beve 3. Chi tocca prima beve 3.</p><button class="riflesso ${rif?.via ? 'via' : ''}" data-r="1">${rif?.via ? 'Tocca!' : 'Aspetta…'}</button></div></div>`;
  return `<div class="velo"><div class="scontrino">${testa}<div class="tempo"><i></i></div>${c}</div></div>`;
}
setInterval(() => { const e = $('.tempo i'), q = S?.inf?.round; if (e && q) e.style.width = `${Math.max(0, Math.min(100, (q.end - ora()) / (q.dur || 180) * 100))}%`; }, 250);
function esito(q) {
  const r = q.res || {}, N = l => l.map(i => `<b>${nome(i)}</b>`).join(', '), bev = (l, n) => l.length === 1 ? `${N(l)} beve ${sorsi(n)}.` : `${N(l)} bevono ${sorsi(n)} a testa.`;
  if (q.k === 'punta') { const a = Object.entries(r.n || {}).sort((x, y) => y[1] - x[1]); if (!a.length) return '<p class="frase">Nessuno ha votato. Un sorso a testa.</p>';
    const v = a.filter(x => x[1] === a[0][1]).map(x => x[0]); return `<p>${dom(q)}</p><p class="frase">${bev(v, Math.min(4, a[0][1]))}</p>${barre(a.map(([i, n]) => [i, n === 1 ? '1 voto' : `${n} voti`]))}`; }
  if (q.k === 'quanti') { const g = Object.entries(r.g || {}); if (!g.length) return '<p class="frase">Nessuno ha risposto. Un sorso a testa.</p>'; const d = g.map(([i, n]) => [i, Math.abs(n - r.yes)]), m = Math.max(...d.map(x => x[1]));
    return `<p>${dom(q)}</p><p class="conto">${r.yes} su ${r.tot}</p><p class="frase">${m === 0 ? 'Avete indovinato tutti. Un sorso a testa.' : bev(d.filter(x => x[1] === m).map(x => x[0]), 3)}</p>${barre(g.map(([i, n]) => [i, `diceva ${n}`]))}`; }
  if (q.k === 'patto') { const a = Object.entries(r.a || {}), t = a.filter(x => x[1]).map(x => x[0]); return `<p class="frase">${!t.length ? 'Avete rispettato tutti. Un sorso a testa.' : t.length === 1 ? `${N(t)} ha tradito. Gli altri bevono 3 sorsi.` : `Avete tradito in troppi. ${bev(t, 4)}`}</p>`; }
  if (q.k === 'riflessi') { const a = Object.entries(r.ms || {}), falsi = a.filter(x => x[1] < 0).map(x => x[0]), ok = a.filter(x => x[1] >= 0).sort((x, y) => x[1] - y[1]);
    const u = ok.length > 1 ? [ok.at(-1)[0]] : [], tutti = [...falsi, ...u]; return `<p class="frase">${tutti.length ? bev(tutti, 3) : 'Nessun perdente. Un sorso a testa.'}</p>${barre([...ok.map(([i, n]) => [i, `${n} ms`]), ...falsi.map(i => [i, 'troppo presto'])])}`; }
  if (q.k === 'autore') { if (!r.author) return '<p class="frase">Nessuno ha scritto niente. Due sorsi a testa.</p>'; const v = Object.entries(r.votes || {}).filter(x => x[0] !== r.author), g = v.filter(x => x[1] === r.author).map(x => x[0]), s = v.filter(x => x[1] !== r.author).map(x => x[0]);
    return `<p>«${esc(q.said)}»</p><p class="frase">Era di <b>${nome(r.author)}</b>.</p><p class="frase">${g.length ? `${nome(r.author)} beve 2. ` : ''}${s.length ? bev(s, 2) : ''}</p>`; }
  if (q.k === 'giuria') { const no = r.no > r.si; return `<p class="frase">${no ? `Missione bocciata: <b>${nome(q.ev.by)}</b> perde i 2 punti e beve 3 sorsi.` : `Missione valida: <b>${nome(q.ev.who)}</b> beve 4 sorsi .`}</p><p>${r.si} per valida, ${r.no} contro</p>`; }
  return '';
}

/* ---------- cosa mostrare sopra a tutto ---------- */
const segna = k => { visti.add(k); mem.set('visti', [...visti].slice(-150)); };
const K = x => `${io?.code}-${S.inf?.g}-${x}`;
function sopra() {
  const v = (h) => `<div class="velo" ${foglio ? 'data-f="chiudi" data-solo="1"' : ''}><div class="scontrino">${h}</div></div>`, f = S?.inf;
  if (S && !locale && f?.st === 'on') {
    const acc = f.acc.find(a => a.who === io.pid);
    if (acc) return v(`<div class="testa">${tappo(G(acc.by), esc)}<h2>Sgamato?</h2></div><p class="frase"><b>${nome(acc.by)}</b> dice che stai facendo una missione. Se è vero, tocca quale e bevi 3.</p>${S.mine.map(m => `<button class="b v" style="font-size:16px" data-f="ammetti" data-x="${m.id}" data-a="${acc.id}"><span>${miss(m.mid, m.t)}</span></button>`).join('')}<button class="b" data-f="nega" data-a="${acc.id}">Si sbaglia, beve 2</button>`);
    if (f.round) return htmlRound();
    if (f.last && !visti.has(K('r' + f.last.id))) return v(`<div class="testa"><h2>${TITOLI[f.last.k]}</h2></div>${esito(f.last)}<button class="b" data-f="visto" data-x="r${f.last.id}">Chiudi</button>`);
    const e = f.log.find(e => !visti.has(K('e' + e.id)) && ((e.t === 'fatta' || e.t === 'innocente') && e.who === io.pid || ['innocente', 'sgamata'].includes(e.t) && e.by === io.pid));
    if (e) {
      const ok = t => `<button class="b" data-f="visto" data-x="e${e.id}">${t}</button>`;
      if (e.t === 'fatta') return v(`<div class="testa">${tappo(G(e.by), esc)}<h2>Fregato</h2></div><p>La missione di <b>${nome(e.by)}</b> era</p><p class="frase">${miss(e.mid, e.who)}</p><p class="paga">Bevi 3 sorsi.</p>${ok('Ho bevuto')}${e.cont ? '' : `<button class="testo" data-f="contesta" data-x="${e.id}">Non è vero, chiamo la giuria</button>`}`);
      if (e.t === 'sgamata') return v(`<div class="testa">${tappo(G(e.who), esc)}<h2>Preso</h2></div><p class="frase">Avevi ragione. La missione era: ${miss(e.mid, e.tg)}</p><p class="paga">${nome(e.who)} beve 3 e tu prendi 1 punto.</p>${ok('Chiudi')}`);
      return e.by === io.pid ? v(`<div class="testa">${tappo(G(e.who), esc)}<h2>Innocente</h2></div><p class="frase">${nome(e.who)} non stava facendo una missione. Bevi 2.</p>${ok('Ho bevuto')}`) : (segna(K('e' + e.id)), sopra());
    }
  }
  if (S && vista === 'tab' && S.board?.card && !animando) return htmlCarta();
  if (S && vista === 'tab' && S.board?.st === 'end' && !animando && foglio?.t !== 'x' && !visti.has('w' + S.board.roll.id)) return v(`<div class="testa">${ICONE.kebab}<h2>${nome(S.board.win)} ha vinto</h2></div><p class="frase">Distribuisce 5 sorsi.</p>${barre(S.board.order.filter(i => S.players.some(p => p.id === i)).map(i => [i, S.board.pos[i] || 0]).sort((a, b) => b[1] - a[1]).map(([i, n]) => [i, n >= FINE ? 'arrivo' : `casella ${n}`]))}${comando() ? '<button class="b" data-f="rigioca">Rigioca</button>' : ''}<button class="testo" data-f="vistow">Chiudi</button>`);
  if (!foglio) return '';
  const chi = '<button class="testo" data-f="chiudi">Chiudi</button>', liv = k => `<div class="liv">${LIVELLI.map(([n, t, d]) => `<button data-f="liv" data-k="${k}" data-x="${n}" aria-pressed="${livello[k] === n}"><b>${t}</b>${d}</button>`).join('')}</div>`;
  if (foglio.t === 'regole') return v(`<div class="testa">${ICONE.regola}<h2>In vigore</h2></div>${S.board.rules.length + S.board.virus.length ? `<ul class="regole">${S.board.rules.map(r => `<li>${testo(r)}</li>`).join('')}${S.board.virus.map(r => `<li>${testo(r)} <b>Ancora ${r.left === 1 ? 'un turno' : `${r.left} turni`}.</b></li>`).join('')}</ul>` : '<p class="frase">Nessuna regola per ora. Arrivano con le caselle Regola e Virus.</p>'}<h3 style="font-size:22px">Cosa fanno le caselle</h3><ul class="guida">${Object.keys(SPIEGA).map(k => `<li>${ICONE[k]}<span><b>${NOMI[k]}.</b> ${SPIEGA[k]}</span></li>`).join('')}</ul>${chi}`);
  if (foglio.t === 'spiega' && NOMI[foglio.k]) return v(`<div class="testa">${ICONE[foglio.k]}<h2>${NOMI[foglio.k]}</h2></div><p class="frase lunga">${SPIEGA[foglio.k]}</p><button class="b" data-f="chiudi">Ho capito</button>`);
  if (foglio.t === 'tabset') return v(`<div class="testa"><h2>Il tabellone</h2></div><p>Scegli il livello</p>${liv('tab')}<button class="b" data-f="inizia">Inizia</button>${chi}`);
  if (foglio.t === 'infset') return v(`<div class="testa"><h2>Colpo Basso</h2></div><p>Tre missioni segrete a testa.</p>${liv('inf')}<p><b>Un round per tutti ogni</b></p><div class="riga">${[5, 10, 20].map(n => `<button class="b ${ogni === n ? '' : 'v'}" data-f="ogni" data-x="${n}">${n} min</button>`).join('')}</div><button class="b g" data-f="iniziainf">Distribuisci le missioni</button>${chi}`);
  if (foglio.t === 'sgama') return v(`<div class="testa">${ICONE.voto}<h2>Chi accusi?</h2></div><p>Se stava facendo una missione beve 3 e tu prendi un punto. Se no bevi 2 tu.</p>${elenco('accusa', S.players.filter(p => p.ph && p.id !== io.pid).map(p => p.id))}${chi}`);
  if (foglio.t === 'conferma') return v(`<p class="frase">${foglio.d}</p><button class="b" data-f="${foglio.f}" data-x="${foglio.x ?? ''}" data-ok="1">${foglio.b}</button>${chi}`);
  if (foglio.t === 'carta') { const mie = (S.carte || []).map((c, i) => ({ ...c, i })).filter(c => locale || c.p === io.pid || S.host === io.pid && foglio.tutte); return v(`<div class="testa"><h2>Le vostre domande</h2></div><p>${tipo === 'missione' ? 'Una missione segreta. Il bersaglio lo sceglie il gioco: entra dalla prossima partita di Colpo Basso.' : 'Escono a caso durante il tabellone.'} ${locale ? '' : 'Si cancellano quando chiudi la lobby.'}</p>
    <div class="scelte">${TIPI().map(k => `<button data-f="tipo" data-x="${k}" aria-pressed="${tipo === k}">${ICONE[k] || ICONE.buttafuori}${nomeTipo(k)}</button>`).join('')}</div>
    <textarea id="testoc" rows="3" maxlength="160" aria-label="Testo" placeholder="${esc(ESEMPI[tipo])}"></textarea><button class="b" data-f="salvacarta">Aggiungi</button>
    ${mie.length ? `<ul class="mie">${mie.map(c => `<li><span><b>${nomeTipo(c.k)}.</b> ${esc(c.t)}</span><button data-f="toglicarta" data-x="${locale ? c.i : c.id}" aria-label="Togli questa">×</button></li>`).join('')}</ul>` : ''}<button class="b v" data-f="chiudi">${mie.length ? 'Ho finito' : 'Per ora no'}</button>`); }
  if (foglio.t === 'avvisi') return v(`<div class="testa"><h2>Notifiche</h2></div>${htmlAvvisi()}${chi}`);
  if (foglio.t === 'aggiungi') return v(`<label>Nome di chi gioca senza telefono<input id="nuovo" maxlength="14" autocomplete="off"></label><button class="b" data-f="aggiungi">Aggiungi</button>${chi}`);
  return '';
}

let tipo = 'obbligo';
const TIPI = () => ['obbligo', 'verita', 'voto', 'giro', 'regola', 'bevi', ...(locale ? [] : ['missione'])], nomeTipo = k => k === 'missione' ? 'Missione' : NOMI[k];
const ESEMPI = { obbligo: 'Es. Racconta cosa è successo a Ferragosto', verita: 'Es. Ti piaceva davvero la tua ex?', voto: 'Es. Chi ha rovinato la vacanza?', giro: 'Es. Difetti di Marco. Chi si blocca beve 2.', regola: 'Es. Vietato parlare di esami. Chi lo fa beve 1.', bevi: 'Es. Beve chi era a quella festa.', missione: 'Es. Fagli dire cosa pensa di Marco' };

/* ---------- pagine ---------- */
function qr(t) { try { const q = window.qrcode(0, 'M'); q.addData(t); q.make(); return q.createSvgTag({ cellSize: 4, margin: 0, scalable: true }); } catch { return ''; } }
const link = () => `${location.origin}${location.pathname}#${S.code}`;
function htmlHome() {
  const nm = esc(mem.get('nome') || ''), h = location.hash.slice(1).toUpperCase(), cod = /^[A-Z]{5}$/.test(h) ? h : '';
  const v = vista === 'home' && cod ? 'entra' : vista;
  const sotto = v === 'crea' ? `<form class="col" data-s="crea"><label>Come ti chiami?<input id="nome" maxlength="14" autocomplete="off" value="${nm}"></label><button class="b g">Crea la lobby</button><button type="button" class="testo" data-f="home">Indietro</button></form>`
    : v === 'entra' ? `<form class="col" data-s="entra"><label>Codice della lobby<input id="cod" class="cod" maxlength="5" autocomplete="off" autocapitalize="characters" spellcheck="false" value="${cod}"></label><label>Come ti chiami?<input id="nome" maxlength="14" autocomplete="off" value="${nm}"></label><button class="b g">Entra</button><button type="button" class="testo" data-f="home">Indietro</button></form>`
    : v === 'passa' ? `<form class="col" data-s="passa"><label>Codice della lobby<input id="cod" class="cod" maxlength="5" autocomplete="off" autocapitalize="characters" spellcheck="false"></label><label>Codice di 6 cifre<input id="pin6" class="cod" maxlength="6" inputmode="numeric" autocomplete="off"></label><button class="b g">Continua qui</button><button type="button" class="testo" data-f="home">Indietro</button></form>`
    : v === 'locale' ? `<form class="col" data-s="locale"><label>Chi gioca? Un nome alla volta<input id="nuovoloc" maxlength="14" autocomplete="off"></label><button class="b c">Aggiungi</button>${loc.length ? `<ul class="gente">${loc.map((n, i) => `<li>${tappo({ n, c: i }, esc)}<span>${esc(n)}</span><button type="button" data-f="togliloc" data-x="${i}" aria-label="Togli ${esc(n)}">×</button></li>`).join('')}</ul>` : ''}<button type="button" class="b g" data-f="vialoc" ${loc.length < 2 ? 'disabled' : ''}>Al tabellone</button><button type="button" class="testo" data-f="home">Indietro</button></form>`
    : `<div class="col">${DEMO ? '' : '<button class="b g" data-f="p" data-x="crea">Crea una lobby</button><button class="b c" data-f="p" data-x="entra">Entra con un codice</button>'}<button class="b ${DEMO ? 'g' : 'v'}" data-f="p" data-x="locale">Gioca con un telefono solo</button>${IOS && DAHOME ? '<button class="testo" data-f="p" data-x="passa">Sono già in una lobby da Safari</button>' : IOS && !DEMO ? '<button class="testo" data-f="avvisi">Su iPhone, per le notifiche fai così</button>' : ''}</div>`;
  return `<div class="home"><div class="poster">${BICCHIERE}</div><div class="wrap"><h1>Ultimo Giro</h1><p style="margin:10px 0 18px">${v === 'home' ? 'Un tabellone per tutti e missioni segrete su ogni telefono.' : ''}</p>${sotto}</div></div>`;
}
let loc = mem.get('nomi') || [];
function htmlLobby() {
  const c = comando(), tel = S.players.filter(p => p.ph).length, b = S.board, f = S.inf;
  const testa = locale ? '<h1 style="font-size:40px">Ultimo Giro</h1>' : `<div class="braccialetto"><div style="flex:1"><b>Codice</b><div class="codice">${S.code}</div></div><div class="qr">${qr(link())}</div></div><button class="b c" data-f="invita">Manda il link agli altri</button>`;
  return `<div class="lobby"><div class="wrap col" style="gap:16px">${testa}
  <ul class="gente">${S.players.map(p => `<li>${tappo(p, esc)}<span>${esc(p.n)}${p.id === S.host && !locale ? '<small>ha il comando</small>' : p.ph || locale ? '' : '<small>senza tel.</small>'}</span>${c && !locale && p.id !== io.pid ? `<button data-f="caccia" data-x="${p.id}" aria-label="Togli ${esc(p.n)}">×</button>` : ''}</li>`).join('')}</ul>
  ${c && !locale ? '<button class="testo" data-f="nuovo" style="justify-self:start;padding-left:0">Aggiungi qualcuno senza telefono</button>' : ''}
  ${c && !locale ? `<button class="b v" data-f="porta" data-x="${S.aperta ? 0 : 1}">${S.aperta ? 'Ci siamo tutti: chiudi l\'ingresso' : 'Ingresso chiuso: riapri'}</button>` : ''}
  <section class="gioco"><h2>Il tabellone</h2><p>Si tira il dado. Ogni casella è una sfida, vince chi arriva per primo al kebab.</p>${b ? '<button class="b" data-f="vai" data-x="tab">Vai al tabellone</button>' : ''}${c ? `<button class="b ${b ? 'v' : ''}" data-f="tabset" ${S.players.length < 2 ? 'disabled' : ''}>${b ? 'Ricomincia da capo' : S.players.length < 2 ? 'Servono almeno 2 persone' : 'Inizia'}</button>` : b ? '' : '<p><b>Lo fa partire chi ha il comando.</b></p>'}</section>
  ${invitoAvvisi()}<button class="b c" data-f="carta">Aggiungi le vostre domande${S.carte?.length ? ` (${S.carte.length})` : ''}</button>
  ${locale ? '' : `<section class="gioco inf"><h2>Colpo Basso</h2><p>Ognuno ha tre missioni segrete contro gli altri. Si può giocare insieme al tabellone.</p>${f ? '<button class="b c" data-f="vai" data-x="inf">Vai alle missioni</button>' : ''}${c && f?.st !== 'on' ? `<button class="b g" data-f="infset" ${tel < 3 ? 'disabled' : ''}>${tel < 3 ? 'Servono almeno 3 telefoni' : f ? 'Nuova partita' : 'Inizia'}</button>` : f || c ? '' : '<p><b>La fa partire chi ha il comando.</b></p>'}</section>`}
  <div class="riga">${!c ? '<button class="testo" data-f="comando">Prendi il comando</button>' : ''}${c && !locale ? '<button class="testo" data-f="finelobby">Chiudi la lobby</button>' : ''}<button class="testo" data-f="via">${locale ? 'Torna all\'inizio' : 'Esci dalla lobby'}</button></div></div></div>`;
}
let chApp = '', chSopra = '';
function disegna() {
  let h, tab = S && vista === 'tab' && S.board;
  const app = $('#app');
  if (!S) h = htmlHome(); else if (tab) h = htmlTab(); else if (vista === 'inf' && S.inf) h = htmlInf(); else h = htmlLobby();
  if (h !== chApp) {
    const id = document.activeElement?.id, val = id && document.activeElement.value, cambia = ultimaVista !== vista;
    app.innerHTML = h; chApp = h; if (id && $('#' + id, app)) { const e = $('#' + id, app); if (val && !e.value) e.value = val; e.focus(); }
    if (cambia) scrollTo(0, 0);
  }
  if (tab) {
    const r = S.board.roll, prima = ultimaVista !== 'tab';
    if (rollVisto === null) rollVisto = r?.id || 0;
    if (r && r.id !== rollVisto && !animando) { ultimaVista = vista; pulisci(); animaTiro(r); return; }
    if (!animando) { banco(); const c = posa(); if (prima || S.board.roll) inquadra(c, !prima); }
  }
  ultimaVista = vista;
  const q = S?.inf?.round;
  if (q?.k === 'riflessi' && !S.done && !locale) preparaRiflessi(q); else if (rif) { clearTimeout(rif.t); rif = null; }
  const s = sopra();
  if (s !== chSopra) {
    const era = $('#frase')?.value, eraC = $('#testoc')?.value, uguale = chSopra && s && $('.scontrino .testa')?.textContent === (s.match(/<h2>(.*?)<\/h2>/)?.[1]);
    $('#sopra').innerHTML = s; chSopra = s; if (era && $('#frase')) $('#frase').value = era; if (eraC && $('#testoc')) $('#testoc').value = eraC;
    if (uguale) { const e = $('#sopra .scontrino'); if (e) e.style.animation = 'none'; }
    else if (s && !locale && S?.inf && !foglio) vibra(120);
    if (!uguale) $('#sopra input, #sopra textarea')?.focus();
  }
  document.body.style.overflow = s ? 'hidden' : ''; if (S) sveglio();
}
function pulisci() { $('#sopra').innerHTML = ''; chSopra = ''; document.body.style.overflow = ''; }
function preparaRiflessi(q) {
  if (rif?.id === q.id) return; rif = { id: q.id, via: 0 };
  rif.t = setTimeout(() => { if (!rif) return; rif.via = performance.now(); const e = $('.riflesso'); if (e) { e.classList.add('via'); e.textContent = 'Tocca!'; } bip(900, .1); }, Math.max(1500, (q.go - ora()) * 1000));
}
const rispondi = v => { const q = S.inf.round; return chiama('answer', { p_rid: q.id, p_ph: q.ph, p_val: v }); };
const conferma = (d, b, f, x) => { foglio = { t: 'conferma', d, b, f, x }; disegna(); };

/* ---------- azioni ---------- */
const F = {
  home() { vista = 'home'; history.replaceState(null, '', location.pathname); disegna(); }, p(x) { vista = x; disegna(); $('#app input')?.focus(); },
  togliloc(x) { loc.splice(+x, 1); mem.set('nomi', loc); disegna(); },
  vialoc() { locale = true; S = { v: 1, bv: 0, carte: mem.get('carte') || [], code: '', host: 'p0', players: loc.map((n, i) => ({ id: 'p' + i, n, c: i, ph: false })), board: null, inf: null, mine: [] }; vista = 'lobby'; foglio = { t: 'tabset' }; disegna(); },
  vai(x) { vista = x; foglio = null; disegna(); }, chiudi() { foglio = null; disegna(); },
  timer: x => timer(+x), spiega(x) { foglio = { t: 'spiega', k: x }; disegna(); },
  regole() { foglio = { t: 'regole' }; disegna(); }, tabset() { foglio = { t: 'tabset' }; disegna(); }, infset() { foglio = { t: 'infset' }; disegna(); },
  liv(x, e) { livello[e.dataset.k] = +x; disegna(); }, ogni(x) { ogni = +x; disegna(); },
  inizia: nuovaPartita, rigioca() { livello.tab = S.board.lvl; return nuovaPartita(); }, tira,
  vistow() { segna('w' + S.board.roll.id); disegna(); },
  avanti: () => chiudi(), perde: x => chiudi(b => muovi(b, x, -2)), coraggio: () => chiudi((b, c) => muovi(b, c.a, 1)),
  regolaok: () => chiudi((b, c) => { b.rules = [...b.rules, c].slice(-3); }), virusok: () => chiudi((b, c) => b.virus.push({ ...c, p: c.a, left: 2 })),
  sposta: x => chiudi((b, c) => muovi(b, c.a, +x)), fuori: () => chiudi((b, c) => { b.pos[c.a] = FILA; }),
  scambia: x => chiudi((b, c) => { [b.pos[c.a], b.pos[x]] = [b.pos[x], b.pos[c.a]]; }),
  apri(x) { const b = copia(), i = Math.floor(Math.random() * PACCHI.length); Object.assign(b.card, { o: x, i }); muovi(b, x, PACCHI[i][1]); return salva(b); },
  accendi,
  async invita() { const d = { title: 'Ultimo Giro', text: `Entra nella lobby ${S.code}`, url: link() }; try { if (navigator.share) await navigator.share(d); else { await navigator.clipboard.writeText(d.url); avvisa('Link copiato'); } } catch (e) { if (e.name !== 'AbortError') avvisa(`Il codice è ${S.code}`); } },
  async avvisi() { foglio = { t: 'avvisi' }; disegna(); if (PUSH && !chiave && !(IOS && !DAHOME) && Notification.permission !== 'denied') { try { chiave = await rpc('pushkey'); } catch { /* resta spento */ } if (!chiave) avvisa('Le notifiche non sono disponibili adesso. Riprova.'); disegna(); } },
  async attiva() { try { if (await Notification.requestPermission() !== 'granted') return disegna(); await iscrivi(); foglio = null; disegna(); avvisa('Notifiche attive'); } catch (e) { avvisa(e.regola ? e.message : 'Non sono riuscito ad attivarle. Riprova.'); } },
  async pin() { try { pin = (await rpc('move', firma())).pin; disegna(); } catch (e) { avvisa(e.message); } },
  ferma() { const q = S.inf.round; return chiama('stop', { p_rid: q.id, p_ph: q.ph }); },
  carta() { foglio = { t: 'carta' }; disegna(); }, tipo(x) { const t = $('#testoc').value; tipo = x; disegna(); $('#testoc').value = t; }, porta: x => chiama('door', { p_open: x === '1' }),
  async salvacarta() { const t = $('#testoc').value.trim(); if (!t) return avvisa('Scrivi qualcosa prima di aggiungere');
    if (locale) { S.carte = [...S.carte, { id: Date.now(), p: 'p0', k: tipo, t }].slice(-60); mem.set('carte', S.carte); S.v++; } else if (!await chiama('card', { p_k: tipo, p_t: t })) return;
    $('#testoc').value = ''; disegna(); avvisa('Aggiunta'); },
  async toglicarta(x) { if (locale) { S.carte = S.carte.filter((_, i) => i !== +x); mem.set('carte', S.carte); S.v++; disegna(); } else await chiama('uncard', { p_id: +x }); },
  async finelobby(_, e) { if (!e.dataset.ok) return conferma('Chiudi la lobby per tutti? Si cancellano partite, nomi e domande.', 'Chiudi la lobby', 'finelobby'); try { await rpc('end', firma()); esci(); avvisa('Lobby chiusa, cancellato tutto'); } catch (err) { foglio = null; disegna(); avvisa(err.regola ? err.message : 'Non sono riuscito a chiuderla. Riprova.'); } },
  nuovo() { foglio = { t: 'aggiungi' }; disegna(); }, async aggiungi() { const n = $('#nuovo').value; if (await chiama('add', { p_name: n })) { foglio = null; disegna(); } },
  async caccia(x, e) { if (!e.dataset.ok) return conferma(`Togliere ${nome(x)} dalla lobby?`, 'Togli', 'caccia', x); foglio = null; await chiama('kick', { p_who: x }); disegna(); },
  comando(_, e) { if (!e.dataset.ok) return conferma('Prendi il comando se chi ha creato la lobby non può più usare il telefono. Potrai avviare e chiudere le partite.', 'Prendi il comando', 'comando'); foglio = null; return chiama('host'); },
  async via(_, e) { if (locale) return esci(); if (!e.dataset.ok) return conferma('Esci dalla lobby? Perdi i tuoi punti e le tue missioni.', 'Esci', 'via'); try { await rpc('kick', firma({ p_who: io.pid })); } catch { /* esce lo stesso */ } esci(); },
  async iniziainf() { const d = MISSIONI.map((m, i) => [m[0], i]).filter(m => m[0] <= livello.inf && (livello.inf < 3 || m[0] > 1) && (livello.inf !== 2 || m[0] > 1 || m[1] % 2)).map(m => m[1]); const pool = {}; for (const [k, a] of Object.entries(ROUND)) pool[k] = a.map((x, i) => [x, i]).filter(([x]) => x[0] <= livello.inf && (livello.inf < 3 || x[0] > 1 || !x[1])).map(x => x[1]); for (const c of S.carte || []) if (c.k === 'missione') d.push(1000 + c.id, 1000 + c.id, 1000 + c.id); if (await chiama('inf_start', { p_lvl: livello.inf, p_every: ogni, p_deck: d, p_pool: pool })) { foglio = null; aperte.clear(); vista = 'inf'; disegna(); } },
  scopri(x) { aperte.add(+x); disegna(); }, copri(x) { aperte.delete(+x); disegna(); },
  fatta(x, e) { if (!e.dataset.ok) return conferma('Missione riuscita? Il bersaglio può contestarla e far votare gli altri.', 'Sì, riuscita', 'fatta', x); foglio = null; aperte.clear(); return chiama('mission', { p_id: +x, p_what: 'fatta' }); },
  cambia(x, e) { if (!e.dataset.ok) return conferma(S.gratis ? 'Il primo cambio è gratis. Dal secondo costa 2 sorsi.' : 'Bevi 2 sorsi e ricevi un\'altra missione.', S.gratis ? 'Cambia' : 'Bevo e cambio', 'cambia', x); foglio = null; aperte.clear(); return chiama('mission', { p_id: +x, p_what: 'cambio' }); },
  sgama() { foglio = { t: 'sgama' }; disegna(); }, async accusa(x) { foglio = null; if (await chiama('accuse', { p_who: x })) avvisa(`${G(x).n} deve rispondere`); disegna(); },
  ammetti: (x, e) => chiama('reply', { p_acc: +e.dataset.a, p_mission: +x }), nega: (_, e) => chiama('reply', { p_acc: +e.dataset.a }),
  visto(x) { segna(K(x)); disegna(); }, async contesta(x) { if (await chiama('contest', { p_ev: +x })) { segna(K('e' + x)); disegna(); } },
  lancia() { const [k, i] = sceltaRound(); return chiama('round', { p_k: k, p_i: i }); },
  async fineinf(_, e) { if (!e.dataset.ok) return conferma('Chiudi la partita? Escono la classifica e tutte le missioni segrete.', 'Svela tutto', 'fineinf'); foglio = null; await chiama('inf_end'); scrollTo(0, 0); },
  risp: x => rispondi({ p: x }), patto: x => rispondi({ f: x === '1' }), giuria: x => rispondi({ ok: x === '1' }),
  si(x) { bozza.y = x === '1'; disegna(); }, g(x) { bozza.g = Math.max(0, Math.min(S.players.filter(p => p.ph).length, bozza.g + +x)); disegna(); }, quantiok: () => rispondi({ y: bozza.y, g: bozza.g }),
  scritto() { const t = $('#frase').value.trim(); if (!t) return avvisa('Scrivi qualcosa prima di inviare'); return rispondi({ t }); },
};
let occupato = false;
document.addEventListener('click', async ev => {
  const e = ev.target.closest('[data-f]'); if (!e || (e.dataset.solo && ev.target !== e)) return;
  if (occupato) return; occupato = true; bip(520, .03);
  try { await F[e.dataset.f]?.(e.dataset.x, e); } finally { occupato = false; }
});
document.addEventListener('pointerdown', ev => {
  if (!ev.target.closest('[data-r]') || !rif || rif.fatto) return; ev.preventDefault(); rif.fatto = true;
  const ms = rif.via ? Math.round(performance.now() - rif.via) : -1; ev.target.textContent = ms < 0 ? 'Troppo presto' : `${ms} ms`; rispondi({ ms });
});
document.addEventListener('submit', async ev => {
  ev.preventDefault(); const t = ev.target.dataset.s;
  if (t === 'locale') { const n = $('#nuovoloc').value.trim(); $('#nuovoloc').value = ''; if (!n) return; if (loc.length >= 20) return avvisa('Massimo 20 persone'); if (loc.some(x => x.toLowerCase() === n.toLowerCase())) return avvisa(`C'è già ${n}`); loc.push(n); mem.set('nomi', loc); disegna(); $('#nuovoloc').focus(); return; }
  if (t === 'passa') { if (occupato) return; occupato = true; try { const e0 = await rpc('claim', { p_code: $('#cod').value, p_pin: $('#pin6').value }); if (e0.errore) return avvisa(e0.errore); io = e0; mem.set('io', io); S = null; vista = 'lobby'; ricevi(await rpc('get', firma({ p_v: 0 }))); foglio = { t: 'avvisi' }; F.avvisi(); } catch (e) { avvisa(e.message); } finally { occupato = false; } return; }
  const n = $('#nome').value.trim(); if (!n) return avvisa('Scrivi il tuo nome'); mem.set('nome', n);
  if (occupato) return; occupato = true;
  try { const e0 = await rpc(t === 'crea' ? 'create' : 'join', t === 'crea' ? { p_name: n } : { p_code: $('#cod').value, p_name: n }); if (e0.errore) return avvisa(e0.errore); io = e0; mem.set('io', io); S = null; vista = 'lobby'; foglio = t === 'crea' ? { t: 'carta' } : null; ricevi(await rpc('get', firma({ p_v: 0 }))); history.replaceState(null, '', location.pathname); }
  catch (e) { avvisa(e instanceof TypeError ? 'Sei senza connessione. Riprova quando torna.' : e.message); } finally { occupato = false; }
});
let rz; addEventListener('resize', () => { clearTimeout(rz); rz = setTimeout(() => { if (S && vista === 'tab') disegna(); }, 150); });
addEventListener('hashchange', () => { if (!S) disegna(); });
document.fonts?.ready.then(() => { if (S && vista === 'tab' && !animando) posa(); });

// Un link con un altro codice vince sulla lobby salvata.
const h = location.hash.slice(1).toUpperCase(); if (io && /^[A-Z]{5}$/.test(h) && h !== io.code) io = null;
if (io) vista = 'lobby';
if (!io) disegna(); else $('#app').innerHTML = '<div class="lobby"><div class="wrap"><p>Rientro nella lobby…</p></div></div>';
if (!DEMO) ciclo();
