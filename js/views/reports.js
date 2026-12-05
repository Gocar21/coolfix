// Reports: revenue, expenses, jobs and what sells, for a chosen period.
import { all, get } from '../api.js';
import { html, raw, icon, setHTML, todayISO, addMonths, monthStart, monthEnd, fmtDate, money, num, plural, esc, debounce } from '../util.js';
import { CATS, CAT_KEYS, STATUSES, invoiceTotals, customerName } from '../model.js';

const REV = '#2F5DA8';
const EXP = '#0A93AE';
let period = 'this-month';

const PERIODS = {
  'this-month': 'This month',
  'last-month': 'Last month',
  'last-3': 'Last 3 months',
  'this-year': 'This year',
  'last-12': 'Last 12 months',
};

function range(p) {
  const t = todayISO();
  const ms = monthStart(t);
  switch (p) {
    case 'last-month': return [addMonths(ms, -1), monthEnd(addMonths(ms, -1))];
    case 'last-3': return [addMonths(ms, -2), t];
    case 'this-year': return [`${t.slice(0, 4)}-01-01`, t];
    case 'last-12': return [addMonths(ms, -11), t];
    default: return [ms, t];
  }
}

const inRange = (d, [a, b]) => d && d >= a && d <= b;

function monthsBack(n) {
  const ms = monthStart(todayISO());
  return Array.from({ length: n }, (_, i) => addMonths(ms, i - n + 1).slice(0, 7));
}

function data(r) {
  const pays = all('payments').filter((p) => inRange(p.pay_date, r));
  const exps = all('expenses').filter((e) => inRange(e.exp_date, r));
  const done = all('appointments').filter((a) => a.kind === 'service' && a.status === 'Completed' && inRange(a.appt_date, r));
  const appts = all('appointments').filter((a) => a.kind === 'service' && inRange(a.appt_date, r));
  const invs = all('invoices').filter((i) => !i.is_void && inRange(i.invoice_date, r));

  const revenue = pays.reduce((s, p) => s + Number(p.amount), 0);
  const expenses = exps.reduce((s, e) => s + Number(e.amount), 0);
  const billed = invs.reduce((s, i) => s + invoiceTotals(i).total, 0);
  const outstanding = all('invoices').reduce((s, i) => s + invoiceTotals(i).balance, 0);

  const byCat = Object.fromEntries(CAT_KEYS.map((c) => [c, { billed: 0, jobs: 0 }]));
  const bySvc = new Map();
  const byCust = new Map();
  for (const inv of invs) {
    const job = inv.job_id ? get('jobs', inv.job_id) : null;
    const appt = job?.appointment_id ? get('appointments', job.appointment_id) : null;
    const svc = job?.service_id ? get('services', job.service_id) : null;
    const cat = appt?.category || svc?.category || 'maintenance';
    const total = invoiceTotals(inv).total;
    byCat[cat].billed += total;
    byCat[cat].jobs += 1;
    const name = job?.service_name || 'Other billing';
    const s = bySvc.get(name) || { name, jobs: 0, billed: 0, cat };
    s.jobs += 1;
    s.billed += total;
    bySvc.set(name, s);
    const c = byCust.get(inv.customer_id) || { id: inv.customer_id, jobs: 0, billed: 0 };
    c.jobs += 1;
    c.billed += total;
    byCust.set(inv.customer_id, c);
  }
  const byStatus = STATUSES.map((s) => ({ s, n: appts.filter((a) => a.status === s).length })).filter((x) => x.n);
  const expByCat = {};
  for (const e of exps) expByCat[e.category] = (expByCat[e.category] || 0) + Number(e.amount);
  return {
    revenue, expenses, net: revenue - expenses, billed, outstanding, done, appts, avg: invs.length ? billed / invs.length : 0, invCount: invs.length,
    byCat, byStatus, expByCat, topSvc: [...bySvc.values()].sort((a, b) => b.billed - a.billed).slice(0, 8), topCust: [...byCust.values()].sort((a, b) => b.billed - a.billed).slice(0, 8),
  };
}

function monthly(n) {
  return monthsBack(n).map((m) => {
    const rev = all('payments').filter((p) => p.pay_date.startsWith(m)).reduce((s, p) => s + Number(p.amount), 0);
    const exp = all('expenses').filter((e) => e.exp_date.startsWith(m)).reduce((s, e) => s + Number(e.amount), 0);
    const jobs = all('appointments').filter((a) => a.kind === 'service' && a.status === 'Completed' && a.appt_date.startsWith(m)).length;
    return { m, label: fmtDate(m + '-01', 'monthshort'), rev, exp, jobs };
  });
}

