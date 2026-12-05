// Equipment: every unit you look after, with service dates and maintenance due.
import { api, all, get } from '../api.js';
import { html, raw, icon, fmtDate, plural } from '../util.js';
import { EQUIP_TYPES, equipLabel, maintenanceDue, nextVisitFor, pill, customerName } from '../model.js';
import { listPage, rowBtn } from '../list.js';
import { openModal, toast, toastError, confirmDialog, showError, busy, formValues, field, input, textarea, select } from '../ui.js';
import { openAppointmentForm } from '../appointment-form.js';
import { scheduleMaintenance } from './notifications.js';
import { openCustomerPanel } from './customers.js';

function dueCell(e) {
  const due = maintenanceDue(e);
  if (!due) return html`<span class="muted">No schedule</span>`;
  const next = nextVisitFor(e.id);
  return html`${fmtDate(due.due)} ${next ? pill(`Booked ${fmtDate(next.appt_date, 'short')}`, 'good') : due.days < 0 ? pill('Overdue', 'bad') : due.days <= 14 ? pill('Due soon', 'warn') : ''}`;
}

export function render(host) {
  return listPage(host, {
    key: 'equipment',
    title: 'Equipment',
    sub: 'Aircons, refrigerators and water pumps on file, with their maintenance schedule.',
    noun: 'unit',
    addLabel: 'Add equipment',
    onAdd: () => openEquipmentForm(),
    rows: () => all('equipment'),
    search: (e) => [e.code, e.brand, e.model, e.serial_no, e.location, e.capacity, customerName(e.customer_id), EQUIP_TYPES[e.type].label].join(' '),
    searchPlaceholder: 'Search brand, model, serial or customer',
    filters: [
      { id: 'type', label: 'Type', options: [{ value: '', label: 'All types' }, ...Object.entries(EQUIP_TYPES).map(([k, m]) => ({ value: k, label: m.label }))], test: (e, v) => e.type === v },
      { id: 'due', label: 'Maintenance', options: [{ value: '', label: 'Any maintenance' }, { value: 'due', label: 'Due within 30 days or overdue' }], test: (e) => { const d = maintenanceDue(e); return !!d && d.days <= 30 && !nextVisitFor(e.id); } },
    ],
    columns: [
      { label: 'Unit', cell: (e) => html`<span class="eq-cell"><span class="eq-ico" data-type="${e.type}">${icon(EQUIP_TYPES[e.type].icon)}</span><span><b>${equipLabel(e)}</b><small class="muted block">${e.code}${e.capacity ? `, ${e.capacity}` : ''}</small></span></span>`, sort: (e) => equipLabel(e) },
      { label: 'Customer', cell: (e) => html`<button type="button" class="link" data-act="customer">${customerName(e.customer_id)}</button>`, sort: (e) => customerName(e.customer_id) },
      { label: 'Location', cell: (e) => e.location || html`<span class="muted">Not set</span>` },
      { label: 'Serial no.', cls: 'hide-md', cell: (e) => e.serial_no || html`<span class="muted">None</span>` },
      { label: 'Last service', cell: (e) => (e.last_service_date ? fmtDate(e.last_service_date) : html`<span class="muted">None</span>`), sort: (e) => e.last_service_date || '', dir: -1 },
      { label: 'Next maintenance', cell: dueCell, sort: (e) => maintenanceDue(e)?.due ?? null },
    ],
    defaultSort: { col: 5, dir: 1 },
    onRow: (e) => openEquipmentForm(e),
    actions: () => html`${rowBtn('book', 'Schedule a visit', 'calendar')}${rowBtn('edit', 'Edit', 'edit')}`,
    onAction: (act, e) => {
      if (act === 'book') {
        const d = maintenanceDue(e);
        if (d && d.days <= 30) scheduleMaintenance(e.id);
        else openAppointmentForm({ customer_id: e.customer_id, equipment_id: e.id });
      }
      if (act === 'edit') openEquipmentForm(e);
      if (act === 'customer') openCustomerPanel(e.customer_id);
    },
    empty: { icon: 'unit', title: 'No equipment yet', body: 'Add units here or while booking an appointment.' },
  });
}

export function openEquipmentForm(e = null, defaults = {}) {
  const v = e || { type: 'aircon', customer_id: defaults.customer_id || '', maintenance_months: 6 };
  const customers = all('customers');
  openModal({
    title: e ? `Edit ${equipLabel(e)}` : 'Add equipment',
    size: 'lg',
    body: html`<form class="form" novalidate><div class="form-error" role="alert" hidden></div><div class="form-grid">
      ${field('Customer', select('customer_id', [{ value: '', label: 'Choose a customer' }, ...customers.map((c) => ({ value: c.id, label: c.name }))], v.customer_id), { span: true })}
      ${field('Type', select('type', Object.entries(EQUIP_TYPES).map(([k, m]) => ({ value: k, label: m.label })), v.type))}
      ${field('Capacity', input('capacity', v.capacity, { placeholder: '1.5 HP, 8 cu. ft.' }))}
      ${field('Brand', input('brand', v.brand))}
      ${field('Model', input('model', v.model))}
      ${field('Serial no.', input('serial_no', v.serial_no))}
      ${field('Location', input('location', v.location, { placeholder: 'Master bedroom, kitchen, garage' }))}
      ${field('Installed on', input('install_date', v.install_date, { type: 'date' }))}
      ${field('Last service', input('last_service_date', v.last_service_date, { type: 'date' }), { hint: 'Updates by itself when a job on this unit is completed.' })}
      ${field('Maintenance every', select('maintenance_months', [{ value: '', label: 'No regular maintenance' }, ...[1, 2, 3, 4, 6, 12, 24].map((m) => ({ value: m, label: plural(m, 'month') }))], v.maintenance_months ?? ''), { hint: 'Used for "maintenance due" reminders.' })}
      ${field('Notes', textarea('notes', v.notes, { rows: 2 }), { span: true })}
    </div></form>`,
    footer: html`${e ? html`<button type="button" class="btn btn-ghost btn-danger-text" data-del>${icon('trash')}Delete</button>` : ''}<span class="grow"></span>
      <button type="button" class="btn" data-close>Cancel</button><button type="button" class="btn btn-primary" data-save>${e ? 'Save changes' : 'Add equipment'}</button>`,
    onMount: (el, close) => {
      const form = el.querySelector('form');
      const btn = el.querySelector('[data-save]');
      btn.addEventListener('click', () => busy(btn, async () => {
        try {
          await api('equipment', { method: e ? 'PUT' : 'POST', query: e ? { id: e.id } : {}, body: formValues(form) });
          close();
          toast(e ? 'Equipment updated.' : 'Equipment added.');
        } catch (err) {
          showError(form, err);
        }
      }));
      el.querySelector('[data-del]')?.addEventListener('click', async () => {
        if (!(await confirmDialog({ title: 'Delete this equipment?', message: 'Past appointments keep their brand and model text, but lose the link to this unit.' }))) return;
        try {
          await api('equipment', { method: 'DELETE', query: { id: e.id } });
          close();
          toast('Equipment deleted.');
        } catch (err) {
          toastError(err);
        }
      });
    },
  });
}

export { get, raw };
