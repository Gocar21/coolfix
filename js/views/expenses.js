// Expenses: fuel, parts, tools and other business costs.
import { api, all, get } from '../api.js';
import { html, icon, money, fmtDate, todayISO } from '../util.js';
import { listPage, rowBtn } from '../list.js';
import { openModal, toast, toastError, confirmDialog, showError, busy, formValues, field, input, select } from '../ui.js';

export const EXPENSE_CATS = ['Fuel and transport', 'Parts and supplies', 'Tools and equipment', 'Vehicle maintenance', 'Phone and internet', 'Permits and fees', 'Meals', 'Other'];

function months() {
  const set = new Set(all('expenses').map((e) => e.exp_date.slice(0, 7)));
  set.add(todayISO().slice(0, 7));
  return [...set].sort().reverse();
}

export function render(host) {
  return listPage(host, {
    key: 'expenses',
    title: 'Expenses',
    sub: 'Business costs, used for net income in Reports.',
    noun: 'expense',
    addLabel: 'Add expense',
    onAdd: () => openExpenseForm(),
    rows: () => all('expenses'),
    search: (e) => [e.description, e.vendor, e.category].join(' '),
    searchPlaceholder: 'Search expenses',
    filters: [
      { id: 'month', label: 'Month', default: '', options: [{ value: '', label: 'All months' }, ...months().map((m) => ({ value: m, label: fmtDate(m + '-01', 'month') }))], test: (e, v) => e.exp_date.startsWith(v) },
      { id: 'cat', label: 'Category', options: [{ value: '', label: 'All categories' }, ...EXPENSE_CATS.map((c) => ({ value: c, label: c }))], test: (e, v) => e.category === v },
    ],
    summary: (rows) => {
      const total = rows.reduce((s, e) => s + Number(e.amount), 0);
      const by = {};
      for (const e of rows) by[e.category] = (by[e.category] || 0) + Number(e.amount);
      const top = Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 3);
      return html`<div class="sum-strip"><p><span>Total shown</span><b>${money(total)}</b></p>${top.map(([c, v]) => html`<p><span>${c}</span><b>${money(v, { cents: false })}</b></p>`)}</div>`;
    },
    columns: [
      { label: 'Date', cell: (e) => fmtDate(e.exp_date), sort: (e) => e.exp_date, dir: -1 },
      { label: 'Description', cell: (e) => html`<b>${e.description}</b>${e.job_id ? html`<small class="muted block">For ${get('jobs', e.job_id)?.code ?? 'a job order'}</small>` : ''}`, cls: 'col-wide' },
      { label: 'Category', cell: (e) => e.category, sort: (e) => e.category },
      { label: 'Vendor', cell: (e) => e.vendor || html`<span class="muted">None</span>` },
      { label: 'Amount', cell: (e) => html`<b>${money(e.amount)}</b>`, cls: 'num', sort: (e) => e.amount, dir: -1 },
    ],
    defaultSort: { col: 0, dir: -1 },
    onRow: (e) => openExpenseForm(e),
    actions: () => rowBtn('edit', 'Edit', 'edit'),
    onAction: (act, e) => openExpenseForm(e),
    empty: { icon: 'receipt', title: 'No expenses recorded', body: 'Log fuel, parts and other costs to see your real income in Reports.' },
  });
}

export function openExpenseForm(x = null) {
  const v = x || { exp_date: todayISO(), category: 'Fuel and transport' };
  openModal({
    title: x ? 'Edit expense' : 'Add expense',
    body: html`<form class="form" novalidate><div class="form-error" role="alert" hidden></div><div class="form-grid">
      ${field('Date', input('exp_date', v.exp_date, { type: 'date' }))}
      ${field('Amount', input('amount', v.amount, { type: 'number', min: '0.01', step: '0.01', autofocus: true }))}
      ${field('Description', input('description', v.description, { placeholder: 'Gasoline, R32 refill, vacuum pump' }), { span: true })}
      ${field('Category', select('category', EXPENSE_CATS.map((c) => ({ value: c, label: c })), v.category))}
      ${field('Vendor', input('vendor', v.vendor))}
      ${field('For job order (optional)', select('job_id', [{ value: '', label: 'Not for a specific job' }, ...all('jobs').slice(0, 200).map((j) => ({ value: j.id, label: `${j.code}: ${j.service_name}` }))], v.job_id || ''), { span: true })}
    </div></form>`,
    footer: html`${x ? html`<button type="button" class="btn btn-ghost btn-danger-text" data-del>${icon('trash')}Delete</button>` : ''}<span class="grow"></span>
      <button type="button" class="btn" data-close>Cancel</button><button type="button" class="btn btn-primary" data-save>${x ? 'Save changes' : 'Add expense'}</button>`,
    onMount: (el, close) => {
      const form = el.querySelector('form');
      const btn = el.querySelector('[data-save]');
      btn.addEventListener('click', () => busy(btn, async () => {
        try {
          await api('expenses', { method: x ? 'PUT' : 'POST', query: x ? { id: x.id } : {}, body: formValues(form) });
          close();
          toast(x ? 'Expense updated.' : 'Expense added.');
        } catch (err) {
          showError(form, err);
        }
      }));
      el.querySelector('[data-del]')?.addEventListener('click', async () => {
        if (!(await confirmDialog({ title: 'Delete this expense?', message: `${x.description}, ${money(x.amount)}` }))) return;
        try {
          await api('expenses', { method: 'DELETE', query: { id: x.id } });
          close();
          toast('Expense deleted.');
        } catch (err) {
          toastError(err);
        }
      });
    },
  });
}
