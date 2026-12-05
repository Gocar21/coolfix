// In-app reminders, worked out from the data each time it changes.
// Read and dismissed state is saved in the notification_state table.
import { all, get, settings, grouped, api } from './api.js';
import {
  todayISO, addDays, toMin, nowMin, fmtTime, fmtDate, fmtDuration, relDay, money, plural, listJoin, daysBetween,
} from './util.js';
import {
  apptHeadline, apptEnd, isOpenStatus, maintenanceDue, nextVisitFor, isLowStock, invoiceTotals, customerName, equipLabel,
} from './model.js';
import { toast } from './ui.js';

export const NOTE_TYPES = {
  online: { label: 'Online booking', icon: 'globe', tone: 'warn' },
  message: { label: 'Customer message', icon: 'message', tone: 'warn' },
  client: { label: 'Customer update', icon: 'user', tone: 'info' },
  upcoming: { label: 'Starting soon', icon: 'clock', tone: 'info' },
  tomorrow: { label: 'Tomorrow', icon: 'calendar', tone: 'info' },
  pending: { label: 'Needs confirming', icon: 'check', tone: 'warn' },
  rescheduled: { label: 'Rescheduled', icon: 'repeat', tone: 'warn' },
  overdue: { label: 'Overdue job', icon: 'alert', tone: 'bad' },
  maintenance: { label: 'Maintenance due', icon: 'wrench', tone: 'info' },
  lowstock: { label: 'Low stock', icon: 'box', tone: 'warn' },
  invoice: { label: 'Payment overdue', icon: 'wallet', tone: 'bad' },
};

const RANK = { bad: 0, warn: 1, info: 2 };

