// Detail panel for one calendar entry, with customer, equipment, service, job and payment details.
import { get, all } from './api.js';
import {
  html, raw, icon, setHTML, fmtDate, fmtTime, fmtDuration, fmtDateTime, money, telHref, smsHref, mapHref, relDay, toMin,
} from './util.js';
import {
  CATS, KINDS, EQUIP_TYPES, STATUSES, statusBadge, catBadge, pill, apptHeadline, apptEnd, equipLabel, maintenanceDue,
  jobTotals, jobInvoice, invoiceTotals, INVOICE_TONE, activityFor, isOverdue,
} from './model.js';
import { openDrawer, closeDrawer } from './ui.js';
import { openAppointmentForm } from './appointment-form.js';
import {
  nextStep, runStep, setStatus, cancelAppointment, deleteAppointment, createJobFor, createInvoiceForJob, saveRepairNotes, completeAppointment,
} from './actions.js';

const dl = (rows) => html`<dl class="kv">${rows.filter(Boolean).map(([k, v]) => html`<dt>${k}</dt><dd>${v}</dd>`)}</dl>`;

export function openAppointmentPanel(id) {
  openDrawer({
    label: 'Appointment details',
    render: (el) => {
      const a = get('appointments', id);
      if (!a) return false;
      setHTML(el, a.kind === 'service' ? serviceView(a) : otherView(a));
      wire(el, a);
      return true;
    },
  });
}

function head(a) {
  const travel = a.travel_mins && !a.all_day ? html`<p class="pn-line">${icon('car')}Leave by ${fmtTime(Math.max(0, toMin(a.start_time) - a.travel_mins))} (${fmtDuration(a.travel_mins)} travel)</p>` : '';
  return html`<div class="pn-head" data-cat="${a.category || ''}" data-kind="${a.kind}">
    <p class="pn-code">${icon(a.kind === 'service' ? CATS[a.category]?.icon || 'ticket' : KINDS[a.kind].icon)}<span>${a.code}</span>${a.series_id ? html`<span class="pn-tag">${icon('repeat')}Repeats</span>` : ''}</p>
    <h2 tabindex="-1">${a.kind === 'service' ? a.service_name : apptHeadline(a)}</h2>
    ${a.kind === 'service' ? html`<p class="pn-who">${apptHeadline(a)}</p>` : html`<p class="pn-who">${KINDS[a.kind].label}</p>`}
    <p class="pn-line">${icon('calendar')}<span><b>${relDay(a.appt_date)}</b>, ${fmtDate(a.appt_date, 'full')}${a.all_day ? ', all day' : html`, ${fmtTime(a.start_time)} to ${fmtTime(apptEnd(a))}`}</span></p>
    ${a.all_day ? '' : html`<p class="pn-line">${icon('clock')}Estimated ${fmtDuration(a.duration_mins)}, done by ${fmtTime(apptEnd(a))}</p>`}
    ${travel}
    ${a.kind === 'service' ? html`<div class="pn-badges">${statusBadge(a.status)}${catBadge(a.category)}${isOverdue(a) ? pill('Overdue', 'bad') : ''}${a.source === 'portal' ? html`<span class="pill" data-tone="info">${icon('globe')}Booked online</span>` : ''}</div>` : ''}
    ${a.rescheduled_from && a.kind === 'service' ? html`<p class="pn-note">${icon('repeat')}Moved from ${fmtDate(a.rescheduled_from.slice(0, 10), 'dayshort')} ${fmtTime(a.rescheduled_from.slice(11, 16))}</p>` : ''}
  </div>`;
}

// The job's progress as connected steps; each step can be clicked to jump there.
const FLOW = [
  { s: 'Pending', label: 'Booked', icon: 'clock' },
  { s: 'Confirmed', label: 'Confirmed', icon: 'check' },
  { s: 'On the Way', label: 'On the way', icon: 'truck' },
  { s: 'In Progress', label: 'Working', icon: 'progress' },
  { s: 'Completed', label: 'Done', icon: 'done' },
];

