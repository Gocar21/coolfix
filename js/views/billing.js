// Quotations and invoices: line items, totals, printing and converting a quote into an invoice.
import { api, all, get, settings } from '../api.js';
import { html, raw, icon, setHTML, fmtDate, money, num, todayISO, addDays } from '../util.js';
import { invoiceTotals, quoteTotals, INVOICE_TONE, pill, customerName, jobTotals, customer } from '../model.js';
import { listPage, rowBtn } from '../list.js';
import { openModal, toast, toastError, confirmDialog, showError, busy, formValues, field, input, textarea, select } from '../ui.js';
import { printPage } from '../print.js';

let tab = 'invoices';
const QUOTE_TONE = { Draft: 'neutral', Sent: 'info', Accepted: 'good', Declined: 'muted' };

const tabs = () => html`<div class="tabs" role="tablist" aria-label="Documents">
  <button type="button" role="tab" class="tab" data-tab="invoices" aria-selected="${tab === 'invoices'}">${icon('file')}Invoices <span>${all('invoices').length}</span></button>
  <button type="button" role="tab" class="tab" data-tab="quotations" aria-selected="${tab === 'quotations'}">${icon('clipboard')}Quotations <span>${all('quotations').length}</span></button>
</div>`;

export function render(host) {
  const cleanup = tab === 'invoices' ? renderInvoices(host) : renderQuotes(host);
  host.querySelector('.tabs').addEventListener('click', (e) => {
    const b = e.target.closest('[data-tab]');
    if (b && b.dataset.tab !== tab) {
      tab = b.dataset.tab;
      render(host);
    }
  });
  return cleanup;
}

function renderInvoices(host) {
  return listPage(host, {
    key: 'invoices',
    title: 'Quotations & invoices',
    sub: 'Bill completed jobs, send quotes for bigger work, and print either one.',
    tabs: tabs(),
    noun: 'invoice',
    addLabel: 'New invoice',
    onAdd: () => openInvoiceEditor(null),
    rows: () => all('invoices'),
    search: (i) => [i.code, customerName(i.customer_id), i.notes, get('jobs', i.job_id)?.code].join(' '),
    searchPlaceholder: 'Search invoices',
    filters: [{ id: 'st', label: 'Payment', options: [{ value: '', label: 'All invoices' }, { value: 'open', label: 'Not fully paid' }, ...['Unpaid', 'Partly paid', 'Overdue', 'Paid', 'Void'].map((s) => ({ value: s, label: s }))], test: (i, v) => (v === 'open' ? invoiceTotals(i).balance > 0.004 : invoiceTotals(i).status === v) }],
    summary: (rows) => {
      const t = rows.map(invoiceTotals);
      return html`<div class="sum-strip">
        <p><span>Billed</span><b>${money(t.reduce((s, x) => s + (x.status === 'Void' ? 0 : x.total), 0), { cents: false })}</b></p>
        <p><span>Collected</span><b>${money(t.reduce((s, x) => s + x.paid, 0), { cents: false })}</b></p>
        <p><span>Outstanding</span><b class="t-bad">${money(t.reduce((s, x) => s + x.balance, 0), { cents: false })}</b></p></div>`;
    },
    columns: [
      { label: 'Invoice', cell: (i) => html`<b>${i.code}</b>${get('jobs', i.job_id) ? html`<small class="muted block">${get('jobs', i.job_id).code}</small>` : ''}`, sort: (i) => i.id, dir: -1 },
      { label: 'Customer', cell: (i) => customerName(i.customer_id), sort: (i) => customerName(i.customer_id) },
      { label: 'Date', cell: (i) => fmtDate(i.invoice_date), sort: (i) => i.invoice_date, dir: -1 },
      { label: 'Due', cls: 'hide-md', cell: (i) => (i.due_date ? fmtDate(i.due_date) : html`<span class="muted">None</span>`), sort: (i) => i.due_date },
      { label: 'Total', cell: (i) => money(invoiceTotals(i).total), cls: 'num', sort: (i) => invoiceTotals(i).total },
      { label: 'Balance', cell: (i) => { const b = invoiceTotals(i).balance; return b > 0 ? html`<b class="t-bad">${money(b)}</b>` : html`<span class="muted">${money(0)}</span>`; }, cls: 'num', sort: (i) => invoiceTotals(i).balance, dir: -1 },
      { label: 'Status', cell: (i) => { const s = invoiceTotals(i).status; return pill(s, INVOICE_TONE[s]); } },
    ],
    defaultSort: { col: 0, dir: -1 },
    onRow: (i) => openInvoiceEditor(i.id),
    actions: (i) => html`${invoiceTotals(i).balance > 0 ? rowBtn('pay', 'Record payment', 'wallet') : ''}${rowBtn('print', 'Print', 'print')}`,
    onAction: (act, i) => {
      if (act === 'pay') import('./payments.js').then((m) => m.openPaymentForm({ invoice_id: i.id }));
      if (act === 'print') printDoc('invoice', i);
    },
    empty: { icon: 'file', title: 'No invoices yet', body: 'Create one from a job order, or start a blank invoice.' },
  });
}