/** Round axis steps (1, 2, 5 x 10^n) so tick labels are whole, readable numbers. */
function niceTicks(maxValue, target = 4) {
  const raw = Math.max(1, maxValue) / target;
  const p = 10 ** Math.floor(Math.log10(raw));
  const f = raw / p;
  const step = Math.max(1, (f <= 1 ? 1 : f <= 2 ? 2 : f <= 5 ? 5 : 10) * p);
  const top = Math.max(step, Math.ceil(maxValue / step) * step);
  const ticks = [];
  for (let t = 0; t <= top + 1e-9; t += step) ticks.push(t);
  return { max: top, ticks };
}

const compact = (v) => (v >= 1000 ? `${num(v / 1000, 1)}k` : num(v, 0));

/** Grouped vertical bars drawn at the container's real width so text stays crisp. */
function drawBars(el, { rows, series, money: isMoney }) {
  if (!rows.some((r) => series.some((s) => r[s.key] > 0))) {
    el.innerHTML = `<p class="chart-empty">Nothing recorded in these months yet. ${isMoney ? 'Payments and expenses' : 'Completed jobs'} will show here.</p>`;
    return;
  }
  const W = Math.max(280, el.clientWidth);
  const H = 240;
  const m = { t: 12, r: 8, b: 26, l: 44 };
  const iw = W - m.l - m.r;
  const ih = H - m.t - m.b;
  const { max, ticks } = niceTicks(Math.max(1, ...rows.flatMap((r) => series.map((s) => r[s.key]))));
  const band = iw / rows.length;
  const gap = 2;
  const groupW = Math.min(band * 0.72, 18 * series.length + gap * (series.length - 1));
  const bw = (groupW - gap * (series.length - 1)) / series.length;
  const y = (v) => m.t + ih - (v / max) * ih;
  const path = (x, yTop, w, h) => {
    if (h <= 0) return '';
    const r = Math.min(4, w / 2, h);
    return `M${x},${yTop + h}V${yTop + r}Q${x},${yTop} ${x + r},${yTop}H${x + w - r}Q${x + w},${yTop} ${x + w},${yTop + r}V${yTop + h}Z`;
  };
  const showEvery = band < 34 ? Math.ceil(34 / band) : 1;
  el.innerHTML = `<svg width="${W}" height="${H}" role="img" aria-label="${esc(el.dataset.label || '')}">
    ${ticks.map((t) => `<g class="ch-grid"><line x1="${m.l}" x2="${W - m.r}" y1="${y(t)}" y2="${y(t)}"/><text x="${m.l - 6}" y="${y(t) + 4}" text-anchor="end">${isMoney ? '₱' : ''}${compact(t)}</text></g>`).join('')}
    ${rows.map((r, i) => {
      const gx = m.l + band * i + (band - groupW) / 2;
      const bars = series.map((s, k) => {
        const v = r[s.key];
        const top = y(v);
        return `<path d="${path(gx + k * (bw + gap), top, bw, m.t + ih - top)}" fill="${s.color}"/>`;
      }).join('');
      return `<g class="ch-col" data-i="${i}"><rect class="ch-hit" x="${m.l + band * i}" y="${m.t}" width="${band}" height="${ih}"/>${bars}
        ${i % showEvery === 0 ? `<text class="ch-x" x="${m.l + band * i + band / 2}" y="${H - 8}" text-anchor="middle">${esc(r.label)}</text>` : ''}</g>`;
    }).join('')}
    <line class="ch-base" x1="${m.l}" x2="${W - m.r}" y1="${m.t + ih}" y2="${m.t + ih}"/>
  </svg><div class="ch-tip" hidden></div>`;
  const tip = el.querySelector('.ch-tip');
  el.querySelector('svg').addEventListener('pointermove', (e) => {
    const g = e.target.closest('.ch-col');
    el.querySelectorAll('.ch-col.is-hover').forEach((n) => n.classList.remove('is-hover'));
    if (!g) { tip.hidden = true; return; }
    g.classList.add('is-hover');
    const r = rows[Number(g.dataset.i)];
    tip.innerHTML = `<b>${esc(r.full || r.label)}</b>${series.map((s) => `<span><i style="background:${s.color}"></i>${esc(s.name)}<b>${isMoney ? money(r[s.key], { cents: false }) : num(r[s.key], 0)}</b></span>`).join('')}${r.extra ? `<span class="muted">${esc(r.extra)}</span>` : ''}`;
    tip.hidden = false;
    const box = el.getBoundingClientRect();
    const x = Math.min(box.width - tip.offsetWidth - 4, Math.max(4, e.clientX - box.left + 12));
    tip.style.transform = `translate(${x}px, 8px)`;
  });
  el.querySelector('svg').addEventListener('pointerleave', () => {
    tip.hidden = true;
    el.querySelectorAll('.ch-col.is-hover').forEach((n) => n.classList.remove('is-hover'));
  });
}

const legend = (series) => html`<ul class="ch-legend">${series.map((s) => html`<li><i style="background:${s.color}"></i>${s.name}</li>`)}</ul>`;

