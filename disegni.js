const s = (d, x = '') => `<svg viewBox="0 0 32 32" aria-hidden="true" ${x}>${d}</svg>`;
const f = 'fill="currentColor"', l = 'fill="none" stroke="currentColor" stroke-width="3.4" stroke-linecap="round" stroke-linejoin="round"';
export const ICONE = {
  duello: s(`<g ${l}><path stroke-width="4.200" d="M4 4l18 18M28 4 10 22"/><path d="M17 25l8-8M15 25l-8-8M23 23l5 5M9 23l-5 5"/></g>`),
  voto: s(`<path ${f} d="M12 3a2.500 2.500 0 0 1 5 0v11h1v-2a2.300 2.300 0 0 1 4.500 0v2h.500a2.200 2.200 0 0 1 4.400.500V22c0 5-3.500 8-8.400 8-4 0-6.500-1.700-8.300-5L5.500 17.500c-1.300-2.700 2-4.500 3.800-2.200L12 18.500z"/>`),
  regola: s(`<path ${f} fill-rule="evenodd" d="M16 2a14 14 0 1 0 0 28 14 14 0 0 0 0-28zM7 13h18v6H7z"/>`),
  virus: s(`<circle cx="16" cy="16" r="8" ${f}/><path ${l} d="M16 2v5M16 25v5M2 16h5M25 16h5M6 6l4 4M22 22l4 4M26 6l-4 4M10 22l-4 4"/>`),
  giro: s(`<path ${l} d="M27 16a11 11 0 1 1-3.500-8"/><path ${f} d="m28 2 .5 10-9.500-2.500z"/>`),
  obbligo: s(`<path ${f} d="M19 1 5 18h9l-2 13 15-18h-9z"/>`),
  verita: s(`<path ${f} d="M4 4h24a2 2 0 0 1 2 2v15a2 2 0 0 1-2 2H15l-8 7v-7H4a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2z"/>`),
  bomba: s(`<circle cx="13" cy="19" r="11" ${f}/><path ${l} d="m20 11 3-3c2-2 4 1 6-2"/>`),
  bevi: s(`<path ${f} fill-rule="evenodd" d="M5 3h22l-3 26H8zM8.500 6l.7 6h13.600l.7-6z"/>`),
  pacco: s(`<path ${f} d="M3 10h11.500v5H3zM17.500 10H29v5H17.500zM5 17h9.500v12H5zM17.500 17H27v12h-9.500z"/><path ${l} stroke-width="2.800" d="M16 9C9 9 8 2 12 3c3 .5 4 6 4 6s1-5.500 4-6c4-1 3 6-4 6z"/>`),
  bar: s(`<path ${f} fill-rule="evenodd" d="M7 7h18l-2.500 22h-13zM10.500 10l.6 6h9.800l.6-6z"/><path ${l} stroke-width="2.600" d="M24 3v0M16 2v0M8 3v0"/>`),
  taxi: s(`<path ${f} fill-rule="evenodd" d="M12 4h8v4h3l3 7c2 .3 3 1.500 3 3.500V25h-3a3.500 3.500 0 0 1-7 0h-6a3.500 3.500 0 0 1-7 0H3v-6.500C3 16.500 4 15.300 6 15l3-7h3zm-1 7-1.700 4H15v-4zm6 0v4h5.700L21 11z"/>`),
  buttafuori: s(`<path ${f} fill-rule="evenodd" d="M16 1c5 0 7 3 7 8s-2.500 9-7 9-7-4-7-9 2-8 7-8zM9 8v3h1c0 2 5 2 5 0h2c0 2 5 2 5 0h1V8z"/><path ${f} d="M2 31c0-7 4-11 9-12l5 5 5-5c5 1 9 5 9 12z"/>`),
  giacca: s(`<path ${l} d="M12 7a4 4 0 1 1 4 4v3L3 23c-1.500 1-.8 3 1 3h24c1.800 0 2.500-2 1-3L16 14"/>`),
  scambio: s(`<path ${l} d="M4 11h22M20 4l7 7-7 7M28 22H7M12 16l-6 6 6 6"/>`),
  kebab: s(`<path ${f} d="M15 1h2v4h7l-1.500 5h-13L8 5h7zM10 11.500h12L20.800 17h-9.600zM11.600 18.500h8.800L19 24h-6zM14 25.500h4L17 31h-2z"/>`),
};
export const DADO = n => {
  const p = { 1: [[16, 16]], 2: [[9, 9], [23, 23]], 3: [[9, 9], [16, 16], [23, 23]], 4: [[9, 9], [23, 9], [9, 23], [23, 23]],
    5: [[9, 9], [23, 9], [16, 16], [9, 23], [23, 23]], 6: [[9, 8], [23, 8], [9, 16], [23, 16], [9, 24], [23, 24]] }[n];
  return s(`<rect x="1" y="1" width="30" height="30" rx="7" fill="var(--carta)"/>${p.map(([x, y]) => `<circle cx="${x}" cy="${y}" r="3.200" fill="var(--ink)"/>`).join('')}`, 'class="dado"');
};
// Tappo a corona: la pedina di ognuno.
const CORONA = Array.from({ length: 42 }, (_, i) => { const a = i / 42 * Math.PI * 2, r = i % 2 ? 15.8 : 13.6; return `${(16 + r * Math.cos(a)).toFixed(1)},${(16 + r * Math.sin(a)).toFixed(1)}`; }).join(' ');
export const TINTE = ['#ffffff', '#ffd02e', '#7de0ff', '#ff9ec4', '#b6f05a', '#ff7a3d', '#c9a6ff', '#38c98f', '#e8b888', '#ff4f5e',
  '#4f8dff', '#f2f0a1', '#a8b3c7', '#d85fe0', '#00c2c7', '#c98a2b', '#ffc3a8', '#8f9f3a', '#9fd8c0', '#b0596b'];
