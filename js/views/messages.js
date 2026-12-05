// Messages with customers who use the online portal, including "I've paid" notices.
import { api, all, get } from '../api.js';
import { html, icon, setHTML, fmtTime, money, relDay, todayISO } from '../util.js';
import { customerName } from '../model.js';
import { toastError, emptyState, busy } from '../ui.js';

let selected = null;
const drafts = new Map();

/** Opens the Messages page on one customer's conversation. */
export function openConversation(customerId) {
  selected = Number(customerId);
  if (location.hash !== '#/messages') location.hash = '#/messages';
  else window.dispatchEvent(new CustomEvent('coolfix:rerender'));
}

export const unreadCount = () => all('messages').filter((m) => m.sender === 'client' && !m.owner_read_at).length;

function conversations() {
  const by = new Map();
  for (const m of all('messages')) {
    if (!by.has(m.customer_id)) by.set(m.customer_id, []);
    by.get(m.customer_id).push(m);
  }
  return [...by.entries()].map(([cid, list]) => ({
    cid,
    list,
    last: list[list.length - 1],
    unread: list.filter((m) => m.sender === 'client' && !m.owner_read_at).length,
  })).sort((a, b) => b.last.id - a.last.id);
}

export function when(ts) {
  const s = String(ts);
  const d = s.slice(0, 10);
  const t = fmtTime(s.slice(11, 16));
  return d === todayISO() ? t : `${relDay(d)}, ${t}`;
}

/** The address customers open to sign in, book and pay. */
export function portalUrl() {
  return `${location.origin}${location.pathname.replace(/[^/]*$/, '')}portal.html`;
}

export async function copyPortalLink(btn) {
  try {
    await navigator.clipboard.writeText(portalUrl());
    if (btn) {
      const old = btn.innerHTML;
      btn.textContent = 'Link copied';
      setTimeout(() => { btn.innerHTML = old; }, 1800);
    }
  } catch {
    window.prompt('Copy your portal link:', portalUrl());
  }
}

function bubble(m) {
  const mine = m.sender === 'owner';
  if (m.kind === 'payment') {
    const inv = get('invoices', m.invoice_id);
    const recorded = inv && all('payments').some((p) => p.invoice_id === inv.id && p.reference && p.reference === m.reference && Number(p.amount) === Number(m.amount));
    const extra = m.body.includes('\n') ? m.body.slice(m.body.indexOf('\n') + 1) : '';
    return html`<li class="msg msg-pay">
      <div class="msg-card">
        <p class="msg-pay-title">${icon('paid')}Payment notice</p>
        <p class="msg-pay-amount">${money(m.amount)} <span>by ${m.method}</span></p>
        <dl class="kv"><dt>Bill</dt><dd>${inv?.code ?? 'Removed'}</dd>${m.reference ? html`<dt>Reference</dt><dd>${m.reference}</dd>` : ''}</dl>
        ${extra ? html`<p class="msg-text">${extra}</p>` : ''}
        ${inv ? html`<div class="btn-row">${recorded
          ? html`<span class="pill" data-tone="good">${icon('check')}Recorded</span>`
          : html`<button type="button" class="btn btn-sm btn-primary" data-record="${m.id}">${icon('wallet')}Record payment</button>`}
          <button type="button" class="btn btn-sm" data-bill="${inv.id}">Open bill</button></div>` : ''}
      </div>
      <time>${when(m.created_at)}</time>
    </li>`;
  }
  return html`<li class="msg ${mine ? 'is-mine' : ''}"><p class="msg-text">${m.body}</p><time>${when(m.created_at)}${mine && m.client_read_at ? ' · Seen' : ''}</time></li>`;
}