function flow(a) {
  const cancelled = a.status === 'Cancelled';
  const idx = a.status === 'Rescheduled' ? 0 : FLOW.findIndex((f) => f.s === a.status);
  return html`<ol class="flow ${cancelled ? 'is-cancelled' : ''}" aria-label="Job progress">
    ${FLOW.map((f, i) => {
      const current = !cancelled && i === idx;
      const state = cancelled ? '' : i < idx ? 'is-done' : current ? 'is-current' : '';
      const label = i === 0 && a.status === 'Rescheduled' ? 'Rescheduled' : f.label;
      return html`<li class="flow-step ${state}">
        <button type="button" class="flow-btn" data-flow="${f.s}" ${current ? raw('aria-current="step"') : ''} title="${current ? 'Current step' : `Set to ${f.s}`}">
          <span class="flow-dot">${icon(!cancelled && i < idx ? 'check' : f.icon)}</span>
          <span class="flow-label">${label}</span>
        </button>
      </li>`;
    })}
  </ol>
  ${cancelled ? html`<p class="flow-note">${icon('cancel')}Cancelled. Pick a step above to bring it back.</p>` : ''}`;
}

// Request, visit, job order, invoice and payment, linked in one line.
function trail(a) {
  const req = a.request_id ? get('requests', a.request_id) : null;
  const job = a.job_id ? get('jobs', a.job_id) : null;
  const inv = job ? jobInvoice(job.id) : null;
  const t = inv ? invoiceTotals(inv) : null;
  const paid = t && t.balance <= 0.004;
  const items = [
    { label: 'Request', value: req?.code ?? 'None', on: !!req, attrs: req ? `data-open-req="${req.id}"` : '' },
    { label: 'Visit', value: a.code, on: true, attrs: '' },
    { label: 'Job order', value: job?.code ?? 'Create', on: !!job, attrs: job ? `data-open-job="${job.id}"` : 'data-make-job' },
    { label: 'Invoice', value: inv?.code ?? (job ? 'Create' : 'Not yet'), on: !!inv, attrs: inv ? `data-open-invoice="${inv.id}"` : job ? `data-make-invoice="${job.id}"` : '' },
    { label: 'Payment', value: t ? (paid ? 'Paid' : `${money(t.balance, { cents: false })} due`) : 'Not yet', on: !!paid, warn: !!t && !paid, attrs: t && !paid ? `data-pay="${inv.id}"` : '' },
  ];
  return html`<ol class="trail" aria-label="From request to payment">
    ${items.map((x) => html`<li class="trail-item ${x.on ? 'is-on' : ''} ${x.warn ? 'is-warn' : ''}">
      ${x.attrs ? html`<button type="button" class="trail-btn" ${raw(x.attrs)}><small>${x.label}</small><b>${x.value}</b></button>`
        : html`<span class="trail-btn"><small>${x.label}</small><b>${x.value}</b></span>`}
    </li>`)}
  </ol>`;
}

function steps(a) {
  const step = nextStep(a);
  return html`<div class="pn-progress">
    ${flow(a)}
    <div class="pn-steps">
      ${step ? html`<button type="button" class="btn btn-primary" data-step>${icon(step.icon)}${step.label}</button>` : ''}
      <label class="pn-status"><span class="sr-only">Change status</span>
        <select data-status aria-label="Change status">${STATUSES.map((s) => html`<option ${s === a.status ? raw('selected') : ''}>${s}</option>`)}</select>
      </label>
    </div>
    ${trail(a)}
  </div>`;
}

