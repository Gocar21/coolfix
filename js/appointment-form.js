// New / edit appointment form, shared by every screen that books time.
import { api, all, get, settings } from './api.js';
import {
  html, raw, icon, fmtTime, fmtDate, fmtDuration, toMin, todayISO, money, uid, esc, plural, norm,
} from './util.js';
import {
  CATS, CAT_KEYS, EQUIP_TYPES, KINDS, STATUSES, REPEAT_LABELS, conflictsFor, scheduleWarnings, suggestStart, nextFreeSlot,
  occurrenceDates, apptHeadline, equipLabel,
} from './model.js';
import { openModal, toast, showError, clearErrors, busy, formValues } from './ui.js';
import { conflictList } from './actions.js';

const DURATIONS = [15, 30, 45, 60, 75, 90, 120, 150, 180, 210, 240, 300, 360, 420, 480, 600, 720];
const TRAVEL = [0, 10, 15, 20, 30, 45, 60, 90, 120];

function customerKeyMap() {
  const list = all('customers');
  const counts = new Map();
  for (const c of list) counts.set(norm(c.name), (counts.get(norm(c.name)) || 0) + 1);
  const keyOf = (c) => (counts.get(norm(c.name)) > 1 && c.phone ? `${c.name} (${c.phone})` : c.name);
  const byKey = new Map(list.map((c) => [norm(keyOf(c)), c]));
  return { keyOf, byKey, list };
}

function durationOptions(current) {
  const set = new Set(DURATIONS);
  if (current) set.add(Number(current));
  return [...set].sort((a, b) => a - b).map((m) => html`<option value="${m}" ${m === Number(current) ? raw('selected') : ''}>${fmtDuration(m)}</option>`);
}

function travelOptions(current) {
  const set = new Set(TRAVEL);
  set.add(Number(current) || 0);
  return [...set].sort((a, b) => a - b).map((m) => html`<option value="${m}" ${m === Number(current || 0) ? raw('selected') : ''}>${m ? fmtDuration(m) : 'None'}</option>`);
}

function serviceOptions(selectedId, otherName) {
  const services = all('services').filter((s) => s.active || s.id === Number(selectedId));
  return html`<option value="">Choose a service</option>
    ${CAT_KEYS.map((c) => {
      const list = services.filter((s) => s.category === c);
      if (!list.length) return '';
      return html`<optgroup label="${CATS[c].label}">${list.map((s) => html`<option value="${s.id}" ${s.id === Number(selectedId) ? raw('selected') : ''}>${s.name} (${money(s.price, { cents: false })})</option>`)}</optgroup>`;
    })}
    <option value="other" ${!selectedId && otherName ? raw('selected') : ''}>Other service (type it in)</option>`;
}

/**
 * opts: { id } to edit, or { date, start, kind, customer_id, equipment_id, service_id, category, request_id, description }
 */
