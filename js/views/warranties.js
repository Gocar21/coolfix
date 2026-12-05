// Warranties on installations and repairs.
import { api, all, get } from '../api.js';
import { html, raw, icon, fmtDate, todayISO, addMonths, daysBetween } from '../util.js';
import { warrantyState, pill, customerName, equipLabel, EQUIP_TYPES } from '../model.js';
import { listPage, rowBtn } from '../list.js';
import { openModal, toast, toastError, confirmDialog, showError, busy, formValues, field, input, textarea, select } from '../ui.js';

export function render(host) {
  return listPage(host, {
    key: 'warranties',
    title: 'Warranties',
    sub: 'What you cover after an installation or repair, and until when.',
    noun: 'warranty',
    addLabel: 'Add warranty',
    onAdd: () => openWarrantyForm(),
    rows: () => all('warranties'),
    search: (w) => [w.code, w.coverage, w.notes, customerName(w.customer_id), get('jobs', w.job_id)?.code, equipLabel(get('equipment', w.equipment_id))].join(' '),
    searchPlaceholder: 'Search warranties',
    filters: [{ id: 'state', label: 'Status', options: [{ value: '', label: 'All' }, { value: 'Active', label: 'Active' }, { value: 'Ending soon', label: 'Ending within 30 days' }, { value: 'Expired', label: 'Expired' }], test: (w, v) => warrantyState(w).label === v }],
    columns: [
      { label: 'Warranty', cell: (w) => html`<b>${w.code}</b><small class="muted block">${w.coverage}</small>`, sort: (w) => w.id, cls: 'col-wide' },
      { label: 'Customer', cell: (w) => customerName(w.customer_id), sort: (w) => customerName(w.customer_id) },
      { label: 'Equipment', cell: (w) => (w.equipment_id ? equipLabel(get('equipment', w.equipment_id)) : html`<span class="muted">Not linked</span>`) },
      { label: 'Job order', cell: (w) => get('jobs', w.job_id)?.code ?? html`<span class="muted">None</span>` },
      { label: 'Covered', cell: (w) => `${fmtDate(w.start_date)} to ${fmtDate(w.end_date)}`, sort: (w) => w.end_date },
      { label: 'Status', cell: (w) => { const s = warrantyState(w); const left = daysBetween(todayISO(), w.end_date); return html`${pill(s.label, s.tone)}${s.label === 'Active' || s.label === 'Ending soon' ? html`<small class="muted block">${left} days left</small>` : ''}`; } },
    ],
    defaultSort: { col: 4, dir: 1 },
    onRow: (w) => openWarrantyForm(w),
    actions: () => rowBtn('edit', 'Edit', 'edit'),
    onAction: (act, w) => openWarrantyForm(w),
    empty: { icon: 'shield', title: 'No warranties yet', body: 'Add one from a completed job order, or here.' },
  });
}

export function openWarrantyForm(w = null, defaults = {}) {
  const job = defaults.job_id ? get('jobs', defaults.job_id) : null;
  const start = job?.completed_at?.slice(0, 10) || todayISO();
  const v = w || {
    customer_id: defaults.customer_id || '', equipment_id: defaults.equipment_id || '', job_id: defaults.job_id || '',
    coverage: 'Parts and labor', start_date: start, end_date: addMonths(start, 12),
  };
  openModal({
    title: w ? `Warranty ${w.code}` : 'Add warranty',
    size: 'lg',
    body: html`<form class="form" novalidate><div class="form-error" role="alert" hidden></div><div class="form-grid">
      ${field('Customer', select('customer_id', [{ value: '', label: 'Choose a customer' }, ...all('customers').map((c) => ({ value: c.id, label: c.name }))], v.customer_id))}
      ${field('Equipment', select('equipment_id', [], ''))}
      ${field('Job order', select('job_id', [{ value: '', label: 'Not linked' }, ...all('jobs').filter((j) => j.status === 'Completed' || j.id === Number(v.job_id)).slice(0, 300).map((j) => ({ value: j.id, label: `${j.code}: ${j.service_name}` }))], v.job_id || ''))}
      ${field('What is covered', input('coverage', v.coverage, { placeholder: 'Parts and labor, compressor only' }))}
      ${field('Starts', input('start_date', v.start_date, { type: 'date' }))}
      <div class="field"><span class="field-label">Ends</span>
        <div class="input-row">${input('end_date', v.end_date, { type: 'date', 'aria-label': 'End date' })}
          <select data-term aria-label="Set length"><option value="">Set length</option><option value="3">3 months</option><option value="6">6 months</option><option value="12">1 year</option><option value="24">2 years</option></select></div></div>
      ${field('Notes', textarea('notes', v.notes, { rows: 2 }), { span: true })}
    </div></form>`,
    footer: html`${w ? html`<button type="button" class="btn btn-ghost btn-danger-text" data-del>${icon('trash')}Delete</button>` : ''}<span class="grow"></span>
      <button type="button" class="btn" data-close>Cancel</button><button type="button" class="btn btn-primary" data-save>${w ? 'Save changes' : 'Add warranty'}</button>`,
    onMount: (el, close) => {
      const form = el.querySelector('form');
      const f = form.elements;
      const fill = () => {
        const cid = Number(f.customer_id.value) || null;
        const list = cid ? all('equipment').filter((e) => e.customer_id === cid) : [];
        f.equipment_id.innerHTML = html`<option value="">Not linked</option>${list.map((e) => html`<option value="${e.id}" ${e.id === Number(v.equipment_id) ? raw('selected') : ''}>${EQUIP_TYPES[e.type].label}: ${equipLabel(e)}</option>`)}`.toString();
      };
      fill();
      f.customer_id.addEventListener('change', fill);
      form.querySelector('[data-term]').addEventListener('change', (e) => {
        if (e.target.value && f.start_date.value) f.end_date.value = addMonths(f.start_date.value, Number(e.target.value));
        e.target.value = '';
      });
      const btn = el.querySelector('[data-save]');
      btn.addEventListener('click', () => busy(btn, async () => {
        try {
          await api('warranties', { method: w ? 'PUT' : 'POST', query: w ? { id: w.id } : {}, body: formValues(form) });
          close();
          toast(w ? 'Warranty updated.' : 'Warranty added.');
        } catch (err) {
          showError(form, err);
        }
      }));
      el.querySelector('[data-del]')?.addEventListener('click', async () => {
        if (!(await confirmDialog({ title: `Delete ${w.code}?`, message: 'The warranty record is removed.' }))) return;
        try {
          await api('warranties', { method: 'DELETE', query: { id: w.id } });
          close();
          toast('Warranty deleted.');
        } catch (err) {
          toastError(err);
        }
      });
    },
  });
}
