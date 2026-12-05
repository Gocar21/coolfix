// Inventory: parts and supplies, with low-stock flags and stock adjustments.
import { api, all, grouped } from '../api.js';
import { html, icon, money, num, fmtDateTime } from '../util.js';
import { isLowStock, pill } from '../model.js';
import { listPage, rowBtn } from '../list.js';
import { openModal, toast, toastError, confirmDialog, showError, busy, formValues, field, input } from '../ui.js';

export function render(host) {
  return listPage(host, {
    key: 'inventory',
    title: 'Inventory',
    sub: 'Parts and supplies. Parts used on job orders come out of stock automatically.',
    noun: 'item',
    addLabel: 'Add item',
    onAdd: () => openItemForm(),
    rows: () => all('inventory'),
    search: (i) => [i.sku, i.name, i.category, i.supplier].join(' '),
    searchPlaceholder: 'Search parts, SKU or supplier',
    filters: [
      { id: 'low', label: 'Stock', options: [{ value: '', label: 'All stock levels' }, { value: 'low', label: 'Low or out of stock' }], test: (i) => isLowStock(i) },
      { id: 'cat', label: 'Category', options: [{ value: '', label: 'All categories' }, ...[...new Set(all('inventory').map((i) => i.category).filter(Boolean))].sort().map((c) => ({ value: c, label: c }))], test: (i, v) => i.category === v },
    ],
    summary: (rows) => {
      const value = rows.reduce((s, i) => s + Number(i.qty) * Number(i.cost), 0);
      const low = rows.filter(isLowStock).length;
      return html`<div class="sum-strip"><p><span>Stock value at cost</span><b>${money(value, { cents: false })}</b></p><p><span>Low or out of stock</span><b class="${low ? 't-warn' : ''}">${low}</b></p></div>`;
    },
    columns: [
      { label: 'Item', cell: (i) => html`<b>${i.name}</b><small class="muted block">${i.sku || 'No SKU'}</small>`, sort: (i) => i.name, cls: 'col-wide' },
      { label: 'Category', cell: (i) => i.category || html`<span class="muted">None</span>`, sort: (i) => i.category },
      { label: 'In stock', cell: (i) => html`<b>${num(i.qty)}</b> ${i.unit} ${isLowStock(i) ? pill(Number(i.qty) <= 0 ? 'Out' : 'Low', Number(i.qty) <= 0 ? 'bad' : 'warn') : ''}`, sort: (i) => Number(i.qty) - Number(i.reorder_level) },
      { label: 'Reorder at', cell: (i) => `${num(i.reorder_level)} ${i.unit}`, cls: 'num' },
      { label: 'Cost', cell: (i) => money(i.cost), cls: 'num', sort: (i) => i.cost },
      { label: 'Selling price', cell: (i) => money(i.price), cls: 'num', sort: (i) => i.price },
      { label: 'Supplier', cell: (i) => i.supplier || html`<span class="muted">None</span>` },
    ],
    defaultSort: { col: 2, dir: 1 },
    rowTone: (i) => (isLowStock(i) ? 'warn' : ''),
    onRow: (i) => openItemForm(i),
    actions: () => html`${rowBtn('adjust', 'Add or remove stock', 'plus')}${rowBtn('edit', 'Edit', 'edit')}`,
    onAction: (act, i) => (act === 'adjust' ? openAdjust(i) : openItemForm(i)),
    empty: { icon: 'box', title: 'No items yet', body: 'Add the refrigerant, capacitors and fittings you keep in the van.' },
  });
}