export function computeNotifications() {
  if (!all('appointments')) return [];
  const s = settings();
  const t = todayISO();
  const now = nowMin();
  const tomorrow = addDays(t, 1);
  const out = [];
  const service = all('appointments').filter((a) => a.kind === 'service');

  if (s.remind_upcoming) {
    for (const a of service) {
      if (a.appt_date !== t || !isOpenStatus(a.status) || a.status === 'In Progress') continue;
      const start = toMin(a.start_time);
      const leave = start - (a.travel_mins || 0);
      if (start >= now && leave - now <= s.remind_upcoming_mins) {
        out.push({
          key: `upcoming:${a.id}:${a.appt_date}:${a.start_time}`,
          type: 'upcoming',
          title: start - now <= 0 ? 'Starting now' : `Starts in ${fmtDuration(start - now)}`,
          body: `${fmtTime(a.start_time)}: ${a.service_name} for ${apptHeadline(a)}${a.travel_mins ? `. Leave by ${fmtTime(Math.max(0, leave))}.` : '.'}`,
          appt: a.id,
          sort: `0-${a.start_time}`,
        });
      }
    }
  }

  if (s.remind_tomorrow) {
    const list = service.filter((a) => a.appt_date === tomorrow && isOpenStatus(a.status)).sort((x, y) => x.start_time.localeCompare(y.start_time));
    if (list.length) {
      out.push({
        key: `tomorrow:${tomorrow}:${list.map((a) => a.id).join('.')}`.slice(0, 120),
        type: 'tomorrow',
        title: `${plural(list.length, 'appointment')} tomorrow`,
        body: `First at ${fmtTime(list[0].start_time)}. ${listJoin(list.slice(0, 3).map((a) => apptHeadline(a)))}${list.length > 3 ? ` and ${list.length - 3} more` : ''}.`,
        date: tomorrow,
        sort: `1-${tomorrow}`,
      });
    }
  }

  // From the customer portal: new bookings and requests always show, since someone is waiting on you.
  for (const a of service) {
    if (a.source !== 'portal' || a.status !== 'Pending' || a.appt_date < t) continue;
    out.push({
      key: `online:${a.id}:${a.appt_date}:${a.start_time}`,
      type: 'online',
      title: 'New online booking',
      body: `${apptHeadline(a)} booked ${a.service_name} for ${relDay(a.appt_date)} at ${fmtTime(a.start_time)}. Confirm it so they know you're coming.`,
      appt: a.id,
      confirm: true,
      sort: `1-${a.appt_date}${a.start_time}`,
    });
  }
  for (const r of all('requests')) {
    if (r.source !== 'portal' || r.status !== 'Pending' || r.appointment_id) continue;
    const pref = r.preferred_date ? `, prefers ${relDay(r.preferred_date)}${r.preferred_window && r.preferred_window !== 'Any time' ? ` (${r.preferred_window.toLowerCase()})` : ''}` : '';
    out.push({
      key: `onlinereq:${r.id}`,
      type: 'online',
      title: 'New service request',
      body: `${customerName(r.customer_id)} asked for ${r.service_name}${pref}. Give them a schedule.`,
      request: r.id,
      sort: `1-${r.requested_at}`,
    });
  }

  if (s.remind_messages) {
    const unread = new Map();
    for (const m of all('messages')) {
      if (m.sender === 'client' && !m.owner_read_at) unread.set(m.customer_id, [...(unread.get(m.customer_id) || []), m]);
    }
    for (const [cid, list] of unread) {
      const last = list[list.length - 1];
      const paid = list.find((m) => m.kind === 'payment');
      out.push({
        key: `msg:${cid}:${last.id}`,
        type: 'message',
        title: paid ? `${customerName(cid)} says they paid` : `Message from ${customerName(cid)}`,
        body: paid ? `${money(paid.amount)} by ${paid.method}${paid.reference ? `, reference ${paid.reference}` : ''}. Check it and record the payment.` : (last.body.length > 140 ? `${last.body.slice(0, 140)}…` : last.body),
        chat: cid,
        sort: `1-${String(1e9 - last.id).padStart(10, '0')}`,
      });
    }
    const since = addDays(t, -7);
    for (const l of all('activity')) {
      if (String(l.created_at).slice(0, 10) < since) break;
      if (l.action === 'client_cancel' && l.entity === 'appointment') {
        const a = get('appointments', l.entity_id);
        if (!a || a.appt_date < t) continue;
        out.push({
          key: `ccancel:${l.id}`,
          type: 'client',
          title: `${apptHeadline(a)} cancelled`,
          body: `The customer cancelled ${a.service_name} on ${relDay(a.appt_date)} at ${fmtTime(a.start_time)}. That time is free again.`,
          appt: a.id,
          sort: `7-${l.created_at}`,
        });
      } else if (l.action === 'client_signup') {
        const c = get('customers', l.entity_id);
        if (!c) continue;
        out.push({
          key: `csignup:${l.id}`,
          type: 'client',
          title: 'New online account',
          body: `${c.name} ${c.source === 'portal' ? 'signed up as a new customer' : 'connected their records'} on your booking portal.`,
          customer: c.id,
          sort: `7-${l.created_at}`,
        });
      }
    }
  }

  if (s.remind_pending) {
    for (const a of service) {
      if (a.status !== 'Pending' || a.appt_date < t || a.source === 'portal') continue;
      if (daysBetween(t, a.appt_date) > 14) continue;
      out.push({
        key: `pending:${a.id}:${a.appt_date}`,
        type: 'pending',
        title: 'Confirm with the customer',
        body: `${apptHeadline(a)}: ${a.service_name}, ${relDay(a.appt_date)} at ${fmtTime(a.start_time)}.`,
        appt: a.id,
        confirm: true,
        sort: `3-${a.appt_date}${a.start_time}`,
      });
    }
  }

  if (s.remind_rescheduled) {
    for (const a of service) {
      if (a.status !== 'Rescheduled' || a.appt_date < t) continue;
      const from = a.rescheduled_from ? ` from ${fmtDate(a.rescheduled_from.slice(0, 10), 'dayshort')} ${fmtTime(a.rescheduled_from.slice(11, 16))}` : '';
      const byClient = grouped.activity.get(`appointment:${a.id}`)?.[0]?.action === 'client_reschedule';
      out.push({
        key: `resched:${a.id}:${a.appt_date}:${a.start_time}`,
        type: 'rescheduled',
        title: byClient ? 'Customer moved their booking' : 'Rescheduled: confirm the new time',
        body: `${apptHeadline(a)} ${byClient ? 'asked to move' : 'moved'}${from} to ${relDay(a.appt_date)} at ${fmtTime(a.start_time)}.${byClient ? ' Confirm the new time.' : ''}`,
        appt: a.id,
        confirm: true,
        sort: `2-${a.appt_date}${a.start_time}`,
      });
    }
  }

  if (s.remind_overdue) {
    const since = addDays(t, -30);
    for (const a of service) {
      if (!isOpenStatus(a.status) || a.appt_date < since) continue;
      const late = a.appt_date < t || (a.appt_date === t && apptEnd(a) < now);
      if (!late) continue;
      out.push({
        key: `overdue:${a.id}:${a.appt_date}`,
        type: 'overdue',
        title: 'Overdue: not marked as done',
        body: `${apptHeadline(a)}: ${a.service_name} was due ${a.appt_date === t ? 'today' : `on ${fmtDate(a.appt_date, 'dayshort')}`} by ${fmtTime(apptEnd(a))}. Mark it completed or reschedule.`,
        appt: a.id,
        sort: `0-${a.appt_date}`,
      });
    }
  }

  if (s.remind_maintenance) {
    for (const e of all('equipment')) {
      const due = maintenanceDue(e);
      if (!due || due.days > s.remind_maintenance_days || nextVisitFor(e.id)) continue;
      out.push({
        key: `maint:${e.id}:${due.due}`,
        type: 'maintenance',
        title: due.days < 0 ? 'Maintenance overdue' : 'Maintenance due soon',
        body: `${customerName(e.customer_id)}: ${equipLabel(e)}${e.location ? ` (${e.location})` : ''}, due ${due.days < 0 ? `${fmtDate(due.due)}, ${plural(-due.days, 'day')} ago` : due.days === 0 ? 'today' : `${fmtDate(due.due)}`}.`,
        equipment: e.id,
        sort: `4-${due.due}`,
      });
    }
  }

  if (s.remind_lowstock) {
    for (const it of all('inventory')) {
      if (!isLowStock(it)) continue;
      out.push({
        key: `low:${it.id}:${it.qty}`,
        type: 'lowstock',
        title: Number(it.qty) <= 0 ? 'Out of stock' : 'Low stock',
        body: `${it.name}: ${Number(it.qty)} ${it.unit} left. Reorder level is ${Number(it.reorder_level)}.`,
        item: it.id,
        sort: `5-${it.name}`,
      });
    }
  }

  if (s.remind_invoices) {
    for (const inv of all('invoices')) {
      const tt = invoiceTotals(inv);
      if (!tt.overdue) continue;
      out.push({
        key: `inv:${inv.id}:${inv.due_date}:${tt.balance}`,
        type: 'invoice',
        title: 'Payment overdue',
        body: `${inv.code} for ${customerName(inv.customer_id)}: ${money(tt.balance)} was due ${fmtDate(inv.due_date)}.`,
        invoice: inv.id,
        sort: `6-${inv.due_date}`,
      });
    }
  }

  const state = grouped.nstate;
  return out
    .filter((n) => !state.get(n.key)?.dismissed)
    .map((n) => ({ ...n, read: !!state.get(n.key)?.is_read, tone: NOTE_TYPES[n.type].tone }))
    .sort((a, b) => RANK[a.tone] - RANK[b.tone] || a.sort.localeCompare(b.sort));
}

