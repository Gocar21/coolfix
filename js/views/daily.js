// Daily schedule: the day's jobs in order with contacts, addresses, travel and quick actions.
import { all, get, settings } from '../api.js';
import {
  html, raw, icon, setHTML, todayISO, addDays, fmtDate, fmtTime, fmtDuration, relDay, relWord, toMin, nowMin, telHref, smsHref, mapHref, plural,
} from '../util.js';
import {
  CATS, KINDS, EQUIP_TYPES, statusBadge, catBadge, apptHeadline, apptEnd, isOpenStatus, isOverdue, pill, customer,
} from '../model.js';
import { openAppointmentPanel } from '../appointment-panel.js';
import { openAppointmentForm } from '../appointment-form.js';
import { nextStep, runStep, completeAppointment, saveRepairNotes } from '../actions.js';
import { openModal, busy, emptyState } from '../ui.js';
import { printPage } from '../print.js';

const state = { date: null };

export function showDay(iso) {
  state.date = iso;
}

function entries(iso) {
  return all('appointments').filter((a) => a.appt_date === iso && a.status !== 'Cancelled')
    .sort((x, y) => (y.all_day - x.all_day) || x.start_time.localeCompare(y.start_time));
}

function gapRow(prev, next) {
  if (!prev || prev.all_day || next.all_day) return '';
  const gap = toMin(next.start_time) - (next.travel_mins || 0) - apptEnd(prev);
  const travel = next.travel_mins || 0;
  if (gap < 0) {
    return html`<li class="tl-gap is-tight">${icon('alert')}Tight: ${fmtDuration(-gap)} short for travel between these jobs</li>`;
  }
  if (!travel && gap < 5) return '';
  return html`<li class="tl-gap">${travel ? html`${icon('car')}${fmtDuration(travel)} travel` : ''}${travel && gap >= 15 ? ', then ' : ''}${gap >= 15 ? `${fmtDuration(gap)} free` : ''}</li>`;
}

function card(a, iso) {
  if (a.kind !== 'service') {
    return html`<li class="tl-item is-other" data-kind="${a.kind}">
      <div class="tl-time"><b>${a.all_day ? 'All day' : fmtTime(a.start_time)}</b>${a.all_day ? '' : html`<span>to ${fmtTime(apptEnd(a))}</span>`}</div>
      <button type="button" class="tl-card tl-card-other" data-appt="${a.id}">
        <span class="kind-tag">${icon(KINDS[a.kind].icon)}${KINDS[a.kind].label}</span>
        <b>${apptHeadline(a)}</b>
        ${a.address ? html`<span class="muted">${a.address}</span>` : ''}
      </button>
    </li>`;
  }
  const c = customer(a.customer_id);
  const phone = a.contact_phone || c?.phone;
  const step = nextStep(a);
  const now = iso === todayISO() && a.status === 'In Progress';
  return html`<li class="tl-item ${a.status === 'Completed' ? 'is-done' : ''} ${now ? 'is-live' : ''}" data-cat="${a.category}">
    <div class="tl-time"><b>${fmtTime(a.start_time)}</b><span>to ${fmtTime(apptEnd(a))}</span><span class="muted">${fmtDuration(a.duration_mins)}</span></div>
    <article class="tl-card" data-cat="${a.category}">
      <header class="tl-top">
        <div>
          <h2 class="tl-name"><button type="button" class="link-plain" data-appt="${a.id}">${apptHeadline(a)}</button></h2>
          <p class="tl-svc">${a.service_name}${a.brand_model ? html`<span class="muted">, ${EQUIP_TYPES[a.equipment_type]?.label ?? ''} ${a.brand_model}</span>` : ''}</p>
        </div>
        <div class="tl-badges">${statusBadge(a.status)}${isOverdue(a) ? pill('Overdue', 'bad') : ''}</div>
      </header>
      <div class="tl-info">
        ${phone ? html`<p>${icon('phone')}<a href="${telHref(phone)}">${phone}</a><a class="link small" href="${smsHref(phone)}">Text</a></p>` : html`<p class="muted">${icon('phone')}No contact number</p>`}
        ${a.address ? html`<p>${icon('pin')}<span>${a.address}</span><a class="link small" href="${mapHref(a.address)}" target="_blank" rel="noopener">Map</a></p>` : ''}
        ${a.landmark ? html`<p class="tl-landmark">${icon('flag')}<span>${a.landmark}</span></p>` : ''}
        ${a.travel_mins ? html`<p>${icon('car')}Leave by ${fmtTime(Math.max(0, toMin(a.start_time) - a.travel_mins))}</p>` : ''}
        <p>${icon(CATS[a.category]?.icon || 'tag')}${CATS[a.category]?.label ?? ''}</p>
      </div>
      ${a.description ? html`<p class="tl-desc">${a.description}</p>` : ''}
      ${a.notes ? html`<p class="tl-note">${icon('edit')}${a.notes}</p>` : ''}
      ${a.repair_notes ? html`<p class="tl-repair"><b>Repair notes</b>${a.repair_notes}</p>` : ''}
      <footer class="tl-actions">
        ${step && step.status !== 'Completed' ? html`<button type="button" class="btn btn-sm" data-step="${a.id}">${icon(step.icon)}${step.label}</button>` : ''}
        ${a.status !== 'Completed' ? html`<button type="button" class="btn btn-sm btn-primary" data-complete="${a.id}">${icon('done')}Mark completed</button>` : ''}
        <button type="button" class="btn btn-sm btn-ghost" data-notes="${a.id}">${icon('edit')}${a.repair_notes ? 'Edit repair notes' : 'Add repair notes'}</button>
        <button type="button" class="btn btn-sm btn-ghost" data-appt="${a.id}">Details</button>
      </footer>
    </article>
  </li>`;
}

