// Job orders: the work record for each job, with parts from inventory and labor.
import { api, all, get } from '../api.js';
import { html, raw, icon, setHTML, fmtDate, fmtTime, money, num, esc } from '../util.js';
import {
  CATS, CAT_KEYS, JOB_STATUSES, EQUIP_TYPES, pill, customerName, equipLabel, jobTotals, jobInvoice, invoiceTotals, INVOICE_TONE,
} from '../model.js';
import { listPage, rowBtn } from '../list.js';
import { openModal, toast, toastError, confirmDialog, showError, busy, formValues, field, input, textarea, select } from '../ui.js';
import { openAppointmentPanel } from '../appointment-panel.js';
import { createInvoiceForJob } from '../actions.js';

export const JOB_TONE = { Pending: 'neutral', 'In Progress': 'info', Completed: 'good', Cancelled: 'muted' };

export function render(host) {
  return listPage(host, {
    key: 'jobs',
    title: 'Job orders',
    sub: 'Work records with parts used, labor and billing. Status changes here also update the calendar.',
    noun: 'job order',
    addLabel: 'New job order',
    onAdd: () => openJobEditor(null),
    rows: () => all('jobs'),
    search: (j) => [j.code, j.service_name, j.diagnosis, j.work_done, customerName(j.customer_id), j.status].join(' '),
    searchPlaceholder: 'Search job orders',
    filters: [{ id: 'status', label: 'Status', options: [{ value: '', label: 'All statuses' }, { value: 'open', label: 'Pending or in progress' }, ...JOB_STATUSES.map((s) => ({ value: s, label: s }))], test: (j, v) => (v === 'open' ? ['Pending', 'In Progress'].includes(j.status) : j.status === v) }],
    columns: [
      { label: 'Job order', cell: (j) => html`<b>${j.code}</b><small class="muted block">${fmtDate((j.created_at || '').slice(0, 10))}</small>`, sort: (j) => j.id, dir: -1 },
      { label: 'Customer', cell: (j) => customerName(j.customer_id), sort: (j) => customerName(j.customer_id) },
      { label: 'Service', cell: (j) => html`${j.service_name}${j.equipment_id ? html`<small class="muted block">${equipLabel(get('equipment', j.equipment_id))}</small>` : ''}` },
      { label: 'Visit', cell: (j) => { const a = j.appointment_id ? get('appointments', j.appointment_id) : null; return a ? html`<button type="button" class="link" data-act="appt">${fmtDate(a.appt_date, 'dayshort')}</button>` : html`<span class="muted">No visit</span>`; }, sort: (j) => get('appointments', j.appointment_id)?.appt_date ?? null, dir: -1 },
      { label: 'Total', cell: (j) => money(jobTotals(j).total), cls: 'num', sort: (j) => jobTotals(j).total },
      { label: 'Billing', cls: 'hide-md', cell: (j) => { const inv = jobInvoice(j.id); if (!inv) return html`<span class="muted">Not billed</span>`; const t = invoiceTotals(inv); return pill(t.status, INVOICE_TONE[t.status]); } },
      { label: 'Status', cell: (j) => pill(j.status, JOB_TONE[j.status]), sort: (j) => JOB_STATUSES.indexOf(j.status) },
    ],
    defaultSort: { col: 0, dir: -1 },
    onRow: (j) => openJobEditor(j.id),
    actions: () => rowBtn('edit', 'Open job order', 'edit'),
    onAction: (act, j) => {
      if (act === 'appt') openAppointmentPanel(j.appointment_id);
      if (act === 'edit') openJobEditor(j.id);
    },
    empty: { icon: 'ticket', title: 'No job orders yet', body: 'Open one from an appointment, or when you mark a job completed.' },
  });
}

function partRow(p, i) {
  const items = all('inventory');
  return html`<tr data-part="${i}">
    <td><select name="item_id" aria-label="Part from inventory">
      <option value="">Other part (type name)</option>
      ${items.map((it) => html`<option value="${it.id}" data-price="${it.price}" data-name="${it.name}" ${it.id === p.item_id ? raw('selected') : ''}>${it.name} (${num(it.qty)} ${it.unit} in stock)</option>`)}
    </select><input name="name" aria-label="Part name" value="${p.name || ''}" placeholder="Part name" ${p.item_id ? raw('hidden') : ''}></td>
    <td><input name="qty" type="number" min="0.01" step="0.01" value="${p.qty ?? 1}" aria-label="Quantity"></td>
    <td><input name="unit_price" type="number" min="0" step="0.01" value="${p.unit_price ?? 0}" aria-label="Unit price"></td>
    <td class="num" data-line>${money((p.qty ?? 1) * (p.unit_price ?? 0))}</td>
    <td><button type="button" class="icon-btn icon-btn-sm" data-remove aria-label="Remove part">${icon('trash')}</button></td>
  </tr>`;
}

