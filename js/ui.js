// Dialogs, side panel, toasts, confirmations and form helpers.
import { html, raw, esc, icon, setHTML, uid, Raw } from './util.js';
import { onChange } from './api.js';

const overlays = () => document.getElementById('overlays');
const layers = [];
const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function trapFocus(container, e) {
  const nodes = [...container.querySelectorAll(FOCUSABLE)].filter((n) => n.offsetParent !== null);
  if (!nodes.length) return;
  const first = nodes[0];
  const last = nodes[nodes.length - 1];
  if (e.shiftKey && document.activeElement === first) {
    last.focus();
    e.preventDefault();
  } else if (!e.shiftKey && document.activeElement === last) {
    first.focus();
    e.preventDefault();
  }
}

document.addEventListener('keydown', (e) => {
  const top = layers[layers.length - 1];
  if (!top) return;
  if (e.key === 'Escape' && !e.defaultPrevented) {
    e.preventDefault();
    top.close();
  } else if (e.key === 'Tab') {
    trapFocus(top.el, e);
  }
});

// While a dialog or panel is open, the page behind it can't be tabbed into or read out.
function setBackgroundInert(on) {
  const root = document.getElementById('root');
  if (root) root.inert = on;
}

function pushLayer(layer) {
  layers.push(layer);
  document.documentElement.classList.add('has-overlay');
  setBackgroundInert(true);
}

function popLayer(layer) {
  const i = layers.indexOf(layer);
  if (i >= 0) layers.splice(i, 1);
  if (!layers.length) {
    document.documentElement.classList.remove('has-overlay');
    setBackgroundInert(false);
  }
}

export const closeAllLayers = () => [...layers].reverse().forEach((l) => l.close());

/**
 * Opens a dialog. body/footer are html`` templates or strings.
 * Returns { el, close }. onMount(el, close) wires up behaviour.
 */
export function openModal({ title, body, footer, size = 'md', onMount, onClose, describe }) {
  const prev = document.activeElement;
  const id = 'm-' + uid();
  const backdrop = document.createElement('div');
  backdrop.className = 'modal-backdrop';
  setHTML(backdrop, html`
    <div class="modal modal-${size}" role="dialog" aria-modal="true" aria-labelledby="${id}" ${describe ? raw(`aria-describedby="${id}-d"`) : ''}>
      <div class="modal-head">
        <h2 id="${id}">${title}</h2>
        <button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button>
      </div>
      <div class="modal-body" ${describe ? raw(`id="${id}-d"`) : ''}>${body instanceof Raw ? body : raw(esc(body ?? ''))}</div>
      ${footer ? html`<div class="modal-foot">${footer}</div>` : ''}
    </div>`);
  const el = backdrop.firstElementChild;
  let closed = false;
  const layer = {
    el,
    close: (result) => {
      if (closed) return;
      closed = true;
      backdrop.classList.add('is-leaving');
      popLayer(layer);
      setTimeout(() => backdrop.remove(), 140);
      if (prev && document.contains(prev)) prev.focus({ preventScroll: true });
      onClose?.(result);
    },
  };
  let downOnBackdrop = false;
  backdrop.addEventListener('pointerdown', (e) => { downOnBackdrop = e.target === backdrop; });
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop && downOnBackdrop) layer.close();
  });
  el.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) layer.close();
  });
  overlays().appendChild(backdrop);
  pushLayer(layer);
  onMount?.(el, layer.close);
  if (!el.contains(document.activeElement)) {
    const target = el.querySelector('[autofocus]') || el.querySelector('.modal-body ' + FOCUSABLE) || el.querySelector('[data-close]');
    target?.focus({ preventScroll: true });
  }
  return layer;
}

let drawer = null;

/**
 * Right-hand detail panel. render(el) fills it and re-runs whenever data changes.
 * render returns false when the record is gone, which closes the panel.
 */
