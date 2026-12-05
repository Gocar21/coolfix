// Reminders page, plus what happens when a reminder is clicked anywhere in the app.
import { all, get, settings } from '../api.js';
import { html, icon, setHTML, plural } from '../util.js';
import { computeNotifications, markNotes, NOTE_TYPES } from '../notify.js';
import { openAppointmentPanel } from '../appointment-panel.js';
import { openAppointmentForm } from '../appointment-form.js';
import { setStatus } from '../actions.js';
import { toastError, emptyState } from '../ui.js';
import { navigate } from '../router.js';

let filter = 'all';

/** Opens whatever a reminder is about and marks it read. */
export function openNote(n) {
  if (!n) return;
  if (!n.read) markNotes([n.key]).catch(() => {});
  if (n.appt) openAppointmentPanel(n.appt);
  else if (n.chat) import('./messages.js').then((m) => m.openConversation(n.chat));
  else if (n.request) import('./requests.js').then((m) => m.openRequestForm(get('requests', n.request)));
  else if (n.customer) import('./customers.js').then((m) => m.openCustomerPanel(n.customer));
  else if (n.equipment) scheduleMaintenance(n.equipment);
  else if (n.item) navigate('#/inventory');
  else if (n.invoice) import('./billing.js').then((m) => m.openInvoiceEditor(n.invoice));
  else if (n.date) import('./daily.js').then((m) => { m.showDay(n.date); navigate('#/daily'); });
}

export function scheduleMaintenance(equipmentId) {
  const e = get('equipment', equipmentId);
  if (!e) return;
  const sv = all('services').find((s) => s.active && s.category === 'maintenance' && /preventive/i.test(s.name))
    || all('services').find((s) => s.active && s.category === 'maintenance');
  openAppointmentForm({
    customer_id: e.customer_id, equipment_id: e.id, service_id: sv?.id, category: 'maintenance',
    description: `Scheduled maintenance for ${e.brand} ${e.model}`.trim(),
  });
}

export function render(host) {
  const notes = computeNotifications();
  const unread = notes.filter((n) => !n.read);
  const types = Object.keys(NOTE_TYPES).filter((t) => notes.some((n) => n.type === t));
  const shown = filter === 'all' ? notes : filter === 'unread' ? unread : notes.filter((n) => n.type === filter);
  const s = settings();

  setHTML(host, html`<div class="page page-notes">
    <header class="page-head">
      <div><h1>Notifications</h1><p class="page-sub">${notes.length ? `${plural(notes.length, 'reminder')}, ${unread.length} unread` : 'Reminders about your schedule, stock and payments show up here.'}</p></div>
      <div class="page-actions">
        <button type="button" class="btn btn-sm" data-readall ${unread.length ? '' : 'disabled'}>${icon('check')}Mark all as read</button>
        <a class="btn btn-sm btn-ghost" href="#/settings">${icon('sliders')}Reminder settings</a>
      </div>
    </header>
    <div class="chips" role="group" aria-label="Filter reminders">
      <button type="button" class="chip" data-f="all" aria-pressed="${filter === 'all'}">All <span>${notes.length}</span></button>
      <button type="button" class="chip" data-f="unread" aria-pressed="${filter === 'unread'}">Unread <span>${unread.length}</span></button>
      ${types.map((t) => html`<button type="button" class="chip" data-f="${t}" aria-pressed="${filter === t}">${icon(NOTE_TYPES[t].icon)}${NOTE_TYPES[t].label} <span>${notes.filter((n) => n.type === t).length}</span></button>`)}
    </div>
    ${shown.length ? html`<ul class="note-list">${shown.map((n, i) => html`<li class="note ${n.read ? '' : 'is-unread'}" data-tone="${n.tone}">
        <span class="note-ico">${icon(NOTE_TYPES[n.type].icon)}</span>
        <div class="note-main"><b>${n.title}</b><p>${n.body}</p></div>
        <div class="note-acts">
          ${n.confirm ? html`<button type="button" class="btn btn-sm" data-confirm="${i}">${icon('check')}Mark confirmed</button>` : ''}
          ${n.equipment || n.request ? html`<button type="button" class="btn btn-sm" data-open="${i}">${icon('calendar')}${n.request ? 'Schedule it' : 'Schedule visit'}</button>` : n.chat ? html`<button type="button" class="btn btn-sm" data-open="${i}">${icon('message')}Reply</button>` : html`<button type="button" class="btn btn-sm btn-ghost" data-open="${i}">Open</button>`}
          <button type="button" class="icon-btn icon-btn-sm" data-dismiss="${i}" aria-label="Dismiss" title="Dismiss">${icon('x')}</button>
        </div>
      </li>`)}</ul>` : emptyState({ iconName: 'bell', title: filter === 'all' ? 'You\'re all caught up' : 'Nothing in this group', body: filter === 'all' ? 'New reminders appear when jobs are coming up, need confirming, run late, or when stock and payments need a look.' : '' })}
    <section class="note-channels">
      <h2>Reminder channels</h2>
      <p>${icon('bell')}<b>In-app reminders</b> are on. ${icon('message')}<b>Text messages</b> ${s.sms_enabled ? 'are marked as wanted' : 'are off'} and ${icon('mail')}<b>email</b> ${s.email_enabled ? 'is marked as wanted' : 'is off'}; sending them needs an SMS or email service connected later.</p>
    </section>
  </div>`);

  host.querySelector('.page').addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    try {
      if (b.dataset.f) { filter = b.dataset.f; render(host); }
      else if ('readall' in b.dataset) await markNotes(unread.map((n) => n.key));
      else if (b.dataset.open) openNote(shown[Number(b.dataset.open)]);
      else if (b.dataset.dismiss) await markNotes([shown[Number(b.dataset.dismiss)].key], { dismissed: true });
      else if (b.dataset.confirm) {
        const n = shown[Number(b.dataset.confirm)];
        const a = get('appointments', n.appt);
        if (a && (await setStatus(a, 'Confirmed'))) markNotes([n.key]).catch(() => {});
      }
    } catch (err) {
      toastError(err);
    }
  });
}