export function openJobEditor(id, defaults = {}) {
  const job = id ? get('jobs', id) : null;
  const v = job || { status: 'Pending', labor: 0, customer_id: defaults.customer_id || '' };
  const parts = job ? jobTotals(job).parts.map((p) => ({ ...p })) : [];
  const appt = job?.appointment_id ? get('appointments', job.appointment_id) : null;
  const inv = job ? jobInvoice(job.id) : null;
  const customers = all('customers');

  openModal({
    title: job ? `Job order ${job.code}` : 'New job order',
    size: 'xl',
    body: html`<form class="form job-form" novalidate><div class="form-error" role="alert" hidden></div>
      ${appt ? html`<p class="form-link">${icon('calendar')}Visit <button type="button" class="link" data-appt="${appt.id}">${appt.code}, ${fmtDate(appt.appt_date, 'dayshort')} at ${fmtTime(appt.start_time)}</button>${job.request_id ? html`<span>, request ${get('requests', job.request_id)?.code ?? ''}</span>` : ''}</p>` : ''}
      <div class="form-grid cols-3">
        ${field('Customer', select('customer_id', [{ value: '', label: 'Choose a customer' }, ...customers.map((c) => ({ value: c.id, label: c.name }))], v.customer_id, job ? { disabled: !!appt } : {}))}
        ${field('Equipment', select('equipment_id', [], ''))}
        ${field('Status', select('status', JOB_STATUSES.map((s) => ({ value: s, label: s })), v.status))}
        ${field('Service', select('service_id', [{ value: '', label: 'Other (type below)' }, ...CAT_KEYS.flatMap((c) => all('services').filter((s) => s.category === c && (s.active || s.id === v.service_id)).map((s) => ({ value: s.id, label: s.name, group: CATS[c].label })))], v.service_id || ''), { cls: 'span-2c' })}
        ${field('Service name', input('service_name', v.service_name, { placeholder: 'Shown on the invoice' }))}
        ${field('Diagnosis', textarea('diagnosis', v.diagnosis, { rows: 3, placeholder: 'What was wrong' }), { span: true })}
        ${field('Work done', textarea('work_done', v.work_done, { rows: 3, placeholder: 'What you fixed, replaced or adjusted' }), { span: true })}
      </div>
      <h3 class="form-sub">Parts used</h3>
      <p class="field-hint">Parts picked from inventory are taken out of stock when you save, and put back if you remove them.</p>
      <div class="table-wrap"><table class="lines"><thead><tr><th>Part</th><th class="w-qty">Qty</th><th class="w-price">Unit price</th><th class="num">Amount</th><th><span class="sr-only">Remove</span></th></tr></thead>
        <tbody data-parts>${parts.map(partRow)}</tbody></table></div>
      <button type="button" class="btn btn-sm" data-add-part>${icon('plus')}Add part</button>
      <div class="totals">
        <label class="field field-inline"><span class="field-label">Labor</span><input name="labor" type="number" min="0" step="0.01" value="${v.labor}"></label>
        <p><span>Parts</span><b data-parts-total></b></p>
        <p class="totals-grand"><span>Job total</span><b data-total></b></p>
      </div>
      ${inv ? html`<p class="form-link">${icon('file')}Billed on <button type="button" class="link" data-inv="${inv.id}">${inv.code}</button> ${pill(invoiceTotals(inv).status, INVOICE_TONE[invoiceTotals(inv).status])}</p>` : ''}
    </form>`,
    footer: html`${job ? html`<button type="button" class="btn btn-ghost btn-danger-text" data-del>${icon('trash')}Delete</button>` : ''}<span class="grow"></span>
      ${job && !inv ? html`<button type="button" class="btn" data-bill>${icon('file')}Save and create invoice</button>` : ''}
      ${job && job.status === 'Completed' ? html`<button type="button" class="btn" data-warranty>${icon('shield')}Add warranty</button>` : ''}
      <button type="button" class="btn" data-close>Cancel</button><button type="button" class="btn btn-primary" data-save>${job ? 'Save job order' : 'Create job order'}</button>`,
    onMount: (el, close) => {
      const form = el.querySelector('form');
      const f = form.elements;
      const tbody = form.querySelector('[data-parts]');

      const fillEquipment = () => {
        const cid = Number(f.customer_id.value) || null;
        const list = cid ? all('equipment').filter((e) => e.customer_id === cid) : [];
        f.equipment_id.innerHTML = html`<option value="">${list.length ? 'Not specified' : 'None on file'}</option>${list.map((e) => html`<option value="${e.id}" ${e.id === v.equipment_id ? raw('selected') : ''}>${EQUIP_TYPES[e.type].label}: ${equipLabel(e)}</option>`)}`.toString();
      };
      fillEquipment();
      f.customer_id.addEventListener('change', fillEquipment);
      f.service_id.addEventListener('change', () => {
        const sv = get('services', f.service_id.value);
        if (sv) {
          f.service_name.value = sv.name;
          if (!Number(f.labor.value)) f.labor.value = sv.price;
          recalc();
        }
      });

      const readParts = () => [...tbody.querySelectorAll('tr')].map((tr) => ({
        item_id: tr.querySelector('[name="item_id"]').value || null,
        name: tr.querySelector('[name="name"]').value,
        qty: Number(tr.querySelector('[name="qty"]').value) || 0,
        unit_price: Number(tr.querySelector('[name="unit_price"]').value) || 0,
      }));
      function recalc() {
        let sum = 0;
        tbody.querySelectorAll('tr').forEach((tr) => {
          const amt = (Number(tr.querySelector('[name="qty"]').value) || 0) * (Number(tr.querySelector('[name="unit_price"]').value) || 0);
          sum += amt;
          tr.querySelector('[data-line]').textContent = money(amt);
        });
        form.querySelector('[data-parts-total]').textContent = money(sum);
        form.querySelector('[data-total]').textContent = money(sum + (Number(f.labor.value) || 0));
      }
      recalc();
      el.querySelector('[data-add-part]').addEventListener('click', () => {
        tbody.insertAdjacentHTML('beforeend', partRow({ qty: 1, unit_price: 0 }, tbody.children.length).toString());
        tbody.lastElementChild.querySelector('select').focus();
        recalc();
      });
      tbody.addEventListener('change', (e) => {
        if (e.target.name === 'item_id') {
          const tr = e.target.closest('tr');
          const opt = e.target.selectedOptions[0];
          const nameInput = tr.querySelector('[name="name"]');
          nameInput.hidden = !!e.target.value;
          if (e.target.value) {
            nameInput.value = opt.dataset.name;
            tr.querySelector('[name="unit_price"]').value = opt.dataset.price;
          }
        }
        recalc();
      });
      tbody.addEventListener('input', recalc);
      form.addEventListener('input', (e) => { if (e.target.name === 'labor') recalc(); });
      tbody.addEventListener('click', (e) => {
        if (e.target.closest('[data-remove]')) {
          e.target.closest('tr').remove();
          recalc();
        }
      });

      const save = async (thenBill = false) => {
        const val = formValues(form);
        const body = {
          equipment_id: val.equipment_id, service_id: val.service_id || null, service_name: val.service_name,
          status: val.status, diagnosis: val.diagnosis, work_done: val.work_done, labor: val.labor, parts: readParts(),
        };
        if (!appt) body.customer_id = val.customer_id;
        try {
          const out = await api('jobs', { method: job ? 'PUT' : 'POST', query: job ? { id: job.id } : {}, body });
          close();
          if (thenBill) await createInvoiceForJob(out.id);
          else toast(job ? 'Job order saved.' : `Job order ${get('jobs', out.id)?.code ?? ''} created.`);
        } catch (err) {
          showError(form, err);
        }
      };
      const saveBtn = el.querySelector('[data-save]');
      saveBtn.addEventListener('click', () => busy(saveBtn, () => save(false)));
      const billBtn = el.querySelector('[data-bill]');
      billBtn?.addEventListener('click', () => busy(billBtn, () => save(true)));
      el.querySelector('[data-warranty]')?.addEventListener('click', () => {
        close();
        import('./warranties.js').then((m) => m.openWarrantyForm(null, { job_id: job.id, customer_id: job.customer_id, equipment_id: job.equipment_id }));
      });
      form.querySelector('[data-appt]')?.addEventListener('click', () => { close(); openAppointmentPanel(appt.id); });
      form.querySelector('[data-inv]')?.addEventListener('click', () => { close(); import('./billing.js').then((m) => m.openInvoiceEditor(inv.id)); });
      el.querySelector('[data-del]')?.addEventListener('click', async () => {
        if (!(await confirmDialog({ title: `Delete ${job.code}?`, message: 'Parts on this job go back into stock. The appointment stays on the calendar.' }))) return;
        try {
          await api('jobs', { method: 'DELETE', query: { id: job.id } });
          close();
          toast('Job order deleted.');
        } catch (err) {
          toastError(err);
        }
      });
    },
  });
}

export { esc, setHTML };