function routeHref(list) {
  const stops = list.filter((a) => a.kind === 'service' && a.address && isOpenStatus(a.status)).map((a) => a.address);
  if (!stops.length) return null;
  const dest = stops[stops.length - 1];
  const way = stops.slice(0, -1);
  const origin = settings().business_address;
  const p = new URLSearchParams({ api: '1', destination: dest, travelmode: 'driving' });
  if (origin) p.set('origin', origin);
  if (way.length) p.set('waypoints', way.join('|'));
  return `https://www.google.com/maps/dir/?${p}`;
}

export function render(host) {
  const iso = state.date || todayISO();
  const t = todayISO();
  const list = entries(iso);
  const jobs = list.filter((a) => a.kind === 'service');
  const now = nowMin();
  const pending = jobs.filter((a) => a.status === 'Pending');
  const done = jobs.filter((a) => a.status === 'Completed');
  const upcoming = jobs.filter((a) => isOpenStatus(a.status) && a.status !== 'In Progress' && (iso > t || (iso === t && toMin(a.start_time) > now)));
  const work = jobs.reduce((s, a) => s + a.duration_mins, 0);
  const travel = jobs.reduce((s, a) => s + (a.travel_mins || 0), 0);
  const lastEnd = jobs.length ? Math.max(...jobs.map(apptEnd)) : null;
  const route = routeHref(list);

  const items = [];
  let prev = null;
  for (const a of list) {
    items.push(gapRow(prev, a));
    items.push(card(a, iso));
    if (!a.all_day) prev = a;
  }

  setHTML(host, html`<div class="page page-daily">
    <header class="page-head daily-head">
      <div>
        <p class="daily-rel">${relWord(iso) || 'Daily schedule'}</p>
        <h1>${fmtDate(iso, 'long')}</h1>
      </div>
      <div class="page-actions">
        <div class="btn-pair">
          <button type="button" class="icon-btn" data-day="-1" aria-label="Previous day">${icon('left')}</button>
          <button type="button" class="icon-btn" data-day="1" aria-label="Next day">${icon('right')}</button>
        </div>
        ${iso !== t ? html`<button type="button" class="btn btn-sm" data-today>Today</button>` : ''}
        <label class="date-pick"><span class="sr-only">Pick a date</span><input type="date" value="${iso}" data-pick></label>
        <button type="button" class="btn btn-sm" data-print>${icon('print')}Print day sheet</button>
        <button type="button" class="btn btn-primary btn-sm" data-add>${icon('plus')}Add</button>
      </div>
    </header>

    <section class="daily-stats" aria-label="Day summary">
      <div class="ds"><span>Total appointments</span><b>${jobs.length}</b></div>
      <div class="ds"><span>Pending</span><b>${pending.length}</b><small>Waiting for confirmation</small></div>
      <div class="ds"><span>Completed</span><b>${done.length}</b></div>
      <div class="ds"><span>Upcoming</span><b>${upcoming.length}</b><small>${iso === t ? 'Later today' : iso > t ? 'Still to do' : 'Day has passed'}</small></div>
      <div class="ds"><span>Service time</span><b>${fmtDuration(work)}</b><small>${travel ? `plus ${fmtDuration(travel)} travel` : 'No travel set'}</small></div>
      <div class="ds"><span>Day ends about</span><b>${lastEnd != null ? fmtTime(lastEnd) : '—'}</b>${route ? html`<a class="link small" href="${route}" target="_blank" rel="noopener">${icon('pin')}Route in Google Maps</a>` : ''}</div>
    </section>

    ${list.length ? html`<ol class="timeline">${items}</ol>`
      : emptyState({ iconName: 'day', title: `Nothing booked ${relDay(iso) === 'Today' ? 'today' : `on ${fmtDate(iso, 'full')}`}`, body: 'Add a job, or use the free day for maintenance calls.', action: 'Add appointment' })}
  </div>`);

  const page = host.querySelector('.page');
  page.addEventListener('click', (e) => {
    const b = e.target.closest('button, a');
    if (!b) return;
    if (b.dataset.day) { state.date = addDays(iso, Number(b.dataset.day)); render(host); }
    else if ('today' in b.dataset) { state.date = t; render(host); }
    else if ('add' in b.dataset || 'emptyAction' in b.dataset) openAppointmentForm({ date: iso });
    else if ('print' in b.dataset) printDay(iso, list);
    else if (b.dataset.step) { const a = get('appointments', b.dataset.step); runStep(a, nextStep(a)); }
    else if (b.dataset.complete) completeAppointment(get('appointments', b.dataset.complete));
    else if (b.dataset.notes) notesDialog(get('appointments', b.dataset.notes));
    else if (b.dataset.appt) openAppointmentPanel(Number(b.dataset.appt));
  });
  page.querySelector('[data-pick]').addEventListener('change', (e) => {
    if (e.target.value) {
      state.date = e.target.value;
      render(host);
    }
  });
}