export function openAppointmentForm(opts = {}) {
  const editing = opts.id ? get('appointments', opts.id) : null;
  const s = settings();
  let date0 = opts.date || todayISO();
  let a;
  if (editing) {
    a = { ...editing };
  } else {
    const sv = opts.service_id ? get('services', opts.service_id) : null;
    const dur = sv?.duration_mins || s.default_duration || 90;
    if (!opts.date && !opts.start && (opts.kind || 'service') === 'service') {
      const slot = nextFreeSlot(todayISO(), dur);
      date0 = slot.date;
      opts = { ...opts, start: slot.start };
    }
    a = {
      kind: opts.kind || 'service',
      customer_id: opts.customer_id || null,
      equipment_id: opts.equipment_id || null,
      service_id: opts.service_id || null,
      service_name: '',
      category: opts.category || sv?.category || null,
      appt_date: date0,
      start_time: opts.start || suggestStart(date0, dur),
      duration_mins: opts.duration || dur,
      travel_mins: s.default_travel ?? 30,
      all_day: opts.allDay ? 1 : 0,
      status: 'Pending',
      title: opts.title || '',
      description: opts.description || '',
      notes: '',
      contact_phone: '',
      address: '',
      landmark: '',
      equipment_type: '',
      brand_model: '',
    };
    const c = a.customer_id ? get('customers', a.customer_id) : null;
    if (c) {
      a.contact_phone = c.phone;
      a.address = c.address;
      a.landmark = c.landmark || '';
    }
  }
  // Choice overload: the four services booked most often are one tap away; the full list stays below.
  const counts = new Map();
  for (const x of all('appointments')) if (x.service_id) counts.set(x.service_id, (counts.get(x.service_id) || 0) + 1);
  const popular = all('services').filter((sv) => sv.active && counts.get(sv.id))
    .sort((p, q) => counts.get(q.id) - counts.get(p.id)).slice(0, 4);
  const eq0 = a.equipment_id ? get('equipment', a.equipment_id) : null;
  const cust0 = a.customer_id ? get('customers', a.customer_id) : null;
  const { keyOf, byKey, list: customers } = customerKeyMap();
  const listId = 'cust-' + uid();
  const isOther = !a.service_id && a.service_name;
  const [bm0Brand, ...bm0Rest] = (a.brand_model || '').split(' ');

  const kindSeg = html`<div class="seg seg-wide" role="radiogroup" aria-label="Type of entry">
    ${Object.entries(KINDS).map(([k, m]) => html`<label class="seg-opt"><input type="radio" name="kind" value="${k}" ${a.kind === k ? raw('checked') : ''}><span>${icon(m.icon)}${m.short}</span></label>`)}
  </div>`;

  const body = html`<form class="form appt-form" novalidate data-kind="${a.kind}">
    ${editing ? html`<p class="form-kind">${icon(KINDS[a.kind].icon)}${KINDS[a.kind].label} <span class="muted">${a.code}</span></p>` : kindSeg}
    <div class="form-error" role="alert" hidden></div>

    <div class="form-grid" data-for="service">
      <label class="field span-2"><span class="field-label">Customer full name</span>
        <input name="customer" list="${listId}" autocomplete="off" placeholder="Type a name to find or add a customer" value="${cust0 ? keyOf(cust0) : ''}">
        <datalist id="${listId}">${customers.map((c) => html`<option value="${keyOf(c)}">${c.phone || c.address}</option>`)}</datalist>
        <span class="field-hint" data-cust-hint></span>
      </label>
      <label class="field"><span class="field-label">Cellphone (CP) number</span><input name="contact_phone" type="tel" inputmode="tel" autocomplete="off" placeholder="0917 123 4567" value="${a.contact_phone}"></label>
      <label class="field" data-newcust hidden><span class="field-label">Email (optional)</span><input name="nc_email" type="email" autocomplete="off"></label>
      <label class="field span-2"><span class="field-label">Complete address</span><input name="address" placeholder="House no., street, barangay, city" value="${a.address}"></label>
      <label class="field span-2"><span class="field-label">Landmark or directions</span><input name="landmark" placeholder="Blue gate beside the sari-sari store, near the barangay hall" value="${a.landmark || ''}">
        <span class="field-hint">Helps you find the house. Saved to the customer for next time.</span></label>
      <label class="field span-2"><span class="field-label">Equipment</span><select name="equipment_id"></select></label>
      <div class="field-row span-2" data-eqfields>
        <label class="field"><span class="field-label">Equipment type</span>
          <select name="equipment_type">
            <option value="">Not specified</option>
            ${Object.entries(EQUIP_TYPES).map(([k, m]) => html`<option value="${k}" ${a.equipment_type === k ? raw('selected') : ''}>${m.label}</option>`)}
          </select></label>
        <label class="field"><span class="field-label">Brand</span><input name="eq_brand" value="${eq0 ? eq0.brand : bm0Brand || ''}"></label>
        <label class="field"><span class="field-label">Model</span><input name="eq_model" value="${eq0 ? eq0.model : bm0Rest.join(' ')}"></label>
        <label class="field" data-newequip hidden><span class="field-label">Serial no. (optional)</span><input name="eq_serial"></label>
      </div>
      ${popular.length ? html`<div class="span-2 quick-svc" role="group" aria-label="Most booked services">
        <span class="field-label">Most booked</span>
        <div class="quick-svc-list">${popular.map((sv) => html`<button type="button" class="qs" data-qs="${sv.id}" data-cat="${sv.category}" aria-pressed="${Number(a.service_id) === sv.id}">${icon(CATS[sv.category].icon)}${sv.name}</button>`)}</div>
      </div>` : ''}
      <label class="field span-2"><span class="field-label">Service requested</span><select name="service_id">${serviceOptions(a.service_id, isOther ? a.service_name : '')}</select>
        <span class="field-hint" data-svc-hint></span></label>
      <label class="field span-2" data-othersvc ${isOther ? '' : raw('hidden')}><span class="field-label">Service name</span><input name="service_name" value="${isOther ? a.service_name : ''}" placeholder="For example: Aircon relocation"></label>
      <fieldset class="field span-2 cat-pick"><legend class="field-label">Category (sets the calendar color)</legend>
        <div class="cat-opts">${CAT_KEYS.map((c) => html`<label class="cat-opt" data-cat="${c}"><input type="radio" name="category" value="${c}" ${a.category === c ? raw('checked') : ''}><span>${icon(CATS[c].icon)}${CATS[c].label}</span></label>`)}</div>
      </fieldset>
    </div>

    <div class="form-grid" data-for="other">
      <label class="field span-2"><span class="field-label">Title</span><input name="title" value="${a.title}" placeholder="${KINDS[a.kind]?.label ?? ''}"></label>
      <label class="field span-2" data-for="personal"><span class="field-label">Place (optional)</span><input name="place" value="${a.kind === 'personal' ? a.address : ''}"></label>
    </div>

    <div class="form-grid when-grid">
      <label class="field"><span class="field-label">Date</span><input type="date" name="appt_date" value="${a.appt_date}" required></label>
      <label class="field" data-timed><span class="field-label">Start time</span><input type="time" name="start_time" step="300" value="${a.all_day ? '08:00' : a.start_time}"></label>
      <label class="field" data-timed><span class="field-label">Estimated duration</span><select name="duration_mins">${durationOptions(a.all_day ? (s.default_duration || 60) : a.duration_mins)}</select></label>
      <label class="field" data-travel><span class="field-label">Travel time before</span><select name="travel_mins">${travelOptions(a.travel_mins)}</select></label>
      <label class="check span-2" data-allday><input type="checkbox" name="all_day" ${a.all_day ? raw('checked') : ''}><span>Block the whole day</span></label>
      <p class="ends span-2" data-timed aria-live="polite"></p>
    </div>

    <div class="form-grid" data-for="service">
      <label class="field"><span class="field-label">Status</span><select name="status">${STATUSES.map((st) => html`<option ${a.status === st ? raw('selected') : ''}>${st}</option>`)}</select>
        <span class="field-hint" data-status-hint></span></label>
      <label class="field span-2"><span class="field-label">Service description</span><textarea name="description" rows="2" placeholder="What the customer reported or asked for">${a.description || ''}</textarea></label>
    </div>
    <details class="more" ${editing && a.notes ? raw('open') : ''}>
      <summary>${icon('sliders')}<span>More options</span><small class="muted" data-more-hint>${editing ? 'Notes' : 'Notes, repeat, job order'}</small></summary>
      <div class="form-grid">
        <label class="field span-2"><span class="field-label">Notes</span><textarea name="notes" rows="2" placeholder="Gate code, parking, things to bring">${a.notes || ''}</textarea></label>
      </div>
      ${editing ? '' : html`<div class="form-grid">
        <label class="field"><span class="field-label">Repeat</span><select name="repeat">
          ${Object.entries(REPEAT_LABELS).map(([k, l]) => html`<option value="${k}" ${k === 'daily' ? raw('data-daily') : ''}>${l}</option>`)}
        </select></label>
        <label class="field" data-repeat-count hidden><span class="field-label">How many times</span><input type="number" name="repeat_count" min="2" max="24" value="4"></label>
        <label class="field" data-repeat-until hidden><span class="field-label">Last day</span><input type="date" name="repeat_until" value="${a.appt_date}"></label>
        <div class="span-2" data-for="service">
          <label class="check"><input type="checkbox" name="create_job"><span>Also open a job order now</span></label>
        </div>
      </div>`}
    </details>
    ${editing ? '' : html`<p class="field-hint form-foot-hint" data-for="service">${opts.request_id ? `This books service request ${get('requests', opts.request_id)?.code ?? ''}.` : 'A linked service request is created automatically.'}</p>`}

    <div class="clash" hidden aria-live="polite"></div>
  </form>`;

  const footer = html`<button type="button" class="btn" data-close>Cancel</button>
    <button type="button" class="btn btn-primary" data-save>${editing ? 'Save changes' : 'Save appointment'}</button>`;

  openModal({
    title: editing ? `Edit ${KINDS[a.kind].short.toLowerCase() === 'service' ? 'appointment' : KINDS[a.kind].short.toLowerCase()}` : 'New calendar entry',
    size: 'lg',
    body,
    footer,
    onMount: (el, close) => wire(el, close, { a, editing, opts, keyOf, byKey }),
  });
}