export function render(host) {
  const convs = conversations();
  const accounts = all('client_accounts');
  const portalCustomers = accounts.map((a) => get('customers', a.customer_id)).filter(Boolean).sort((a, b) => a.name.localeCompare(b.name));
  const wide = window.matchMedia('(min-width: 900px)').matches;
  if (selected != null && !get('customers', selected)) selected = null;
  if (selected == null && convs.length && wide) selected = convs[0].cid;
  const conv = convs.find((c) => c.cid === selected);
  const cust = selected ? get('customers', selected) : null;
  const hasAccount = cust && accounts.some((a) => a.customer_id === cust.id);
  const prevFocus = document.activeElement?.id === 'reply';

  setHTML(host, html`<div class="page page-messages ${cust ? 'has-thread' : ''}">
    <header class="page-head">
      <div><h1>Messages</h1><p class="page-sub">Chats with customers who use your online portal. Payment notices from customers land here too.</p></div>
      <div class="page-actions">
        <button type="button" class="btn btn-sm" data-copy-portal>${icon('external')}Copy portal link</button>
      </div>
    </header>
    <div class="msgs">
      <aside class="msgs-list" aria-label="Conversations">
        <label class="field msgs-start"><span class="field-label">Start a chat</span>
          <select data-start ${portalCustomers.length ? '' : 'disabled'}>
            <option value="">${portalCustomers.length ? 'Choose a customer' : 'No customer has an account yet'}</option>
            ${portalCustomers.map((c) => html`<option value="${c.id}">${c.name}</option>`)}
          </select></label>
        ${convs.length ? html`<ul class="conv-list">${convs.map((c) => html`<li>
          <button type="button" class="conv ${c.cid === selected ? 'is-active' : ''} ${c.unread ? 'is-unread' : ''}" data-conv="${c.cid}" ${c.cid === selected ? 'aria-current="true"' : ''}>
            <span class="conv-avatar" aria-hidden="true">${customerName(c.cid).trim().charAt(0).toUpperCase()}</span>
            <span class="conv-main"><b>${customerName(c.cid)}</b><small>${c.last.sender === 'owner' ? 'You: ' : ''}${c.last.kind === 'payment' ? `Payment notice, ${money(c.last.amount)}` : c.last.body}</small></span>
            <span class="conv-side"><time>${when(c.last.created_at)}</time>${c.unread ? html`<span class="sb-badge" aria-label="${c.unread} unread">${c.unread}</span>` : ''}</span>
          </button></li>`)}</ul>`
          : emptyState({ iconName: 'message', title: 'No messages yet', body: 'When customers write from the online portal, or tell you they paid, it shows up here.' })}
      </aside>
      <section class="msgs-thread" aria-label="${cust ? `Chat with ${cust.name}` : 'Chat'}">
        ${cust ? html`
          <header class="thread-head">
            <button type="button" class="icon-btn thread-back" data-back aria-label="Back to all chats">${icon('left')}</button>
            <span class="conv-avatar" aria-hidden="true">${cust.name.trim().charAt(0).toUpperCase()}</span>
            <div class="thread-who"><b>${cust.name}</b><small>${[cust.phone, cust.landmark || cust.address].filter(Boolean).join(' · ')}</small></div>
            <button type="button" class="btn btn-sm btn-ghost" data-open-customer="${cust.id}">${icon('user')}<span class="hide-sm">Customer</span></button>
          </header>
          ${conv ? html`<ol class="thread" data-thread>${conv.list.map(bubble)}</ol>`
            : html`<div class="thread-empty">${icon('message')}<p>No messages with ${cust.name} yet. Say hello below.</p></div>`}
          ${hasAccount ? html`<form class="composer" data-composer>
            <label class="sr-only" for="reply">Message to ${cust.name}</label>
            <textarea id="reply" name="body" rows="1" placeholder="Write a message" maxlength="2000"></textarea>
            <button type="submit" class="btn btn-primary composer-send" aria-label="Send">${icon('send')}<span>Send</span></button>
          </form>` : html`<p class="thread-note">${icon('alert')}${cust.name} has no online account now, so they won't see new messages. You can give them a portal code from their customer page.</p>`}`
          : html`<div class="thread-empty">${icon('message')}<p>Choose a chat on the left.</p></div>`}
      </section>
    </div>
  </div>`);

  const page = host.querySelector('.page');
  const thread = page.querySelector('[data-thread]');
  if (thread) thread.scrollTop = thread.scrollHeight;

  if (conv?.unread) {
    api('messages', { method: 'POST', query: { action: 'read' }, body: { customer_id: conv.cid } }).catch(() => {});
  }

  page.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.conv) {
      selected = Number(b.dataset.conv);
      render(host);
      if (!wide) host.closest('.sheet')?.scrollTo(0, 0);
    } else if ('back' in b.dataset) {
      selected = null;
      render(host);
    } else if (b.dataset.openCustomer) {
      import('./customers.js').then((m) => m.openCustomerPanel(Number(b.dataset.openCustomer)));
    } else if (b.dataset.bill) {
      import('./billing.js').then((m) => m.openInvoiceEditor(Number(b.dataset.bill)));
    } else if (b.dataset.record) {
      const m = all('messages').find((x) => x.id === Number(b.dataset.record));
      if (m) {
        import('./payments.js').then((mod) => mod.openPaymentForm({
          invoice_id: m.invoice_id,
          prefill: { amount: m.amount, method: m.method, reference: m.reference, notes: `Reported by ${customerName(m.customer_id)} in the online portal` },
        }));
      }
    } else if ('copyPortal' in b.dataset) {
      copyPortalLink(b);
    }
  });
  page.querySelector('[data-start]')?.addEventListener('change', (e) => {
    if (!e.target.value) return;
    selected = Number(e.target.value);
    render(host);
    page.ownerDocument.getElementById('reply')?.focus();
  });

  const composer = page.querySelector('[data-composer]');
  if (composer) {
    const ta = composer.elements.body;
    ta.value = drafts.get(selected) || '';
    const grow = () => {
      ta.style.height = 'auto';
      ta.style.height = `${Math.min(ta.scrollHeight, 180)}px`;
      ta.classList.toggle('is-tall', ta.scrollHeight > 180);
    };
    grow();
    ta.addEventListener('input', () => {
      drafts.set(selected, ta.value);
      grow();
    });
    const send = () => {
      const body = ta.value.trim();
      if (!body) {
        ta.focus();
        return;
      }
      const cid = selected;
      busy(composer.querySelector('[type=submit]'), async () => {
        try {
          drafts.delete(cid);
          await api('messages', { method: 'POST', body: { customer_id: cid, body } });
          document.getElementById('reply')?.focus();
        } catch (err) {
          drafts.set(cid, body);
          toastError(err);
        }
      });
    };
    composer.addEventListener('submit', (e) => {
      e.preventDefault();
      send();
    });
    // Enter sends, Shift+Enter adds a new line (like most chat apps).
    ta.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        send();
      }
    });
    if (prevFocus || (wide && !conv?.unread && document.activeElement === document.body)) ta.focus({ preventScroll: true });
  }
}
