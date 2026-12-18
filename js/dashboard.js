// Dutch Jet dashboard. Visitor numbers come from the GoatCounter API (each user logs in with
// their own API key), search numbers from the Google Search Console API (each user logs in
// with their own Google account). No data is stored anywhere except in the user's own browser.
(() => {
'use strict';

const CFG = window.DJ_CONFIG || {};
const SITE = (CFG.site || 'https://www.dutchjet.nl').replace(/\/$/, '');
const KEY_STORE = 'dj-dashboard-gc';
const GOOGLE_STORE = 'dj-dashboard-google';
const PERIOD_STORE = 'dj-dashboard-period';
const PERIODS = {
  vandaag: { days: 1, label: 'Vandaag', short: 'Vandaag' },
  '7d': { days: 7, label: '7 dagen', short: '7 d' },
  '30d': { days: 30, label: '30 dagen', short: '30 d' },
  '90d': { days: 90, label: '90 dagen', short: '90 d' },
  '365d': { days: 365, label: '12 maanden', short: '12 mnd' }
};

const $ = (s, el = document) => el.querySelector(s);
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = new Intl.NumberFormat('nl-NL');
const fmt = n => nf.format(Math.round(n || 0));
const fmt1 = n => new Intl.NumberFormat('nl-NL', { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(n || 0);
const pctTxt = r => new Intl.NumberFormat('nl-NL', { style: 'percent', maximumFractionDigits: r < 0.1 ? 1 : 0 }).format(r || 0);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const pad = n => String(n).padStart(2, '0');
const dayKey = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
const iso = d => d.toISOString().replace(/\.\d{3}Z$/, 'Z');
const MONTHS = ['jan', 'feb', 'mrt', 'apr', 'mei', 'jun', 'jul', 'aug', 'sep', 'okt', 'nov', 'dec'];
const WEEKDAYS = ['zo', 'ma', 'di', 'wo', 'do', 'vr', 'za'];
const shortDay = d => d.getDate() + ' ' + MONTHS[d.getMonth()];
const longDay = d => WEEKDAYS[d.getDay()] + ' ' + d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear();

let period = PERIODS[localStorage.getItem(PERIOD_STORE)] ? localStorage.getItem(PERIOD_STORE) : '30d';
let gcKey = localStorage.getItem(KEY_STORE) || sessionStorage.getItem(KEY_STORE) || '';
let loadId = 0;

/* ---------- periods ---------- */

// The chosen period runs from midnight (local time) up to the coming whole hour; the previous
// period is equally long and lies right before it, so the two compare fairly.
function range(p){
  const days = PERIODS[p].days;
  const now = new Date();
  const end = new Date(now); end.setMinutes(0, 0, 0); end.setHours(end.getHours() + 1);
  const start = new Date(now); start.setHours(0, 0, 0, 0); start.setDate(start.getDate() - (days - 1));
  const prevStart = new Date(start); prevStart.setDate(prevStart.getDate() - days);
  const prevEnd = new Date(prevStart.getTime() + (end - start));
  const list = from => Array.from({ length: days }, (_, i) => { const d = new Date(from); d.setDate(d.getDate() + i); return d; });
  return { p, days, now, start, end, prevStart, prevEnd, dayList: list(start), prevDayList: list(prevStart) };
}

/* ---------- GoatCounter ---------- */

let lastCall = 0;
// GoatCounter allows only a few requests per second (and the browser asks permission before each one),
// so calls are spaced out and retried when it refuses (a refusal can also show up as a network error).
async function gc(path, params = {}){
  const u = new URL('/api/v0/' + path, CFG.goatcounter);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') u.searchParams.set(k, v);
  for (let attempt = 0; attempt < 4; attempt++) {
    const wait = lastCall + 700 - Date.now();
    if (wait > 0) await sleep(wait);
    lastCall = Date.now();
    let r;
    try {
      r = await fetch(u, { headers: { Authorization: 'Bearer ' + gcKey, 'Content-Type': 'application/json' } });
    } catch (e) {
      if (attempt < 3) { await sleep(2000 * (attempt + 1)); continue; }
      throw new Error('Geen verbinding met GoatCounter. Controleer je internet en probeer het opnieuw.');
    }
    if (r.status === 429) { await sleep(2000 * (attempt + 1)); continue; }
    if (r.status === 401 || r.status === 403) {
      const err = new Error('Deze GoatCounter-sleutel werkt niet, of mag geen statistieken lezen.');
      err.auth = true; throw err;
    }
    if (!r.ok) throw new Error('GoatCounter gaf een foutmelding (' + r.status + '). Probeer het zo opnieuw.');
    return r.json();
  }
  throw new Error('GoatCounter is even te druk. Probeer het over een minuut opnieuw.');
}

// every page and event in the period (GoatCounter hands them out 100 at a time)
async function allHits(start, end){
  const seen = new Map();
  for (let i = 0; i < 6; i++) {
    let d;
    try {
      d = await gc('stats/hits', { start: iso(start), end: iso(end), limit: 100, exclude_paths: i ? [...seen.keys()].join(',') : undefined });
    } catch (e) { if (i === 0) throw e; break; }
    let added = 0;
    for (const h of d.hits || []) if (!seen.has(h.path_id)) { seen.set(h.path_id, h); added++; }
    if (!d.more || !added) break;
  }
  return [...seen.values()];
}

const statPage = (page, R, limit) =>
  gc('stats/' + page, { start: iso(R.start), end: iso(R.end), limit }).then(d => d.stats || []).catch(e => { if (e.auth) throw e; return null; });

// event name ("whatsapp-klik/footer") -> { count, title }
function events(hits){
  const m = new Map();
  for (const h of hits) if (h.event) {
    const p = String(h.path || '').replace(/^\//, '');
    const cur = m.get(p);
    m.set(p, { count: (cur ? cur.count : 0) + (h.count || 0), title: h.title || '' });
  }
  return m;
}
const sumPrefix = (ev, prefix) => { let n = 0; for (const [p, v] of ev) if (p.startsWith(prefix)) n += v.count; return n; };
const sumExact = (ev, names) => names.reduce((n, p) => n + (ev.get(p) ? ev.get(p).count : 0), 0);

/* ---------- rendering helpers ---------- */

function kpi(label, cur, prev, opts = {}){
  const show = opts.format || fmt;
  let delta = '';
  if (opts.note) delta = esc(opts.note);
  else if (prev != null && cur != null) {
    if (!prev && !cur) delta = 'gelijk aan vorige periode';
    else if (!prev) delta = '<b class="' + (opts.lowerIsBetter ? 'down' : 'up') + '">▲ nieuw</b> t.o.v. vorige periode';
    else {
      const ch = (cur - prev) / prev;
      if (Math.abs(ch) < 0.005) delta = 'gelijk aan vorige periode';
      else {
        const better = opts.lowerIsBetter ? ch < 0 : ch > 0;
        delta = '<b class="' + (better ? 'up' : 'down') + '">' + (ch > 0 ? '▲ ' : '▼ ') + pctTxt(Math.abs(ch)) + '</b> t.o.v. vorige periode (' + esc(show(prev)) + ')';
      }
    }
  }
  return '<div class="kpi"><div class="l">' + esc(label) + '</div><div class="v">' + (cur == null ? '–' : esc(show(cur))) + '</div><div class="d">' + delta + '</div></div>';
}

function bars(el, rows, empty){
  if (rows === null) { el.innerHTML = '<p class="empty">Kon deze cijfers niet ophalen.</p>'; return; }
  if (!rows.length) { el.innerHTML = '<p class="empty">' + esc(empty || 'Nog geen gegevens in deze periode.') + '</p>'; return; }
  const max = Math.max(1, ...rows.map(r => r.value));
  el.innerHTML = rows.map(r => {
    const label = r.href ? '<a href="' + esc(r.href) + '" target="_blank" rel="noopener noreferrer">' + esc(r.label) + '</a>' : esc(r.label);
    return '<div class="bar"><div class="bar-label" title="' + esc(r.label + (r.sub ? ' · ' + r.sub : '')) + '">' + label + (r.sub ? '<small>' + esc(r.sub) + '</small>' : '') + '</div>'
      + '<div class="bar-track" aria-hidden="true"><span style="width:' + (r.value / max * 100).toFixed(1) + '%"></span></div>'
      + '<div class="bar-val">' + fmt(r.value) + '</div></div>';
  }).join('');
}

function table(head, rows){
  return '<table class="t"><thead><tr>' + head.map(h => '<th>' + esc(h) + '</th>').join('') + '</tr></thead><tbody>'
    + rows.map(r => '<tr>' + r.map(c => '<td>' + c + '</td>').join('') + '</tr>').join('') + '</tbody></table>';
}

// "nice" top of the y-axis: 4 gridlines on round numbers
function niceMax(v){
  const raw = Math.max(v, 1) / 4;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const steps = (mag >= 10 ? [1, 2, 2.5, 5, 10] : [1, 2, 5, 10]).map(f => f * mag);
  const step = steps.find(s => s >= raw && s >= 1) || Math.ceil(raw);
  return Math.max(1, step) * 4;
}

// Line chart with gridlines, hover crosshair and tooltip. series: [{ name, values, color, dash }]
// values may contain null (no data yet), the line then has a gap.
function lineChart(el, cfg){
  el._chart = cfg;
  const { labels, tipLabels, series, height = 230, fmtVal = fmt } = cfg;
  const W = Math.max(280, Math.round(el.clientWidth || 600));
  const H = height, m = { t: 10, r: 12, b: 26, l: 44 };
  const n = labels.length;
  const all = series.flatMap(s => s.values.filter(v => v != null));
  const max = niceMax(Math.max(0, ...all));
  const innerW = W - m.l - m.r, innerH = H - m.t - m.b;
  const x = i => m.l + (n <= 1 ? innerW / 2 : i * innerW / (n - 1));
  const y = v => m.t + innerH * (1 - v / max);
  let svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(cfg.aria || 'Grafiek') + '"><g class="grid">';
  for (let k = 0; k <= 4; k++) {
    const v = max * k / 4, yy = y(v).toFixed(1);
    svg += '<line x1="' + m.l + '" x2="' + (W - m.r) + '" y1="' + yy + '" y2="' + yy + '"' + (k === 0 ? ' style="stroke:#c9cfd6"' : '') + '/>';
    svg += '<text class="ax" x="' + (m.l - 8) + '" y="' + (+yy + 4) + '" text-anchor="end">' + esc(fmtVal(v)) + '</text>';
  }
  svg += '</g>';
  const every = Math.max(1, Math.ceil(n / Math.max(2, Math.floor(innerW / 70))));
  for (let i = 0; i < n; i += every) {
    const anchor = n > 1 && i === 0 ? 'start' : 'middle';
    svg += '<text class="ax" x="' + x(i).toFixed(1) + '" y="' + (H - 6) + '" text-anchor="' + anchor + '">' + esc(labels[i]) + '</text>';
  }
  for (const s of [...series].reverse()) {
    let d = '', pen = false;
    s.values.forEach((v, i) => {
      if (v == null) { pen = false; return; }
      d += (pen ? 'L' : 'M') + x(i).toFixed(1) + ' ' + y(v).toFixed(1);
      pen = true;
    });
    const lone = s.values.filter(v => v != null).length === 1;
    if (lone) { const i = s.values.findIndex(v => v != null); svg += '<circle cx="' + x(i) + '" cy="' + y(s.values[i]) + '" r="4" fill="' + s.color + '"/>'; }
    else svg += '<path d="' + d + '" fill="none" stroke="' + s.color + '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"' + (s.dash ? ' stroke-dasharray="5 4"' : '') + '/>';
  }
  svg += '<g class="hover" style="display:none"><line y1="' + m.t + '" y2="' + (H - m.b) + '" stroke="#8a94a0" stroke-width="1"/>'
    + series.map(s => '<circle r="4.5" fill="' + s.color + '" stroke="#fff" stroke-width="2"/>').join('') + '</g>';
  svg += '<rect x="' + m.l + '" y="0" width="' + innerW + '" height="' + H + '" fill="transparent"/></svg>';
  const legend = series.length > 1 ? '<div class="legend">' + series.map(s => '<span><i class="' + (s.dash ? 'dash' : '') + '" style="border-color:' + s.color + '"></i>' + esc(s.name) + '</span>').join('') + '</div>' : '';
  el.innerHTML = legend + svg + '<div class="tip" hidden></div>';

  const svgEl = $('svg', el), hover = $('.hover', el), tip = $('.tip', el);
  const show = ev => {
    const rect = svgEl.getBoundingClientRect();
    const px = (ev.clientX - rect.left) * (W / rect.width);
    const i = Math.max(0, Math.min(n - 1, Math.round(n <= 1 ? 0 : (px - m.l) / (innerW / (n - 1)))));
    hover.style.display = '';
    const line = $('line', hover);
    line.setAttribute('x1', x(i)); line.setAttribute('x2', x(i));
    [...hover.querySelectorAll('circle')].forEach((c, k) => {
      const v = series[k].values[i];
      c.style.display = v == null ? 'none' : '';
      if (v != null) { c.setAttribute('cx', x(i)); c.setAttribute('cy', y(v)); }
    });
    tip.innerHTML = '<b>' + esc((tipLabels || labels)[i]) + '</b>' + series.map(s => {
      const v = s.values[i];
      const lab = s.tipLabels ? s.tipLabels[i] : s.name;
      return '<div><i class="' + (s.dash ? 'dash' : '') + '" style="border-color:' + (s.tipColor || s.color) + '"></i>' + esc(lab) + ': ' + (v == null ? 'nog geen cijfers' : esc(fmtVal(v))) + '</div>';
    }).join('');
    tip.hidden = false;
    const scale = rect.width / W;
    const left = x(i) * scale, tw = tip.offsetWidth, top = svgEl.offsetTop;
    tip.style.left = Math.max(0, Math.min(rect.width - tw, left - tw / 2)) + 'px';
    tip.style.top = Math.max(0, top - tip.offsetHeight - 6 + m.t) + 'px';
  };
  svgEl.addEventListener('pointermove', show);
  svgEl.addEventListener('pointerdown', show);
  svgEl.addEventListener('pointerleave', () => { hover.style.display = 'none'; tip.hidden = true; });
}

let resizeTimer;
window.addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => document.querySelectorAll('.chart').forEach(el => { if (el._chart) lineChart(el, el._chart); }), 150);
});

function setStatus(msg, isError){
  const s = $('#status');
  s.textContent = msg || '';
  s.classList.toggle('err', !!isError);
}

/* ---------- what the events mean ---------- */

const FORMS = [
  { name: 'Aanvraag-pop-up', sub: 'privéjet aanvragen en empty legs reserveren', opened: ['formulier-geopend/vluchtaanvraag'], started: ['formulier-gestart/aanvraag-popup'],
    sent: ['aanvraag-verstuurd/vluchtaanvraag', 'aanvraag-verstuurd/empty-leg', 'aanvraag-verstuurd/retour-empty-legs'] },
  { name: 'Contactformulier', started: ['formulier-gestart/contact'], sent: ['aanvraag-verstuurd/contact'] },
  { name: 'Groepscharter', started: ['formulier-gestart/groepscharter'], sent: ['aanvraag-verstuurd/groepscharter'] },
  { name: 'Deal-alert', sub: 'inschrijving voor nieuwe empty legs', started: ['formulier-gestart/deal-alert'], sent: ['aanvraag-verstuurd/deal-alert'] },
  { name: 'Overig', started: [], sent: ['aanvraag-verstuurd/overig'] }
];
const SENT_NAMES = { vluchtaanvraag: 'privéjet-aanvraag', 'empty-leg': 'empty leg', 'retour-empty-legs': 'retour empty legs' };
const CHANNELS = [
  ['whatsapp-klik/', 'WhatsApp'], ['whatsapp-kanaal-klik/', 'WhatsApp-kanaal'], ['bel-klik/', 'Bellen'],
  ['mail-klik/', 'E-mail'], ['instagram-klik/', 'Instagram']
];
const PLACES = {
  'zwevende-knop': 'zwevende knop', 'vlieg-je-samen': '"Vlieg je samen?"', 'deel-menu': 'deelmenu',
  footer: 'footer', 'empty-legs-vragen': 'vragen op empty legs-pagina', pagina: 'op de pagina'
};

function refName(name){
  const n = String(name || '').toLowerCase();
  if (!n || n === '(unknown)' || n === '(no data)') return 'Direct of onbekend';
  if (/google/.test(n)) return 'Google';
  if (/whatsapp|wa\.me/.test(n)) return 'WhatsApp';
  if (/instagram/.test(n)) return 'Instagram';
  if (/facebook|fb\.com|fb\.me/.test(n)) return 'Facebook';
  if (/linkedin|lnkd/.test(n)) return 'LinkedIn';
  if (/bing/.test(n)) return 'Bing';
  if (/duckduckgo/.test(n)) return 'DuckDuckGo';
  if (/chatgpt|openai/.test(n)) return 'ChatGPT';
  if (/dutchjet\.nl/.test(n)) return 'Dutch Jet (eigen site)';
  return String(name).replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/$/, '');
}
function sizeName(s){
  // GoatCounter gives a code (phone, tablet, desktop, desktophd, unknown); older versions a name
  const SIZES = { phone: "Telefoon", largephone: "Grote telefoon of kleine tablet", tablet: "Tablet of kleine laptop", desktop: "Computer", desktophd: "Groot computerscherm", unknown: "Onbekend" };
  if (SIZES[s.id]) return SIZES[s.id];
  const name = s.name;
  const n = String(name || "").toLowerCase();
  if (/larger than hd/.test(n)) return 'Groot computerscherm';
  if (/monitor|desktop|laptop/.test(n) && !/tablet/.test(n)) return 'Computer';
  if (/large phone/.test(n)) return 'Grote telefoon of kleine tablet';
  if (/tablet/.test(n)) return 'Tablet of kleine laptop';
  if (/phone/.test(n)) return 'Telefoon';
  if (!n || /unknown/.test(n)) return 'Onbekend';
  return name;
}
const regionNames = (() => { try { return new Intl.DisplayNames(['nl'], { type: 'region' }); } catch (e) { return null; } })();
function countryName(s){
  const id = String(s.id || '');
  if (regionNames && /^[A-Z]{2}$/.test(id)) { try { return regionNames.of(id); } catch (e) { /* fall through */ } }
  return s.name && s.name !== '(unknown)' ? s.name : 'Onbekend';
}
function flightDate(slug){
  const m = /-(\d{2})(\d{2})$/.exec(slug);
  if (!m || +m[1] < 1 || +m[1] > 12) return '';
  return +m[2] + ' ' + MONTHS[+m[1] - 1];
}

/* ---------- visitors ---------- */

async function loadVisitors(){
  const id = ++loadId;
  const R = range(period);
  const stale = () => id !== loadId;
  setStatus('Cijfers ophalen…');
  if (!$('#kpis').innerHTML) $('#kpis').innerHTML = ['Bezoekers', 'Vluchten bekeken', 'WhatsApp-kliks', 'Aanvragen verstuurd'].map(l => kpi(l, null, null, { note: 'laden…' })).join('');
  ['#refs', '#pages', '#sizes', '#locs', '#flights', '#forms', '#contactBars'].forEach(s => { $(s).innerHTML = '<p class="loading">Laden…</p>'; });
  try {
    const tot = await gc('stats/total', { start: iso(R.start), end: iso(R.end) });
    if (stale()) return;
    const prevTot = await gc('stats/total', { start: iso(R.prevStart), end: iso(R.prevEnd) });
    if (stale()) return;
    renderVisitorChart(R, tot, prevTot);
    $('#kpis').innerHTML = kpi('Bezoekers', tot.total, prevTot.total) + kpi('Vluchten bekeken', null, null, { note: 'laden…' })
      + kpi('WhatsApp-kliks', null, null, { note: 'laden…' }) + kpi('Aanvragen verstuurd', null, null, { note: 'laden…' });

    const hits = await allHits(R.start, R.end);
    if (stale()) return;
    const prevHits = await allHits(R.prevStart, R.prevEnd);
    if (stale()) return;
    const ev = events(hits), prevEv = events(prevHits);
    $('#kpis').innerHTML = kpi('Bezoekers', tot.total, prevTot.total)
      + kpi('Vluchten bekeken', sumPrefix(ev, 'vlucht-bekeken/'), sumPrefix(prevEv, 'vlucht-bekeken/'))
      + kpi('WhatsApp-kliks', sumPrefix(ev, 'whatsapp-klik/'), sumPrefix(prevEv, 'whatsapp-klik/'))
      + kpi('Aanvragen verstuurd', sumPrefix(ev, 'aanvraag-verstuurd/'), sumPrefix(prevEv, 'aanvraag-verstuurd/'));
    renderPages(hits);
    renderFlights(ev);
    renderForms(ev);
    renderContact(ev);

    const refs = await statPage('toprefs', R, 20);
    if (stale()) return;
    renderRefs(refs);
    const sizes = await statPage('sizes', R, 10);
    if (stale()) return;
    bars($('#sizes'), sizes && merge(sizes.filter(s => s.count > 0).map(s => ({ label: sizeName(s), value: s.count }))));
    const locs = await statPage('locations', R, 8);
    if (stale()) return;
    bars($('#locs'), locs && locs.map(s => ({ label: countryName(s), value: s.count })));
    const t = new Date();
    setStatus('Bijgewerkt om ' + pad(t.getHours()) + ':' + pad(t.getMinutes()) + ' · ' + PERIODS[period].label.toLowerCase() + ' vergeleken met de periode ervoor');
  } catch (e) {
    if (stale()) return;
    if (e.auth) { logout(e.message); return; }
    setStatus(e.message, true);
  }
}

function merge(rows){
  const m = new Map();
  for (const r of rows) m.set(r.label, (m.get(r.label) || 0) + r.value);
  return [...m].map(([label, value]) => ({ label, value })).sort((a, b) => b.value - a.value);
}

function renderVisitorChart(R, tot, prevTot){
  const byDay = new Map((tot.stats || []).map(s => [s.day, s]));
  const prevByDay = new Map((prevTot.stats || []).map(s => [s.day, s]));
  let labels, tipLabels, cur, prev, curTips, prevTips;
  if (R.days === 1) {
    const today = byDay.get(dayKey(R.start)), yest = prevByDay.get(dayKey(R.prevStart));
    labels = Array.from({ length: 24 }, (_, h) => h + ':00');
    tipLabels = labels.map((l, h) => h + ':00 – ' + (h + 1) + ':00');
    cur = labels.map((_, h) => h > R.now.getHours() ? null : ((today && today.hourly) ? today.hourly[h] || 0 : 0));
    prev = labels.map((_, h) => (yest && yest.hourly) ? yest.hourly[h] || 0 : 0);
    curTips = labels.map(() => 'Vandaag'); prevTips = labels.map(() => 'Gisteren');
  } else {
    labels = R.dayList.map(shortDay);
    tipLabels = R.dayList.map(longDay);
    cur = R.dayList.map(d => { const s = byDay.get(dayKey(d)); return s ? s.daily || 0 : 0; });
    prev = R.prevDayList.map(d => { const s = prevByDay.get(dayKey(d)); return s ? s.daily || 0 : 0; });
    curTips = R.dayList.map(d => 'Deze periode');
    prevTips = R.prevDayList.map(d => 'Vorige periode (' + shortDay(d) + ')');
  }
  lineChart($('#chartVisitors'), {
    aria: 'Bezoekers per ' + (R.days === 1 ? 'uur' : 'dag'), labels, tipLabels,
    series: [
      { name: R.days === 1 ? 'Vandaag' : 'Deze periode', values: cur, color: '#F06C25', tipLabels: curTips },
      { name: R.days === 1 ? 'Gisteren' : 'Vorige periode', values: prev, color: '#8a94a0', dash: true, tipLabels: prevTips }
    ]
  });
  $('#tableVisitors').innerHTML = table([R.days === 1 ? 'Uur' : 'Dag', R.days === 1 ? 'Vandaag' : 'Bezoekers', R.days === 1 ? 'Gisteren' : 'Vorige periode'],
    labels.map((l, i) => [esc(tipLabels[i]), cur[i] == null ? '–' : fmt(cur[i]), fmt(prev[i])]));
}

function renderPages(hits){
  const rows = hits.filter(h => !h.event).sort((a, b) => b.count - a.count).slice(0, 10).map(h => {
    const path = String(h.path || '/');
    return { label: path, sub: h.title || '', value: h.count, href: path.startsWith('/') ? SITE + path : '' };
  });
  bars($('#pages'), rows, 'Nog geen bezoeken in deze periode.');
}

function renderRefs(refs){
  if (!refs) { bars($('#refs'), null); return; }
  bars($('#refs'), merge(refs.map(r => ({ label: refName(r.name), value: r.count }))).slice(0, 10), 'Nog geen bezoeken in deze periode.');
}

function renderFlights(ev){
  const f = new Map();
  const KIND = { 'vlucht-bekeken': 'seen', 'reserveer-klik': 'book', 'deel-klik': 'share' };
  for (const [p, v] of ev) {
    const m = /^(vlucht-bekeken|reserveer-klik|deel-klik)\/(.+)$/.exec(p);
    if (!m) continue;
    const row = f.get(m[2]) || { slug: m[2], route: '', seen: 0, book: 0, share: 0 };
    if (!row.route && v.title.indexOf(': ') > -1) row.route = v.title.slice(v.title.indexOf(': ') + 2);
    row[KIND[m[1]]] += v.count;
    f.set(m[2], row);
  }
  const rows = [...f.values()].sort((a, b) => b.seen - a.seen || b.book - a.book);
  if (!rows.length) { $('#flights').innerHTML = '<p class="empty">Nog geen vluchten bekeken in deze periode.</p>'; return; }
  const shown = rows.slice(0, 30);
  $('#flights').innerHTML = table(['Vlucht', 'Bekeken', 'Gedeeld', 'Reserveer-klik', '% reserveer'], shown.map(r => [
    '<a href="' + esc(SITE + '/empty-legs#deal=' + encodeURIComponent(r.slug)) + '" target="_blank" rel="noopener noreferrer">' + esc(r.route || r.slug) + '</a><small>' + esc([flightDate(r.slug), r.slug].filter(Boolean).join(' · ')) + '</small>',
    '<span class="num-strong">' + fmt(r.seen) + '</span>', fmt(r.share), fmt(r.book), r.seen ? pctTxt(r.book / r.seen) : '–'
  ])) + (rows.length > shown.length ? '<p class="more">En nog ' + (rows.length - shown.length) + ' vluchten met minder bezoekers.</p>' : '');
}

function renderForms(ev){
  const rows = FORMS.map(f => {
    const opened = f.opened ? sumExact(ev, f.opened) : null;
    const started = sumExact(ev, f.started), sent = sumExact(ev, f.sent);
    return { f, opened, started, sent };
  }).filter(r => r.f.name !== 'Overig' || r.sent);
  const popup = rows[0];
  const split = popup.f.sent.map(p => [SENT_NAMES[p.split('/')[1]], ev.get(p) ? ev.get(p).count : 0]).filter(x => x[1]);
  $('#forms').innerHTML = table(['Formulier', 'Geopend', 'Begonnen', 'Verstuurd', 'Afgehaakt'], rows.map(r => {
    const sub = r === popup && split.length ? 'waarvan ' + split.map(([n, c]) => fmt(c) + ' ' + n).join(', ') : (r.f.sub || '');
    const dropped = r.started ? Math.max(0, r.started - r.sent) / r.started : null;
    return [
      esc(r.f.name) + (sub ? '<small>' + esc(sub) + '</small>' : ''),
      r.opened == null ? '–' : fmt(r.opened), r.f.started.length ? fmt(r.started) : '–',
      '<span class="num-strong">' + fmt(r.sent) + '</span>', dropped == null ? '–' : pctTxt(dropped)
    ];
  }));
}

function renderContact(ev){
  const rows = CHANNELS.map(([prefix, name]) => {
    const places = [];
    for (const [p, v] of ev) if (p.startsWith(prefix)) places.push([PLACES[p.slice(prefix.length)] || p.slice(prefix.length), v.count]);
    places.sort((a, b) => b[1] - a[1]);
    return { label: name, value: places.reduce((n, x) => n + x[1], 0), sub: places.map(([pl, c]) => pl + ' ' + fmt(c)).join(' · ') };
  }).filter(r => r.value).sort((a, b) => b.value - a.value);
  bars($('#contactBars'), rows, 'Nog geen kliks op contactknoppen in deze periode.');
}

/* ---------- SEO (Google Search Console) ---------- */

let gToken = null;
try { const t = JSON.parse(sessionStorage.getItem(GOOGLE_STORE) || 'null'); if (t && t.exp > Date.now()) gToken = t; } catch (e) { /* ignore */ }
let tokenClient = null, seoSite = null, seoId = 0;

function loadGoogleScript(){
  if (window.google && google.accounts && google.accounts.oauth2) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://accounts.google.com/gsi/client';
    s.async = true; s.onload = resolve; s.onerror = () => reject(new Error('Kon de Google-login niet laden.'));
    document.head.appendChild(s);
  });
}

