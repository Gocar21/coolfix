// The interactive calendar: month, week, day and agenda views with drag-to-reschedule.
import { all, get, settings, grouped } from './api.js';
import {
  html, raw, icon, setHTML, todayISO, addDays, addMonths, monthStart, monthEnd, startOfWeek, daysBetween, parseISO,
  toMin, fromMin, nowMin, fmtTime, fmtTimeCompact, fmtDate, fmtDuration, relDay, relWord, debounce, isNarrow, plural,
} from './util.js';
import {
  CATS, CAT_KEYS, KINDS, STATUSES, STATUS_META, DRAGGABLE, statusBadge, apptHeadline, apptSubline, apptEnd, interval,
  apptMatches, isWorkDay, suggestStart, customer,
} from './model.js';
import { openAppointmentForm } from './appointment-form.js';
import { openAppointmentPanel } from './appointment-panel.js';
import { moveAppointment } from './actions.js';
import { popover, emptyState } from './ui.js';

const VIEWS = { month: 'Month', week: 'Week', day: 'Day', agenda: 'Agenda' };
const STATES = new Map();
const HOUR_H = 56;

export function calState(key) {
  if (!STATES.has(key)) {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem('coolfix:cal:' + key) || '{}'); } catch { saved = {}; }
    STATES.set(key, {
      view: VIEWS[saved.view] ? saved.view : 'month',
      date: todayISO(),
      selected: todayISO(),
      search: '',
      cats: new Set(saved.cats || CAT_KEYS),
      statuses: new Set(saved.statuses || STATUSES),
      showOther: saved.showOther ?? true,
      scroll: {},
    });
  }
  return STATES.get(key);
}

function persist(key, st) {
  localStorage.setItem('coolfix:cal:' + key, JSON.stringify({ view: st.view, cats: [...st.cats], statuses: [...st.statuses], showOther: st.showOther }));
}

/** Jumps a calendar to a date (used by search results elsewhere). */
export function focusDate(key, iso, view) {
  const st = calState(key);
  st.date = iso;
  st.selected = iso;
  if (view) st.view = view;
}

const filterCount = (st) => (CAT_KEYS.length - st.cats.size) + (STATUSES.length - st.statuses.size) + (st.showOther ? 0 : 1);

function visible(a, st) {
  if (a.kind === 'service') {
    if (!st.cats.has(a.category)) return false;
    if (!st.statuses.has(a.status)) return false;
  } else if (!st.showOther) return false;
  return apptMatches(a, st.search);
}

function sortEntries(list) {
  return list.sort((x, y) => (y.all_day - x.all_day) || x.start_time.localeCompare(y.start_time) || x.id - y.id);
}

function entriesOn(iso, st) {
  return sortEntries((grouped.byDate.get(iso) || []).filter((a) => visible(a, st)));
}

function tooltip(a) {
  const when = a.all_day ? 'All day' : `${fmtTime(a.start_time)} to ${fmtTime(apptEnd(a))}`;
  if (a.kind !== 'service') return `${when}\n${apptHeadline(a)}\n${KINDS[a.kind].label}`;
  return `${when}\n${apptHeadline(a)}\n${a.service_name}\nStatus: ${a.status}${a.address ? `\n${a.address}` : ''}${a.landmark ? `\nLandmark: ${a.landmark}` : ''}`;
}

const canDrag = (a) => a.kind !== 'service' || DRAGGABLE.has(a.status);
const stKey = (s) => STATUS_META[s]?.key ?? '';

function chip(a) {
  const service = a.kind === 'service';
  return html`<button type="button" class="ev ev-chip" data-appt="${a.id}" data-cat="${a.category || ''}" data-kind="${a.kind}" data-st="${service ? stKey(a.status) : ''}"
    ${canDrag(a) ? raw('data-drag') : ''} title="${tooltip(a)}" aria-label="${tooltip(a).replace(/\n/g, ', ')}">
    <span class="ev-l1"><span class="ev-t1">${a.all_day ? '' : fmtTimeCompact(a.start_time)}</span><span class="ev-name">${apptHeadline(a)}</span>${service ? icon(STATUS_META[a.status].icon, 'ev-st') : icon(KINDS[a.kind].icon, 'ev-st')}</span>
    <span class="ev-l2"><span class="ev-time">${a.all_day ? 'All day' : fmtTimeCompact(a.start_time)}</span> ${apptSubline(a)}</span>
  </button>`;
}

function dot(a) {
  return html`<span class="m-dot" data-cat="${a.category || ''}" data-kind="${a.kind}" data-st="${a.kind === 'service' ? stKey(a.status) : ''}"></span>`;
}

