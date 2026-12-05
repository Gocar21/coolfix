// Service requests: what customers asked for, and whether it is on the calendar yet.
import { api, all, get } from '../api.js';
import { html, raw, icon, fmtDate, fmtTime, todayISO, norm } from '../util.js';
import { CATS, CAT_KEYS, EQUIP_TYPES, REQUEST_STATUSES, catBadge, pill, customerName, equipLabel } from '../model.js';
import { listPage, rowBtn } from '../list.js';
import { openModal, toast, toastError, confirmDialog, showError, busy, formValues, field, input, textarea, select } from '../ui.js';
import { openAppointmentForm } from '../appointment-form.js';
import { openAppointmentPanel } from '../appointment-panel.js';

const TONE = { Pending: 'warn', Scheduled: 'info', 'In Progress': 'info', Completed: 'good', Cancelled: 'muted' };

export function scheduleRequest(r) {
  openAppointmentForm({
    customer_id: r.customer_id, equipment_id: r.equipment_id, service_id: r.service_id, category: r.category,
    description: r.description || '', request_id: r.id,
  });
}

export function render(host) {
  return listPage(host, {
    key: 'requests',
    title: 'Service requests',
    sub: 'Calls and messages asking for service. Booking one puts it on your calendar.',
    noun: 'request',
    addLabel: 'New request',
    onAdd: () => openRequestForm(),
    rows: () => all('requests'),
    search: (r) => [r.code, r.service_name, r.description, customerName(r.customer_id), r.status, r.priority].join(' '),
    searchPlaceholder: 'Search requests',
    filters: [
      { id: 'status', label: 'Status', default: '', options: [{ value: '', label: 'All statuses' }, { value: 'open', label: 'Not done yet' }, ...REQUEST_STATUSES.map((s) => ({ value: s, label: s }))], test: (r, v) => (v === 'open' ? !['Completed', 'Cancelled'].includes(r.status) : r.status === v) },
      { id: 'cat', label: 'Category', options: [{ value: '', label: 'All categories' }, ...CAT_KEYS.map((c) => ({ value: c, label: CATS[c].label }))], test: (r, v) => r.category === v },
    ],
    columns: [
      { label: 'Request', cell: (r) => html`<b>${r.code}</b><small class="muted block">${fmtDate(r.requested_at)}</small>`, sort: (r) => r.id, dir: -1 },
      { label: 'Customer', cell: (r) => customerName(r.customer_id), sort: (r) => customerName(r.customer_id) },
      { label: 'Service', cell: (r) => html`${r.service_name}${r.equipment_id ? html`<small class="muted block">${equipLabel(get('equipment', r.equipment_id))}</small>` : ''}` },
      { label: 'Category', cls: 'hide-md', cell: (r) => catBadge(r.category) },
      { label: 'Priority', cls: 'hide-md', cell: (r) => (r.priority === 'Urgent' ? pill('Urgent', 'bad') : html`<span class="muted">Normal</span>`), sort: (r) => (r.priority === 'Urgent' ? 0 : 1) },
      { label: 'Appointment', cell: (r) => { const a = r.appointment_id ? get('appointments', r.appointment_id) : null; return a ? html`<button type="button" class="link" data-act="appt">${fmtDate(a.appt_date, 'dayshort')}, ${fmtTime(a.start_time)}</button>` : html`<span class="muted">Not booked</span>`; }, sort: (r) => get('appointments', r.appointment_id)?.appt_date ?? null },
      { label: 'Status', cell: (r) => pill(r.status, TONE[r.status]), sort: (r) => REQUEST_STATUSES.indexOf(r.status) },
    ],
    defaultSort: { col: 0, dir: -1 },
    onRow: (r) => openRequestForm(r),
    actions: (r) => html`${r.status === 'Pending' && !r.appointment_id ? html`<button type="button" class="btn btn-sm btn-primary" data-act="schedule">${icon('calendar')}Schedule</button>` : ''}${rowBtn('edit', 'Edit', 'edit')}`,
    onAction: (act, r) => {
      if (act === 'schedule') scheduleRequest(r);
      if (act === 'edit') openRequestForm(r);
      if (act === 'appt') openAppointmentPanel(r.appointment_id);
    },
    empty: { icon: 'clipboard', title: 'No service requests yet', body: 'Requests are created for every job you book, and you can log calls here before you pick a date.' },
  });
}

