// Small helpers shared by every screen: dates, times, money and safe HTML.

export const pad = (n) => String(n).padStart(2, '0');

export function toISO(d) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function parseISO(iso) {
  const [y, m, d] = String(iso).slice(0, 10).split('-').map(Number);
  return new Date(y, m - 1, d);
}

export const todayISO = () => toISO(new Date());

export function addDays(iso, n) {
  const d = parseISO(iso);
  d.setDate(d.getDate() + n);
  return toISO(d);
}

export function addMonths(iso, n) {
  const d = parseISO(iso);
  const day = d.getDate();
  d.setDate(1);
  d.setMonth(d.getMonth() + n);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, last));
  return toISO(d);
}

export const monthStart = (iso) => iso.slice(0, 8) + '01';

export function monthEnd(iso) {
  const d = parseISO(monthStart(iso));
  return toISO(new Date(d.getFullYear(), d.getMonth() + 1, 0));
}

export function startOfWeek(iso, weekStart = 0) {
  const d = parseISO(iso);
  const diff = (d.getDay() - weekStart + 7) % 7;
  d.setDate(d.getDate() - diff);
  return toISO(d);
}

export const dayOfWeek = (iso) => parseISO(iso).getDay();

export function daysBetween(a, b) {
  return Math.round((parseISO(b) - parseISO(a)) / 86400000);
}

export function toMin(t) {
  if (!t) return 0;
  const [h, m] = String(t).split(':').map(Number);
  return h * 60 + (m || 0);
}

export function fromMin(m) {
  m = Math.max(0, Math.min(1440, Math.round(m)));
  return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
}

export function nowMin() {
  const d = new Date();
  return d.getHours() * 60 + d.getMinutes();
}

/** "9:00 am", or "9 am" when short is true and minutes are zero. */
export function fmtTime(t, short = false) {
  const m = typeof t === 'number' ? t : toMin(t);
  const h = Math.floor(m / 60) % 24;
  const mm = m % 60;
  const suffix = h >= 12 ? 'pm' : 'am';
  const h12 = h % 12 === 0 ? 12 : h % 12;
  if (short && mm === 0) return `${h12} ${suffix}`;
  return `${h12}:${pad(mm)} ${suffix}`;
}