export function openDrawer({ label, render, wide = false }) {
  drawer?.close(true);
  const prev = document.activeElement;
  const wrap = document.createElement('div');
  wrap.className = 'drawer-wrap';
  setHTML(wrap, html`
    <div class="drawer-scrim" data-close></div>
    <div class="drawer ${wide ? 'drawer-wide' : ''}" role="dialog" aria-modal="true" aria-label="${label}">
      <button type="button" class="icon-btn drawer-x" data-close aria-label="Close panel">${icon('x')}</button>
      <div class="drawer-content"></div>
    </div>`);
  const el = wrap.querySelector('.drawer');
  const content = wrap.querySelector('.drawer-content');
  let off = null;
  const layer = {
    el,
    close: (instant) => {
      off?.();
      popLayer(layer);
      if (drawer === layer) drawer = null;
      if (instant === true) wrap.remove();
      else {
        wrap.classList.add('is-leaving');
        setTimeout(() => wrap.remove(), 180);
      }
      if (instant !== true && prev && document.contains(prev)) prev.focus({ preventScroll: true });
    },
    refresh: () => {
      const scroll = content.scrollTop;
      if (render(content, layer) === false) layer.close();
      else content.scrollTop = scroll;
    },
  };
  wrap.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]') && (e.target.closest('.drawer-x') || e.target.classList.contains('drawer-scrim'))) layer.close();
  });
  overlays().appendChild(wrap);
  pushLayer(layer);
  drawer = layer;
  if (render(content, layer) === false) {
    layer.close(true);
    return null;
  }
  off = onChange(() => layer.refresh());
  requestAnimationFrame(() => (content.querySelector('h2') || el).focus?.({ preventScroll: true }));
  return layer;
}

export const closeDrawer = () => drawer?.close();

// ---------------------------------------------------------------------------
// Toasts
// ---------------------------------------------------------------------------

export function toast(message, { type = 'ok', action, timeout = 5000 } = {}) {
  const box = document.getElementById('toasts');
  const t = document.createElement('div');
  t.className = `toast toast-${type}`;
  setHTML(t, html`${icon(type === 'error' ? 'alert' : type === 'info' ? 'bell' : 'done')}<p>${message}</p>
    ${action ? html`<button type="button" class="toast-act">${action.label}</button>` : ''}
    <button type="button" class="icon-btn toast-x" aria-label="Dismiss">${icon('x')}</button>`);
  const remove = () => {
    t.classList.add('is-leaving');
    setTimeout(() => t.remove(), 180);
  };
  t.querySelector('.toast-x').addEventListener('click', remove);
  if (action) {
    t.querySelector('.toast-act').addEventListener('click', () => {
      remove();
      action.fn();
    });
  }
  box.appendChild(t);
  if (box.children.length > 4) box.firstElementChild.remove();
  let timer = setTimeout(remove, type === 'error' ? Math.max(timeout, 8000) : timeout);
  t.addEventListener('pointerenter', () => clearTimeout(timer));
  t.addEventListener('pointerleave', () => { timer = setTimeout(remove, 2500); });
  return remove;
}

export function toastError(err) {
  toast(err?.message || String(err), { type: 'error' });
}

// ---------------------------------------------------------------------------
// Confirmations
// ---------------------------------------------------------------------------

/** Resolves to false when cancelled, or to an object of any form values inside the message. */
export function confirmDialog({ title, message, ok = 'Delete', cancel = 'Cancel', danger = true }) {
  return new Promise((resolve) => {
    let result = false;
    openModal({
      title,
      size: 'sm',
      describe: true,
      body: html`<form class="confirm-form">${message instanceof Raw ? message : html`<p>${message}</p>`}</form>`,
      footer: html`<button type="button" class="btn" data-close>${cancel}</button>
        <button type="button" class="btn ${danger ? 'btn-danger' : 'btn-primary'}" data-ok autofocus>${ok}</button>`,
      onMount: (el, close) => {
        el.querySelector('[data-ok]').addEventListener('click', () => {
          result = formValues(el.querySelector('form'));
          close();
        });
        el.querySelector('form').addEventListener('submit', (e) => e.preventDefault());
      },
      onClose: () => resolve(result),
    });
  });
}

export function alertDialog({ title, message, ok = 'OK' }) {
  return new Promise((resolve) => {
    openModal({
      title,
      size: 'sm',
      describe: true,
      body: message instanceof Raw ? message : html`<p>${message}</p>`,
      footer: html`<button type="button" class="btn btn-primary" data-close autofocus>${ok}</button>`,
      onClose: () => resolve(),
    });
  });
}

// ---------------------------------------------------------------------------
// Forms
// ---------------------------------------------------------------------------

export function formValues(form) {
  const out = {};
  if (!form) return out;
  for (const el of form.elements) {
    if (!el.name || el.disabled) continue;
    if (el.type === 'checkbox') out[el.name] = el.checked;
    else if (el.type === 'radio') {
      if (el.checked) out[el.name] = el.value;
    } else out[el.name] = el.value;
  }
  return out;
}

