// Appointment actions shared by the calendar, the detail panel and the daily schedule.
import { api, get, settings } from './api.js';
import { html, fmtDate, fmtTime, toMin, plural } from './util.js';
import { apptHeadline, KINDS, jobInvoice } from './model.js';
import { toast, toastError, confirmDialog, alertDialog, openModal, busy, showError, formValues, textarea, field, checkbox } from './ui.js';

export function conflictList(groups) {
  return html`<ul class="clash-list">${groups.flatMap((g) => g.items.map((c) => html`<li>
    <b>${c.label}</b>
    <span>${fmtDate(c.date, 'dayshort')}, ${c.all_day ? 'all day' : html`${fmtTime(c.start)} to ${fmtTime(c.end)}${c.travel ? html` (plus ${c.travel} min travel before)` : ''}`}</span>
  </li>`))}</ul>`;
}

/** Asks before booking over another entry. Returns true when the owner allows the overlap. */
export async function askOverlap(err) {
  const groups = err.body?.conflicts || [];
  if (!err.body?.can_override) {
    await alertDialog({ title: 'That time is taken', message: html`<p>${err.message}</p>${conflictList(groups)}` });
    return false;
  }
  const res = await confirmDialog({
    title: 'This overlaps another entry',
    message: html`<p>The new time runs into the entries below, counting travel time. Book it anyway?</p>${conflictList(groups)}`,
    ok: 'Book anyway',
    danger: false,
  });
  return !!res;
}

export async function moveAppointment(a, date, start, { override = false } = {}) {
  const sameStart = a.all_day || start === a.start_time;
  if (a.appt_date === date && sameStart) return;
  const prev = { date: a.appt_date, start: a.start_time, status: a.status, from: a.rescheduled_from };
  try {
    await api('appointments', { method: 'POST', query: { id: a.id, action: 'move' }, body: { appt_date: date, start_time: start, override } });
    const when = a.all_day ? fmtDate(date, 'dayshort') : `${fmtDate(date, 'dayshort')} at ${fmtTime(start)}`;
    toast(`Moved ${apptHeadline(a)} to ${when}.`, {
      action: {
        label: 'Undo',
        fn: () => api('appointments', {
          method: 'POST',
          query: { id: a.id, action: 'move' },
          body: { appt_date: prev.date, start_time: prev.start, status: prev.status, undo: true, rescheduled_from: prev.from, override: true },
        }).then(() => toast('Move undone.')).catch(toastError),
      },
    });
  } catch (err) {
    if (err.status === 409 && err.body?.conflicts) {
      if (await askOverlap(err)) return moveAppointment(a, date, start, { override: true });
      return;
    }
    toastError(err);
  }
}

export async function setStatus(a, status, extra = {}) {
  try {
    await api('appointments', { method: 'POST', query: { id: a.id, action: 'status' }, body: { status, ...extra } });
    toast(`${a.code} is now ${status.toLowerCase()}.`);
    return true;
  } catch (err) {
    if (err.status === 409 && err.body?.conflicts && (await askOverlap(err))) {
      return setStatus(a, status, { ...extra, override: true });
    }
    toastError(err);
    return false;
  }
}

/** Marks a job done with repair notes, and can bill it right away. */
export function completeAppointment(a) {
  const job = a.job_id ? get('jobs', a.job_id) : null;
  const inv = job ? jobInvoice(job.id) : null;
  openModal({
    title: 'Mark as completed',
    size: 'md',
    body: html`<form class="form" novalidate>
      <p class="muted">${apptHeadline(a)}: ${a.service_name}</p>
      <div class="form-error" role="alert" hidden></div>
      ${field('Repair notes', textarea('repair_notes', a.repair_notes || '', { rows: 5, placeholder: 'What you found, what you fixed or replaced, readings and advice for the customer', autofocus: true }), { span: true })}
      ${inv ? '' : checkbox('bill', job ? 'Create the invoice now' : 'Create a job order and invoice now', true)}
    </form>`,
    footer: html`<button type="button" class="btn" data-close>Cancel</button><button type="button" class="btn btn-primary" data-save>Mark completed</button>`,
    onMount: (el, close) => {
      const form = el.querySelector('form');
      const save = el.querySelector('[data-save]');
      const run = () => busy(save, async () => {
        const v = formValues(form);
        try {
          await api('appointments', { method: 'POST', query: { id: a.id, action: 'status' }, body: { status: 'Completed', repair_notes: v.repair_notes } });
          let invoiceId = null;
          if (v.bill) {
            let jobId = get('appointments', a.id)?.job_id;
            if (!jobId) jobId = (await api('appointments', { method: 'POST', query: { id: a.id, action: 'job' }, body: {} })).id;
            if (!jobInvoice(jobId)) invoiceId = (await api('jobs', { method: 'POST', query: { id: jobId, action: 'invoice' }, body: {} })).id;
          }
          close();
          const invoice = invoiceId ? get('invoices', invoiceId) : null;
          toast(invoice ? `Completed. Invoice ${invoice.code} is ready.` : 'Marked as completed.', invoice ? {
            action: { label: 'Open invoice', fn: () => import('./views/billing.js').then((m) => m.openInvoiceEditor(invoice.id)) },
          } : {});
        } catch (err) {
          showError(form, err);
        }
      });
      save.addEventListener('click', run);
      form.addEventListener('submit', (e) => { e.preventDefault(); run(); });
    },
  });
}

