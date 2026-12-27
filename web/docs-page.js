// The small script on the user guide page: outside links inside Telegram, printing, and "you are here" in the contents.
import { startTelegram } from './tg.js';

startTelegram();
document.getElementById('print').onclick = () => window.print();
window.addEventListener('beforeprint', () => document.querySelectorAll('.faq details').forEach((d) => { d.open = true; }));
document.querySelectorAll('.jump a').forEach((a) => a.addEventListener('click', () => { a.closest('details').open = false; }));

const links = new Map([...document.querySelectorAll('.toc a')].map((a) => [a.hash.slice(1), a]));
const heads = [...document.querySelectorAll('main section')];
let queued = false;
function mark() {
  queued = false;
  const end = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 4;
  const here = end ? heads.at(-1) : heads.filter((s) => s.getBoundingClientRect().top < 160).at(-1);
  for (const [id, a] of links) { if (id === here?.id) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current'); }
}
window.addEventListener('scroll', () => { if (!queued) { queued = true; requestAnimationFrame(mark); } }, { passive: true });
mark();
