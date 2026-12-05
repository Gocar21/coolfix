// First-run setup, sign-in and "database not running" screens.
import { api } from './api.js';
import { html, raw, icon, setHTML } from './util.js';
import { formValues, showError, busy } from './ui.js';

const frame = (inner) => html`<div class="auth">
  <div class="auth-side" aria-hidden="true">
    <div class="auth-brand">${icon('logo')}<span>CoolFix</span></div>
    <p class="auth-pitch">Your calendar, jobs, customers and money in one place.</p>
    <ul class="auth-cats">
      <li data-cat="aircon">${icon('unit')}Aircon</li>
      <li data-cat="refrigerator">${icon('fridge')}Refrigerator</li>
      <li data-cat="waterpump">${icon('drop')}Water pump</li>
      <li data-cat="maintenance">${icon('wrench')}Maintenance</li>
      <li data-cat="urgent">${icon('bolt')}Urgent repairs</li>
    </ul>
  </div>
  <main class="auth-main">${inner}</main>
</div>`;

export const isLocal = () => /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname);

export function renderDbError(root, message, retry, hosted = isLocal() ? 'local' : 'vercel') {
  const online = hosted === 'vercel';
  setHTML(root, frame(html`<div class="auth-card">
    <span class="auth-ico is-bad">${icon('database')}</span>
    <h1>${online ? 'Can’t reach the database' : 'Start MySQL first'}</h1>
    <p>${message}</p>
    ${online
      ? html`<ol class="steps"><li>Check that this device is online.</li><li>Wait a few seconds; a sleeping free database takes a moment to wake up.</li><li>Try again.</li></ol>`
      : html`<ol class="steps"><li>Open the XAMPP Control Panel.</li><li>Click <b>Start</b> next to Apache and MySQL.</li><li>Come back here and try again.</li></ol>`}
    <button type="button" class="btn btn-primary btn-block" data-retry>Try again</button>
  </div>`));
  root.querySelector('[data-retry]').addEventListener('click', retry);
}

export function renderSetup(root, done, status = {}) {
  const online = status.hosted === 'vercel';
  setHTML(root, frame(html`<form class="auth-card" novalidate>
    <h1>Set up CoolFix</h1>
    <p class="muted">${online ? 'This creates the tables in your online database and your owner account.' : raw('This creates the <b>coolfix</b> database in your XAMPP MySQL and your owner account.')}</p>
    <div class="form-error" role="alert" hidden></div>
    ${status.setup_key_required ? html`<label class="field"><span class="field-label">Setup key</span><input name="setup_key" autocomplete="off" spellcheck="false" required autofocus><span class="field-hint">The key you were given with this link. It stops strangers from claiming your app first.</span></label>` : ''}
    <label class="field"><span class="field-label">Business name</span><input name="business_name" value="CoolFix Aircon & Refrigeration Services" required></label>
    <label class="field"><span class="field-label">Your name</span><input name="owner_name" autocomplete="name" required ${status.setup_key_required ? '' : 'autofocus'}></label>
    <label class="field"><span class="field-label">Username</span><input name="username" autocomplete="username" required></label>
    <label class="field"><span class="field-label">Password</span><input name="password" type="password" autocomplete="new-password" minlength="8" required><span class="field-hint">At least 8 characters.</span></label>
    <fieldset class="radio-list">
      <legend class="field-label">Start with</legend>
      <label class="check"><input type="radio" name="sample" value="1" checked><span><b>Sample data</b><small>Made-up customers, jobs and payments so you can try every screen. You can delete them later.</small></span></label>
      <label class="check"><input type="radio" name="sample" value="0"><span><b>An empty business</b><small>Only a starter price list.</small></span></label>
    </fieldset>
    <button type="submit" class="btn btn-primary btn-block">Create database and start</button>
  </form>`));
  const form = root.querySelector('form');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    busy(form.querySelector('[type="submit"]'), async () => {
      const v = formValues(form);
      try {
        await api('setup', { method: 'POST', body: { ...v, sample: v.sample === '1' } });
        done();
      } catch (err) {
        showError(form, err);
      }
    });
  });
}

export function renderLogin(root, businessName, done) {
  setHTML(root, frame(html`<form class="auth-card" novalidate>
    <h1>Sign in</h1>
    <p class="muted">${businessName || 'CoolFix'}</p>
    <div class="form-error" role="alert" hidden></div>
    <label class="field"><span class="field-label">Username</span><input name="username" autocomplete="username" required autofocus></label>
    <label class="field"><span class="field-label">Password</span><input name="password" type="password" autocomplete="current-password" required></label>
    <button type="submit" class="btn btn-primary btn-block">Sign in</button>
    <p class="auth-alt">Customer? <a class="link" href="portal.html">Book or check your service here</a></p>
  </form>`));
  const form = root.querySelector('form');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    busy(form.querySelector('[type="submit"]'), async () => {
      try {
        await api('login', { method: 'POST', body: formValues(form) });
        done();
      } catch (err) {
        showError(form, err);
      }
    });
  });
}
