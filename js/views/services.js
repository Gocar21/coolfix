// Services & pricing: the menu used when booking, quoting and billing.
import { api, all } from '../api.js';
import { html, icon, money, fmtDuration } from '../util.js';
import { CATS, CAT_KEYS, catBadge, pill } from '../model.js';
import { listPage, rowBtn } from '../list.js';
import { openModal, toast, toastError, confirmDialog, showError, busy, formValues, field, input, textarea, select, checkbox } from '../ui.js';

export function render(host) {
  return listPage(host, {
    key: 'services',
    title: 'Services & pricing',
    sub: 'Your price list. The category sets the color each job gets on the calendar.',
    noun: 'service',
    addLabel: 'Add service',
    onAdd: () => openServiceForm(),
    rows: () => all('services'),
    search: (s) => [s.name, s.description, CATS[s.category].label].join(' '),
    searchPlaceholder: 'Search services',
    filters: [{ id: 'cat', label: 'Category', options: [{ value: '', label: 'All categories' }, ...CAT_KEYS.map((c) => ({ value: c, label: CATS[c].label }))], test: (s, v) => s.category === v }],
    columns: [
      { label: 'Service', cell: (s) => html`<b>${s.name}</b>${s.description ? html`<small class="muted block">${s.description}</small>` : ''}`, sort: (s) => s.name, cls: 'col-wide' },
      { label: 'Category', cell: (s) => catBadge(s.category), sort: (s) => CAT_KEYS.indexOf(s.category) },
      { label: 'Usual time', cell: (s) => fmtDuration(s.duration_mins), sort: (s) => s.duration_mins },
      { label: 'Price', cell: (s) => html`<b>${money(s.price)}</b>`, cls: 'num', sort: (s) => s.price },
      { label: 'Booked', cell: (s) => String(all('appointments').filter((a) => a.service_id === s.id).length), cls: 'num', sort: (s) => all('appointments').filter((a) => a.service_id === s.id).length, dir: -1 },
      { label: 'Status', cell: (s) => (s.active ? pill('Offered', 'good') : pill('Hidden', 'muted')) },
    ],
    defaultSort: { col: 1, dir: 1 },
    onRow: (s) => openServiceForm(s),
    actions: () => rowBtn('edit', 'Edit', 'edit'),
    onAction: (act, s) => openServiceForm(s),
    empty: { icon: 'tag', title: 'No services yet', body: 'Add the jobs you offer with their usual price and time.' },
  });
}

export function openServiceForm(s = null) {
  const v = s || { category: 'aircon', duration_mins: 60, price: 0, active: 1 };
  openModal({
    title: s ? `Edit ${s.name}` : 'Add service',
    body: html`<form class="form" novalidate><div class="form-error" role="alert" hidden></div><div class="form-grid">
      ${field('Service name', input('name', v.name, { autofocus: true }), { span: true })}
      ${field('Category', select('category', CAT_KEYS.map((c) => ({ value: c, label: CATS[c].label })), v.category))}
      ${field('Price', input('price', v.price, { type: 'number', min: 0, step: '0.01' }))}
      ${field('Usual time (minutes)', input('duration_mins', v.duration_mins, { type: 'number', min: 15, max: 720, step: 15 }), { hint: 'Used as the default length when booking.' })}
      <div class="field">${checkbox('active', 'Offer this service when booking', !!v.active)}</div>
      ${field('Description', textarea('description', v.description, { rows: 3 }), { span: true })}
    </div></form>`,
    footer: html`${s ? html`<button type="button" class="btn btn-ghost btn-danger-text" data-del>${icon('trash')}Delete</button>` : ''}<span class="grow"></span>
      <button type="button" class="btn" data-close>Cancel</button><button type="button" class="btn btn-primary" data-save>${s ? 'Save changes' : 'Add service'}</button>`,
    onMount: (el, close) => {
      const form = el.querySelector('form');
      const btn = el.querySelector('[data-save]');
      btn.addEventListener('click', () => busy(btn, async () => {
        try {
          await api('services', { method: s ? 'PUT' : 'POST', query: s ? { id: s.id } : {}, body: formValues(form) });
          close();
          toast(s ? 'Service updated.' : 'Service added.');
        } catch (err) {
          showError(form, err);
        }
      }));
      el.querySelector('[data-del]')?.addEventListener('click', async () => {
        if (!(await confirmDialog({ title: `Delete ${s.name}?`, message: 'Past appointments and invoices keep the service name. To stop offering it but keep it in reports, untick "Offer this service" instead.' }))) return;
        try {
          await api('services', { method: 'DELETE', query: { id: s.id } });
          close();
          toast('Service deleted.');
        } catch (err) {
          toastError(err);
        }
      });
    },
  });
}
