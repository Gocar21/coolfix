// Talks to the PHP API and keeps the latest copy of the database in memory.
// Every change returns a fresh snapshot, so all screens stay in sync.
import { setCurrency } from './util.js';

let csrf = '';
export const setCsrf = (t) => { csrf = t || ''; };

export const db = { data: null };
const idx = {};
export const grouped = {
  parts: new Map(), qitems: new Map(), iitems: new Map(), pays: new Map(),
  byDate: new Map(), activity: new Map(), nstate: new Map(), moves: new Map(),
};

const TABLES = ['customers', 'equipment', 'services', 'inventory', 'appointments', 'requests', 'jobs', 'quotations', 'invoices', 'payments', 'expenses', 'warranties'];
const listeners = new Set();
let authLost = null;

export const onChange = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
export const onAuthLost = (fn) => { authLost = fn; };

function groupBy(list, key) {
  const m = new Map();
  for (const r of list) {
    const k = typeof key === 'function' ? key(r) : r[key];
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(r);
  }
  return m;
}

export function setData(d, { silent = false } = {}) {
  db.data = d;
  for (const t of TABLES) idx[t] = new Map((d[t] || []).map((r) => [r.id, r]));
  grouped.parts = groupBy(d.job_parts || [], 'job_id');
  grouped.qitems = groupBy(d.quotation_items || [], 'quotation_id');
  grouped.iitems = groupBy(d.invoice_items || [], 'invoice_id');
  grouped.pays = groupBy(d.payments || [], 'invoice_id');
  grouped.byDate = groupBy(d.appointments || [], 'appt_date');
  grouped.activity = groupBy(d.activity || [], (r) => `${r.entity}:${r.entity_id}`);
  grouped.moves = groupBy(d.stock_movements || [], 'item_id');
  grouped.nstate = new Map((d.notification_state || []).map((r) => [r.nkey, r]));
  setCurrency(d.settings?.currency);
  if (!silent) listeners.forEach((fn) => fn());
}

export const get = (table, id) => (id == null || id === '' ? undefined : idx[table]?.get(Number(id)));
export const all = (table) => db.data?.[table] ?? [];
export const settings = () => db.data?.settings ?? {};

export class ApiError extends Error {
  constructor(message, status, body) {
    super(message);
    this.status = status;
    this.body = body || {};
  }
}

let busy = 0;
function setBusy(delta) {
  busy = Math.max(0, busy + delta);
  document.documentElement.classList.toggle('is-busy', busy > 0);
}

export async function api(r, { method = 'GET', body, query = {}, retried = false } = {}) {
  const qs = new URLSearchParams({ r, ...query });
  const write = method !== 'GET';
  if (write) setBusy(1);
  let res;
  try {
    res = await fetch(`api/index.php?${qs}`, {
      method,
      headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: 'same-origin',
    });
  } catch {
    if (write) setBusy(-1);
    const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);
    throw new ApiError(local
      ? 'CoolFix can\'t reach its server. Check that Apache is running in the XAMPP Control Panel.'
      : 'CoolFix can\'t reach its server. Check your internet connection and try again.', 0);
  }
  let json = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  if (write) setBusy(-1);
  // Not JSON: a server error page, or a security check from the host that only a page reload passes.
  if (!json) throw new ApiError(`The server sent an unexpected reply (HTTP ${res.status}). Reload the page and try again.`, res.status);
  if (json.csrf) csrf = json.csrf;
  // The page sat open long enough for the security token to change: get a fresh one and retry once.
  if (json.stale && !retried) {
    try {
      const s = await (await fetch('api/index.php?r=status', { credentials: 'same-origin' })).json();
      if (s.csrf) {
        csrf = s.csrf;
        return api(r, { method, body, query, retried: true });
      }
    } catch { /* fall through to the error below */ }
  }
  if (!res.ok || json.ok === false) {
    const err = new ApiError(json.error || 'That didn\'t work. Try again.', res.status, json);
    if (res.status === 401 && r !== 'login' && authLost) authLost();
    throw err;
  }
  if (json.data) setData(json.data);
  return json;
}