function openAdjust(item) {
  openModal({
    title: `Adjust stock: ${item.name}`,
    size: 'sm',
    body: html`<form class="form" novalidate><div class="form-error" role="alert" hidden></div>
      <p class="muted">${num(item.qty)} ${item.unit} in stock now.</p>
      <div class="seg seg-wide" role="radiogroup" aria-label="Add or remove">
        <label class="seg-opt"><input type="radio" name="dir" value="1" checked><span>${icon('plus')}Add stock</span></label>
        <label class="seg-opt"><input type="radio" name="dir" value="-1"><span>${icon('x')}Remove stock</span></label>
      </div>
      ${field(`Quantity (${item.unit})`, input('qty', '', { type: 'number', min: '0.01', step: '0.01', autofocus: true }))}
      ${field('Reason', input('reason', '', { placeholder: 'Bought from supplier, damaged, used without a job order' }))}
    </form>`,
    footer: html`<button type="button" class="btn" data-close>Cancel</button><button type="button" class="btn btn-primary" data-save>Save</button>`,
    onMount: (el, close) => {
      const form = el.querySelector('form');
      const btn = el.querySelector('[data-save]');
      btn.addEventListener('click', () => busy(btn, async () => {
        const v = formValues(form);
        const qty = Number(v.qty);
        if (!(qty > 0)) return showError(form, { message: 'Enter a quantity above zero.', body: { field: 'qty' } });
        try {
          await api('inventory', { method: 'POST', query: { id: item.id, action: 'adjust' }, body: { delta: qty * Number(v.dir), reason: v.reason } });
          close();
          toast('Stock updated.');
        } catch (err) {
          showError(form, err, { delta: 'qty' });
        }
      }));
    },
  });
}

export function openItemForm(item = null) {
  const v = item || { unit: 'pc', qty: 0, reorder_level: 0, cost: 0, price: 0 };
  const moves = item ? (grouped.moves.get(item.id) || []).slice(0, 8) : [];
  openModal({
    title: item ? `Edit ${item.name}` : 'Add inventory item',
    size: 'lg',
    body: html`<form class="form" novalidate><div class="form-error" role="alert" hidden></div><div class="form-grid cols-3">
      ${field('Item name', input('name', v.name, { autofocus: true }), { span: true })}
      ${field('SKU or code', input('sku', v.sku))}
      ${field('Category', input('category', v.category, { list: 'inv-cats' }))}
      <datalist id="inv-cats">${[...new Set(all('inventory').map((i) => i.category).filter(Boolean))].map((c) => html`<option value="${c}">`)}</datalist>
      ${field('Unit', input('unit', v.unit, { placeholder: 'pc, kg, m, set' }))}
      ${field('Quantity in stock', input('qty', v.qty, { type: 'number', min: 0, step: '0.01' }), { hint: item ? 'Changing this records a stock correction.' : '' })}
      ${field('Reorder when at or below', input('reorder_level', v.reorder_level, { type: 'number', min: 0, step: '0.01' }))}
      ${field('Supplier', input('supplier', v.supplier))}
      ${field('Cost (what you pay)', input('cost', v.cost, { type: 'number', min: 0, step: '0.01' }))}
      ${field('Selling price', input('price', v.price, { type: 'number', min: 0, step: '0.01' }))}
    </div>
    ${moves.length ? html`<h3 class="form-sub">Recent stock changes</h3><ul class="moves">${moves.map((m) => html`<li><b class="${m.delta < 0 ? 't-bad' : 't-good'}">${m.delta > 0 ? '+' : ''}${num(m.delta)}</b><span>${m.reason}</span><time>${fmtDateTime(m.created_at)}</time></li>`)}</ul>` : ''}
    </form>`,
    footer: html`${item ? html`<button type="button" class="btn btn-ghost btn-danger-text" data-del>${icon('trash')}Delete</button>` : ''}<span class="grow"></span>
      <button type="button" class="btn" data-close>Cancel</button><button type="button" class="btn btn-primary" data-save>${item ? 'Save changes' : 'Add item'}</button>`,
    onMount: (el, close) => {
      const form = el.querySelector('form');
      const btn = el.querySelector('[data-save]');
      btn.addEventListener('click', () => busy(btn, async () => {
        try {
          await api('inventory', { method: item ? 'PUT' : 'POST', query: item ? { id: item.id } : {}, body: formValues(form) });
          close();
          toast(item ? 'Item updated.' : 'Item added.');
        } catch (err) {
          showError(form, err);
        }
      }));
      el.querySelector('[data-del]')?.addEventListener('click', async () => {
        if (!(await confirmDialog({ title: `Delete ${item.name}?`, message: 'Job orders that used it keep the part name and price.' }))) return;
        try {
          await api('inventory', { method: 'DELETE', query: { id: item.id } });
          close();
          toast('Item deleted.');
        } catch (err) {
          toastError(err);
        }
      });
    },
  });
}