function hbars(items, { fmt, colorOf }) {
  const max = Math.max(1, ...items.map((x) => x.v));
  return html`<ul class="hbars">${items.map((x) => html`<li>
    <span class="hb-label">${x.icon ? icon(x.icon) : ''}${x.label}</span>
    <span class="hb-track"><span class="hb-fill" style="width:${Math.max(x.v ? 2 : 0, (x.v / max) * 100)}%;background:${colorOf(x)}"></span></span>
    <span class="hb-val">${fmt(x.v)}</span>
  </li>`)}</ul>`;
}

export function render(host) {
  const r = range(period);
  const d = data(r);
  const n = period === 'this-year' ? Number(todayISO().slice(5, 7)) : 12;
  const months = monthly(Math.max(n, 6));
  const catColor = { aircon: '#2563EB', refrigerator: '#16A34A', waterpump: '#EA580C', maintenance: '#7C3AED', urgent: '#DC2626' };

  setHTML(host, html`<div class="page page-reports">
    <header class="page-head">
      <div><h1>Reports</h1><p class="page-sub">${fmtDate(r[0])} to ${fmtDate(r[1])}. Revenue counts payments received; billed counts invoices issued.</p></div>
      <div class="page-actions">
        <div class="seg" role="group" aria-label="Period">${Object.entries(PERIODS).map(([k, l]) => html`<button type="button" data-period="${k}" aria-pressed="${period === k}">${l}</button>`)}</div>
        <button type="button" class="btn btn-sm" data-csv>${icon('download')}Download CSV</button>
      </div>
    </header>

    <section class="kpis kpis-6" aria-label="Totals for the period" tabindex="0">
      <div class="kpi is-money"><span class="kpi-label">Revenue received</span><span class="kpi-val">${money(d.revenue, { cents: false })}</span><span class="kpi-sub">${plural(all('payments').filter((p) => inRange(p.pay_date, r)).length, 'payment')}</span></div>
      <div class="kpi is-money"><span class="kpi-label">Expenses</span><span class="kpi-val">${money(d.expenses, { cents: false })}</span><span class="kpi-sub">${Object.keys(d.expByCat).length ? `Most on ${Object.entries(d.expByCat).sort((a, b) => b[1] - a[1])[0][0].toLowerCase()}` : 'None recorded'}</span></div>
      <div class="kpi is-money" data-tone="${d.net < 0 ? 'bad' : ''}"><span class="kpi-label">Net income</span><span class="kpi-val">${money(d.net, { cents: false })}</span><span class="kpi-sub">Revenue minus expenses</span></div>
      <div class="kpi"><span class="kpi-label">Jobs completed</span><span class="kpi-val">${d.done.length}</span><span class="kpi-sub">${plural(d.appts.filter((a) => a.status === 'Cancelled').length, 'cancellation')}</span></div>
      <div class="kpi is-money"><span class="kpi-label">Average invoice</span><span class="kpi-val">${money(d.avg, { cents: false })}</span><span class="kpi-sub">${plural(d.invCount, 'invoice')}, ${money(d.billed, { cents: false })} billed</span></div>
      <div class="kpi is-money" data-tone="${d.outstanding > 0 ? 'warn' : ''}"><span class="kpi-label">Outstanding now</span><span class="kpi-val">${money(d.outstanding, { cents: false })}</span><span class="kpi-sub">Unpaid invoice balances</span></div>
    </section>

    <div class="report-grid">
      <section class="card card-wide">
        <div class="card-head"><h2>Revenue and expenses by month</h2>${legend([{ name: 'Revenue received', color: REV }, { name: 'Expenses', color: EXP }])}</div>
        <div class="chart" data-chart="money" data-label="Revenue and expenses by month"></div>
        <details class="ch-table"><summary>Show as table</summary><table class="data compact"><thead><tr><th>Month</th><th class="num">Revenue</th><th class="num">Expenses</th><th class="num">Net</th></tr></thead>
          <tbody>${months.map((x) => html`<tr><td>${fmtDate(x.m + '-01', 'month')}</td><td class="num">${money(x.rev)}</td><td class="num">${money(x.exp)}</td><td class="num">${money(x.rev - x.exp)}</td></tr>`)}</tbody></table></details>
      </section>

      <section class="card">
        <div class="card-head"><h2>Jobs completed by month</h2></div>
        <div class="chart" data-chart="jobs" data-label="Jobs completed by month"></div>
        <details class="ch-table"><summary>Show as table</summary><table class="data compact"><thead><tr><th>Month</th><th class="num">Jobs</th></tr></thead>
          <tbody>${months.map((x) => html`<tr><td>${fmtDate(x.m + '-01', 'month')}</td><td class="num">${x.jobs}</td></tr>`)}</tbody></table></details>
      </section>

      <section class="card">
        <div class="card-head"><h2>Billed by service category</h2></div>
        ${hbars(CAT_KEYS.map((c) => ({ label: CATS[c].label, icon: CATS[c].icon, v: d.byCat[c].billed, c })), { fmt: (v) => money(v, { cents: false }), colorOf: (x) => catColor[x.c] })}
        <p class="card-note">Counts invoices issued in the period, grouped by the job's calendar category.</p>
      </section>

      <section class="card">
        <div class="card-head"><h2>Appointment outcomes</h2></div>
        ${d.byStatus.length ? hbars(d.byStatus.map((x) => ({ label: x.s, v: x.n })), { fmt: (v) => String(v), colorOf: () => REV }) : html`<p class="muted">No appointments in this period.</p>`}
      </section>

      <section class="card">
        <div class="card-head"><h2>Expenses by category</h2></div>
        ${Object.keys(d.expByCat).length ? hbars(Object.entries(d.expByCat).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ label: k, v })), { fmt: (v) => money(v, { cents: false }), colorOf: () => EXP }) : html`<p class="muted">No expenses in this period.</p>`}
      </section>

      <section class="card">
        <div class="card-head"><h2>Top services</h2></div>
        ${d.topSvc.length ? html`<table class="data compact"><thead><tr><th>Service</th><th class="num">Invoices</th><th class="num">Billed</th></tr></thead>
          <tbody>${d.topSvc.map((s) => html`<tr><td><span class="cat-dot" data-cat="${s.cat}"></span> ${s.name}</td><td class="num">${s.jobs}</td><td class="num">${money(s.billed, { cents: false })}</td></tr>`)}</tbody></table>` : html`<p class="muted">No invoices in this period.</p>`}
      </section>

      <section class="card">
        <div class="card-head"><h2>Top customers</h2></div>
        ${d.topCust.length ? html`<table class="data compact"><thead><tr><th>Customer</th><th class="num">Invoices</th><th class="num">Billed</th></tr></thead>
          <tbody>${d.topCust.map((c) => html`<tr><td>${customerName(c.id)}</td><td class="num">${c.jobs}</td><td class="num">${money(c.billed, { cents: false })}</td></tr>`)}</tbody></table>` : html`<p class="muted">No invoices in this period.</p>`}
      </section>
    </div>
  </div>`);

  const draw = () => {
    const moneyEl = host.querySelector('[data-chart="money"]');
    const jobsEl = host.querySelector('[data-chart="jobs"]');
    if (!moneyEl) return;
    drawBars(moneyEl, {
      rows: months.map((x) => ({ label: x.label, full: fmtDate(x.m + '-01', 'month'), rev: x.rev, exp: x.exp, extra: `Net ${money(x.rev - x.exp, { cents: false })}` })),
      series: [{ key: 'rev', name: 'Revenue', color: REV }, { key: 'exp', name: 'Expenses', color: EXP }],
      money: true,
    });
    drawBars(jobsEl, { rows: months.map((x) => ({ label: x.label, full: fmtDate(x.m + '-01', 'month'), jobs: x.jobs })), series: [{ key: 'jobs', name: 'Jobs completed', color: REV }] });
  };
  draw();
  activeObserver?.disconnect();
  activeObserver = new ResizeObserver(debounce(draw, 80));
  activeObserver.observe(host.querySelector('.report-grid'));

  host.querySelector('.page').addEventListener('click', (e) => {
    const p = e.target.closest('[data-period]');
    if (p) {
      period = p.dataset.period;
      render(host);
    }
    if (e.target.closest('[data-csv]')) downloadCsv(r, months);
  });
  return () => {
    activeObserver?.disconnect();
    activeObserver = null;
  };
}

let activeObserver = null;

function downloadCsv(r, months) {
  const rows = [['Month', 'Revenue received', 'Expenses', 'Net', 'Jobs completed']];
  for (const x of months) rows.push([x.m, x.rev.toFixed(2), x.exp.toFixed(2), (x.rev - x.exp).toFixed(2), x.jobs]);
  rows.push([]);
  rows.push(['Payments from', r[0], 'to', r[1]]);
  rows.push(['Date', 'Payment', 'Invoice', 'Customer', 'Method', 'Amount']);
  for (const p of all('payments').filter((x) => inRange(x.pay_date, r)).sort((a, b) => a.pay_date.localeCompare(b.pay_date))) {
    const inv = get('invoices', p.invoice_id);
    rows.push([p.pay_date, p.code, inv?.code ?? '', customerName(inv?.customer_id), p.method, Number(p.amount).toFixed(2)]);
  }
  const csv = rows.map((row) => row.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\r\n');
  const blob = new Blob(['﻿' + csv], { type: 'text/csv;charset=utf-8' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `coolfix-report-${r[0]}-to-${r[1]}.csv`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

export { raw };