function renderSeo(){
  const box = $('#seoBox');
  if (!CFG.googleClientId) {
    box.innerHTML = '<div class="card"><h3>Nog niet gekoppeld</h3><p class="hint">De koppeling met Google Search Console moet nog eenmalig worden ingesteld. Daarna verschijnen hier kliks, vertoningen, posities en zoekwoorden uit Google.</p></div>';
    return;
  }
  if (!gToken) {
    box.innerHTML = '<div class="card"><div class="seo-connect"><p>Log in met het Google-account dat toegang heeft tot dutchjet.nl in Search Console. De login geldt tot je dit tabblad sluit.</p>'
      + '<button type="button" class="btn-outline" id="googleLogin" disabled>' + GOOGLE_G + ' Inloggen met Google</button></div><p class="error" id="seoError" hidden></p></div>';
    loadGoogleScript().then(() => {
      tokenClient = google.accounts.oauth2.initTokenClient({
        client_id: CFG.googleClientId,
        scope: 'https://www.googleapis.com/auth/webmasters.readonly',
        callback: resp => {
          if (resp.error) { seoError('Inloggen bij Google is niet gelukt.'); return; }
          gToken = { token: resp.access_token, exp: Date.now() + (Number(resp.expires_in || 3600) - 60) * 1000 };
          sessionStorage.setItem(GOOGLE_STORE, JSON.stringify(gToken));
          renderSeo();
        },
        error_callback: () => seoError('Inloggen bij Google is afgebroken of geblokkeerd. Sta pop-ups toe en probeer het opnieuw.')
      });
      const b = $('#googleLogin');
      if (b) { b.disabled = false; b.addEventListener('click', () => tokenClient.requestAccessToken()); }
    }).catch(e => seoError(e.message));
    return;
  }
  loadSeo();
}
const seoError = msg => { const e = $('#seoError'); if (e) { e.textContent = msg; e.hidden = false; } };
const GOOGLE_G = '<svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.9 1.2 8 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>';

