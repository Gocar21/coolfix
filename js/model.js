// Business rules shared by the screens: categories, statuses, totals, due dates and overlap checks.
import { get, all, settings, grouped } from './api.js';
import {
  html, icon, toMin, todayISO, addDays, addMonths, daysBetween, nowMin, fmtTime, fmtDate, norm,
} from './util.js';

export const CATS = {
  aircon: { label: 'Aircon', icon: 'unit' },
  refrigerator: { label: 'Refrigerator', icon: 'fridge' },
  waterpump: { label: 'Water pump', icon: 'drop' },
  maintenance: { label: 'General maintenance', icon: 'wrench' },
  urgent: { label: 'Urgent repair', icon: 'bolt' },
};
export const CAT_KEYS = Object.keys(CATS);

export const EQUIP_TYPES = {
  aircon: { label: 'Aircon', icon: 'unit' },
  refrigerator: { label: 'Refrigerator', icon: 'fridge' },
  waterpump: { label: 'Water pump', icon: 'drop' },
  other: { label: 'Other', icon: 'box' },
};

export const KINDS = {
  service: { label: 'Service appointment', short: 'Service', icon: 'ticket' },
  personal: { label: 'Personal appointment', short: 'Personal', icon: 'user' },
  block: { label: 'Blocked time', short: 'Blocked', icon: 'lock' },
  rest: { label: 'Rest day', short: 'Rest day', icon: 'moon' },
  emergency: { label: 'Emergency slot', short: 'Emergency slot', icon: 'siren' },
};

export const STATUSES = ['Pending', 'Confirmed', 'On the Way', 'In Progress', 'Completed', 'Cancelled', 'Rescheduled'];
export const STATUS_META = {
  Pending: { icon: 'clock', key: 'pending' },
  Confirmed: { icon: 'check', key: 'confirmed' },
  'On the Way': { icon: 'truck', key: 'ontheway' },
  'In Progress': { icon: 'progress', key: 'inprogress' },
  Completed: { icon: 'done', key: 'completed' },
  Cancelled: { icon: 'cancel', key: 'cancelled' },
  Rescheduled: { icon: 'repeat', key: 'rescheduled' },
};
export const isOpenStatus = (s) => s !== 'Completed' && s !== 'Cancelled';
export const DRAGGABLE = new Set(['Pending', 'Confirmed', 'On the Way', 'Rescheduled']);

export const REQUEST_STATUSES = ['Pending', 'Scheduled', 'In Progress', 'Completed', 'Cancelled'];
export const JOB_STATUSES = ['Pending', 'In Progress', 'Completed', 'Cancelled'];
export const PAY_METHODS = ['Cash', 'GCash', 'Maya', 'Bank transfer', 'Card', 'Check'];

const statusKey = (s) => String(s).toLowerCase().replace(/[^a-z]/g, '');

export function statusBadge(status) {
  const m = STATUS_META[status] || { icon: 'clock' };
  return html`<span class="st" data-st="${statusKey(status)}">${icon(m.icon)}${status}</span>`;
}

/** Badge for request, job, invoice, quotation and warranty states. */
export function pill(text, tone = 'neutral') {
  return html`<span class="pill" data-tone="${tone}">${text}</span>`;
}

export const catDot = (cat) => html`<span class="cat-dot" data-cat="${cat || 'none'}" aria-hidden="true"></span>`;
export const catBadge = (cat) => (CATS[cat] ? html`<span class="cat-badge" data-cat="${cat}">${icon(CATS[cat].icon)}${CATS[cat].label}</span>` : '');

export const customer = (id) => get('customers', id);
export const customerName = (id) => customer(id)?.name ?? 'Unknown customer';

export function equipLabel(e) {
  if (!e) return '';
  const bm = `${e.brand} ${e.model}`.trim();
  return bm || EQUIP_TYPES[e.type]?.label || 'Equipment';
}

export function equipLong(e) {
  if (!e) return '';
  const parts = [equipLabel(e)];
  if (e.capacity) parts.push(e.capacity);
  if (e.location) parts.push(e.location);
  return parts.join(', ');
}

// ---------------------------------------------------------------------------
// Appointments
// ---------------------------------------------------------------------------

export const apptStart = (a) => toMin(a.start_time);
export const apptEnd = (a) => (a.all_day ? 1440 : toMin(a.start_time) + a.duration_mins);