/** Compact time for calendar chips: "9:00", "1:30". The am/pm is implied by the grid. */
export function fmtTimeCompact(t) {
  const m = typeof t === 'number' ? t : toMin(t);
  const h = Math.floor(m / 60) % 24;
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}:${pad(m % 60)}${h >= 12 ? 'p' : 'a'}`;
}

export function fmtTimeRange(start, mins) {
  const s = toMin(start);
  const e = s + mins;
  return `${fmtTime(s)} to ${fmtTime(e)}`;
}

const dateFmts = {};
function df(key, opts) {
  return (dateFmts[key] ??= new Intl.DateTimeFormat('en-PH', opts));
}

export function fmtDate(iso, style = 'medium') {
  if (!iso) return '';
  const d = parseISO(iso);
  switch (style) {
    case 'short': return df('s', { month: 'short', day: 'numeric' }).format(d);
    case 'dayshort': return df('ds', { weekday: 'short', month: 'short', day: 'numeric' }).format(d);
    case 'long': return df('l', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }).format(d);
    case 'full': return df('f', { weekday: 'long', month: 'long', day: 'numeric' }).format(d);
    case 'month': return df('m', { month: 'long', year: 'numeric' }).format(d);
    case 'monthshort': return df('ms', { month: 'short' }).format(d);
    case 'weekday': return df('w', { weekday: 'short' }).format(d);
    case 'weekdaylong': return df('wl', { weekday: 'long' }).format(d);
    default: return df('m2', { month: 'short', day: 'numeric', year: 'numeric' }).format(d);
  }
}

/** "Today", "Tomorrow", "Yesterday" or a short date. */
export function relDay(iso) {
  const diff = daysBetween(todayISO(), iso);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Tomorrow';
  if (diff === -1) return 'Yesterday';
  return fmtDate(iso, 'dayshort');
}

/** "Today", "Tomorrow" or "Yesterday"; empty for other days. */
export function relWord(iso) {
  const diff = daysBetween(todayISO(), iso);
  return diff === 0 ? 'Today' : diff === 1 ? 'Tomorrow' : diff === -1 ? 'Yesterday' : '';
}

export function fmtDuration(mins) {
  mins = Math.round(mins);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (!h) return `${m} min`;
  if (!m) return `${h} h`;
  return `${h} h ${m} min`;
}

export function fmtDateTime(s) {
  if (!s) return '';
  const [d, t] = String(s).split(/[ T]/);
  return `${fmtDate(d)}, ${fmtTime(t.slice(0, 5))}`;
}

let currency = '₱';
export const setCurrency = (c) => { currency = c || '₱'; };

export function money(n, { cents = true } = {}) {
  const v = Number(n) || 0;
  const s = Math.abs(v).toLocaleString('en-PH', { minimumFractionDigits: cents ? 2 : 0, maximumFractionDigits: cents ? 2 : 0 });
  return `${v < 0 ? '−' : ''}${currency}${s}`;
}

export function num(n, digits = 2) {
  const v = Number(n) || 0;
  return v.toLocaleString('en-PH', { maximumFractionDigits: digits });
}

export const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;

/** Joins a list as "a, b and c". */
export function listJoin(items) {
  const a = items.filter(Boolean);
  if (a.length < 2) return a.join('');
  return `${a.slice(0, -1).join(', ')} and ${a[a.length - 1]}`;
}

// ---------------------------------------------------------------------------
// HTML templates that escape by default
// ---------------------------------------------------------------------------

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

export class Raw {
  constructor(s) { this.s = s; }
  toString() { return this.s; }
}
export const raw = (s) => new Raw(String(s ?? ''));

function fmtVal(v) {
  if (v == null || v === false) return '';
  if (v instanceof Raw) return v.s;
  if (Array.isArray(v)) return v.map(fmtVal).join('');
  return esc(v);
}

/** Tagged template: html`<p>${userText}</p>` escapes userText. */
export function html(strings, ...vals) {
  let out = '';
  strings.forEach((s, i) => {
    out += s;
    if (i < vals.length) out += fmtVal(vals[i]);
  });
  return new Raw(out);
}

export function setHTML(el, tpl) {
  el.innerHTML = tpl instanceof Raw ? tpl.s : String(tpl);
}

export const icon = (name, cls = '') => raw(`<svg class="i ${cls}" aria-hidden="true"><use href="img/icons.svg#i-${name}"/></svg>`);

export function debounce(fn, ms = 200) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

export const norm = (s) => String(s ?? '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

export function telHref(phone) {
  const digits = String(phone || '').replace(/[^\d+]/g, '');
  return digits ? `tel:${digits}` : '';
}

export function smsHref(phone) {
  const digits = String(phone || '').replace(/[^\d+]/g, '');
  return digits ? `sms:${digits}` : '';
}

export const mapHref = (address) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;

export const isNarrow = () => window.matchMedia('(max-width: 760px)').matches;

export function uid() {
  return Math.random().toString(36).slice(2, 10);
}

// Is anyone using the page? Background checks pause after a while without taps, clicks or keys,
// so a screen left open all day doesn't keep the online database awake. Using the page again
// calls the wake-up function, which catches up straight away.
const IDLE_AFTER = 15 * 60 * 1000;
let lastInput = Date.now();
let wakeUp = null;
for (const type of ['pointerdown', 'keydown', 'wheel', 'touchstart']) {
  window.addEventListener(type, () => {
    const wasIdle = Date.now() - lastInput > IDLE_AFTER;
    lastInput = Date.now();
    if (wasIdle) wakeUp?.();
  }, { capture: true, passive: true });
}
export const isIdle = () => Date.now() - lastInput > IDLE_AFTER;
export const onWake = (fn) => { wakeUp = fn; };