function wire(el, close, { a, editing, opts, keyOf, byKey }) {
  const form = el.querySelector('form');
  const saveBtn = el.querySelector('[data-save]');
  const $ = (sel) => form.querySelector(sel);
  const f = form.elements;
  let customerId = a.customer_id || null;
  let serverClash = null;
  let override = false;
  let durationTouched = !!editing;
  const auto = { phone: !editing, address: !editing, landmark: !editing };
  const original = editing ? { date: editing.appt_date, start: editing.start_time, status: editing.status } : null;

  const kind = () => (f.kind ? form.querySelector('input[name="kind"]:checked').value : a.kind);

  function applyKind() {
    const k = kind();
    form.dataset.kind = k;
    form.querySelectorAll('[data-for="service"]').forEach((n) => { n.hidden = k !== 'service'; });
    form.querySelectorAll('[data-for="other"]').forEach((n) => { n.hidden = k === 'service'; });
    form.querySelectorAll('[data-for="personal"]').forEach((n) => { n.hidden = k !== 'personal'; });
    const allDayBox = $('[data-allday]');
    allDayBox.hidden = k !== 'block';
    const allDay = k === 'rest' || (k === 'block' && f.all_day.checked);
    form.querySelectorAll('[data-timed]').forEach((n) => { n.hidden = allDay; });
    $('[data-travel]').hidden = allDay || !(k === 'service' || k === 'personal');
    if (f.title) f.title.placeholder = KINDS[k].label;
    const more = form.querySelector('details.more');
    if (more) {
      if (!editing && (k === 'block' || k === 'rest')) more.open = true;
      const hint = more.querySelector('[data-more-hint]');
      if (hint) hint.textContent = editing ? 'Notes' : k === 'service' ? 'Notes, repeat, job order' : 'Notes, repeat or a date range';
    }
    if (f.repeat) {
      const daily = f.repeat.querySelector('[data-daily]');
      daily.hidden = !(k === 'block' || k === 'rest');
      daily.disabled = daily.hidden;
      if (daily.disabled && f.repeat.value === 'daily') f.repeat.value = 'none';
      if (!editing && (k === 'block' || k === 'rest') && f.travel_mins) f.travel_mins.value = '0';
      if (!editing && k === 'service' && f.travel_mins && f.travel_mins.value === '0') f.travel_mins.value = String(settings().default_travel ?? 30);
    }
    applyRepeat();
    update();
  }

  // Customer -------------------------------------------------------------
  function equipmentOptions() {
    const sel = f.equipment_id;
    const current = sel.value || (a.equipment_id ? String(a.equipment_id) : '');
    const list = customerId ? all('equipment').filter((e) => e.customer_id === customerId) : [];
    sel.innerHTML = html`<option value="">${list.length ? 'Not listed or not needed' : 'None on file'}</option>
      ${list.map((e) => html`<option value="${e.id}">${EQUIP_TYPES[e.type].label}: ${equipLabel(e)}${e.location ? ` (${e.location})` : ''}</option>`)}
      <option value="new">Register new equipment</option>`.toString();
    if (current && [...sel.options].some((o) => o.value === current)) sel.value = current;
    else if (list.length === 1 && !editing) sel.value = String(list[0].id);
    else sel.value = '';
    applyEquipment();
  }

  function applyCustomer({ fill = true } = {}) {
    const val = f.customer.value.trim();
    const match = byKey.get(norm(val));
    const hint = $('[data-cust-hint]');
    const prev = customerId;
    customerId = match ? match.id : null;
    $('[data-newcust]').hidden = !!match || !val;
    if (match) {
      const n = all('equipment').filter((e) => e.customer_id === match.id).length;
      hint.textContent = `${match.code}${n ? `, ${plural(n, 'unit')} of equipment on file` : ''}`;
      hint.classList.remove('is-new');
      if (fill && prev !== match.id) {
        if (auto.phone || !f.contact_phone.value) { f.contact_phone.value = match.phone; auto.phone = true; }
        if (auto.address || !f.address.value) { f.address.value = match.address; auto.address = true; }
        if (auto.landmark || !f.landmark.value) { f.landmark.value = match.landmark || ''; auto.landmark = true; }
      }
    } else if (val) {
      hint.textContent = 'New customer. They are added to your customer list when you save.';
      hint.classList.add('is-new');
    } else {
      hint.textContent = '';
      hint.classList.remove('is-new');
    }
    if (prev !== customerId) equipmentOptions();
  }

  function applyEquipment() {
    const v = f.equipment_id.value;
    const e = v && v !== 'new' ? get('equipment', v) : null;
    const lock = !!e;
    $('[data-newequip]').hidden = v !== 'new';
    for (const n of ['equipment_type', 'eq_brand', 'eq_model']) {
      f[n].disabled = lock;
    }
    if (e) {
      f.equipment_type.value = e.type;
      f.eq_brand.value = e.brand;
      f.eq_model.value = e.model;
    } else if (v === 'new' && !f.equipment_type.value) {
      f.equipment_type.value = categoryToType(checkedCategory()) || 'aircon';
    }
  }

  // Service --------------------------------------------------------------
  const checkedCategory = () => form.querySelector('input[name="category"]:checked')?.value || '';
  const categoryToType = (c) => (['aircon', 'refrigerator', 'waterpump'].includes(c) ? c : '');

  function applyService({ fromUser = false } = {}) {
    const v = f.service_id.value;
    $('[data-othersvc]').hidden = v !== 'other';
    const sv = v && v !== 'other' ? get('services', v) : null;
    const hint = $('[data-svc-hint]');
    hint.textContent = sv ? `${money(sv.price)} standard price, about ${fmtDuration(sv.duration_mins)}.` : '';
    if (sv && fromUser) {
      const radio = form.querySelector(`input[name="category"][value="${sv.category}"]`);
      if (radio) radio.checked = true;
      if (!durationTouched) setDuration(sv.duration_mins);
    }
    // Pick the customer's unit when exactly one matches the service (an aircon service and one aircon on file).
    const type = sv ? categoryToType(sv.category) : '';
    if (type && customerId && !f.equipment_id.value && !editing) {
      const matches = all('equipment').filter((e) => e.customer_id === customerId && e.type === type);
      if (matches.length === 1) {
        f.equipment_id.value = String(matches[0].id);
        applyEquipment();
      }
    }
    if (!checkedCategory() && sv) {
      form.querySelector(`input[name="category"][value="${sv.category}"]`).checked = true;
    }
  }

  function setDuration(m) {
    const sel = f.duration_mins;
    if (![...sel.options].some((o) => Number(o.value) === m)) {
      sel.innerHTML = durationOptions(m).map(String).join('');
    }
    sel.value = String(m);
  }

  // Time, overlaps and warnings ---------------------------------------------
  function candidate(date) {
    const k = kind();
    const allDay = k === 'rest' || (k === 'block' && f.all_day.checked);
    const cat = k === 'service' ? checkedCategory() || null : null;
    return {
      kind: k,
      category: cat,
      appt_date: date,
      start_time: allDay ? '00:00' : f.start_time.value || '08:00',
      duration_mins: allDay ? 1440 : Number(f.duration_mins.value),
      travel_mins: allDay || !(k === 'service' || k === 'personal') ? 0 : Number(f.travel_mins.value),
      all_day: allDay ? 1 : 0,
      status: k === 'service' ? f.status.value : 'Confirmed',
    };
  }

  function dates() {
    if (editing || !f.repeat || f.repeat.value === 'none') return [f.appt_date.value];
    if (f.repeat.value === 'daily') {
      const until = f.repeat_until.value;
      const out = [];
      for (let d = f.appt_date.value, i = 0; d && until && d <= until && i < 60; i++) {
        out.push(d);
        const dt = new Date(d + 'T00:00');
        dt.setDate(dt.getDate() + 1);
        d = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
      }
      return out.length ? out : [f.appt_date.value];
    }
    return occurrenceDates(f.appt_date.value, f.repeat.value, Math.min(24, Math.max(2, Number(f.repeat_count.value) || 2)));
  }

  function applyRepeat() {
    if (!f.repeat) return;
    const r = f.repeat.value;
    $('[data-repeat-count]').hidden = r === 'none' || r === 'daily';
    $('[data-repeat-until]').hidden = r !== 'daily';
  }

  function update() {
    const k = kind();
    const c = candidate(f.appt_date.value);
    const ends = $('.ends');
    if (!c.all_day && f.start_time.value) {
      const end = toMin(c.start_time) + c.duration_mins;
      const leave = toMin(c.start_time) - c.travel_mins;
      ends.innerHTML = html`${icon('clock')}<span>Expected completion <b>${end > 1440 ? 'after midnight' : fmtTime(end)}</b>${c.travel_mins ? html`. Leave by <b>${fmtTime(Math.max(0, leave))}</b>` : ''}</span>`.toString();
    }

    // Moving an existing booking flips Pending / Confirmed to Rescheduled, which the owner can change back.
    if (editing && k === 'service') {
      const moved = f.appt_date.value !== original.date || f.start_time.value !== original.start;
      const hint = $('[data-status-hint]');
      if (moved && ['Pending', 'Confirmed'].includes(original.status) && f.status.dataset.touched !== '1') {
        f.status.value = 'Rescheduled';
        hint.textContent = 'Set to Rescheduled because the time changed.';
      } else if (!moved && f.status.dataset.touched !== '1') {
        f.status.value = original.status;
        hint.textContent = '';
      }
    }

    // Overlaps (with travel) and work-hour warnings
    const box = $('.clash');
    const groups = [];
    if (f.appt_date.value) {
      for (const d of dates()) {
        const items = conflictsFor(candidate(d), editing?.id ?? null);
        if (items.length) {
          groups.push({
            date: d,
            items: items.map((b) => ({
              label: b.kind === 'service' ? `${b.service_name} for ${apptHeadline(b)}` : apptHeadline(b),
              date: b.appt_date,
              all_day: b.all_day,
              start: b.start_time,
              end: `${String(Math.floor(Math.min(1440, toMin(b.start_time) + b.duration_mins) / 60)).padStart(2, '0')}:${String((toMin(b.start_time) + b.duration_mins) % 60).padStart(2, '0')}`,
              travel: b.travel_mins,
            })),
          });
        }
      }
    }
    const shown = serverClash || groups;
    const warns = f.appt_date.value ? scheduleWarnings(c) : [];
    const policy = settings().overlap_policy;
    if (!shown.length && !warns.length) {
      box.hidden = true;
      box.innerHTML = '';
    } else {
      box.hidden = false;
      box.className = `clash ${shown.length ? 'is-conflict' : 'is-warn'}`;
      box.innerHTML = html`
        ${shown.length ? html`<p class="clash-title">${icon('alert')}${shown.length > 1 || dates().length > 1 ? `Overlaps on ${plural(shown.length, 'date')}` : 'This overlaps another entry'}, counting travel time</p>
          ${conflictList(shown)}
          ${policy === 'never'
            ? html`<p class="small">Your settings don't allow overlaps. Pick another time.</p>`
            : html`<label class="check"><input type="checkbox" data-override ${override ? raw('checked') : ''}><span>Book anyway and allow the overlap</span></label>`}` : ''}
        ${warns.map((w) => html`<p class="clash-warn">${icon('clock')}${w}</p>`)}`.toString();
      box.querySelector('[data-override]')?.addEventListener('change', (e) => {
        override = e.target.checked;
        saveBtn.disabled = !!shown.length && !override;
      });
    }
    saveBtn.disabled = !!shown.length && (!override || policy === 'never');
  }

  // Save ------------------------------------------------------------------
  async function save() {
    clearErrors(form);
    const v = formValues(form);
    const k = kind();
    const c = candidate(v.appt_date);
    const payload = {
      kind: k,
      appt_date: v.appt_date,
      start_time: c.start_time,
      duration_mins: c.duration_mins,
      travel_mins: c.travel_mins,
      all_day: !!c.all_day,
      notes: v.notes || '',
      override,
    };
    if (!v.appt_date) {
      showError(form, { message: 'Choose a date.', body: { field: 'appt_date' } });
      return;
    }
    if (!c.all_day && !v.start_time) {
      showError(form, { message: 'Choose a start time.', body: { field: 'start_time' } });
      return;
    }

    if (k === 'service') {
      const name = (v.customer || '').trim();
      if (!name) {
        showError(form, { message: 'Choose a customer or type a new customer\'s name.', body: { field: 'customer' } });
        return;
      }
      if (!(v.contact_phone || '').trim()) {
        showError(form, { message: 'Add the customer\'s cellphone number so you can reach them.', body: { field: 'contact_phone' } });
        return;
      }
      if (customerId) payload.customer_id = customerId;
      else payload.new_customer = { name, phone: v.contact_phone || '', address: v.address || '', landmark: v.landmark || '', email: v.nc_email || '' };
      payload.contact_phone = v.contact_phone.trim();
      payload.address = v.address || '';
      payload.landmark = v.landmark || '';
      const eqv = f.equipment_id.value;
      if (eqv === 'new') {
        payload.new_equipment = { type: f.equipment_type.value || 'other', brand: v.eq_brand || '', model: v.eq_model || '', serial_no: v.eq_serial || '' };
      } else if (eqv) {
        payload.equipment_id = Number(eqv);
      } else {
        payload.equipment_type = f.equipment_type.value || '';
        payload.brand_model = `${v.eq_brand || ''} ${v.eq_model || ''}`.trim();
      }
      if (v.service_id === 'other') {
        if (!(v.service_name || '').trim()) {
          showError(form, { message: 'Type the service name.', body: { field: 'service_name' } });
          return;
        }
        payload.service_name = v.service_name.trim();
        payload.service_id = null;
      } else if (v.service_id) {
        payload.service_id = Number(v.service_id);
        payload.service_name = '';
      } else {
        showError(form, { message: 'Choose the service requested.', body: { field: 'service_id' } });
        return;
      }
      payload.category = checkedCategory() || null;
      payload.status = v.status;
      payload.description = v.description || '';
      if (!editing) {
        payload.create_job = !!v.create_job;
        if (opts.request_id) payload.request_id = opts.request_id;
      }
    } else {
      payload.title = (v.title || '').trim();
      if (k === 'personal') payload.address = v.place || '';
      payload.status = editing?.status === 'Cancelled' ? 'Cancelled' : 'Confirmed';
    }
    if (!editing && f.repeat) {
      payload.repeat = v.repeat;
      payload.repeat_count = Number(v.repeat_count) || 0;
      payload.repeat_until = v.repeat_until || '';
    }

    await busy(saveBtn, async () => {
      try {
        const out = editing
          ? await api('appointments', { method: 'PUT', query: { id: editing.id }, body: payload })
          : await api('appointments', { method: 'POST', body: payload });
        close();
        const n = out.ids?.length || 1;
        const saved = get('appointments', out.id);
        toast(editing ? 'Changes saved.' : n > 1 ? `${n} entries added to your calendar.` : `${saved?.code ?? 'Entry'} added to your calendar.`, {
          action: saved ? { label: 'View', fn: () => import('./appointment-panel.js').then((m) => m.openAppointmentPanel(saved.id)) } : undefined,
        });
      } catch (err) {
        if (err.status === 409 && err.body?.conflicts) {
          serverClash = err.body.conflicts;
          override = false;
          update();
          $('.clash').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
          return;
        }
        showError(form, err, { customer: 'customer', service_id: 'service_id' });
      }
    });
  }

  // Events ----------------------------------------------------------------
  form.addEventListener('change', (e) => {
    const n = e.target.name;
    if (n === 'kind') applyKind();
    if (n === 'customer') applyCustomer();
    if (n === 'equipment_id') applyEquipment();
    if (n === 'service_id') applyService({ fromUser: true });
    if (n === 'duration_mins') durationTouched = true;
    if (n === 'status') f.status.dataset.touched = '1';
    if (n === 'repeat') applyRepeat();
    if (n === 'all_day') applyKind();
    if (n === 'category' && f.equipment_id.value === 'new' && !f.equipment_type.value) applyEquipment();
    if (['appt_date', 'start_time', 'duration_mins', 'travel_mins', 'category', 'status', 'repeat', 'repeat_count', 'repeat_until', 'all_day'].includes(n)) {
      serverClash = null;
      update();
    }
  });
  form.addEventListener('input', (e) => {
    const n = e.target.name;
    if (n === 'customer') applyCustomer();
    if (n === 'contact_phone') auto.phone = false;
    if (n === 'address') auto.address = false;
    if (n === 'landmark') auto.landmark = false;
    if (['start_time', 'appt_date', 'repeat_count'].includes(n)) {
      serverClash = null;
      update();
    }
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    save();
  });
  form.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && e.target.tagName === 'INPUT' && !['checkbox', 'radio'].includes(e.target.type) && e.target.name !== 'customer') {
      e.preventDefault();
      save();
    }
  });
  saveBtn.addEventListener('click', save);
  const markQuick = () => form.querySelectorAll('[data-qs]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.qs === f.service_id.value)));
  form.addEventListener('click', (e) => {
    const qs = e.target.closest('[data-qs]');
    if (!qs) return;
    f.service_id.value = qs.dataset.qs;
    applyService({ fromUser: true });
    markQuick();
    serverClash = null;
    update();
  });
  f.service_id.addEventListener('change', markQuick);

  // Initial state
  applyCustomer({ fill: false });
  equipmentOptions();
  if (a.equipment_id) {
    f.equipment_id.value = String(a.equipment_id);
    applyEquipment();
  }
  applyService();
  applyKind();
  if (!editing && opts.focus !== false) {
    (a.kind === 'service' ? (customerId ? f.service_id : f.customer) : f.title)?.focus({ preventScroll: true });
  }
}