function renderQuotes(host) {
  return listPage(host, {
    key: 'quotations',
    title: 'Quotations & invoices',
    sub: 'Bill completed jobs, send quotes for bigger work, and print either one.',
    tabs: tabs(),
    noun: 'quotation',
    addLabel: 'New quotation',
    onAdd: () => openQuoteEditor(null),
    rows: () => all('quotations'),
    search: (q) => [q.code, customerName(q.customer_id), q.notes, q.status].join(' '),
    searchPlaceholder: 'Search quotations',
    filters: [{ id: 'st', label: 'Status', options: [{ value: '', label: 'All statuses' }, ...Object.keys(QUOTE_TONE).map((s) => ({ value: s, label: s }))], test: (q, v) => q.status === v }],
    columns: [
      { label: 'Quotation', cell: (q) => html`<b>${q.code}</b>`, sort: (q) => q.id, dir: -1 },
      { label: 'Customer', cell: (q) => customerName(q.customer_id), sort: (q) => customerName(q.customer_id) },
      { label: 'Date', cell: (q) => fmtDate(q.quote_date), sort: (q) => q.quote_date, dir: -1 },
      { label: 'Valid until', cell: (q) => (q.valid_until ? html`${fmtDate(q.valid_until)}${q.valid_until < todayISO() && ['Draft', 'Sent'].includes(q.status) ? html` ${pill('Expired', 'muted')}` : ''}` : html`<span class="muted">Open</span>`) },
      { label: 'Total', cell: (q) => money(quoteTotals(q).total), cls: 'num', sort: (q) => quoteTotals(q).total },
      { label: 'Status', cell: (q) => pill(q.status, QUOTE_TONE[q.status]) },
    ],
    defaultSort: { col: 0, dir: -1 },
    onRow: (q) => openQuoteEditor(q.id),
    actions: () => rowBtn('print', 'Print', 'print'),
    onAction: (act, q) => printDoc('quotation', q),
    empty: { icon: 'clipboard', title: 'No quotations yet', body: 'Quote installations and big repairs before you book them.' },
  });
}

// ---------------------------------------------------------------------------
// Shared line-item editor
// ---------------------------------------------------------------------------

function lineRow(it) {
  return html`<tr>
    <td><input name="description" value="${it.description || ''}" list="line-suggest" aria-label="Description" placeholder="Service or part"></td>
    <td><input name="qty" type="number" min="0.01" step="0.01" value="${it.qty ?? 1}" aria-label="Quantity"></td>
    <td><input name="unit_price" type="number" min="0" step="0.01" value="${it.unit_price ?? 0}" aria-label="Unit price"></td>
    <td class="num" data-line></td>
    <td><button type="button" class="icon-btn icon-btn-sm" data-remove aria-label="Remove line">${icon('trash')}</button></td>
  </tr>`;
}