function serviceView(a) {
  const c = get('customers', a.customer_id);
  const e = a.equipment_id ? get('equipment', a.equipment_id) : null;
  const sv = a.service_id ? get('services', a.service_id) : null;
  const job = a.job_id ? get('jobs', a.job_id) : null;
  const req = a.request_id ? get('requests', a.request_id) : null;
  const inv = job ? jobInvoice(job.id) : null;
  const due = e ? maintenanceDue(e) : null;
  const phone = a.contact_phone || c?.phone;
  const log = activityFor('appointment', a.id);

  return html`${head(a)}
  ${steps(a)}
  <div class="pn-body">
    <section class="pn-sec">
      <h3>${icon('user')}Customer</h3>
      <p class="pn-big"><button type="button" class="link" data-customer="${c?.id}">${c?.name ?? 'Unknown customer'}</button> <span class="muted">${c?.code ?? ''}</span></p>
      ${phone ? html`<div class="pn-contact">
        <a class="btn btn-sm" href="${telHref(phone)}">${icon('phone')}Call ${phone}</a>
        <a class="btn btn-sm btn-ghost" href="${smsHref(phone)}">${icon('message')}Text</a>
      </div>` : html`<p class="muted">No contact number.</p>`}
      ${a.address ? html`<p class="pn-addr">${icon('pin')}<span>${a.address}</span> <a class="link" href="${mapHref(a.address)}" target="_blank" rel="noopener">Open map${icon('external')}</a></p>` : html`<p class="muted">No address yet. Edit the appointment to add it.</p>`}
      ${a.landmark ? html`<p class="pn-landmark">${icon('flag')}<span><b>Landmark:</b> ${a.landmark}</span></p>` : ''}
      ${c?.email ? html`<p class="pn-addr">${icon('mail')}<a class="link" href="mailto:${c.email}">${c.email}</a></p>` : ''}
      ${c?.notes ? html`<p class="pn-memo">${c.notes}</p>` : ''}
    </section>

    <section class="pn-sec">
      <h3>${icon(EQUIP_TYPES[a.equipment_type]?.icon || 'unit')}Equipment</h3>
      ${e ? dl([
        ['Unit', html`${EQUIP_TYPES[e.type].label}: ${equipLabel(e)}`],
        e.capacity && ['Capacity', e.capacity],
        e.location && ['Location', e.location],
        e.serial_no && ['Serial no.', e.serial_no],
        ['Last service', e.last_service_date ? fmtDate(e.last_service_date) : 'No record yet'],
        due && ['Next maintenance', html`${fmtDate(due.due)} ${due.days < 0 ? pill('Overdue', 'bad') : due.days <= 14 ? pill('Due soon', 'warn') : ''}`],
      ]) : a.equipment_type || a.brand_model ? dl([
        ['Type', EQUIP_TYPES[a.equipment_type]?.label || 'Not specified'],
        ['Brand and model', a.brand_model || 'Not specified'],
      ]) : html`<p class="muted">No equipment recorded. Edit the appointment to add it.</p>`}
    </section>

    <section class="pn-sec">
      <h3>${icon('tag')}Service</h3>
      ${dl([
        ['Requested', a.service_name],
        ['Category', CATS[a.category]?.label],
        sv && ['Standard price', money(sv.price)],
        ['Estimated time', fmtDuration(a.duration_mins)],
        req && ['Service request', html`${req.code} ${pill(req.status, req.status === 'Completed' ? 'good' : 'neutral')}`],
      ])}
      ${a.description ? html`<p class="pn-memo">${a.description}</p>` : ''}
    </section>

    <section class="pn-sec">
      <h3>${icon('ticket')}Job order</h3>
      ${job ? (() => {
        const t = jobTotals(job);
        return html`${dl([
          ['Job order', html`${job.code} ${pill(job.status, job.status === 'Completed' ? 'good' : job.status === 'In Progress' ? 'info' : 'neutral')}`],
          ['Labor', money(t.labor)],
          ['Parts', t.parts.length ? `${money(t.partsTotal)} (${t.parts.length} ${t.parts.length === 1 ? 'item' : 'items'})` : 'None yet'],
          ['Job total', html`<b>${money(t.total)}</b>`],
        ])}
        <button type="button" class="btn btn-sm" data-open-job="${job.id}">${icon('edit')}Open job order</button>`;
      })() : html`<p class="muted">No job order yet. Open one to record parts, labor and the work done.</p>
        <button type="button" class="btn btn-sm" data-make-job>${icon('plus')}Create job order</button>`}
    </section>

    <section class="pn-sec">
      <h3>${icon('wallet')}Payment</h3>
      ${inv ? (() => {
        const t = invoiceTotals(inv);
        return html`${dl([
          ['Invoice', html`${inv.code} ${pill(t.status, INVOICE_TONE[t.status])}`],
          ['Total', money(t.total)],
          ['Paid', money(t.paid)],
          ['Balance', html`<b>${money(t.balance)}</b>`],
          inv.due_date && ['Due', fmtDate(inv.due_date)],
        ])}
        <div class="btn-row">
          ${t.balance > 0 ? html`<button type="button" class="btn btn-sm btn-primary" data-pay="${inv.id}">${icon('wallet')}Record payment</button>` : ''}
          <button type="button" class="btn btn-sm" data-open-invoice="${inv.id}">${icon('file')}View invoice</button>
        </div>`;
      })() : job ? html`<p class="muted">Not billed yet.</p><button type="button" class="btn btn-sm" data-make-invoice="${job.id}">${icon('file')}Create invoice from job</button>`
        : html`<p class="muted">Not billed yet. Create a job order first, then bill it.</p>`}
    </section>

    <section class="pn-sec">
      <h3>${icon('edit')}Notes</h3>
      ${a.notes ? html`<p class="pn-memo">${a.notes}</p>` : html`<p class="muted">No notes.</p>`}
      <label class="field"><span class="field-label">Repair notes</span>
        <textarea rows="3" data-notes placeholder="What you found and fixed">${a.repair_notes || ''}</textarea></label>
      <button type="button" class="btn btn-sm" data-save-notes>Save repair notes</button>
    </section>

    ${log.length ? html`<section class="pn-sec">
      <h3>${icon('clock')}History</h3>
      <ol class="pn-log">${log.map((l) => html`<li><span>${l.detail}</span><time>${fmtDateTime(l.created_at)}</time></li>`)}</ol>
    </section>` : ''}
  </div>
  <div class="pn-foot">
    <button type="button" class="btn" data-edit>${icon('edit')}Edit</button>
    ${a.status !== 'Cancelled' && a.status !== 'Completed' ? html`<button type="button" class="btn" data-cancel>${icon('cancel')}Cancel appointment</button>` : ''}
    <button type="button" class="btn btn-ghost btn-danger-text" data-delete>${icon('trash')}Delete</button>
  </div>`;
}