export async function saveRepairNotes(a, notes) {
  try {
    await api('appointments', { method: 'POST', query: { id: a.id, action: 'status' }, body: { status: a.status, repair_notes: notes } });
    toast('Repair notes saved.');
  } catch (err) {
    toastError(err);
  }
}

export async function cancelAppointment(a) {
  const ok = await confirmDialog({
    title: `Cancel ${a.code}?`,
    message: html`<p>${apptHeadline(a)} on ${fmtDate(a.appt_date, 'full')} will be marked as cancelled. The record stays, and the time becomes free on your calendar.</p>`,
    ok: 'Cancel appointment',
    cancel: 'Keep it',
  });
  if (ok) await setStatus(a, 'Cancelled');
}

export async function deleteAppointment(a) {
  const isSeries = !!a.series_id;
  const req = a.request_id ? get('requests', a.request_id) : null;
  const res = await confirmDialog({
    title: `Delete ${a.code}?`,
    message: html`
      <p>This removes ${a.kind === 'service' ? `the appointment for ${apptHeadline(a)}` : `“${apptHeadline(a)}”`} from your calendar. To keep a record, cancel it instead.</p>
      ${isSeries ? html`<fieldset class="radio-list">
        <legend class="field-label">This is part of a repeating series</legend>
        <label class="check"><input type="radio" name="scope" value="one" checked><span>Delete only this one</span></label>
        <label class="check"><input type="radio" name="scope" value="following"><span>Delete this one and the later ones</span></label>
      </fieldset>` : ''}
      ${req ? checkbox('delete_request', `Also delete service request ${req.code}`, !a.job_id) : ''}
      ${a.job_id ? html`<p class="muted small">Its job order ${get('jobs', a.job_id)?.code ?? ''} is kept.</p>` : ''}`,
    ok: 'Delete',
  });
  if (!res) return false;
  try {
    const out = await api('appointments', {
      method: 'DELETE',
      query: { id: a.id, scope: res.scope || 'one', delete_request: res.delete_request ? '1' : '0' },
    });
    toast(out.count > 1 ? `${plural(out.count, 'entry', 'entries')} deleted.` : 'Deleted.');
    return true;
  } catch (err) {
    toastError(err);
    return false;
  }
}

export async function createJobFor(a) {
  try {
    const out = await api('appointments', { method: 'POST', query: { id: a.id, action: 'job' }, body: {} });
    const job = get('jobs', out.id);
    toast(`Job order ${job?.code ?? ''} created.`, { action: { label: 'Open', fn: () => import('./views/jobs.js').then((m) => m.openJobEditor(out.id)) } });
    return out.id;
  } catch (err) {
    toastError(err);
    return null;
  }
}

export async function createInvoiceForJob(jobId) {
  try {
    const out = await api('jobs', { method: 'POST', query: { id: jobId, action: 'invoice' }, body: {} });
    const m = await import('./views/billing.js');
    m.openInvoiceEditor(out.id);
    return out.id;
  } catch (err) {
    toastError(err);
    return null;
  }
}

/** Next step button for the status flow of a service appointment. */
export function nextStep(a) {
  if (a.kind !== 'service') return null;
  switch (a.status) {
    case 'Pending': return { label: 'Confirm', status: 'Confirmed', icon: 'check' };
    case 'Confirmed':
    case 'Rescheduled': return { label: 'On the way', status: 'On the Way', icon: 'truck' };
    case 'On the Way': return { label: 'Start job', status: 'In Progress', icon: 'progress' };
    case 'In Progress': return { label: 'Mark completed', status: 'Completed', icon: 'done' };
    case 'Cancelled': return { label: 'Restore', status: 'Pending', icon: 'repeat' };
    default: return null;
  }
}

export function runStep(a, step) {
  if (step.status === 'Completed') return completeAppointment(a);
  return setStatus(a, step.status);
}

export const kindLabel = (a) => KINDS[a.kind]?.label ?? '';
export const startsIn = (a) => toMin(a.start_time);
export { settings };