function suggestions() {
  return html`<datalist id="line-suggest">${all('services').filter((s) => s.active).map((s) => html`<option value="${s.name}" data-price="${s.price}">`)}${all('inventory').map((i) => html`<option value="${i.name}" data-price="${i.price}">`)}</datalist>`;
}

function priceFor(desc) {
  const s = all('services').find((x) => x.name === desc);
  if (s) return s.price;
  const i = all('inventory').find((x) => x.name === desc);
  return i ? i.price : null;
}

function wireLines(form, onChange) {
  const tbody = form.querySelector('[data-lines]');
  const recalc = () => {
    let sub = 0;
    tbody.querySelectorAll('tr').forEach((tr) => {
      const amt = (Number(tr.querySelector('[name="qty"]').value) || 0) * (Number(tr.querySelector('[name="unit_price"]').value) || 0);
      sub += amt;
      tr.querySelector('[data-line]').textContent = money(amt);
    });
    const disc = Number(form.elements.discount.value) || 0;
    form.querySelector('[data-sub]').textContent = money(sub);
    form.querySelector('[data-total]').textContent = money(Math.max(0, sub - disc));
    onChange?.(sub - disc);
  };
  form.querySelector('[data-add-line]').addEventListener('click', () => {
    tbody.insertAdjacentHTML('beforeend', lineRow({ qty: 1, unit_price: 0 }).toString());
    tbody.lastElementChild.querySelector('input').focus();
    recalc();
  });
  tbody.addEventListener('click', (e) => {
    if (e.target.closest('[data-remove]')) {
      e.target.closest('tr').remove();
      recalc();
    }
  });
  tbody.addEventListener('change', (e) => {
    if (e.target.name === 'description') {
      const p = priceFor(e.target.value);
      const priceInput = e.target.closest('tr').querySelector('[name="unit_price"]');
      if (p != null && !Number(priceInput.value)) priceInput.value = p;
    }
    recalc();
  });
  form.addEventListener('input', recalc);
  recalc();
  return () => [...tbody.querySelectorAll('tr')].map((tr) => ({
    description: tr.querySelector('[name="description"]').value.trim(),
    qty: Number(tr.querySelector('[name="qty"]').value) || 0,
    unit_price: Number(tr.querySelector('[name="unit_price"]').value) || 0,
  })).filter((l) => l.description);
}

const linesTable = (items) => html`<div class="table-wrap"><table class="lines">
  <thead><tr><th>Description</th><th class="w-qty">Qty</th><th class="w-price">Unit price</th><th class="num">Amount</th><th><span class="sr-only">Remove</span></th></tr></thead>
  <tbody data-lines>${items.map(lineRow)}</tbody></table></div>
  <button type="button" class="btn btn-sm" data-add-line>${icon('plus')}Add line</button>`;

const customerOptions = () => [{ value: '', label: 'Choose a customer' }, ...all('customers').map((c) => ({ value: c.id, label: c.name }))];

// ---------------------------------------------------------------------------
// Invoices
// ---------------------------------------------------------------------------