/** Main line on calendar cards: customer for jobs, the title for everything else. */
export function apptHeadline(a) {
  if (a.kind === 'service') return customerName(a.customer_id);
  return a.title || KINDS[a.kind]?.label || 'Calendar entry';
}

export function apptSubline(a) {
  if (a.kind === 'service') return a.service_name;
  return KINDS[a.kind]?.label ?? '';
}

export function apptWhen(a, { withDate = true } = {}) {
  const d = withDate ? `${fmtDate(a.appt_date, 'full')}, ` : '';
  if (a.all_day) return `${d}all day`;
  return `${d}${fmtTime(a.start_time)} to ${fmtTime(apptEnd(a))}`;
}

export function interval(a) {
  if (a.all_day) return [0, 1440];
  const s = toMin(a.start_time);
  return [s - (Number(a.travel_mins) || 0), s + Number(a.duration_mins)];
}

function emergencyPair(a, b) {
  const urgent = (x) => x.kind === 'service' && x.category === 'urgent';
  return (a.kind === 'emergency' && urgent(b)) || (b.kind === 'emergency' && urgent(a));
}

/** Same rule as the server: entries overlap when their [start - travel, end) ranges meet. */
export function conflictsFor(cand, excludeId = null) {
  if (cand.status === 'Cancelled') return [];
  const [s1, e1] = interval(cand);
  return (grouped.byDate.get(cand.appt_date) || []).filter((b) => {
    if (b.id === excludeId || b.status === 'Cancelled' || emergencyPair(cand, b)) return false;
    const [s2, e2] = interval(b);
    return s1 < e2 && s2 < e1;
  });
}

export function isWorkDay(iso) {
  return (settings().work_days || []).includes(new Date(iso + 'T00:00').getDay());
}

export function restDayOn(iso) {
  return (grouped.byDate.get(iso) || []).find((a) => a.kind === 'rest' && a.status !== 'Cancelled');
}

/** Warnings that don't block booking: rest days and outside work hours. */
export function scheduleWarnings({ appt_date, start_time, duration_mins, all_day, kind }) {
  if (kind !== 'service' || all_day) return [];
  const s = settings();
  const out = [];
  if (!isWorkDay(appt_date)) out.push(`${fmtDate(appt_date, 'weekdaylong')} is not one of your work days.`);
  const st = toMin(start_time);
  const en = st + Number(duration_mins);
  if (st < toMin(s.work_start) || en > toMin(s.work_end)) {
    out.push(`This runs outside your work hours (${fmtTime(s.work_start)} to ${fmtTime(s.work_end)}).`);
  }
  return out;
}

function freeStart(iso, dur) {
  const s = settings();
  const travel = s.default_travel || 0;
  let from = toMin(s.work_start || '08:00');
  if (iso === todayISO()) from = Math.max(from, Math.ceil((nowMin() + travel) / 30) * 30);
  const end = toMin(s.work_end || '17:00');
  for (let m = from; m + dur <= end; m += 30) {
    const cand = { appt_date: iso, start_time: toTime(m), duration_mins: dur, travel_mins: travel, all_day: 0, kind: 'service', status: 'Pending' };
    if (!conflictsFor(cand).length) return toTime(m);
  }
  return null;
}

/** First free start time on a day for a job of the given length (start of work day when the day is full). */
export function suggestStart(iso, duration) {
  const s = settings();
  return freeStart(iso, duration || s.default_duration || 60) || (s.work_start || '08:00');
}

/** Next free slot on a work day, starting from a date (used by the quick "New appointment" button). */
export function nextFreeSlot(fromIso, duration) {
  const s = settings();
  const dur = duration || s.default_duration || 60;
  for (let i = 0; i < 45; i++) {
    const d = addDays(fromIso, i);
    if (!isWorkDay(d) || restDayOn(d)) continue;
    const start = freeStart(d, dur);
    if (start) return { date: d, start };
  }
  return { date: fromIso, start: s.work_start || '08:00' };
}

const toTime = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

/** Recurrence dates, matching the server's rules. */
export function occurrenceDates(date, rule, count) {
  if (!rule || rule === 'none' || count < 2) return [date];
  const out = [date];
  for (let i = 1; i < count; i++) {
    switch (rule) {
      case 'daily': out.push(addDays(date, i)); break;
      case 'weekly': out.push(addDays(date, 7 * i)); break;
      case 'biweekly': out.push(addDays(date, 14 * i)); break;
      case 'monthly': out.push(addMonths(date, i)); break;
      case 'quarterly': out.push(addMonths(date, 3 * i)); break;
      case 'semiannual': out.push(addMonths(date, 6 * i)); break;
      case 'yearly': out.push(addMonths(date, 12 * i)); break;
      default: break;
    }
  }
  return out;
}

