// Phone and computer alerts for the owner: Web Push through sw.js. Each device is turned on
// separately; the server sends to every device on the list when a customer acts in the portal.
import { api } from './api.js';
import { html, icon, setHTML, fmtDate } from './util.js';
import { toast, toastError, busy } from './ui.js';

const isIOS = () => /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const standalone = () => window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const supported = () => window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

function deviceLabel() {
  const ua = navigator.userAgent;
  const browser = /Edg\//.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung Internet' : /Firefox\/|FxiOS/.test(ua) ? 'Firefox'
    : /Chrome\/|CriOS/.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Android/.test(ua) ? 'Android' : isIOS() ? (/iPad/.test(ua) ? 'iPad' : 'iPhone') : /Windows/.test(ua) ? 'Windows'
    : /Mac OS X/.test(ua) ? 'Mac' : /Linux|CrOS/.test(ua) ? 'Linux' : 'this device';
  return `${browser} on ${os}`;
}

const keyBytes = (b64u) => Uint8Array.from(atob(b64u.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64u.length + 3) % 4)), (c) => c.charCodeAt(0));
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

async function sha256Hex(text) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function registration() {
  await navigator.serviceWorker.register('sw.js');
  return navigator.serviceWorker.ready;
}

/** Draws the "Phone alerts" panel into a settings section and keeps it up to date. */
export function renderAlerts(box) {
  let st = { loading: true, devices: [], key: '', sub: null, mineHash: '' };

  const draw = () => {
    const mine = st.devices.find((d) => d.endpoint_hash === st.mineHash);
    let body;
    if (!supported()) {
      body = isIOS() && !standalone()
        ? html`<p class="alert-note">${icon('info')}<span>On iPhone and iPad, alerts work once CoolFix is on your Home Screen. Tap the Share button, choose <b>Add to Home Screen</b>, open CoolFix from the new icon, and turn alerts on here.</span></p>`
        : html`<p class="alert-note">${icon('info')}<span>This browser can't show alerts. Use Chrome, Edge or Firefox, or add CoolFix to your phone's home screen.</span></p>`;
    } else if (st.loading) {
      body = html`<p class="muted">Checking this device…</p>`;
    } else if (st.error) {
      body = html`<p class="alert-note">${icon('alert')}<span>${st.error}</span></p>`;
    } else if (Notification.permission === 'denied') {
      body = html`<p class="alert-note">${icon('alert')}<span>Alerts are blocked for CoolFix in this browser. Allow notifications for this site in the browser's settings, then reload the page.</span></p>`;
    } else if (mine) {
      body = html`<div class="btn-row"><span class="pill" data-tone="good">${icon('check')}On for this device</span>
        <button type="button" class="btn btn-sm" data-alert-test>${icon('bell')}Send a test</button>
        <button type="button" class="btn btn-sm btn-ghost" data-alert-off>Turn off here</button></div>`;
    } else {
      body = html`<div class="btn-row"><button type="button" class="btn btn-primary" data-alert-on>${icon('bell')}Turn on alerts on this device</button></div>`;
    }
    setHTML(box, html`<div class="set-intro"><h2>Phone alerts</h2><p>Get an alert on your phone or computer when a customer books, moves or cancels a visit, sends a message, or says they paid, even when CoolFix is closed. Turn it on in each device you use.</p></div>
      <div class="alert-panel">
        ${body}
        ${st.devices.length ? html`<div class="alert-devices"><p class="field-label">Getting alerts</p><ul>${st.devices.map((d) => html`<li>
          <span class="alert-device">${icon(/Android|iPhone|iPad/.test(d.label) ? 'phone' : 'monitor')}<span><b>${d.label || 'A device'}</b><small>Added ${fmtDate(d.created_at.slice(0, 10))}${d.last_ok_at ? `, last alert ${fmtDate(d.last_ok_at.slice(0, 10))}` : ''}</small></span></span>
          ${d.endpoint_hash === st.mineHash ? html`<span class="pill">This device</span>` : html`<button type="button" class="btn btn-sm btn-ghost" data-alert-remove="${d.id}" aria-label="Stop alerts to ${d.label || 'this device'}">Remove</button>`}
        </li>`)}</ul></div>` : ''}
      </div>`);
  };

  const load = async () => {
    if (!supported()) return draw();
    try {
      const [res, reg] = await Promise.all([api('push'), navigator.serviceWorker.getRegistration()]);
      let sub = reg ? await reg.pushManager.getSubscription() : null;
      // A subscription made with an older key (the database was reset) can't receive anything.
      const subKey = sub?.options?.applicationServerKey;
      if (sub && subKey && b64u(subKey) !== res.public_key) {
        await sub.unsubscribe();
        sub = null;
      }
      st = { loading: false, devices: res.devices, key: res.public_key, sub, mineHash: sub ? await sha256Hex(sub.endpoint) : '' };
      // Allowed here but missing on the server (it was removed elsewhere): put it back quietly.
      if (sub && Notification.permission === 'granted' && !st.devices.some((d) => d.endpoint_hash === st.mineHash)) {
        const r = await api('push', { method: 'POST', query: { action: 'subscribe' }, body: { ...sub.toJSON(), label: deviceLabel() } });
        st.devices = r.devices;
      }
    } catch (err) {
      st = { loading: false, devices: [], error: err.message };
    }
    draw();
  };

  box.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if ('alertOn' in b.dataset) {
      busy(b, async () => {
        try {
          const perm = await Notification.requestPermission();
          if (perm !== 'granted') {
            toast(perm === 'denied' ? 'Alerts are blocked for CoolFix in this browser.' : 'Alerts stay off. Tap the button again when you\'re ready.', { type: 'info' });
            return draw();
          }
          const reg = await registration();
          const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(st.key) });
          const r = await api('push', { method: 'POST', query: { action: 'subscribe' }, body: { ...sub.toJSON(), label: deviceLabel() } });
          st = { ...st, sub, devices: r.devices, mineHash: await sha256Hex(sub.endpoint) };
          draw();
          await api('push', { method: 'POST', query: { action: 'test' }, body: { endpoint: sub.endpoint } });
          toast('Alerts are on. A test alert is on its way.');
        } catch (err) {
          toastError(err.name === 'NotAllowedError' ? new Error('This browser didn\'t allow alerts. Check its notification settings and try again.') : err);
          draw();
        }
      });
    } else if ('alertTest' in b.dataset) {
      busy(b, async () => {
        try {
          await api('push', { method: 'POST', query: { action: 'test' }, body: { endpoint: st.sub.endpoint } });
          toast('Test alert sent. It should pop up in a few seconds.');
        } catch (err) {
          toastError(err);
        }
      });
    } else if ('alertOff' in b.dataset) {
      busy(b, async () => {
        try {
          const endpoint = st.sub.endpoint;
          await st.sub.unsubscribe();
          const r = await api('push', { method: 'POST', query: { action: 'unsubscribe' }, body: { endpoint } });
          st = { ...st, sub: null, mineHash: '', devices: r.devices };
          toast('Alerts are off for this device.');
          draw();
        } catch (err) {
          toastError(err);
        }
      });
    } else if (b.dataset.alertRemove) {
      busy(b, async () => {
        try {
          const r = await api('push', { method: 'POST', query: { action: 'remove' }, body: { id: Number(b.dataset.alertRemove) } });
          st.devices = r.devices;
          toast('That device won\'t get alerts anymore.');
          draw();
        } catch (err) {
          toastError(err);
        }
      });
    }
  });

  draw();
  load();
}