export function clearErrors(form) {
  form.querySelectorAll('.is-invalid').forEach((n) => {
    n.classList.remove('is-invalid');
    n.removeAttribute('aria-invalid');
  });
  form.querySelectorAll('.field-error').forEach((n) => n.remove());
  const box = form.querySelector('.form-error');
  if (box) box.hidden = true;
}

/** Shows an API error next to the field it names, or at the top of the form. */
export function showError(form, err, aliases = {}) {
  clearErrors(form);
  const field = err?.body?.field;
  const name = aliases[field] || field;
  const input = name ? form.querySelector(`[name="${CSS.escape(name)}"]`) : null;
  const folded = input?.closest('details');
  if (folded && !folded.open) folded.open = true;
  if (input && input.offsetParent !== null) {
    input.classList.add('is-invalid');
    input.setAttribute('aria-invalid', 'true');
    const msg = document.createElement('span');
    msg.className = 'field-error';
    msg.textContent = err.message;
    (input.closest('.field') || input.parentElement).appendChild(msg);
    input.focus();
    return;
  }
  const box = form.querySelector('.form-error');
  if (box) {
    box.hidden = false;
    box.textContent = err?.message || 'That didn\'t work.';
    box.scrollIntoView({ block: 'nearest' });
  } else {
    toastError(err);
  }
}

/** Runs an async save with the button showing progress. */
export async function busy(btn, fn) {
  if (!btn) return fn();
  if (btn.disabled) return undefined;
  btn.disabled = true;
  btn.classList.add('is-loading');
  try {
    return await fn();
  } finally {
    btn.disabled = false;
    btn.classList.remove('is-loading');
  }
}

const attrs = (o = {}) => raw(Object.entries(o).filter(([, v]) => v !== false && v != null)
  .map(([k, v]) => (v === true ? k : `${k}="${esc(v)}"`)).join(' '));

export function field(label, control, { hint, span = false, cls = '' } = {}) {
  return html`<label class="field ${span ? 'span-2' : ''} ${cls}"><span class="field-label">${label}</span>${control}${hint ? html`<span class="field-hint">${hint}</span>` : ''}</label>`;
}

export const input = (name, value = '', extra = {}) => html`<input ${attrs({ name, value: value ?? '', ...extra })}>`;

export const textarea = (name, value = '', extra = {}) => html`<textarea ${attrs({ name, rows: 3, ...extra })}>${value ?? ''}</textarea>`;

/** options: [{ value, label, group?, disabled? }] */
export function select(name, options, value, extra = {}) {
  const groups = new Map();
  for (const o of options) {
    const g = o.group || '';
    if (!groups.has(g)) groups.set(g, []);
    groups.get(g).push(o);
  }
  const opt = (o) => html`<option value="${o.value}" ${String(o.value) === String(value ?? '') ? raw('selected') : ''} ${o.disabled ? raw('disabled') : ''}>${o.label}</option>`;
  return html`<select ${attrs({ name, ...extra })}>${[...groups].map(([g, list]) => (g ? html`<optgroup label="${g}">${list.map(opt)}</optgroup>` : list.map(opt)))}</select>`;
}

export function checkbox(name, label, checked = false, extra = {}) {
  return html`<label class="check"><input type="checkbox" ${attrs({ name, checked: !!checked, ...extra })}><span>${label}</span></label>`;
}

/** Closes a popover when clicking outside it or pressing Escape. */
export function popover(trigger, pop, { onOpen } = {}) {
  const close = () => {
    pop.hidden = true;
    trigger.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', outside, true);
    document.removeEventListener('keydown', esc_, true);
  };
  const outside = (e) => {
    if (!pop.contains(e.target) && !trigger.contains(e.target)) close();
  };
  const esc_ = (e) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      e.preventDefault();
      close();
      trigger.focus();
    }
  };
  const open = () => {
    pop.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    onOpen?.();
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', esc_, true);
  };
  trigger.addEventListener('click', () => (pop.hidden ? open() : close()));
  return { open, close };
}

export function emptyState({ iconName = 'calendar', title, body, action }) {
  return html`<div class="empty">
    <span class="empty-ico">${icon(iconName)}</span>
    <p class="empty-title">${title}</p>
    ${body ? html`<p class="empty-body">${body}</p>` : ''}
    ${action ? html`<button type="button" class="btn btn-primary btn-sm" data-empty-action>${icon('plus')}${action}</button>` : ''}
  </div>`;
}