function otherView(a) {
  const log = activityFor('appointment', a.id);
  return html`${head(a)}
  <div class="pn-body">
    ${a.kind === 'emergency' ? html`<section class="pn-sec"><p>This time is kept free for urgent repairs. Book a same-day breakdown call here; urgent repairs can use this slot without an overlap warning.</p>
      <button type="button" class="btn btn-primary btn-sm" data-book-urgent>${icon('bolt')}Book an urgent repair here</button></section>` : ''}
    ${a.kind === 'block' || a.kind === 'rest' ? html`<section class="pn-sec"><p class="muted">${a.kind === 'rest' ? 'Nothing can be booked on this day without allowing an overlap.' : 'Nothing can be booked in this time without allowing an overlap.'}</p></section>` : ''}
    ${a.address ? html`<section class="pn-sec"><h3>${icon('pin')}Place</h3><p>${a.address} <a class="link" href="${mapHref(a.address)}" target="_blank" rel="noopener">Open map${icon('external')}</a></p></section>` : ''}
    ${a.notes ? html`<section class="pn-sec"><h3>${icon('edit')}Notes</h3><p class="pn-memo">${a.notes}</p></section>` : ''}
    ${log.length ? html`<section class="pn-sec"><h3>${icon('clock')}History</h3><ol class="pn-log">${log.map((l) => html`<li><span>${l.detail}</span><time>${fmtDateTime(l.created_at)}</time></li>`)}</ol></section>` : ''}
  </div>
  <div class="pn-foot">
    <button type="button" class="btn" data-edit>${icon('edit')}Edit</button>
    <button type="button" class="btn btn-ghost btn-danger-text" data-delete>${icon('trash')}Delete</button>
  </div>`;
}

// One delegated listener: the trail and the sections share the same actions.
function wire(el, a) {
  el.onchange = (e) => {
    if (!e.target.matches('[data-status]')) return;
    const s = e.target.value;
    if (s === 'Completed') {
      e.target.value = a.status;
      completeAppointment(a);
    } else {
      setStatus(a, s);
    }
  };
  el.onclick = async (e) => {
    const b = e.target.closest('button');
    if (!b || !el.contains(b)) return;
    const d = b.dataset;
    if ('step' in d) runStep(a, nextStep(a));
    else if (d.flow) {
      if (d.flow === a.status) return;
      if (d.flow === 'Completed') completeAppointment(a);
      else setStatus(a, d.flow);
    } else if ('edit' in d) openAppointmentForm({ id: a.id });
    else if ('cancel' in d) cancelAppointment(a);
    else if ('delete' in d) {
      if (await deleteAppointment(a)) closeDrawer();
    } else if ('makeJob' in d) createJobFor(a);
    else if (d.makeInvoice) createInvoiceForJob(Number(d.makeInvoice));
    else if (d.openJob) import('./views/jobs.js').then((m) => m.openJobEditor(Number(d.openJob)));
    else if (d.openInvoice) import('./views/billing.js').then((m) => m.openInvoiceEditor(Number(d.openInvoice)));
    else if (d.openReq) import('./views/requests.js').then((m) => m.openRequestForm(get('requests', d.openReq)));
    else if (d.pay) import('./views/payments.js').then((m) => m.openPaymentForm({ invoice_id: Number(d.pay) }));
    else if (d.customer) import('./views/customers.js').then((m) => m.openCustomerPanel(Number(d.customer)));
    else if ('saveNotes' in d) saveRepairNotes(a, el.querySelector('[data-notes]').value);
    else if ('bookUrgent' in d) {
      openAppointmentForm({
        date: a.appt_date, start: a.start_time, duration: a.duration_mins, category: 'urgent',
        service_id: all('services').find((s) => s.category === 'urgent' && s.active)?.id,
      });
    }
  };
}