export const REPEAT_LABELS = {
  none: 'Does not repeat',
  weekly: 'Every week',
  biweekly: 'Every 2 weeks',
  monthly: 'Every month',
  quarterly: 'Every 3 months',
  semiannual: 'Every 6 months',
  yearly: 'Every year',
  daily: 'Every day until…',
};

export function apptMatches(a, q) {
  if (!q) return true;
  const c = a.customer_id ? customer(a.customer_id) : null;
  const hay = norm([a.code, a.title, a.service_name, c?.name, c?.phone, a.contact_phone, a.address, a.landmark, a.brand_model, a.notes, a.description, a.status, CATS[a.category]?.label].join(' '));
  return norm(q).split(/\s+/).filter(Boolean).every((w) => hay.includes(w));
}

export const isOverdue = (a) => a.kind === 'service' && isOpenStatus(a.status)
  && (a.appt_date < todayISO() || (a.appt_date === todayISO() && apptEnd(a) < nowMin()));

// ---------------------------------------------------------------------------
// Money
// ---------------------------------------------------------------------------

const lineSum = (items) => (items || []).reduce((s, it) => s + Number(it.qty) * Number(it.unit_price), 0);
const round2 = (n) => Math.round(n * 100) / 100;

export function jobTotals(job) {
  const parts = grouped.parts.get(job.id) || [];
  const partsTotal = round2(lineSum(parts));
  return { parts, partsTotal, labor: Number(job.labor), total: round2(Number(job.labor) + partsTotal) };
}

export function invoiceTotals(inv) {
  const items = grouped.iitems.get(inv.id) || [];
  const pays = grouped.pays.get(inv.id) || [];
  const subtotal = round2(lineSum(items));
  const total = Math.max(0, round2(subtotal - Number(inv.discount)));
  const paid = round2(pays.reduce((s, p) => s + Number(p.amount), 0));
  const balance = round2(total - paid);
  const overdue = !inv.is_void && balance > 0.004 && inv.due_date && inv.due_date < todayISO();
  let status;
  if (inv.is_void) status = 'Void';
  else if (balance <= 0.004) status = 'Paid';
  else if (overdue) status = 'Overdue';
  else if (paid > 0) status = 'Partly paid';
  else status = 'Unpaid';
  return { items, pays, subtotal, total, paid, balance: inv.is_void ? 0 : balance, overdue, status };
}

export const INVOICE_TONE = { Paid: 'good', Overdue: 'bad', 'Partly paid': 'warn', Unpaid: 'neutral', Void: 'muted' };

export function quoteTotals(q) {
  const items = grouped.qitems.get(q.id) || [];
  const subtotal = round2(lineSum(items));
  return { items, subtotal, total: Math.max(0, round2(subtotal - Number(q.discount))) };
}

export const jobInvoice = (jobId) => all('invoices').find((i) => i.job_id === jobId && !i.is_void);

export function customerBalance(cid) {
  return round2(all('invoices').filter((i) => i.customer_id === cid && !i.is_void).reduce((s, i) => s + invoiceTotals(i).balance, 0));
}

// ---------------------------------------------------------------------------
// Equipment, stock and warranties
// ---------------------------------------------------------------------------

export function maintenanceDue(eq) {
  if (!eq.maintenance_months) return null;
  const base = eq.last_service_date || eq.install_date;
  if (!base) return null;
  const due = addMonths(base, eq.maintenance_months);
  return { due, days: daysBetween(todayISO(), due) };
}

export function nextVisitFor(equipmentId) {
  const t = todayISO();
  return all('appointments').find((a) => a.equipment_id === equipmentId && a.appt_date >= t && isOpenStatus(a.status));
}

export const isLowStock = (item) => Number(item.qty) <= Number(item.reorder_level);

export function warrantyState(w) {
  const t = todayISO();
  if (w.end_date < t) return { label: 'Expired', tone: 'muted' };
  if (w.start_date > t) return { label: 'Not started', tone: 'neutral' };
  if (daysBetween(t, w.end_date) <= 30) return { label: 'Ending soon', tone: 'warn' };
  return { label: 'Active', tone: 'good' };
}

export function activityFor(entity, id) {
  return grouped.activity.get(`${entity}:${id}`) || [];
}