function agendaRow(a, { showDate = false } = {}) {
  const c = a.kind === 'service' ? customer(a.customer_id) : null;
  return html`<button type="button" class="ag-row" data-appt="${a.id}" data-cat="${a.category || ''}" data-kind="${a.kind}" data-st="${a.kind === 'service' ? stKey(a.status) : ''}">
    <span class="ag-time">${showDate ? html`<small>${relDay(a.appt_date)}</small>` : ''}${a.all_day ? 'All day' : html`${fmtTime(a.start_time)}<small>to ${fmtTime(apptEnd(a))}</small>`}</span>
    <span class="ag-bar" aria-hidden="true"></span>
    <span class="ag-main">
      <b>${apptHeadline(a)}</b>
      <span>${apptSubline(a)}${a.kind === 'service' && a.brand_model ? html`<span class="muted">, ${a.brand_model}</span>` : ''}</span>
      ${a.address ? html`<span class="ag-addr">${icon('pin')}<span>${a.address}</span></span>` : ''}
      ${a.landmark ? html`<span class="ag-addr ag-land">${icon('flag')}<span>${a.landmark}</span></span>` : ''}
    </span>
    <span class="ag-side">${a.kind === 'service' ? statusBadge(a.status) : html`<span class="kind-tag">${icon(KINDS[a.kind].icon)}${KINDS[a.kind].short}</span>`}
      ${c && (a.contact_phone || c.phone) ? html`<span class="ag-phone">${icon('phone')}${a.contact_phone || c.phone}</span>` : ''}</span>
  </button>`;
}

function filterControls(st) {
  return html`<fieldset class="fgroup"><legend>Service category</legend>
      ${CAT_KEYS.map((c) => html`<label class="fcheck"><input type="checkbox" data-fcat="${c}" ${st.cats.has(c) ? raw('checked') : ''}><span class="cat-dot" data-cat="${c}"></span>${CATS[c].label}</label>`)}
      <label class="fcheck"><input type="checkbox" data-fother ${st.showOther ? raw('checked') : ''}><span class="cat-dot" data-cat="other"></span>Personal, blocked and rest time</label>
    </fieldset>
    <fieldset class="fgroup"><legend>Status</legend>
      ${STATUSES.map((s) => html`<label class="fcheck"><input type="checkbox" data-fstatus="${s}" ${st.statuses.has(s) ? raw('checked') : ''}>${icon(STATUS_META[s].icon)}${s}</label>`)}
    </fieldset>
    <button type="button" class="btn btn-sm btn-ghost" data-cal="reset" ${filterCount(st) ? '' : raw('disabled')}>Show everything</button>`;
}

function miniMonth(st) {
  const ws = settings().week_start || 0;
  const ms = monthStart(st.date);
  const gs = startOfWeek(ms, ws);
  const t = todayISO();
  const days = [];
  for (let i = 0; i < 42; i++) days.push(addDays(gs, i));
  return html`<div class="mini">
    <div class="mini-head"><b>${fmtDate(st.date, 'month')}</b>
      <span><button type="button" class="icon-btn icon-btn-sm" data-mini="-1" aria-label="Previous month">${icon('left')}</button><button type="button" class="icon-btn icon-btn-sm" data-mini="1" aria-label="Next month">${icon('right')}</button></span></div>
    <div class="mini-grid">
      ${days.slice(0, 7).map((d) => html`<span class="mini-dow">${fmtDate(d, 'weekday').slice(0, 2)}</span>`)}
      ${days.map((d) => {
        const busy = (grouped.byDate.get(d) || []).some((a) => a.kind === 'service' && a.status !== 'Cancelled');
        return html`<button type="button" class="mini-day ${d.slice(0, 7) !== ms.slice(0, 7) ? 'is-out' : ''} ${d === t ? 'is-today' : ''} ${d === st.date ? 'is-sel' : ''} ${busy ? 'has-ev' : ''}" data-jump="${d}" aria-label="${fmtDate(d, 'full')}">${parseISO(d).getDate()}</button>`;
      })}
    </div>
  </div>`;
}

function titleFor(st) {
  const ws = settings().week_start || 0;
  if (st.view === 'month') return fmtDate(st.date, 'month');
  if (st.view === 'day') return isNarrow() ? `${fmtDate(st.date, 'dayshort')}, ${st.date.slice(0, 4)}` : fmtDate(st.date, 'long');
  if (st.view === 'week') {
    const a = startOfWeek(st.date, ws);
    const b = addDays(a, 6);
    const sameMonth = a.slice(0, 7) === b.slice(0, 7);
    return sameMonth ? `${fmtDate(a, 'short')} to ${parseISO(b).getDate()}, ${b.slice(0, 4)}` : `${fmtDate(a, 'short')} to ${fmtDate(b)}`;
  }
  const b = addDays(st.date, 29);
  return `${fmtDate(st.date, 'short')} to ${fmtDate(b)}`;
}

/**
 * Mounts a calendar in host. options.rail adds the mini month and filter column (Calendar page).
 * Returns a cleanup function.
 */