async function gapi(url, body){
  const r = await fetch(url, {
    method: body ? 'POST' : 'GET',
    headers: Object.assign({ Authorization: 'Bearer ' + gToken.token }, body ? { 'Content-Type': 'application/json' } : {}),
    body: body ? JSON.stringify(body) : undefined
  });
  if (r.status === 401) {
    gToken = null; sessionStorage.removeItem(GOOGLE_STORE);
    const e = new Error('Je Google-login is verlopen.'); e.auth = true; throw e;
  }
  if (r.status === 403) throw new Error('Dit Google-account heeft geen toegang tot dutchjet.nl in Search Console.');
  if (!r.ok) throw new Error('Google gaf een foutmelding (' + r.status + '). Probeer het zo opnieuw.');
  return r.json();
}

async function loadSeo(){
  const id = ++seoId;
  const box = $('#seoBox');
  const R = range(period);
  if (R.days === 1) {
    box.innerHTML = '<div class="card"><p class="hint" style="margin:0">Google levert zoekcijfers met 2 à 3 dagen vertraging. Kies 7 dagen of langer om ze te zien.</p></div>';
    return;
  }
  box.innerHTML = '<div class="card"><p class="loading">Zoekcijfers ophalen bij Google…</p></div>';
  try {
    if (!seoSite) {
      const sites = await gapi('https://www.googleapis.com/webmasters/v3/sites');
      const list = (sites.siteEntry || []).filter(s => /dutchjet\.nl/.test(s.siteUrl) && s.permissionLevel !== 'siteUnverifiedUser');
      seoSite = CFG.searchConsoleSite || ((list.find(s => s.siteUrl.indexOf('sc-domain:') === 0) || list[0] || {}).siteUrl);
      if (!seoSite) throw new Error('Dit Google-account heeft geen toegang tot dutchjet.nl in Search Console.');
    }
    const url = 'https://www.googleapis.com/webmasters/v3/sites/' + encodeURIComponent(seoSite) + '/searchAnalytics/query';
    const cur = { startDate: dayKey(R.start), endDate: dayKey(R.now) };
    const prev = { startDate: dayKey(R.prevStart), endDate: dayKey(new Date(R.start.getTime() - 864e5)) };
    const [daily, total, prevTotal, queries, pages] = await Promise.all([
      gapi(url, Object.assign({ dimensions: ['date'], rowLimit: 500 }, cur)),
      gapi(url, cur), gapi(url, prev),
      gapi(url, Object.assign({ dimensions: ['query'], rowLimit: 20 }, cur)),
      gapi(url, Object.assign({ dimensions: ['page'], rowLimit: 10 }, cur))
    ]);
    if (id !== seoId) return;
    const t = (total.rows || [])[0] || { clicks: 0, impressions: 0, ctr: 0, position: 0 };
    const p = (prevTotal.rows || [])[0] || null;
    const byDay = new Map((daily.rows || []).map(r => [r.keys[0], r]));
    const lastDay = [...byDay.keys()].sort().pop();
    const vals = key => R.dayList.map(d => { const k = dayKey(d); const r = byDay.get(k); return r ? r[key] : (lastDay && k < lastDay ? 0 : null); });
    box.innerHTML = '<div class="kpis">'
      + kpi('Kliks uit Google', t.clicks, p ? p.clicks : 0)
      + kpi('Vertoningen', t.impressions, p ? p.impressions : 0)
      + kpi('Klikratio', t.ctr, p ? p.ctr : 0, { format: pctTxt })
      + kpi('Gemiddelde positie', t.impressions ? t.position : null, p && p.impressions ? p.position : null, { format: fmt1, lowerIsBetter: true })
      + '</div><div class="grid2">'
      + '<div class="card"><h3>Kliks per dag</h3><div class="chart" id="chartClicks"></div></div>'
      + '<div class="card"><h3>Vertoningen per dag</h3><div class="chart" id="chartImpr"></div></div>'
      + '</div><p class="hint" style="margin:10px 0 16px">Google levert deze cijfers met 2 à 3 dagen vertraging; de laatste dagen ontbreken dus nog. Positie 1 is het hoogst in Google.</p>'
      + '<div class="card"><h3>Zoekwoorden</h3><div class="scroll" id="seoQueries"></div></div>'
      + '<div class="card"><h3>Pagina\'s in Google</h3><div class="scroll" id="seoPages"></div></div>';
    const labels = R.dayList.map(shortDay), tipLabels = R.dayList.map(longDay);
    lineChart($('#chartClicks'), { aria: 'Kliks uit Google per dag', labels, tipLabels, height: 190, series: [{ name: 'Kliks', values: vals('clicks'), color: '#F06C25' }] });
    lineChart($('#chartImpr'), { aria: 'Vertoningen in Google per dag', labels, tipLabels, height: 190, series: [{ name: 'Vertoningen', values: vals('impressions'), color: '#1E2E3D' }] });
    const qRows = queries.rows || [], pRows = pages.rows || [];
    $('#seoQueries').innerHTML = qRows.length ? table(['Zoekwoord', 'Kliks', 'Vertoningen', 'Klikratio', 'Positie'],
      qRows.map(r => [esc(r.keys[0]), '<span class="num-strong">' + fmt(r.clicks) + '</span>', fmt(r.impressions), pctTxt(r.ctr), fmt1(r.position)]))
      : '<p class="empty">Nog geen zoekwoorden in deze periode. Google toont alleen zoekwoorden die vaak genoeg voorkomen.</p>';
    $('#seoPages').innerHTML = pRows.length ? table(['Pagina', 'Kliks', 'Vertoningen', 'Klikratio', 'Positie'],
      pRows.map(r => {
        const u = String(r.keys[0]);
        const path = u.replace(/^https?:\/\/[^/]+/, '') || '/';
        const link = /^https:\/\/(www\.)?dutchjet\.nl\//.test(u) ? '<a href="' + esc(u) + '" target="_blank" rel="noopener noreferrer">' + esc(path) + '</a>' : esc(path);
        return [link, '<span class="num-strong">' + fmt(r.clicks) + '</span>', fmt(r.impressions), pctTxt(r.ctr), fmt1(r.position)];
      }))
      : '<p class="empty">Nog geen pagina\'s met vertoningen in deze periode.</p>';
  } catch (e) {
    if (id !== seoId) return;
    if (e.auth) { renderSeo(); return; }
    box.innerHTML = '<div class="card"><p class="error" style="margin:0">' + esc(e.message) + '</p></div>';
  }
}