export const tappo = (p, esc) => `<svg viewBox="0 0 32 32" class="tappo" aria-hidden="true"><polygon points="${CORONA}" fill="#1a1420"/><polygon points="${CORONA}" fill="${TINTE[p.c] || '#fff'}" transform="translate(16 16) scale(.92) translate(-16 -16)"/><circle cx="16" cy="16" r="10.500" fill="none" stroke="#1a1420" stroke-opacity=".28"/><text x="16" y="20.300" text-anchor="middle" font-size="12">${esc([...p.n].slice(0, 2).join(''))}</text></svg>`;
export const BICCHIERE = `<svg class="bicchiere" viewBox="0 0 390 430" preserveAspectRatio="xMidYMax slice" aria-hidden="true">
<rect width="390" height="430" fill="#f0641e"/><circle cx="292" cy="118" r="150" fill="#f7c325"/>
<path d="M0 330h390v100H0z" fill="#d11141"/><path d="M0 330h390v14H0z" fill="#1a1420"/>
<path d="M250-10 214 180" stroke="#1a1420" stroke-width="13"/><path d="M262-10 226 180" stroke="#fdfbf6" stroke-width="5"/>
<clipPath id="gl"><path d="M96 70h198c10 118-22 186-99 186S86 188 96 70z"/></clipPath>
<g clip-path="url(#gl)"><path fill="#fdfbf6" fill-opacity=".55" d="M80 60h230v200H80z"/><path fill="#d11141" d="M80 112h230v160H80z"/><path fill="#f0641e" d="M80 112h230v64L80 214z"/>
<g fill="#fdfbf6" fill-opacity=".82"><path d="m120 100 46-12 12 46-46 12z"/><path d="m190 128 44 14-14 44-44-14z"/><path d="m134 172 34 6-6 34-34-6z" fill-opacity=".5"/></g>
<path d="M195 60v200h110V60z" fill="#1a1420" fill-opacity=".12"/></g>
<path d="M96 70h198c10 118-22 186-99 186S86 188 96 70z" fill="none" stroke="#1a1420" stroke-width="9" stroke-linejoin="round"/>
<path d="M195 258v88" stroke="#1a1420" stroke-width="12"/><path d="M126 352c0-12 138-12 138 0z" fill="#1a1420"/>
<g><circle cx="288" cy="78" r="47" fill="#1a1420"/><circle cx="288" cy="78" r="41" fill="#f0641e"/><circle cx="288" cy="78" r="33" fill="#fdfbf6"/><g fill="#f0641e">${[0, 60, 120, 180, 240, 300].map(a => `<path d="M288 74 276 51a28 28 0 0 1 24 0z" transform="rotate(${a} 288 78)"/>`).join('')}</g></g>
<g transform="rotate(-16 62 366)"><rect x="34" y="350" width="52" height="52" rx="10" fill="#fdfbf6" stroke="#1a1420" stroke-width="6"/><g fill="#1a1420"><circle cx="48" cy="364" r="5"/><circle cx="60" cy="376" r="5"/><circle cx="72" cy="388" r="5"/></g></g>
</svg>`;
