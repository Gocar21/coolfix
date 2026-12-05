// Payments received against invoices.
import { api, all, get } from '../api.js';
import { html, raw, icon, fmtDate, money, todayISO } from '../util.js';
import { PAY_METHODS, invoiceTotals, customerName } from '../model.js';
import { listPage, rowBtn } from '../list.js';
import { openModal, toast, toastError, confirmDialog, showError, busy, formValues, field, input, textarea, select } from '../ui.js';

function months() {
  const set = new Set(all('payments').map((p) => p.pay_date.slice(0, 7)));
  set.add(todayISO().slice(0, 7));
  return [...set].sort().reverse();
}

export function render(host) {
  return listPage(host, {
    key: 'payments',
    title: 'Payments',
    sub: 'Money received. Each payment is recorded against an invoice.',
    noun: 'payment',
    addLabel: 'Record payment',
    onAdd: () => openPaymentForm(),
    rows: () => all('payments'),
    search: (p) => [p.code, p.reference, p.method, p.notes, get('invoices', p.invoice_id)?.code, customerName(get('invoices', p.invoice_id)?.customer_id)].join(' '),
    searchPlaceholder: 'Search payments, reference or customer',
    filters: [
      { id: 'month', label: 'Month', default: '', options: [{ value: '', label: 'All months' }, ...months().map((m) => ({ value: m, label: fmtDate(m + '-01', 'month') }))], test: (p, v) => p.pay_date.startsWith(v) },
      { id: 'method', label: 'Method', options: [{ value: '', label: 'All methods' }, ...PAY_METHODS.map((m) => ({ value: m, label: m }))], test: (p, v) => p.method === v },
    ],
    summary: (rows) => {
      const total = rows.reduce((s, p) => s + Number(p.amount), 0);
      const by = {};
      for (const p of rows) by[p.method] = (by[p.method] || 0) + Number(p.amount);
      return html`<div class="sum-strip"><p><span>Received</span><b>${money(total)}</b></p>${Object.entries(by).sort((a, b) => b[1] - a[1]).map(([m, v]) => html`<p><span>${m}</span><b>${money(v, { cents: false })}</b></p>`)}</div>`;
    },
    columns: [
      { label: 'Date', cell: (p) => fmtDate(p.pay_date), sort: (p) => p.pay_date + String(p.id).padStart(6, '0'), dir: -1 },
      { label: 'Payment', cell: (p) => html`<b>${p.code}</b>${p.reference ? html`<small class="muted block">Ref ${p.reference}</small>` : ''}` },
      { label: 'Customer', cell: (p) => customerName(get('invoices', p.invoice_id)?.customer_id), sort: (p) => customerName(get('invoices', p.invoice_id)?.customer_id) },
      { label: 'Invoice', cell: (p) => html`<button type="button" class="link" data-act="invoice">${get('invoices', p.invoice_id)?.code ?? ''}</button>` },
      { label: 'Method', cell: (p) => p.method, sort: (p) => p.method },
      { label: 'Amount', cell: (p) => html`<b>${money(p.amount)}</b>`, cls: 'num', sort: (p) => p.amount, dir: -1 },
    ],
    defaultSort: { col: 0, dir: -1 },
    onRow: (p) => openPaymentForm({ payment: p }),
    actions: () => rowBtn('edit', 'Edit', 'edit'),
    onAction: (act, p) => {
      if (act === 'invoice') import('./billing.js').then((m) => m.openInvoiceEditor(p.invoice_id));
      else openPaymentForm({ payment: p });
    },
    empty: { icon: 'wallet', title: 'No payments yet', body: 'Record cash, GCash, Maya or bank payments against an invoice.' },
  });
}

export function openPaymentForm({ invoice_id = null, payment = null, prefill = null } = {}) {
  const p = payment;
  const pre = prefill || {};
  const open = all('invoices').filter((i) => !i.is_void && (invoiceTotals(i).balance > 0.004 || i.id === p?.invoice_id || i.id === invoice_id));
  const invId = p?.invoice_id || invoice_id || '';
  const bal = (id) => {
    const inv = get('invoices', id);
    if (!inv) return 0;
    return invoiceTotals(inv).balance + (p && p.invoice_id === inv.id ? Number(p.amount) : 0);
  };
  openModal({
    title: p ? `Payment ${p.code}` : 'Record payment',
    body: html`<form class="form" novalidate><div class="form-error" role="alert" hidden></div><div class="form-grid">
      ${field('Invoice', select('invoice_id', [{ value: '', label: open.length ? 'Choose an invoice' : 'No unpaid invoices' }, ...open.map((i) => ({ value: i.id, label: `${i.code}: ${customerName(i.customer_id)}, ${money(bal(i.id))} due` }))], invId), { span: true })}
      ${field('Amount', input('amount', p?.amount ?? pre.amount ?? (invId ? bal(invId) : ''), { type: 'number', min: '0.01', step: '0.01', autofocus: true }), { hint: raw('<span data-bal></span>') })}
      ${field('Date received', input('pay_date', p?.pay_date ?? todayISO(), { type: 'date' }))}
      ${field('Method', select('method', PAY_METHODS.map((m) => ({ value: m, label: m })), p?.method ?? pre.method ?? 'Cash'))}
      ${field('Reference no.', input('reference', p?.reference ?? pre.reference, { placeholder: 'GCash or bank reference' }))}
      ${field('Notes', textarea('notes', p?.notes ?? pre.notes, { rows: 2 }), { span: true })}
    </div></form>`,
    footer: html`${p ? html`<button type="button" class="btn btn-ghost btn-danger-text" data-del>${icon('trash')}Delete</button>` : ''}<span class="grow"></span>
      <button type="button" class="btn" data-close>Cancel</button><button type="button" class="btn btn-primary" data-save>${p ? 'Save changes' : 'Record payment'}</button>`,
    onMount: (el, close) => {
      const form = el.querySelector('form');
      const f = form.elements;
      const showBal = () => {
        const b = f.invoice_id.value ? bal(f.invoice_id.value) : null;
        form.querySelector('[data-bal]').textContent = b != null ? `Balance on this invoice: ${money(b)}` : '';
      };
      showBal();
      f.invoice_id.addEventListener('change', () => {
        showBal();
        if (f.invoice_id.value && !p) f.amount.value = bal(f.invoice_id.value);
      });
      const btn = el.querySelector('[data-save]');
      btn.addEventListener('click', () => busy(btn, async () => {
        try {
          await api('payments', { method: p ? 'PUT' : 'POST', query: p ? { id: p.id } : {}, body: formValues(form) });
          close();
          toast(p ? 'Payment updated.' : 'Payment recorded.');
        } catch (err) {
          showError(form, err);
        }
      }));
      el.querySelector('[data-del]')?.addEventListener('click', async () => {
        if (!(await confirmDialog({ title: `Delete ${p.code}?`, message: `${money(p.amount)} will be added back to the invoice balance.` }))) return;
        try {
          await api('payments', { method: 'DELETE', query: { id: p.id } });
          close();
          toast('Payment deleted.');
        } catch (err) {
          toastError(err);
        }
      });
    },
  });
}