export async function markNotes(keys, { dismissed = false } = {}) {
  if (!keys.length) return;
  await api('notifications', { method: 'POST', body: { keys, read: true, dismissed } });
}

/** Pops a toast when a job is about to start, once per job per browser session. */
export function startReminderTicker(openPanel) {
  const check = () => {
    const s = settings();
    if (!s.remind_upcoming || !all('appointments')) return;
    const t = todayISO();
    const now = nowMin();
    for (const a of all('appointments')) {
      if (a.kind !== 'service' || a.appt_date !== t || !['Pending', 'Confirmed', 'Rescheduled'].includes(a.status)) continue;
      const leave = toMin(a.start_time) - (a.travel_mins || 0);
      const mins = leave - now;
      const k = `coolfix:toast:${a.id}:${a.appt_date}:${a.start_time}`;
      if (mins >= 0 && mins <= 30 && !sessionStorage.getItem(k)) {
        sessionStorage.setItem(k, '1');
        toast(`${mins <= 1 ? 'Time to leave' : `Leave in ${mins} min`} for ${apptHeadline(a)} (${a.service_name}, ${fmtTime(a.start_time)}).`, {
          type: 'info',
          timeout: 15000,
          action: { label: 'Open', fn: () => openPanel(a.id) },
        });
      }
    }
  };
  setTimeout(check, 1500);
  return setInterval(check, 60000);
}

export { get };