/* ---------- login, logout, periods ---------- */

function showDashboard(){
  document.body.classList.add('signed-in');
  $('#heroTitle').innerHTML = 'Hoe doet <em>dutchjet.nl</em> het?';
  $('#heroLead').textContent = 'Bezoekers, vluchten, aanvragen en vindbaarheid in Google, live uit GoatCounter en Search Console.';
  $('#login').hidden = true;
  $('#dash').hidden = false;
  $('#periods').hidden = false;
  $('#logout').hidden = false;
  $('#subnav').hidden = false;
  renderPeriods();
  loadVisitors();
  renderSeo();
}

function showLogin(msg){
  document.body.classList.remove('signed-in');
  $('#heroTitle').innerHTML = 'Jouw <em>dashboard</em>';
  $('#heroLead').textContent = 'Log in om te zien hoeveel mensen dutchjet.nl bezoeken, welke vluchten ze bekijken, hoeveel aanvragen binnenkomen en hoe de site in Google staat.';
  setStatus('');
  $('#dash').hidden = true;
  $('#periods').hidden = true;
  $('#logout').hidden = true;
  $('#subnav').hidden = true;
  $('#login').hidden = false;
  const err = $('#loginError');
  err.textContent = msg || '';
  err.hidden = !msg;
  $('#gcKey').focus();
}