function notesDialog(a) {
  openModal({
    title: 'Repair notes',
    body: html`<form class="form"><p class="muted">${apptHeadline(a)}: ${a.service_name}</p>
      <label class="field"><span class="field-label">Notes</span><textarea name="n" rows="6" autofocus placeholder="What you found, parts replaced, readings, advice">${a.repair_notes || ''}</textarea></label></form>`,
    footer: html`<button type="button" class="btn" data-close>Cancel</button><button type="button" class="btn btn-primary" data-save>Save notes</button>`,
    onMount: (el, close) => {
      const btn = el.querySelector('[data-save]');
      btn.addEventListener('click', () => busy(btn, async () => {
        await saveRepairNotes(a, el.querySelector('textarea').value);
        close();
      }));
    },
  });
}

function printDay(iso, list) {
  const s = settings();
  printPage(html`<div class="print-doc">
    <header class="pd-head"><div><h1>${fmtDate(iso, 'long')}</h1><p>Day sheet</p></div><div class="pd-biz"><b>${s.business_name}</b><span>${s.business_phone}</span></div></header>
    <table class="pd-table"><thead><tr><th>Time</th><th>Customer and job</th><th>Contact and address</th><th>Done</th></tr></thead>
    <tbody>${list.map((a) => {
      const c = a.kind === 'service' ? customer(a.customer_id) : null;
      return html`<tr><td><b>${a.all_day ? 'All day' : fmtTime(a.start_time)}</b>${a.all_day ? '' : html`<br>to ${fmtTime(apptEnd(a))}`}${a.travel_mins ? html`<br><small>leave ${fmtTime(Math.max(0, toMin(a.start_time) - a.travel_mins))}</small>` : ''}</td>
        <td><b>${apptHeadline(a)}</b><br>${a.kind === 'service' ? a.service_name : KINDS[a.kind].label}${a.brand_model ? html`<br><small>${a.brand_model}</small>` : ''}${a.description ? html`<br><small>${a.description}</small>` : ''}${a.notes ? html`<br><small>Note: ${a.notes}</small>` : ''}</td>
        <td><b>${a.contact_phone || c?.phone || ''}</b><br><small>${a.address}</small>${a.landmark ? html`<br><small>Landmark: ${a.landmark}</small>` : ''}</td>
        <td class="pd-box">${a.kind === 'service' ? raw('&#9744;') : ''}</td></tr>`;
    })}</tbody></table>
    <p class="pd-foot">${plural(list.filter((a) => a.kind === 'service').length, 'job')}. Printed ${fmtDate(todayISO())}.</p>
  </div>`);
}
