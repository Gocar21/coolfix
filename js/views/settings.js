// Settings: business details, work schedule, booking rules, reminders, account and data.
import { api, db, settings } from '../api.js';
import { html, raw, icon, setHTML, fmtDate } from '../util.js';
import { toast, showError, busy, formValues, field, input, textarea, select, clearErrors } from '../ui.js';
import { portalUrl, copyPortalLink } from './messages.js';
import { renderAlerts } from '../push.js';

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const hours = (from, to) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
const hourLabel = (h) => (h === 0 || h === 24 ? '12 midnight' : h === 12 ? '12 noon' : h < 12 ? `${h} am` : `${h - 12} pm`);

export function render(host) {
  const s = settings();
  const owner = db.data.owner;
  const hosted = db.data.server?.hosted === 'vercel';
  const isPg = db.data.server?.db === 'pgsql';
  const toggle = (name, label, hint) => html`<label class="switch-row"><span><b>${label}</b>${hint ? html`<small>${hint}</small>` : ''}</span><input type="checkbox" role="switch" name="${name}" ${s[name] ? raw('checked') : ''}></label>`;

  setHTML(host, html`<div class="page page-settings">
    <header class="page-head"><div><h1>Settings</h1><p class="page-sub">How CoolFix books your time, reminds you and prints your documents.</p></div></header>

    <form class="settings-form" novalidate data-settings>
      <div class="form-error" role="alert" hidden></div>
      <section class="set-sec">
        <div class="set-intro"><h2>Business</h2><p>Shown on invoices, quotations and day sheets.</p></div>
        <div class="form-grid">
          ${field('Business name', input('business_name', s.business_name), { span: true })}
          ${field('Phone', input('business_phone', s.business_phone, { inputmode: 'tel' }))}
          ${field('Email', input('business_email', s.business_email, { type: 'email' }))}
          ${field('Address', input('business_address', s.business_address), { span: true, hint: 'Also used as the starting point for the daily route in Google Maps.' })}
          ${field('Currency symbol', input('currency', s.currency, { maxlength: 4 }))}
        </div>
      </section>

      <section class="set-sec">
        <div class="set-intro"><h2>Work schedule</h2><p>Days off are shaded on the calendar and treated as rest days. Booking outside these hours shows a warning.</p></div>
        <div class="form-grid">
          <fieldset class="field span-2"><legend class="field-label">Work days</legend>
            <div class="day-picks">${DAYS.map((d, i) => html`<label class="day-pick"><input type="checkbox" name="wd" value="${i}" ${(s.work_days || []).includes(i) ? raw('checked') : ''}><span>${d.slice(0, 3)}</span></label>`)}</div>
          </fieldset>
          ${field('Start of work day', input('work_start', s.work_start, { type: 'time', step: 900 }))}
          ${field('End of work day', input('work_end', s.work_end, { type: 'time', step: 900 }))}
          ${field('Usual job length (minutes)', input('default_duration', s.default_duration, { type: 'number', min: 15, max: 720, step: 15 }))}
          ${field('Usual travel time between jobs (minutes)', input('default_travel', s.default_travel, { type: 'number', min: 0, max: 240, step: 5 }), { hint: 'Added before each job and counted in overlap checks.' })}
        </div>
      </section>

      <section class="set-sec">
        <div class="set-intro"><h2>Calendar</h2><p>What the week and day views show.</p></div>
        <div class="form-grid">
          ${field('Week starts on', select('week_start', [{ value: 0, label: 'Sunday' }, { value: 1, label: 'Monday' }], s.week_start))}
          <span></span>
          ${field('Day view starts at', select('cal_start_hour', hours(0, 12).map((h) => ({ value: h, label: hourLabel(h) })), s.cal_start_hour))}
          ${field('Day view ends at', select('cal_end_hour', hours(13, 24).map((h) => ({ value: h, label: hourLabel(h) })), s.cal_end_hour))}
        </div>
      </section>

      <section class="set-sec">
        <div class="set-intro"><h2>Overlapping bookings</h2><p>CoolFix checks every booking against your other jobs, travel time, blocked time and rest days.</p></div>
        <fieldset class="radio-list">
          <legend class="sr-only">When a booking overlaps</legend>
          <label class="check"><input type="radio" name="overlap_policy" value="ask" ${s.overlap_policy === 'ask' ? raw('checked') : ''}><span><b>Block overlaps, but let me override</b><small>You see what it clashes with and can tick "Book anyway".</small></span></label>
          <label class="check"><input type="radio" name="overlap_policy" value="never" ${s.overlap_policy === 'never' ? raw('checked') : ''}><span><b>Never allow overlaps</b><small>Pick another time instead.</small></span></label>
        </fieldset>
      </section>

      <section class="set-sec">
        <div class="set-intro"><h2>Invoices</h2></div>
        <div class="form-grid">
          ${field('Payment due after (days)', input('invoice_terms_days', s.invoice_terms_days, { type: 'number', min: 0, max: 365 }))}
          <span></span>
          ${field('Default note on invoices', textarea('invoice_note', s.invoice_note, { rows: 2 }), { span: true })}
        </div>
      </section>

      <section class="set-sec">
        <div class="set-intro"><h2>Reminders</h2><p>Shown in the app under the bell and on the dashboard.</p></div>
        <div class="switches">
          ${toggle('remind_upcoming', 'Upcoming appointments', 'Also pops up a message when it is time to leave.')}
          <div class="form-grid sub-grid">${field('Remind me this many minutes before leaving', input('remind_upcoming_mins', s.remind_upcoming_mins, { type: 'number', min: 5, max: 1440 }))}</div>
          ${toggle('remind_tomorrow', 'Tomorrow\'s appointments')}
          ${toggle('remind_pending', 'Bookings waiting for confirmation')}
          ${toggle('remind_rescheduled', 'Rescheduled appointments')}
          ${toggle('remind_overdue', 'Overdue jobs', 'Jobs whose time has passed but are not marked completed.')}
          ${toggle('remind_maintenance', 'Recurring equipment maintenance', 'Uses each unit\'s maintenance interval.')}
          <div class="form-grid sub-grid">${field('Warn this many days before maintenance is due', input('remind_maintenance_days', s.remind_maintenance_days, { type: 'number', min: 1, max: 90 }))}</div>
          ${toggle('remind_lowstock', 'Low stock')}
          ${toggle('remind_invoices', 'Overdue payments')}
          ${toggle('remind_messages', 'Customer messages and online changes', 'New messages, payment notices, cancellations and new accounts from the online portal. New online bookings always show.')}
        </div>
      </section>

      <section class="set-sec" id="portal">
        <div class="set-intro"><h2>Online portal for customers</h2><p>Customers sign in with their cellphone number to book visits, follow their job, see bills and message you.</p>
          <div class="portal-link"><a class="link" href="${portalUrl()}" target="_blank" rel="noopener">${portalUrl().replace(/^https?:\/\//, '')}${icon('external')}</a>
          <button type="button" class="btn btn-sm btn-ghost" data-copy-portal>${icon('copy')}Copy link</button></div></div>
        <div class="set-stack">
        <div class="switches">
          ${toggle('portal_enabled', 'Let customers sign in online', 'Turn off to close the portal. Nothing is deleted.')}
          ${toggle('portal_booking', 'Let customers pick a time themselves', 'They only see free times inside your work hours, with travel time kept clear. Every online booking stays Pending until you confirm it. When off, they send a request and you pick the time.')}
        </div>
        <div class="form-grid">
          ${field('Open the calendar this many days ahead', input('portal_days_ahead', s.portal_days_ahead, { type: 'number', min: 1, max: 120 }))}
          ${field('Earliest booking, hours from now', input('portal_notice_hours', s.portal_notice_hours, { type: 'number', min: 0, max: 168 }), { hint: 'So nobody books a slot that starts in 10 minutes.' })}
          ${field('Customers can cancel or move a booking up to this many hours before', input('portal_cancel_hours', s.portal_cancel_hours, { type: 'number', min: 0, max: 168 }), { span: true, hint: 'After that, the portal asks them to call you.' })}
          ${field('Welcome note', textarea('portal_welcome', s.portal_welcome, { rows: 2, maxlength: 600, placeholder: 'For example: Salamat po! We service Quezon City and nearby areas.' }), { span: true })}
          ${field('How to pay you', textarea('portal_payment_info', s.portal_payment_info, { rows: 3, maxlength: 600, placeholder: 'For example: GCash 0917 123 4567 (Juan D.). Cash on site is fine too.' }), { span: true, hint: 'Shown on every bill in the portal, next to the “I’ve paid” button.' })}
        </div>
        </div>
      </section>

      <section class="set-sec">
        <div class="set-intro"><h2>Text and email reminders</h2><p>Not connected yet. Turn these on to mark that you want them; sending needs an SMS or email service added to CoolFix later.</p></div>
        <div class="switches">
          ${toggle('sms_enabled', 'Text message reminders to customers', 'Not sending yet.')}
          ${toggle('email_enabled', 'Email reminders to customers', 'Not sending yet.')}
        </div>
      </section>

      <div class="set-save"><button type="submit" class="btn btn-primary" data-save>Save settings</button></div>
    </form>

    <section class="set-sec" id="alerts" data-alerts></section>

    <section class="set-sec">
      <div class="set-intro"><h2>Your account</h2><p>Signed in as <b>${owner?.username}</b>.</p></div>
      <form class="form" data-account novalidate>
        <div class="form-error" role="alert" hidden></div>
        <input type="text" name="account_username" autocomplete="username" value="${owner?.username ?? ''}" readonly hidden aria-hidden="true">
        <div class="form-grid">
          ${field('Your name', input('name', owner?.name, { autocomplete: 'name' }), { span: true })}
          ${field('Current password', input('current', '', { type: 'password', autocomplete: 'current-password' }))}
          ${field('New password', input('new', '', { type: 'password', autocomplete: 'new-password', minlength: 8 }), { hint: 'At least 8 characters. Leave both blank to keep your password.' })}
        </div>
        <div class="btn-row"><button type="submit" class="btn">Update account</button><button type="button" class="btn btn-ghost" data-logout>${icon('logout')}Sign out</button></div>
      </form>
    </section>

    ${hosted ? html`<section class="set-sec">
      <div class="set-intro"><h2>Database</h2><p>Everything is stored in your online Postgres database (Neon), connected through Vercel.</p></div>
      <div class="btn-row">
        <a class="btn" href="api/index.php?r=backup" download>${icon('download')}Download backup (.sql)</a>
      </div>
      <p class="field-hint">Back up regularly. The file is plain SQL for Postgres; restore it from the Neon dashboard's SQL editor or with psql. Data as of ${fmtDate(db.data.server_time.slice(0, 10))}.</p>
    </section>` : html`<section class="set-sec">
      <div class="set-intro"><h2>Database</h2><p>Everything is stored in the ${isPg ? 'Postgres' : 'MySQL'} database <b>${isPg ? 'set in DATABASE_URL' : 'coolfix'}</b> on this computer${isPg ? '' : ' (XAMPP)'}.</p></div>
      <div class="btn-row">
        <a class="btn" href="api/index.php?r=backup" download>${icon('download')}Download backup (.sql)</a>
        ${isPg ? '' : html`<a class="btn btn-ghost" href="/phpmyadmin/index.php?route=/database/structure&amp;db=coolfix" target="_blank" rel="noopener">${icon('database')}Open in phpMyAdmin${icon('external')}</a>`}
      </div>
      <p class="field-hint">Back up regularly. To restore, import the .sql file${isPg ? ' with psql' : ' in phpMyAdmin'}. Data as of ${fmtDate(db.data.server_time.slice(0, 10))}.</p>
    </section>`}
  </div>`);

  const form = host.querySelector('[data-settings]');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const btn = form.querySelector('[data-save]');
    busy(btn, async () => {
      clearErrors(form);
      const v = formValues(form);
      const out = {};
      for (const [k, val] of Object.entries(v)) if (k !== 'wd') out[k] = val;
      out.work_days = [...form.querySelectorAll('input[name="wd"]:checked')].map((n) => Number(n.value));
      if (!out.work_days.length) return showError(form, { message: 'Choose at least one work day.' });
      try {
        await api('settings', { method: 'POST', body: { settings: out } });
        toast('Settings saved.');
      } catch (err) {
        showError(form, err, { work_days: 'wd' });
      }
    });
  });

  const acc = host.querySelector('[data-account]');
  acc.addEventListener('submit', (e) => {
    e.preventDefault();
    busy(acc.querySelector('[type="submit"]'), async () => {
      clearErrors(acc);
      const v = formValues(acc);
      try {
        if (v.name !== owner?.name) await api('account', { method: 'PUT', body: { name: v.name } });
        if (v.current || v.new) await api('account', { method: 'POST', body: { current: v.current, new: v.new } });
        await api('bootstrap');
        toast(v.new ? 'Password changed.' : 'Account updated.');
      } catch (err) {
        showError(acc, err);
      }
    });
  });
  acc.querySelector('[data-logout]').addEventListener('click', () => window.dispatchEvent(new CustomEvent('coolfix:logout')));
  host.querySelector('[data-copy-portal]')?.addEventListener('click', (e) => copyPortalLink(e.currentTarget));
  renderAlerts(host.querySelector('[data-alerts]'));
}