function logout(msg){
  loadId++; seoId++;
  gcKey = '';
  localStorage.removeItem(KEY_STORE);
  sessionStorage.removeItem(KEY_STORE);
  if (gToken && window.google && google.accounts && google.accounts.oauth2) { try { google.accounts.oauth2.revoke(gToken.token, () => {}); } catch (e) { /* ignore */ } }
  gToken = null; seoSite = null;
  sessionStorage.removeItem(GOOGLE_STORE);
  showLogin(msg);
}

function renderPeriods(){
  $('#periods').innerHTML = Object.entries(PERIODS).map(([k, v]) =>
    '<button type="button" data-p="' + k + '" aria-pressed="' + (k === period) + '"><span class="long">' + esc(v.label) + '</span><span class="short">' + esc(v.short) + '</span></button>').join('');
}
$('#periods').addEventListener('click', e => {
  const b = e.target.closest('button[data-p]');
  if (!b || b.dataset.p === period) return;
  period = b.dataset.p;
  localStorage.setItem(PERIOD_STORE, period);
  renderPeriods();
  loadVisitors();
  if (gToken && CFG.googleClientId) loadSeo();
});
$('#logout').addEventListener('click', () => logout());

$('#loginForm').addEventListener('submit', async e => {
  e.preventDefault();
  const key = $('#gcKey').value.trim();
  const btn = $('#loginForm button[type=submit]');
  if (!key) { showLogin('Plak eerst je sleutel.'); return; }
  btn.disabled = true; btn.textContent = 'Controleren…';
  gcKey = key;
  try {
    const now = new Date(); now.setMinutes(0, 0, 0);
    await gc('stats/total', { start: iso(new Date(now.getTime() - 3600e3)), end: iso(now) });
    (($('#remember').checked) ? localStorage : sessionStorage).setItem(KEY_STORE, key);
    $('#gcKey').value = '';
    showDashboard();
  } catch (err) {
    gcKey = '';
    showLogin(err.message);
  } finally {
    btn.disabled = false; btn.textContent = 'Inloggen';
  }
});

if (gcKey) showDashboard(); else showLogin();
})();