export function openRequestForm(r = null) {
  const customers = all('customers');
  const v = r || { requested_at: todayISO(), priority: 'Normal' };
  openModal({
    title: r ? `Service request ${r.code}` : 'New service request',
    size: 'lg',
    body: html`<form class="form" novalidate><div class="form-error" role="alert" hidden></div><div class="form-grid">
      ${field('Customer', select('customer_id', [{ value: '', label: 'Choose a customer' }, { value: 'new', label: 'New customer' }, ...customers.map((c) => ({ value: c.id, label: c.name }))], v.customer_id), { span: true })}
      <div class="form-grid span-2" data-newcust hidden>
        ${field('Full name', input('nc_name', '', { placeholder: 'First and last name' }))}
        ${field('Cellphone (CP) number', input('nc_phone', '', { type: 'tel', inputmode: 'tel', placeholder: '0917 123 4567' }))}
        ${field('Complete address', input('nc_address', '', { placeholder: 'House no., street, barangay, city' }), { span: true })}
        ${field('Landmark or directions', input('nc_landmark', '', { placeholder: 'Blue gate beside the sari-sari store' }), { span: true })}
      </div>
      ${field('Equipment', select('equipment_id', [], ''), { span: true })}
      ${field('Service', select('service_id', [{ value: '', label: 'Choose a service' }, ...CAT_KEYS.flatMap((c) => all('services').filter((s) => s.category === c && (s.active || s.id === v.service_id)).map((s) => ({ value: s.id, label: s.name, group: CATS[c].label })))], v.service_id), { span: true })}
      ${field('Category', select('category', [{ value: '', label: 'Same as the service' }, ...CAT_KEYS.map((c) => ({ value: c, label: CATS[c].label }))], v.category || ''))}
      ${field('Priority', select('priority', [{ value: 'Normal', label: 'Normal' }, { value: 'Urgent', label: 'Urgent' }], v.priority))}
      ${field('Requested on', input('requested_at', v.requested_at, { type: 'date' }))}
      ${r ? field('Status', select('status', REQUEST_STATUSES.map((s) => ({ value: s, label: s })), v.status)) : ''}
      ${field('What the customer said', textarea('description', v.description, { rows: 3 }), { span: true })}
    </div></form>`,
    footer: html`${r ? html`<button type="button" class="btn btn-ghost btn-danger-text" data-del>${icon('trash')}Delete</button>` : ''}<span class="grow"></span>
      ${r && !r.appointment_id && r.status === 'Pending' ? html`<button type="button" class="btn" data-schedule>${icon('calendar')}Schedule</button>` : ''}
      ${r ? html`<button type="button" class="btn" data-job>${icon('ticket')}Job order</button>` : ''}
      <button type="button" class="btn" data-close>Cancel</button><button type="button" class="btn btn-primary" data-save>${r ? 'Save changes' : 'Save request'}</button>`,
    onMount: (el, close) => {
      const form = el.querySelector('form');
      const f = form.elements;
      const fillEquipment = () => {
        const cid = Number(f.customer_id.value) || null;
        const list = cid ? all('equipment').filter((e) => e.customer_id === cid) : [];
        f.equipment_id.innerHTML = html`<option value="">${list.length ? 'Not specified' : 'None on file'}</option>${list.map((e) => html`<option value="${e.id}" ${e.id === v.equipment_id ? raw('selected') : ''}>${EQUIP_TYPES[e.type].label}: ${equipLabel(e)}</option>`)}`.toString();
        form.querySelector('[data-newcust]').hidden = f.customer_id.value !== 'new';
      };
      fillEquipment();
      f.customer_id.addEventListener('change', fillEquipment);
      const btn = el.querySelector('[data-save]');
      btn.addEventListener('click', () => busy(btn, async () => {
        const val = formValues(form);
        const body = {
          equipment_id: val.equipment_id, service_id: val.service_id, category: val.category, priority: val.priority,
          requested_at: val.requested_at, description: val.description,
        };
        if (r) body.status = val.status;
        if (val.customer_id === 'new') {
          if (!norm(val.nc_name).trim()) return showError(form, { message: 'Type the new customer\'s name.', body: { field: 'nc_name' } });
          if (!(val.nc_phone || '').trim()) return showError(form, { message: 'Add the customer\'s cellphone number.', body: { field: 'nc_phone' } });
          body.new_customer = { name: val.nc_name, phone: val.nc_phone, address: val.nc_address, landmark: val.nc_landmark };
        } else body.customer_id = val.customer_id;
        try {
          await api('requests', { method: r ? 'PUT' : 'POST', query: r ? { id: r.id } : {}, body });
          close();
          toast(r ? 'Request updated.' : 'Request saved. Schedule it when you have a date.');
        } catch (err) {
          showError(form, err, { customer: 'customer_id' });
        }
      }));
      el.querySelector('[data-schedule]')?.addEventListener('click', () => { close(); scheduleRequest(r); });
      el.querySelector('[data-job]')?.addEventListener('click', async () => {
        try {
          const out = await api('requests', { method: 'POST', query: { id: r.id, action: 'job' }, body: {} });
          close();
          import('./jobs.js').then((m) => m.openJobEditor(out.id));
        } catch (err) {
          toastError(err);
        }
      });
      el.querySelector('[data-del]')?.addEventListener('click', async () => {
        if (!(await confirmDialog({ title: `Delete ${r.code}?`, message: 'Its appointment and job order stay, without the link to this request.' }))) return;
        try {
          await api('requests', { method: 'DELETE', query: { id: r.id } });
          close();
          toast('Request deleted.');
        } catch (err) {
          toastError(err);
        }
      });
    },
  });
}