export function openInvoiceEditor(id, defaults = {}) {
  const inv = id ? get('invoices', id) : null;
  const s = settings();
  const t = inv ? invoiceTotals(inv) : null;
  const v = inv || { invoice_date: todayISO(), due_date: addDays(todayISO(), Number(s.invoice_terms_days) || 7), discount: 0, notes: s.invoice_note, customer_id: defaults.customer_id || '', job_id: defaults.job_id || '' };
  let items = inv ? t.items : [];
  if (!inv && defaults.job_id) {
    const job = get('jobs', defaults.job_id);
    const jt = jobTotals(job);
    items = [{ description: job.service_name, qty: 1, unit_price: jt.labor }, ...jt.parts.map((p) => ({ description: p.name, qty: p.qty, unit_price: p.unit_price }))];
  }
  if (!items.length) items = [{ description: '', qty: 1, unit_price: 0 }];

  openModal({
    title: inv ? `Invoice ${inv.code}` : 'New invoice',
    size: 'xl',
    body: html`<form class="form" novalidate><div class="form-error" role="alert" hidden></div>
      ${inv?.is_void ? html`<p class="banner banner-muted">${icon('cancel')}This invoice is void. It doesn't count toward revenue or balances.</p>` : ''}
      <div class="form-grid cols-4">
        ${field('Customer', select('customer_id', customerOptions(), v.customer_id), { span: true })}
        ${field('Invoice date', input('invoice_date', v.invoice_date, { type: 'date' }))}
        ${field('Due date', input('due_date', v.due_date, { type: 'date' }))}
        ${field('Job order', select('job_id', [{ value: '', label: 'Not linked' }, ...all('jobs').filter((j) => !v.customer_id || j.customer_id === Number(v.customer_id)).slice(0, 300).map((j) => ({ value: j.id, label: `${j.code}: ${j.service_name}` }))], v.job_id || ''), { span: true })}
      </div>
      ${suggestions()}
      ${linesTable(items)}
      <div class="totals">
        <p><span>Subtotal</span><b data-sub></b></p>
        <label class="field field-inline"><span class="field-label">Discount</span><input name="discount" type="number" min="0" step="0.01" value="${v.discount}"></label>
        <p class="totals-grand"><span>Total</span><b data-total></b></p>
        ${inv ? html`<p><span>Paid</span><b>${money(t.paid)}</b></p><p class="totals-due"><span>Balance</span><b data-bal>${money(t.balance)}</b></p>` : ''}
      </div>
      ${field('Note on the invoice', textarea('notes', v.notes, { rows: 2 }))}
      ${inv && t.pays.length ? html`<h3 class="form-sub">Payments</h3><ul class="moves">${t.pays.map((p) => html`<li><b class="t-good">${money(p.amount)}</b><span>${p.method}${p.reference ? `, ref ${p.reference}` : ''}</span><time>${fmtDate(p.pay_date)}</time></li>`)}</ul>` : ''}
    </form>`,
    footer: html`${inv ? html`<button type="button" class="btn btn-ghost btn-danger-text" data-del>${icon('trash')}Delete</button>
        <button type="button" class="btn btn-ghost" data-void>${inv.is_void ? 'Restore invoice' : 'Void'}</button>` : ''}<span class="grow"></span>
      ${inv ? html`<button type="button" class="btn" data-print>${icon('print')}Print</button>` : ''}
      ${inv && t.balance > 0 ? html`<button type="button" class="btn" data-pay>${icon('wallet')}Record payment</button>` : ''}
      <button type="button" class="btn" data-close>Close</button><button type="button" class="btn btn-primary" data-save>${inv ? 'Save invoice' : 'Create invoice'}</button>`,
    onMount: (el, close) => {
      const form = el.querySelector('form');
      const read = wireLines(form);
      const save = el.querySelector('[data-save]');
      save.addEventListener('click', () => busy(save, async () => {
        const val = formValues(form);
        try {
          const out = await api('invoices', {
            method: inv ? 'PUT' : 'POST', query: inv ? { id: inv.id } : {},
            body: { customer_id: val.customer_id, job_id: val.job_id, invoice_date: val.invoice_date, due_date: val.due_date, discount: val.discount, notes: val.notes, items: read() },
          });
          close();
          toast(inv ? 'Invoice saved.' : `Invoice ${get('invoices', out.id)?.code ?? ''} created.`, { action: { label: 'Print', fn: () => printDoc('invoice', get('invoices', out.id)) } });
        } catch (err) {
          showError(form, err);
        }
      }));
      el.querySelector('[data-print]')?.addEventListener('click', () => printDoc('invoice', get('invoices', inv.id)));
      el.querySelector('[data-pay]')?.addEventListener('click', () => { close(); import('./payments.js').then((m) => m.openPaymentForm({ invoice_id: inv.id })); });
      el.querySelector('[data-void]')?.addEventListener('click', async () => {
        if (!inv.is_void && !(await confirmDialog({ title: `Void ${inv.code}?`, message: 'A void invoice stays on record but no longer counts as money owed.', ok: 'Void invoice' }))) return;
        try {
          await api('invoices', { method: 'POST', query: { id: inv.id, action: 'void' }, body: { void: !inv.is_void } });
          close();
          toast(inv.is_void ? 'Invoice restored.' : 'Invoice voided.');
        } catch (err) {
          toastError(err);
        }
      });
      el.querySelector('[data-del]')?.addEventListener('click', async () => {
        if (!(await confirmDialog({ title: `Delete ${inv.code}?`, message: 'Invoices with payments can\'t be deleted; void them instead.' }))) return;
        try {
          await api('invoices', { method: 'DELETE', query: { id: inv.id } });
          close();
          toast('Invoice deleted.');
        } catch (err) {
          toastError(err);
        }
      });
    },
  });
}

// ---------------------------------------------------------------------------
// Quotations
// ---------------------------------------------------------------------------

export function openQuoteEditor(id) {
  const q = id ? get('quotations', id) : null;
  const v = q || { quote_date: todayISO(), valid_until: addDays(todayISO(), 14), discount: 0, status: 'Draft' };
  const items = q ? quoteTotals(q).items : [{ description: '', qty: 1, unit_price: 0 }];
  const converted = q ? all('invoices').find((i) => i.quotation_id === q.id && !i.is_void) : null;
  openModal({
    title: q ? `Quotation ${q.code}` : 'New quotation',
    size: 'xl',
    body: html`<form class="form" novalidate><div class="form-error" role="alert" hidden></div>
      ${converted ? html`<p class="banner">${icon('file')}Turned into invoice ${converted.code}.</p>` : ''}
      <div class="form-grid cols-4">
        ${field('Customer', select('customer_id', customerOptions(), v.customer_id), { span: true })}
        ${field('Date', input('quote_date', v.quote_date, { type: 'date' }))}
        ${field('Valid until', input('valid_until', v.valid_until, { type: 'date' }))}
        ${field('Status', select('status', Object.keys(QUOTE_TONE).map((s) => ({ value: s, label: s })), v.status))}
      </div>
      ${suggestions()}
      ${linesTable(items)}
      <div class="totals">
        <p><span>Subtotal</span><b data-sub></b></p>
        <label class="field field-inline"><span class="field-label">Discount</span><input name="discount" type="number" min="0" step="0.01" value="${v.discount}"></label>
        <p class="totals-grand"><span>Total</span><b data-total></b></p>
      </div>
      ${field('Notes and terms', textarea('notes', v.notes, { rows: 2 }))}
    </form>`,
    footer: html`${q ? html`<button type="button" class="btn btn-ghost btn-danger-text" data-del>${icon('trash')}Delete</button>` : ''}<span class="grow"></span>
      ${q ? html`<button type="button" class="btn" data-print>${icon('print')}Print</button>` : ''}
      ${q && !converted ? html`<button type="button" class="btn" data-convert>${icon('file')}Turn into invoice</button>` : ''}
      <button type="button" class="btn" data-close>Close</button><button type="button" class="btn btn-primary" data-save>${q ? 'Save quotation' : 'Create quotation'}</button>`,
    onMount: (el, close) => {
      const form = el.querySelector('form');
      const read = wireLines(form);
      const body = () => {
        const val = formValues(form);
        return { customer_id: val.customer_id, quote_date: val.quote_date, valid_until: val.valid_until, status: val.status, discount: val.discount, notes: val.notes, items: read() };
      };
      const save = el.querySelector('[data-save]');
      save.addEventListener('click', () => busy(save, async () => {
        try {
          const out = await api('quotations', { method: q ? 'PUT' : 'POST', query: q ? { id: q.id } : {}, body: body() });
          close();
          toast(q ? 'Quotation saved.' : `Quotation ${get('quotations', out.id)?.code ?? ''} created.`);
        } catch (err) {
          showError(form, err);
        }
      }));
      el.querySelector('[data-print]')?.addEventListener('click', () => printDoc('quotation', get('quotations', q.id)));
      const conv = el.querySelector('[data-convert]');
      conv?.addEventListener('click', () => busy(conv, async () => {
        try {
          await api('quotations', { method: 'PUT', query: { id: q.id }, body: body() });
          const out = await api('quotations', { method: 'POST', query: { id: q.id, action: 'convert' }, body: {} });
          close();
          openInvoiceEditor(out.id);
        } catch (err) {
          showError(form, err);
        }
      }));
      el.querySelector('[data-del]')?.addEventListener('click', async () => {
        if (!(await confirmDialog({ title: `Delete ${q.code}?`, message: 'The quotation is removed. Invoices made from it stay.' }))) return;
        try {
          await api('quotations', { method: 'DELETE', query: { id: q.id } });
          close();
          toast('Quotation deleted.');
        } catch (err) {
          toastError(err);
        }
      });
    },
  });
}

// ---------------------------------------------------------------------------
// Printing
// ---------------------------------------------------------------------------

export function printDoc(kind, doc) {
  if (!doc) return;
  const s = settings();
  const c = customer(doc.customer_id);
  const isInv = kind === 'invoice';
  const t = isInv ? invoiceTotals(doc) : quoteTotals(doc);
  printPage(html`<div class="print-doc">
    <header class="pd-head">
      <div class="pd-biz"><b>${s.business_name}</b>${s.business_address ? html`<span>${s.business_address}</span>` : ''}${s.business_phone ? html`<span>${s.business_phone}</span>` : ''}${s.business_email ? html`<span>${s.business_email}</span>` : ''}</div>
      <div class="pd-title"><h1>${isInv ? 'Invoice' : 'Quotation'}</h1><p>${doc.code}</p>${isInv && doc.is_void ? html`<p class="pd-void">VOID</p>` : ''}</div>
    </header>
    <section class="pd-meta">
      <div><span>${isInv ? 'Bill to' : 'Prepared for'}</span><b>${c?.name ?? ''}</b><span>${c?.address ?? ''}</span><span>${c?.phone ?? ''}</span></div>
      <div><span>Date</span><b>${fmtDate(isInv ? doc.invoice_date : doc.quote_date)}</b>
        ${isInv && doc.due_date ? html`<span>Due ${fmtDate(doc.due_date)}</span>` : ''}
        ${!isInv && doc.valid_until ? html`<span>Valid until ${fmtDate(doc.valid_until)}</span>` : ''}</div>
    </section>
    <table class="pd-table"><thead><tr><th>Description</th><th class="num">Qty</th><th class="num">Unit price</th><th class="num">Amount</th></tr></thead>
      <tbody>${t.items.map((it) => html`<tr><td>${it.description}</td><td class="num">${num(it.qty)}</td><td class="num">${money(it.unit_price)}</td><td class="num">${money(it.qty * it.unit_price)}</td></tr>`)}</tbody></table>
    <div class="pd-totals">
      <p><span>Subtotal</span><b>${money(t.subtotal)}</b></p>
      ${Number(doc.discount) ? html`<p><span>Discount</span><b>${raw('&minus;')}${money(doc.discount)}</b></p>` : ''}
      <p class="pd-grand"><span>Total</span><b>${money(t.total)}</b></p>
      ${isInv ? html`<p><span>Paid</span><b>${money(t.paid)}</b></p><p class="pd-grand"><span>Balance due</span><b>${money(t.balance)}</b></p>` : ''}
    </div>
    ${doc.notes ? html`<p class="pd-notes">${doc.notes}</p>` : ''}
  </div>`);
}

export { setHTML };
