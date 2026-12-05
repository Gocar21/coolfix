// Reusable record list: search, filters, sortable columns, and cards on small screens.
import { html, raw, icon, setHTML, norm, plural, debounce } from './util.js';
import { emptyState } from './ui.js';

const STATE = new Map();
const PAGE = 60;

export function listPage(host, cfg) {
  const st = STATE.get(cfg.key) || { q: '', filters: {}, sort: cfg.defaultSort || { col: 0, dir: 1 }, limit: PAGE };
  STATE.set(cfg.key, st);
  for (const f of cfg.filters || []) if (!(f.id in st.filters)) st.filters[f.id] = f.default ?? '';

  setHTML(host, html`<div class="page page-list">
    <header class="page-head">
      <div><h1>${cfg.title}</h1>${cfg.sub ? html`<p class="page-sub">${typeof cfg.sub === 'function' ? cfg.sub() : cfg.sub}</p>` : ''}</div>
      <div class="page-actions">${cfg.headExtra || ''}${cfg.addLabel ? html`<button type="button" class="btn btn-primary" data-add>${icon('plus')}${cfg.addLabel}</button>` : ''}</div>
    </header>
    ${cfg.tabs || ''}
    <div class="list-summary" data-summary></div>
    <div class="list-tools">
      <label class="search-box">${icon('search')}<span class="sr-only">Search</span>
        <input type="search" placeholder="${cfg.searchPlaceholder || 'Search'}" value="${st.q}" autocomplete="off"></label>
      ${(cfg.filters || []).map((f) => html`<label class="filter-select"><span class="sr-only">${f.label}</span>
        <select data-filter="${f.id}" aria-label="${f.label}">${f.options.map((o) => html`<option value="${o.value}" ${String(o.value) === String(st.filters[f.id]) ? raw('selected') : ''}>${o.label}</option>`)}</select></label>`)}
      <span class="list-count" aria-live="polite"></span>
    </div>
    <div class="table-wrap" data-table></div>
    <div class="list-more"><button type="button" class="btn btn-sm" data-more hidden>Show more</button></div>
  </div>`);

  const page = host.querySelector('.page');
  const tableHost = page.querySelector('[data-table]');
  const countEl = page.querySelector('.list-count');
  const moreBtn = page.querySelector('[data-more]');
  const summary = page.querySelector('[data-summary]');

  function filtered() {
    let rows = cfg.rows();
    for (const f of cfg.filters || []) {
      const v = st.filters[f.id];
      if (v !== '' && v != null) rows = rows.filter((r) => f.test(r, v));
    }
    const q = norm(st.q).trim();
    if (q) {
      const words = q.split(/\s+/);
      rows = rows.filter((r) => {
        const hay = norm(cfg.search(r));
        return words.every((w) => hay.includes(w));
      });
    }
    const col = cfg.columns[st.sort.col];
    if (col?.sort) {
      const dir = st.sort.dir;
      rows = [...rows].sort((a, b) => {
        const x = col.sort(a);
        const y = col.sort(b);
        if (x == null && y == null) return 0;
        if (x == null) return 1;
        if (y == null) return -1;
        return (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { numeric: true })) * dir;
      });
    }
    return rows;
  }

  function render() {
    const rows = filtered();
    const total = cfg.rows().length;
    countEl.textContent = rows.length === total ? plural(total, cfg.noun || 'record') : `${rows.length} of ${plural(total, cfg.noun || 'record')}`;
    if (cfg.summary) setHTML(summary, cfg.summary(rows));
    summary.hidden = !cfg.summary;
    if (!rows.length) {
      setHTML(tableHost, total
        ? emptyState({ iconName: 'search', title: 'Nothing matches', body: 'Try a different search or clear the filters.' })
        : emptyState({ iconName: cfg.empty?.icon || 'list', title: cfg.empty?.title || 'Nothing here yet', body: cfg.empty?.body, action: cfg.addLabel }));
      moreBtn.hidden = true;
      return;
    }
    const shown = rows.slice(0, st.limit);
    setHTML(tableHost, html`<table class="data ${cfg.tableClass || ''}">
      <thead><tr>${cfg.columns.map((c, i) => html`<th scope="col" class="${c.cls || ''}" ${c.sort ? raw(`aria-sort="${st.sort.col === i ? (st.sort.dir > 0 ? 'ascending' : 'descending') : 'none'}"`) : ''}>
        ${c.sort ? html`<button type="button" class="th-sort" data-sort="${i}">${c.label}${st.sort.col === i ? icon('down', st.sort.dir > 0 ? 'flip' : '') : ''}</button>` : c.label}</th>`)}
        ${cfg.actions ? html`<th scope="col" class="col-actions"><span class="sr-only">Actions</span></th>` : ''}</tr></thead>
      <tbody>${shown.map((r) => html`<tr ${cfg.onRow ? raw(`data-row="${r.id}" tabindex="0"`) : ''} ${cfg.rowTone ? raw(`data-tone="${cfg.rowTone(r) || ''}"`) : ''}>
        ${cfg.columns.map((c, i) => html`<td class="${c.cls || ''} ${i === 0 ? 'td-first' : ''}" data-label="${c.label}"><div class="td-v">${c.cell(r)}</div></td>`)}
        ${cfg.actions ? html`<td class="col-actions">${cfg.actions(r)}</td>` : ''}
      </tr>`)}</tbody>
    </table>`);
    moreBtn.hidden = rows.length <= st.limit;
    moreBtn.textContent = `Show more (${rows.length - st.limit} left)`;
  }

  const byId = (id) => cfg.rows().find((r) => String(r.id) === String(id));

  page.addEventListener('click', (e) => {
    if (e.target.closest('[data-add]') || e.target.closest('[data-empty-action]')) {
      cfg.onAdd?.();
      return;
    }
    const sort = e.target.closest('[data-sort]');
    if (sort) {
      const i = Number(sort.dataset.sort);
      st.sort = st.sort.col === i ? { col: i, dir: -st.sort.dir } : { col: i, dir: cfg.columns[i].dir || 1 };
      render();
      page.querySelector(`[data-sort="${i}"]`)?.focus();
      return;
    }
    if (e.target.closest('[data-more]')) {
      st.limit += PAGE;
      render();
      return;
    }
    const act = e.target.closest('[data-act]');
    if (act) {
      const tr = act.closest('[data-row]') || act.closest('tr');
      const r = byId(act.dataset.id || tr?.dataset.row);
      if (r) cfg.onAction?.(act.dataset.act, r, act);
      return;
    }
    if (e.target.closest('a, button, input, select, label')) return;
    const tr = e.target.closest('[data-row]');
    if (tr && cfg.onRow) {
      const r = byId(tr.dataset.row);
      if (r) cfg.onRow(r);
    }
  });
  page.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || !e.target.matches('[data-row]')) return;
    const r = byId(e.target.dataset.row);
    if (r) cfg.onRow(r);
  });
  page.querySelector('.search-box input').addEventListener('input', debounce((e) => {
    st.q = e.target.value;
    st.limit = PAGE;
    render();
  }, 120));
  page.addEventListener('change', (e) => {
    const f = e.target.dataset.filter;
    if (!f) return;
    st.filters[f] = e.target.value;
    st.limit = PAGE;
    render();
  });

  cfg.onMount?.(page);
  render();
  return () => {};
}

export const rowBtn = (act, label, iconName, extra = '') => html`<button type="button" class="icon-btn icon-btn-sm" data-act="${act}" aria-label="${label}" title="${label}" ${raw(extra)}>${icon(iconName)}</button>`;
