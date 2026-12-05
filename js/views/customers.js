// Customers: list, detail panel and form.
import { api, all, get, settings } from '../api.js';
import {
  html, icon, setHTML, fmtDate, fmtTime, money, telHref, smsHref, mapHref, plural, todayISO, relDay,
} from '../util.js';
import {
  EQUIP_TYPES, statusBadge, equipLabel, maintenanceDue, invoiceTotals, INVOICE_TONE, pill, customerBalance, isOpenStatus,
} from '../model.js';
import { listPage, rowBtn } from '../list.js';
import {
  openModal, openDrawer, toast, toastError, confirmDialog, alertDialog, showError, busy, formValues, field, input, textarea,
} from '../ui.js';
import { portalUrl, openConversation } from './messages.js';

/** The customer's online account: invite code, password reset, chat. */
function portalSection(c) {
  const acct = all('client_accounts').find((x) => x.customer_id === c.id);
  const msgs = all('messages').filter((m) => m.customer_id === c.id);
  const unread = msgs.filter((m) => m.sender === 'client' && !m.owner_read_at).length;
  const first = c.name.trim().split(/\s+/)[0];
  const on = settings().portal_enabled;
  let state;
  let body;
  if (acct) {
    state = pill('Active', 'good');
    body = html`<p class="muted small">Signed up ${fmtDate(String(acct.created_at).slice(0, 10))}${acct.last_login_at ? `, last signed in ${relDay(String(acct.last_login_at).slice(0, 10)).toLowerCase()}` : ''}. ${first} can book visits, check bills and message you online.</p>
      <div class="btn-row">
        <button type="button" class="btn btn-sm" data-chat>${icon('message')}${unread ? `Messages (${unread} new)` : msgs.length ? 'Messages' : 'Send a message'}</button>
        <button type="button" class="btn btn-sm btn-ghost" data-portal-reset>${icon('key')}Reset password</button>
        <button type="button" class="btn btn-sm btn-ghost btn-danger-text" data-portal-remove>Remove access</button>
      </div>`;
  } else if (c.portal_code) {
    const text = `Hi ${first}! You can now book and track your service with ${settings().business_name} online: ${portalUrl()} Sign up with your number and enter this code to see your history: ${c.portal_code}`;
    state = pill('Code ready', 'info');
    body = html`<p class="small">Give ${first} this one-time code. They enter it when they create their account, so their visits and bills show up.</p>
      <div class="code-box"><code aria-label="Portal code">${c.portal_code}</code><button type="button" class="btn btn-sm btn-ghost" data-copy-code>${icon('copy')}Copy</button></div>
      <div class="btn-row">
        ${c.phone ? html`<a class="btn btn-sm" href="${smsHref(c.phone)}?body=${encodeURIComponent(text)}">${icon('message')}Text it to ${first}</a>` : ''}
        <button type="button" class="btn btn-sm btn-ghost" data-copy-invite>${icon('copy')}Copy invite</button>
        <button type="button" class="btn btn-sm btn-ghost btn-danger-text" data-portal-remove>Cancel code</button>
      </div>`;
  } else {
    state = pill('Not set up', 'muted');
    body = html`<p class="muted small">Let ${first} book visits, see bills and message you from their phone. A one-time code connects this record to the account they create.</p>
      <div class="btn-row"><button type="button" class="btn btn-sm" data-portal-code>${icon('key')}Create portal code</button></div>`;
  }
  return html`<section class="pn-sec portal-sec">
    <div class="sec-head"><h3>${icon('globe')}Online account</h3>${state}</div>
    ${on ? '' : html`<p class="small t-warn">The online portal is turned off in Settings, so customers can't sign in right now.</p>`}
    ${body}
  </section>`;
}
import { openAppointmentForm } from '../appointment-form.js';
import { openAppointmentPanel } from '../appointment-panel.js';

function stats(c) {
  const appts = all('appointments').filter((a) => a.customer_id === c.id);
  const done = appts.filter((a) => a.status === 'Completed').sort((a, b) => b.appt_date.localeCompare(a.appt_date));
  const next = appts.filter((a) => a.appt_date >= todayISO() && isOpenStatus(a.status)).sort((a, b) => (a.appt_date + a.start_time).localeCompare(b.appt_date + b.start_time))[0];
  return {
    appts,
    last: done[0]?.appt_date || null,
    next,
    equipment: all('equipment').filter((e) => e.customer_id === c.id),
    balance: customerBalance(c.id),
  };
}

export function render(host) {
  const cache = new Map();
  const st = (c) => {
    if (!cache.has(c.id)) cache.set(c.id, stats(c));
    return cache.get(c.id);
  };
  return listPage(host, {
    key: 'customers',
    title: 'Customers',
    sub: 'Everyone you service, with their equipment, visits and balance.',
    noun: 'customer',
    addLabel: 'Add customer',
    onAdd: () => openCustomerForm(),
    rows: () => all('customers'),
    search: (c) => [c.code, c.name, c.phone, c.email, c.address, c.landmark, c.notes].join(' '),
    searchPlaceholder: 'Search name, phone or address',
    filters: [{
      id: 'bal', label: 'Balance', options: [{ value: '', label: 'All customers' }, { value: 'owes', label: 'With unpaid balance' }, { value: 'next', label: 'With an upcoming visit' }],
      test: (c, v) => (v === 'owes' ? st(c).balance > 0 : !!st(c).next),
    }],
    columns: [
      { label: 'Customer', cell: (c) => html`<b>${c.name}</b><small class="muted block">${c.code}</small>`, sort: (c) => c.name.toLowerCase() },
      { label: 'Contact', cell: (c) => html`${c.phone || html`<span class="muted">None</span>`}${c.email ? html`<small class="muted block">${c.email}</small>` : ''}` },
      { label: 'Address', cell: (c) => html`${c.address}${c.landmark ? html`<small class="muted block">${c.landmark}</small>` : ''}`, cls: 'col-wide' },
      { label: 'Equipment', cell: (c) => String(st(c).equipment.length), cls: 'num hide-md', sort: (c) => st(c).equipment.length },
      { label: 'Last visit', cell: (c) => (st(c).last ? fmtDate(st(c).last) : html`<span class="muted">None</span>`), sort: (c) => st(c).last || '' , dir: -1 },
      { label: 'Next visit', cls: 'hide-md', cell: (c) => (st(c).next ? fmtDate(st(c).next.appt_date) : html`<span class="muted">None</span>`), sort: (c) => st(c).next?.appt_date || null },
      { label: 'Balance', cell: (c) => (st(c).balance > 0 ? html`<b class="t-bad">${money(st(c).balance)}</b>` : html`<span class="muted">${money(0)}</span>`), cls: 'num', sort: (c) => st(c).balance, dir: -1 },
    ],
    onRow: (c) => openCustomerPanel(c.id),
    actions: (c) => html`${rowBtn('book', 'Book appointment', 'calendar')}${rowBtn('edit', 'Edit customer', 'edit')}`,
    onAction: (act, c) => {
      if (act === 'book') openAppointmentForm({ customer_id: c.id });
      if (act === 'edit') openCustomerForm(c);
    },
    empty: { icon: 'users', title: 'No customers yet', body: 'Customers are also added automatically when you book a new name from the calendar.' },
  });
}

export function openCustomerForm(c = null, { onSaved } = {}) {
  openModal({
    title: c ? `Edit ${c.name}` : 'Add customer',
    body: html`<form class="form" novalidate><div class="form-error" role="alert" hidden></div><div class="form-grid">
      ${field('Full name', input('name', c?.name, { required: true, autofocus: true, autocomplete: 'off', placeholder: 'First and last name' }), { span: true })}
      ${field('Cellphone (CP) number', input('phone', c?.phone, { type: 'tel', inputmode: 'tel', placeholder: '0917 123 4567' }))}
      ${field('Email', input('email', c?.email, { type: 'email' }))}
      ${field('Complete address', input('address', c?.address, { placeholder: 'House no., street, barangay, city' }), { span: true })}
      ${field('Landmark or directions', input('landmark', c?.landmark, { placeholder: 'Blue gate beside the sari-sari store, near the barangay hall' }), { span: true })}
      ${field('Notes', textarea('notes', c?.notes, { rows: 3, placeholder: 'Gate, parking, pets, best time to call' }), { span: true })}
    </div></form>`,
    footer: html`<button type="button" class="btn" data-close>Cancel</button><button type="button" class="btn btn-primary" data-save>${c ? 'Save changes' : 'Add customer'}</button>`,
    onMount: (el, close) => {
      const form = el.querySelector('form');
      const btn = el.querySelector('[data-save]');
      const save = () => busy(btn, async () => {
        try {
          const out = await api('customers', { method: c ? 'PUT' : 'POST', query: c ? { id: c.id } : {}, body: formValues(form) });
          close();
          toast(c ? 'Customer updated.' : 'Customer added.');
          onSaved?.(out.id);
        } catch (err) {
          showError(form, err);
        }
      });
      btn.addEventListener('click', save);
      form.addEventListener('submit', (e) => { e.preventDefault(); save(); });
    },
  });
}

export function openCustomerPanel(id) {
  openDrawer({
    label: 'Customer details',
    wide: true,
    render: (el) => {
      const c = get('customers', id);
      if (!c) return false;
      const s = stats(c);
      const t = todayISO();
      const upcoming = s.appts.filter((a) => a.appt_date >= t && a.status !== 'Cancelled').sort((a, b) => (a.appt_date + a.start_time).localeCompare(b.appt_date + b.start_time));
      const past = s.appts.filter((a) => a.appt_date < t || a.status === 'Cancelled').sort((a, b) => (b.appt_date + b.start_time).localeCompare(a.appt_date + a.start_time));
      const invoices = all('invoices').filter((i) => i.customer_id === c.id);
      const visitRow = (a) => html`<li><button type="button" class="visit" data-appt="${a.id}" data-cat="${a.category || ''}">
        <span class="visit-date"><b>${fmtDate(a.appt_date, 'dayshort')}</b><small>${a.all_day ? 'All day' : fmtTime(a.start_time)}</small></span>
        <span class="visit-main">${a.service_name}${a.brand_model ? html`<small class="muted">${a.brand_model}</small>` : ''}</span>
        ${statusBadge(a.status)}</button></li>`;
      setHTML(el, html`
        <div class="pn-head">
          <p class="pn-code">${icon('user')}<span>${c.code}</span></p>
          <h2 tabindex="-1">${c.name}</h2>
          <div class="pn-contact">
            ${c.phone ? html`<a class="btn btn-sm" href="${telHref(c.phone)}">${icon('phone')}Call ${c.phone}</a><a class="btn btn-sm btn-ghost" href="${smsHref(c.phone)}">${icon('message')}Text</a>` : ''}
            ${c.email ? html`<a class="btn btn-sm btn-ghost" href="mailto:${c.email}">${icon('mail')}Email</a>` : ''}
          </div>
          ${c.address ? html`<p class="pn-addr">${icon('pin')}<span>${c.address}</span> <a class="link" href="${mapHref(c.address)}" target="_blank" rel="noopener">Open map${icon('external')}</a></p>` : ''}
          ${c.landmark ? html`<p class="pn-landmark">${icon('flag')}<span><b>Landmark:</b> ${c.landmark}</span></p>` : ''}
          ${c.notes ? html`<p class="pn-memo">${c.notes}</p>` : ''}
        </div>
        <div class="pn-steps">
          <button type="button" class="btn btn-primary" data-book>${icon('calendar')}Book appointment</button>
          <button type="button" class="btn" data-edit>${icon('edit')}Edit</button>
        </div>
        <div class="pn-body">
          <section class="pn-sec pn-stats">
            <div><span>Visits</span><b>${s.appts.filter((a) => a.status === 'Completed').length}</b></div>
            <div><span>Last visit</span><b>${s.last ? fmtDate(s.last, 'short') : 'None'}</b></div>
            <div><span>Balance</span><b class="${s.balance > 0 ? 't-bad' : ''}">${money(s.balance)}</b></div>
          </section>
          ${portalSection(c)}
          <section class="pn-sec">
            <div class="sec-head"><h3>${icon('unit')}Equipment</h3><button type="button" class="btn btn-sm btn-ghost" data-add-eq>${icon('plus')}Add equipment</button></div>
            ${s.equipment.length ? html`<ul class="eq-list">${s.equipment.map((e) => {
              const due = maintenanceDue(e);
              return html`<li class="eq-item"><span class="eq-ico" data-type="${e.type}">${icon(EQUIP_TYPES[e.type].icon)}</span>
                <span class="eq-main"><b>${equipLabel(e)}</b><small class="muted">${[EQUIP_TYPES[e.type].label, e.capacity, e.location].filter(Boolean).join(', ')}</small>
                  <small>${e.last_service_date ? `Last service ${fmtDate(e.last_service_date)}` : 'No service yet'}${due ? html`, next due ${fmtDate(due.due)} ${due.days < 0 ? pill('Overdue', 'bad') : due.days <= 14 ? pill('Due soon', 'warn') : ''}` : ''}</small></span>
                <span class="eq-acts"><button type="button" class="icon-btn icon-btn-sm" data-book-eq="${e.id}" aria-label="Book a visit for ${equipLabel(e)}" title="Book a visit">${icon('calendar')}</button>
                <button type="button" class="icon-btn icon-btn-sm" data-edit-eq="${e.id}" aria-label="Edit ${equipLabel(e)}" title="Edit">${icon('edit')}</button></span></li>`;
            })}</ul>` : html`<p class="muted">No equipment on file.</p>`}
          </section>
          <section class="pn-sec"><h3>${icon('calendar')}Upcoming</h3>
            ${upcoming.length ? html`<ul class="visit-list">${upcoming.map(visitRow)}</ul>` : html`<p class="muted">Nothing booked.</p>`}</section>
          <section class="pn-sec"><h3>${icon('clock')}Past visits</h3>
            ${past.length ? html`<ul class="visit-list">${past.slice(0, 12).map(visitRow)}</ul>${past.length > 12 ? html`<p class="muted small">And ${plural(past.length - 12, 'older visit')}.</p>` : ''}` : html`<p class="muted">No visits yet.</p>`}</section>
          <section class="pn-sec"><h3>${icon('file')}Invoices</h3>
            ${invoices.length ? html`<ul class="visit-list">${invoices.slice(0, 10).map((i) => {
              const tt = invoiceTotals(i);
              return html`<li><button type="button" class="visit" data-inv="${i.id}"><span class="visit-date"><b>${i.code}</b><small>${fmtDate(i.invoice_date)}</small></span>
                <span class="visit-main">${money(tt.total)}${tt.balance > 0 ? html`<small class="t-bad">${money(tt.balance)} unpaid</small>` : ''}</span>${pill(tt.status, INVOICE_TONE[tt.status])}</button></li>`;
            })}</ul>` : html`<p class="muted">No invoices yet.</p>`}</section>
        </div>
        <div class="pn-foot"><button type="button" class="btn btn-ghost btn-danger-text" data-delete>${icon('trash')}Delete customer</button></div>`);
      el.onclick = async (e) => {
        const b = e.target.closest('button');
        if (!b) return;
        if ('book' in b.dataset) openAppointmentForm({ customer_id: c.id });
        else if ('edit' in b.dataset) openCustomerForm(c);
        else if ('addEq' in b.dataset) import('./equipment.js').then((m) => m.openEquipmentForm(null, { customer_id: c.id }));
        else if (b.dataset.editEq) import('./equipment.js').then((m) => m.openEquipmentForm(get('equipment', b.dataset.editEq)));
        else if (b.dataset.bookEq) openAppointmentForm({ customer_id: c.id, equipment_id: Number(b.dataset.bookEq) });
        else if (b.dataset.appt) openAppointmentPanel(Number(b.dataset.appt));
        else if (b.dataset.inv) import('./billing.js').then((m) => m.openInvoiceEditor(Number(b.dataset.inv)));
        else if ('chat' in b.dataset) openConversation(c.id);
        else if ('portalCode' in b.dataset) {
          busy(b, async () => {
            try {
              await api('customers', { method: 'POST', query: { id: c.id, action: 'portal_code' }, body: {} });
            } catch (err) {
              toastError(err);
            }
          });
        } else if ('copyCode' in b.dataset) {
          try {
            await navigator.clipboard.writeText(c.portal_code);
            toast('Code copied.');
          } catch {
            window.prompt('Copy the code:', c.portal_code);
          }
        } else if ('copyInvite' in b.dataset) {
          const text = `Hi ${c.name.trim().split(/\s+/)[0]}! You can now book and track your service with ${settings().business_name} online: ${portalUrl()} Sign up with your number and enter this code to see your history: ${c.portal_code}`;
          try {
            await navigator.clipboard.writeText(text);
            toast('Invite copied. Paste it into Messenger, Viber or a text.');
          } catch {
            window.prompt('Copy the invite:', text);
          }
        } else if ('portalReset' in b.dataset) {
          if (!await confirmDialog({ title: `Reset ${c.name}'s password?`, message: 'You get a temporary password to give them. Their old password stops working.', ok: 'Reset password', danger: false })) return;
          try {
            const res = await api('customers', { method: 'POST', query: { id: c.id, action: 'portal_reset' }, body: {} });
            await alertDialog({ title: 'Temporary password', message: `Give ${c.name} this password: ${res.temp_password}. They sign in with their number and this password, then change it under Account.` });
          } catch (err) {
            toastError(err);
          }
        } else if ('portalRemove' in b.dataset) {
          const acct = all('client_accounts').some((x) => x.customer_id === c.id);
          if (!await confirmDialog({
            title: acct ? `Remove ${c.name}'s online access?` : 'Cancel this code?',
            message: acct ? 'They won\'t be able to sign in anymore. Their visits, bills and messages stay on file here.' : 'The code stops working. You can create a new one any time.',
            ok: acct ? 'Remove access' : 'Cancel code',
          })) return;
          try {
            await api('customers', { method: 'POST', query: { id: c.id, action: 'portal_remove' }, body: {} });
            toast(acct ? 'Online access removed.' : 'Code cancelled.');
          } catch (err) {
            toastError(err);
          }
        } else if ('delete' in b.dataset) {
          if (await confirmDialog({ title: `Delete ${c.name}?`, message: 'This removes the customer and their equipment records. Customers with appointments, jobs or invoices can\'t be deleted.' })) {
            try {
              await api('customers', { method: 'DELETE', query: { id: c.id } });
              toast('Customer deleted.');
            } catch (err) {
              toastError(err);
            }
          }
        }
      };
      return true;
    },
  });
}
