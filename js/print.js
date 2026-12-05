// Prints one document (an invoice or a day sheet) without the app around it.
import { setHTML } from './util.js';

export function printPage(tpl) {
  const root = document.getElementById('print-root');
  setHTML(root, tpl);
  document.documentElement.classList.add('is-printing');
  const done = () => {
    document.documentElement.classList.remove('is-printing');
    root.innerHTML = '';
    window.removeEventListener('afterprint', done);
  };
  window.addEventListener('afterprint', done);
  setTimeout(() => window.print(), 50);
}
