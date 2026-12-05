// Full-screen calendar with the mini month and filters beside it.
import { html, setHTML } from '../util.js';
import { mountCalendar } from '../calendar.js';

export function render(host) {
  setHTML(host, html`<div class="page page-cal"><h1 class="sr-only">Calendar</h1><div class="cal-host" data-cal-host></div></div>`);
  return mountCalendar(host.querySelector('[data-cal-host]'), { key: 'page', rail: true });
}