export function mountCalendar(host, { key = 'main', rail = false } = {}) {
  const st = calState(key);
  if (isNarrow() && st.view === 'week' && !st.narrowChecked) {
    st.view = 'day';
  }
  st.narrowChecked = true;

  setHTML(host, html`<div class="cal ${rail ? 'has-rail' : ''}">
    ${rail ? html`<aside class="cal-rail" aria-label="Calendar filters">
      <button type="button" class="btn btn-primary btn-block" data-cal="add">${icon('plus')}New appointment</button>
      <div data-mini-host></div>
      <div class="rail-filters" data-rail-filters></div>
    </aside>` : ''}
    <section class="cal-main" aria-label="Calendar">
      <div class="cal-toolbar">
        <div class="cal-nav">
          <div class="btn-pair">
            <button type="button" class="icon-btn" data-cal="prev" aria-label="Previous">${icon('left')}</button>
            <button type="button" class="icon-btn" data-cal="next" aria-label="Next">${icon('right')}</button>
          </div>
          <button type="button" class="btn btn-sm" data-cal="today">Today</button>
          <h2 class="cal-title" aria-live="polite"></h2>
        </div>
        <div class="cal-tools">
          <div class="cal-search">
            ${icon('search')}
            <input type="search" placeholder="Search appointments" aria-label="Search appointments" autocomplete="off" value="${st.search}">
            <div class="pop search-pop" hidden role="listbox" aria-label="Matching appointments"></div>
          </div>
          <div class="pop-wrap cal-filter-wrap">
            <button type="button" class="btn btn-sm" data-filter-btn aria-expanded="false" aria-haspopup="true">${icon('filter')}<span>Filters</span><span class="count" data-fcount></span></button>
            <div class="pop filter-pop" hidden></div>
          </div>
          <div class="seg" role="group" aria-label="Calendar view">
            ${Object.entries(VIEWS).map(([v, l]) => html`<button type="button" data-view="${v}" aria-pressed="${st.view === v}">${l}</button>`)}
          </div>
        </div>
      </div>
      <div class="cal-legend" role="group" aria-label="Show or hide categories"></div>
      <div class="cal-body"></div>
    </section>
  </div>`);

  const root = host.querySelector('.cal');
  const body = root.querySelector('.cal-body');
  const titleEl = root.querySelector('.cal-title');
  const searchInput = root.querySelector('.cal-search input');
  const searchPop = root.querySelector('.search-pop');
  const filterBtn = root.querySelector('[data-filter-btn]');
  const filterPop = root.querySelector('.filter-pop');
  const legend = root.querySelector('.cal-legend');
  let suppressClick = false;

  const filterPopCtl = popover(filterBtn, filterPop, { onOpen: () => setHTML(filterPop, filterControls(st)) });

  function renderLegend() {
    setHTML(legend, html`${CAT_KEYS.map((c) => html`<button type="button" class="leg" data-leg="${c}" data-cat="${c}" aria-pressed="${st.cats.has(c)}">${icon(CATS[c].icon)}${CATS[c].label}</button>`)}
      <button type="button" class="leg" data-leg="other" data-cat="other" aria-pressed="${st.showOther}">${icon('user')}Personal and blocked</button>`);
    const n = filterCount(st);
    const fc = root.querySelector('[data-fcount]');
    fc.textContent = n ? String(n) : '';
    fc.hidden = !n;
    if (rail) {
      setHTML(root.querySelector('[data-mini-host]'), miniMonth(st));
      setHTML(root.querySelector('[data-rail-filters]'), filterControls(st));
    }
  }

  function renderAll() {
    root.dataset.view = st.view;
    titleEl.textContent = titleFor(st);
    root.querySelectorAll('.seg [data-view]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.view === st.view)));
    renderLegend();
    renderBody();
  }

  function renderBody() {
    body.dataset.view = st.view;
    if (st.view === 'month') setHTML(body, renderMonth());
    else if (st.view === 'agenda') setHTML(body, renderAgenda());
    else setHTML(body, renderTimeGrid(st.view === 'week' ? weekDays() : [st.date]));
    if (st.view === 'month') requestAnimationFrame(fitMonth);
    if (st.view === 'week' || st.view === 'day') restoreScroll();
  }

  const weekDays = () => {
    const s = startOfWeek(st.date, settings().week_start || 0);
    return Array.from({ length: 7 }, (_, i) => addDays(s, i));
  };

  // Month ----------------------------------------------------------------
  function renderMonth() {
    const s = settings();
    const ws = s.week_start || 0;
    const ms = monthStart(st.date);
    const me = monthEnd(st.date);
    const gs = startOfWeek(ms, ws);
    const weeks = Math.ceil((daysBetween(gs, me) + 1) / 7);
    const t = todayISO();
    const workMins = toMin(s.work_end) - toMin(s.work_start);
    const cells = [];
    for (let i = 0; i < weeks * 7; i++) {
      const iso = addDays(gs, i);
      const list = entriesOn(iso, st);
      const work = isWorkDay(iso);
      const rest = list.find((a) => a.kind === 'rest' && a.status !== 'Cancelled');
      const booked = (grouped.byDate.get(iso) || [])
        .filter((a) => a.status !== 'Cancelled' && a.kind === 'service')
        .reduce((sum, a) => sum + Number(a.duration_mins) + Number(a.travel_mins || 0), 0);
      const ratio = workMins > 0 ? booked / workMins : 0;
      const showLoad = (work || booked > 0) && !rest;
      cells.push(html`<div class="m-cell ${iso.slice(0, 7) !== ms.slice(0, 7) ? 'is-out' : ''} ${iso === t ? 'is-today' : ''} ${!work || rest ? 'is-off' : ''} ${iso === st.selected ? 'is-sel' : ''}" data-date="${iso}">
        <div class="m-head">
          <button type="button" class="m-num" data-goto="${iso}" aria-label="${fmtDate(iso, 'full')}${list.length ? `, ${plural(list.length, 'entry', 'entries')}` : ''}. Open in day view">${parseISO(iso).getDate()}</button>
          ${showLoad ? html`<span class="m-load ${ratio > 1 ? 'is-over' : ratio >= 0.75 ? 'is-full' : ''}" role="img" title="${fmtDuration(booked)} of jobs and travel booked, out of ${fmtDuration(workMins)} work time" aria-label="${Math.round(ratio * 100)}% of the work day booked"><i style="width:${Math.min(100, Math.round(ratio * 100))}%"></i></span>` : ''}
          <button type="button" class="m-add" data-add="${iso}" aria-label="Add an entry on ${fmtDate(iso, 'full')}">${icon('plus')}</button>
        </div>
        <div class="m-events">${list.map(chip)}</div>
        <button type="button" class="m-more" data-goto="${iso}" hidden></button>
        <div class="m-dots" aria-hidden="true">${list.slice(0, 5).map(dot)}</div>
      </div>`);
    }
    const dows = Array.from({ length: 7 }, (_, i) => addDays(gs, i));
    const sel = st.selected && st.selected >= gs && st.selected <= addDays(gs, weeks * 7 - 1) ? st.selected : null;
    return html`<div class="m-grid" style="--weeks:${weeks}" aria-label="${fmtDate(st.date, 'month')}">
        ${dows.map((d) => html`<div class="m-dow" aria-hidden="true"><span class="wide">${fmtDate(d, 'weekday')}</span><span class="narrow">${fmtDate(d, 'weekday').slice(0, 1)}</span></div>`)}
        ${cells}
      </div>
      ${sel ? html`<div class="m-daylist" aria-live="polite">
        <div class="m-daylist-head"><b>${relWord(sel) || fmtDate(sel, 'weekdaylong')}</b><span>${fmtDate(sel, relWord(sel) ? 'full' : 'medium')}</span>
          <button type="button" class="btn btn-sm btn-primary" data-add="${sel}">${icon('plus')}Add</button></div>
        ${entriesOn(sel, st).length ? entriesOn(sel, st).map((a) => agendaRow(a)) : html`<p class="muted m-daylist-empty">Nothing booked.</p>`}
      </div>` : ''}`;
  }

  function fitMonth() {
    if (st.view !== 'month' || isNarrow()) return;
    body.querySelectorAll('.m-cell').forEach((cell) => {
      const box = cell.querySelector('.m-events');
      const chips = [...box.children];
      const more = cell.querySelector('.m-more');
      chips.forEach((c) => { c.hidden = false; });
      more.hidden = true;
      if (box.scrollHeight <= box.clientHeight + 1) return;
      more.hidden = false;
      let n = 0;
      for (let i = chips.length - 1; i >= 0 && box.scrollHeight > box.clientHeight + 1; i--) {
        chips[i].hidden = true;
        n++;
      }
      more.textContent = `${n} more`;
      more.setAttribute('aria-label', `${n} more on ${fmtDate(cell.dataset.date, 'full')}. Open in day view`);
    });
  }

  // Week and day -----------------------------------------------------------
  function layoutLanes(items) {
    const evs = items.map((a) => {
      const [s, e] = interval(a);
      return { a, s, e };
    }).sort((x, y) => x.s - y.s || y.e - x.e);
    const out = [];
    let cluster = [];
    let ends = [];
    let clusterEnd = -1;
    const flush = () => {
      cluster.forEach((c) => { c.n = ends.length; });
      out.push(...cluster);
      cluster = [];
      ends = [];
    };
    for (const ev of evs) {
      if (cluster.length && ev.s >= clusterEnd) {
        flush();
        clusterEnd = -1;
      }
      let lane = ends.findIndex((end) => end <= ev.s);
      if (lane === -1) {
        lane = ends.length;
        ends.push(ev.e);
      } else ends[lane] = ev.e;
      ev.lane = lane;
      cluster.push(ev);
      clusterEnd = Math.max(clusterEnd, ev.e);
    }
    if (cluster.length) flush();
    return out;
  }

  let grid = { h0: 6, h1: 21 };

  function renderTimeGrid(days) {
    const s = settings();
    let h0 = Number(s.cal_start_hour ?? 6);
    let h1 = Number(s.cal_end_hour ?? 21);
    const timed = days.flatMap((d) => entriesOn(d, st).filter((a) => !a.all_day));
    for (const a of timed) {
      const [from, to] = interval(a);
      h0 = Math.min(h0, Math.floor(Math.max(0, from) / 60));
      h1 = Math.max(h1, Math.ceil(to / 60));
    }
    h0 = Math.max(0, h0);
    h1 = Math.min(24, Math.max(h1, h0 + 1));
    grid = { h0, h1 };
    const k = HOUR_H / 60;
    const ws = toMin(s.work_start);
    const we = toMin(s.work_end);
    const t = todayISO();
    const isDay = days.length === 1;
    const hours = Array.from({ length: h1 - h0 }, (_, i) => h0 + i);

    const cols = days.map((d) => {
      const list = entriesOn(d, st);
      const allDay = list.filter((a) => a.all_day);
      const work = isWorkDay(d) && !allDay.some((a) => a.kind === 'rest');
      const items = layoutLanes(list.filter((a) => !a.all_day)).map(({ a, s: from, e: to, lane, n }) => {
        const top = (from - h0 * 60) * k;
        const travelH = (Number(a.travel_mins) || 0) * k;
        const height = Math.max((to - from) * k, 22);
        const evH = Math.max(height - travelH, 20);
        const service = a.kind === 'service';
        const c = service ? customer(a.customer_id) : null;
        return html`<div class="tg-item" style="top:${top}px;height:${height}px;left:calc(${lane} * 100% / ${n});width:calc(100% / ${n})">
          ${travelH ? html`<div class="ev-travel" data-appt="${a.id}" data-cat="${a.category || ''}" data-kind="${a.kind}" style="height:${travelH}px" title="${fmtDuration(a.travel_mins)} travel before ${apptHeadline(a)}">${travelH >= 18 ? html`${icon('car')}<span>${fmtDuration(a.travel_mins)}</span>` : ''}</div>` : ''}
          <button type="button" class="ev ev-block ${evH < 44 ? 'is-short' : ''}" data-appt="${a.id}" data-cat="${a.category || ''}" data-kind="${a.kind}" data-st="${service ? stKey(a.status) : ''}"
            ${canDrag(a) ? raw('data-drag') : ''} style="height:${evH}px" title="${tooltip(a)}" aria-label="${tooltip(a).replace(/\n/g, ', ')}">
            <span class="ev-time">${isDay ? `${fmtTime(a.start_time)} to ${fmtTime(apptEnd(a))}` : `${fmtTimeCompact(a.start_time)}–${fmtTimeCompact(apptEnd(a))}`}</span>
            <span class="ev-name">${service ? icon(STATUS_META[a.status].icon, 'ev-st') : icon(KINDS[a.kind].icon, 'ev-st')}<span class="ev-nm">${apptHeadline(a)}</span></span>
            <span class="ev-svc">${apptSubline(a)}</span>
            ${isDay && service ? html`<span class="ev-meta">
              ${statusBadge(a.status)}
              ${a.brand_model ? html`<span>${icon('unit')}${a.brand_model}</span>` : ''}
              ${a.address ? html`<span>${icon('pin')}${a.address}</span>` : ''}
              ${a.landmark ? html`<span>${icon('flag')}${a.landmark}</span>` : ''}
              ${a.contact_phone || c?.phone ? html`<span>${icon('phone')}${a.contact_phone || c?.phone}</span>` : ''}
            </span>` : ''}
          </button>
        </div>`;
      });
      const offTop = Math.max(0, (ws - h0 * 60) * k);
      const offBottom = Math.max(0, (h1 * 60 - we) * k);
      return {
        d,
        allDay,
        html: html`<div class="tg-col ${d === t ? 'is-today' : ''} ${work ? '' : 'is-off'}" data-col="${d}" role="group" aria-label="${fmtDate(d, 'full')}">
          ${work ? html`<div class="tg-shade" style="top:0;height:${offTop}px"></div><div class="tg-shade" style="bottom:0;height:${offBottom}px"></div>` : ''}
          ${items}
          ${d === t ? html`<div class="tg-now" style="top:${(nowMin() - h0 * 60) * k}px" aria-hidden="true"></div>` : ''}
        </div>`,
      };
    });

    return html`<div class="tg ${isDay ? 'is-day' : ''}" style="--cols:${days.length};--hh:${HOUR_H}px;--rows:${h1 - h0}">
      <div class="tg-head">
        <div class="tg-corner"></div>
        ${days.map((d) => html`<button type="button" class="tg-dayhead ${d === t ? 'is-today' : ''}" data-goto="${d}" ${isDay ? raw('disabled') : ''}>
          <span>${fmtDate(d, 'weekday')}</span><b>${parseISO(d).getDate()}</b></button>`)}
        <div class="tg-corner tg-adlabel">All day</div>
        ${cols.map((c) => html`<div class="tg-adcell" data-date="${c.d}">${c.allDay.map(chip)}</div>`)}
      </div>
      <div class="tg-grid">
        <div class="tg-gutter" aria-hidden="true">${hours.map((h) => html`<span style="top:${(h - h0) * HOUR_H}px">${h === 0 ? '' : fmtTime(h * 60, true)}</span>`)}</div>
        ${cols.map((c) => c.html)}
      </div>
    </div>`;
  }

  function restoreScroll() {
    const tg = body.querySelector('.tg');
    if (!tg) return;
    const k = HOUR_H / 60;
    const saved = st.scroll[st.view];
    if (saved != null) tg.scrollTop = saved;
    else {
      const s = settings();
      const t = todayISO();
      const showingToday = st.view === 'day' ? st.date === t : weekDays().includes(t);
      const target = showingToday ? Math.max(toMin(s.work_start) - 60, nowMin() - 180) : toMin(s.work_start) - 30;
      tg.scrollTop = Math.max(0, (target - grid.h0 * 60) * k);
    }
    tg.addEventListener('scroll', debounce(() => { st.scroll[st.view] = tg.scrollTop; }, 120), { passive: true });
  }

  function yToMin(col, clientY, snap) {
    const r = col.getBoundingClientRect();
    const m = grid.h0 * 60 + ((clientY - r.top) / HOUR_H) * 60;
    return Math.round(m / snap) * snap;
  }

  function updateNow() {
    const line = body.querySelector('.tg-now');
    if (line) line.style.top = `${(nowMin() - grid.h0 * 60) * (HOUR_H / 60)}px`;
  }

  // Agenda -------------------------------------------------------------------
  function renderAgenda() {
    const from = st.date;
    const to = addDays(st.date, 29);
    const days = [];
    for (let d = from; d <= to; d = addDays(d, 1)) {
      const list = entriesOn(d, st);
      if (list.length) days.push([d, list]);
    }
    if (!days.length) {
      return emptyState({ iconName: 'list', title: `Nothing booked from ${fmtDate(from, 'short')} to ${fmtDate(to, 'short')}`, body: st.search || filterCount(st) ? 'Your search or filters may be hiding entries.' : 'Book a job or block some time.', action: 'New appointment' });
    }
    return html`<div class="ag">${days.map(([d, list]) => html`<section class="ag-day ${d === todayISO() ? 'is-today' : ''}">
      <h3 class="ag-date">${relWord(d) ? html`<span class="ag-rel">${relWord(d)}</span>` : ''}<span class="${relWord(d) ? '' : 'ag-rel'}">${fmtDate(d, 'full')}</span><span class="muted">${plural(list.length, 'entry', 'entries')}</span></h3>
      <div class="ag-list">${list.map((a) => agendaRow(a))}</div>
    </section>`)}</div>`;
  }

  // Search ------------------------------------------------------------------
  function renderSearch() {
    const q = st.search.trim();
    if (!q) {
      searchPop.hidden = true;
      return;
    }
    const hits = all('appointments').filter((a) => apptMatches(a, q));
    const t = todayISO();
    hits.sort((x, y) => {
      const ux = x.appt_date >= t ? 0 : 1;
      const uy = y.appt_date >= t ? 0 : 1;
      if (ux !== uy) return ux - uy;
      return ux === 0 ? x.appt_date.localeCompare(y.appt_date) : y.appt_date.localeCompare(x.appt_date);
    });
    setHTML(searchPop, hits.length
      ? html`<p class="pop-note">${plural(hits.length, 'match', 'matches')}${hits.length > 8 ? ', showing 8' : ''}</p>${hits.slice(0, 8).map((a) => html`<button type="button" class="hit" role="option" data-hit="${a.id}" data-cat="${a.category || ''}" data-kind="${a.kind}">
          <span class="cat-dot" data-cat="${a.category || 'other'}"></span>
          <span><b>${apptHeadline(a)}</b><small>${apptSubline(a)}, ${fmtDate(a.appt_date, 'dayshort')}${a.all_day ? '' : ` ${fmtTime(a.start_time)}`}</small></span>
          ${a.kind === 'service' ? statusBadge(a.status) : ''}
        </button>`)}`
      : html`<p class="pop-note">No appointments match “${q}”.</p>`);
    searchPop.hidden = false;
  }

  // Navigation and events ---------------------------------------------------
  function go(delta) {
    if (st.view === 'month') st.date = addMonths(monthStart(st.date), delta);
    else if (st.view === 'week') st.date = addDays(st.date, 7 * delta);
    else if (st.view === 'day') st.date = addDays(st.date, delta);
    else st.date = addDays(st.date, 30 * delta);
    if (st.view === 'month') st.selected = st.selected?.slice(0, 7) === st.date.slice(0, 7) ? st.selected : (todayISO().slice(0, 7) === st.date.slice(0, 7) ? todayISO() : st.date);
    else st.selected = st.date;
    renderAll();
  }

  function setView(v) {
    st.view = v;
    persist(key, st);
    renderAll();
  }

  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-cal]');
    if (b) {
      const act = b.dataset.cal;
      if (act === 'prev') go(-1);
      if (act === 'next') go(1);
      if (act === 'today') {
        st.date = todayISO();
        st.selected = st.date;
        st.scroll = {};
        renderAll();
      }
      if (act === 'add') openAppointmentForm({ date: st.view === 'month' ? (st.selected || todayISO()) : st.date });
      if (act === 'reset') {
        st.cats = new Set(CAT_KEYS);
        st.statuses = new Set(STATUSES);
        st.showOther = true;
        persist(key, st);
        renderAll();
        if (!filterPop.hidden) setHTML(filterPop, filterControls(st));
      }
      return;
    }
    const v = e.target.closest('[data-view]');
    if (v && v.closest('.seg')) {
      setView(v.dataset.view);
      return;
    }
    const leg = e.target.closest('[data-leg]');
    if (leg) {
      const c = leg.dataset.leg;
      if (c === 'other') st.showOther = !st.showOther;
      else if (st.cats.has(c)) st.cats.delete(c);
      else st.cats.add(c);
      persist(key, st);
      renderLegend();
      renderBody();
      return;
    }
    const mini = e.target.closest('[data-mini]');
    if (mini) {
      st.date = addMonths(monthStart(st.date), Number(mini.dataset.mini));
      renderAll();
      return;
    }
    const jump = e.target.closest('[data-jump]');
    if (jump) {
      st.date = jump.dataset.jump;
      st.selected = st.date;
      renderAll();
      return;
    }
    const hit = e.target.closest('[data-hit]');
    if (hit) {
      const a = get('appointments', hit.dataset.hit);
      searchPop.hidden = true;
      if (a) {
        st.date = a.appt_date;
        st.selected = a.appt_date;
        renderAll();
        openAppointmentPanel(a.id);
      }
    }
  });

  root.addEventListener('change', (e) => {
    const t = e.target;
    if (t.dataset.fcat) {
      if (t.checked) st.cats.add(t.dataset.fcat); else st.cats.delete(t.dataset.fcat);
    } else if (t.dataset.fstatus) {
      if (t.checked) st.statuses.add(t.dataset.fstatus); else st.statuses.delete(t.dataset.fstatus);
    } else if ('fother' in t.dataset) {
      st.showOther = t.checked;
    } else return;
    persist(key, st);
    renderLegend();
    renderBody();
    const reset = filterPop.querySelector('[data-cal="reset"]');
    if (reset) reset.disabled = !filterCount(st);
  });

  const onSearch = debounce(() => {
    st.search = searchInput.value;
    renderBody();
    renderSearch();
  }, 150);
  searchInput.addEventListener('input', onSearch);
  searchInput.addEventListener('focus', () => { if (st.search) renderSearch(); });
  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (searchPop.hidden && searchInput.value) {
        searchInput.value = '';
        onSearch();
      }
      searchPop.hidden = true;
      e.stopPropagation();
    } else if (e.key === 'ArrowDown') {
      searchPop.querySelector('[data-hit]')?.focus();
      e.preventDefault();
    }
  });
  searchPop.addEventListener('keydown', (e) => {
    const items = [...searchPop.querySelectorAll('[data-hit]')];
    const i = items.indexOf(document.activeElement);
    if (e.key === 'ArrowDown') { items[Math.min(items.length - 1, i + 1)]?.focus(); e.preventDefault(); }
    if (e.key === 'ArrowUp') { (i <= 0 ? searchInput : items[i - 1]).focus(); e.preventDefault(); }
    if (e.key === 'Escape') { searchPop.hidden = true; searchInput.focus(); e.stopPropagation(); }
  });
  const closeSearch = (e) => {
    if (!root.querySelector('.cal-search').contains(e.target)) searchPop.hidden = true;
  };
  document.addEventListener('pointerdown', closeSearch, true);

  body.addEventListener('click', (e) => {
    if (suppressClick) {
      suppressClick = false;
      return;
    }
    const ev = e.target.closest('[data-appt]');
    if (ev) {
      openAppointmentPanel(Number(ev.dataset.appt));
      return;
    }
    const goto = e.target.closest('[data-goto]');
    if (goto) {
      st.date = goto.dataset.goto;
      st.selected = st.date;
      setView('day');
      return;
    }
    const add = e.target.closest('[data-add]');
    if (add) {
      openAppointmentForm({ date: add.dataset.add });
      return;
    }
    if (e.target.closest('[data-empty-action]')) {
      openAppointmentForm({ date: st.date });
      return;
    }
    const cell = e.target.closest('.m-cell');
    if (cell) {
      if (isNarrow()) {
        st.selected = cell.dataset.date;
        renderBody();
      } else {
        st.selected = cell.dataset.date;
        openAppointmentForm({ date: cell.dataset.date });
      }
      return;
    }
    const adcell = e.target.closest('.tg-adcell');
    if (adcell) {
      openAppointmentForm({ date: adcell.dataset.date, kind: 'block', allDay: true });
      return;
    }
    const col = e.target.closest('.tg-col');
    if (col) {
      const m = Math.max(0, Math.min(1410, yToMin(col, e.clientY - 10, 30)));
      openAppointmentForm({ date: col.dataset.col, start: fromMin(m) });
    }
  });

  // Drag to reschedule (mouse right away, touch after a short press) --------
  let drag = null;
  const preventTouch = (e) => { if (drag?.started) e.preventDefault(); };
  document.addEventListener('touchmove', preventTouch, { passive: false });

  function targetAt(x, y) {
    const el = document.elementFromPoint(x, y);
    if (!el || !body.contains(el)) return null;
    const col = el.closest('.tg-col');
    if (col && !drag.a.all_day) {
      const r = col.getBoundingClientRect();
      let m = grid.h0 * 60 + ((y - drag.offY - r.top) / HOUR_H) * 60;
      m = Math.round(m / 15) * 15;
      m = Math.max(0, Math.min(1440 - drag.a.duration_mins, m));
      return { el: col, date: col.dataset.col, start: fromMin(m) };
    }
    const cell = el.closest('[data-date]');
    if (cell) return { el: cell, date: cell.dataset.date, start: drag.a.start_time };
    return null;
  }

  function beginDrag() {
    drag.started = true;
    const r = drag.el.getBoundingClientRect();
    const ghost = drag.el.cloneNode(true);
    ghost.classList.add('drag-ghost');
    ghost.removeAttribute('data-appt');
    ghost.style.width = `${Math.min(r.width, 260)}px`;
    ghost.style.height = `${Math.min(r.height, 120)}px`;
    const label = document.createElement('span');
    label.className = 'drag-when';
    ghost.appendChild(label);
    document.body.appendChild(ghost);
    drag.ghost = ghost;
    drag.label = label;
    drag.el.classList.add('is-dragging');
    document.documentElement.classList.add('is-dragging');
    if (navigator.vibrate && drag.touch) navigator.vibrate(15);
  }

  function moveGhost(x, y) {
    drag.ghost.style.transform = `translate(${x - drag.offX}px, ${y - drag.offY}px)`;
    const t = targetAt(x, y);
    if (drag.over && drag.over !== t?.el) drag.over.classList.remove('is-drop');
    drag.over = t?.el || null;
    drag.over?.classList.add('is-drop');
    drag.target = t;
    drag.label.textContent = t ? `${fmtDate(t.date, 'dayshort')}${drag.a.all_day ? '' : `, ${fmtTime(t.start)}`}` : 'Drop on a day or time';
  }

  function endDrag() {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onCancel);
    window.removeEventListener('keydown', onKey, true);
    clearTimeout(drag?.timer);
    drag?.ghost?.remove();
    drag?.el.classList.remove('is-dragging');
    drag?.over?.classList.remove('is-drop');
    document.documentElement.classList.remove('is-dragging');
  }

  function onMove(e) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const dist = Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0);
    if (!drag.started) {
      if (drag.touch) {
        if (dist > 8) {
          endDrag();
          drag = null;
        }
        return;
      }
      if (dist < 5) return;
      beginDrag();
    }
    e.preventDefault();
    moveGhost(e.clientX, e.clientY);
  }

  function onUp(e) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    const d = drag;
    endDrag();
    drag = null;
    if (!d.started) return;
    suppressClick = true;
    setTimeout(() => { suppressClick = false; }, 0);
    if (d.target) moveAppointment(d.a, d.target.date, d.target.start);
  }

  function onCancel() {
    endDrag();
    drag = null;
  }

  function onKey(e) {
    if (e.key === 'Escape' && drag) {
      e.stopPropagation();
      e.preventDefault();
      endDrag();
      drag = null;
    }
  }

  body.addEventListener('pointerdown', (e) => {
    const el = e.target.closest('[data-drag]');
    if (!el || e.button !== 0) return;
    const a = get('appointments', el.dataset.appt);
    if (!a) return;
    const r = el.getBoundingClientRect();
    drag = {
      el, a, x0: e.clientX, y0: e.clientY, offX: e.clientX - r.left, offY: e.clientY - r.top,
      started: false, touch: e.pointerType === 'touch', pointerId: e.pointerId, target: null, over: null,
    };
    if (drag.touch) {
      drag.timer = setTimeout(() => {
        if (drag && !drag.started) {
          beginDrag();
          moveGhost(drag.x0, drag.y0);
        }
      }, 380);
    }
    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('keydown', onKey, true);
  });
  body.addEventListener('contextmenu', (e) => { if (drag?.touch) e.preventDefault(); });

  // Keep month cells tidy as the window changes size
  const ro = new ResizeObserver(debounce(() => fitMonth(), 60));
  ro.observe(body);
  const timer = setInterval(updateNow, 30000);

  renderAll();
  if (st.search) renderSearch();
  searchPop.hidden = true;

  return () => {
    ro.disconnect();
    clearInterval(timer);
    document.removeEventListener('touchmove', preventTouch);
    document.removeEventListener('pointerdown', closeSearch, true);
    filterPopCtl.close();
    if (drag) endDrag();
  };
}

export { suggestStart };
