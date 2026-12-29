// The simulator page's behaviour: reads the form, runs web/simulate.js on the price record, and draws the answer.
// The settings live in the address bar, so a result can be shared and opens the same for everyone.
import { startTelegram } from './tg.js';
import { MODES, curve } from './strategy.js';
import { simulate } from './simulate.js';
import { HOUR, unpack, withLatest, priceAt } from './prices.js';

startTelegram();
const $ = (id) => document.getElementById(id), form = $('form'), out = $('out');
const DAY = 24 * HOUR, PLANS = ['steady', 'dips', 'smart', 'ladder'], EVERY = { hour: HOUR, day: DAY, week: 7 * DAY }, SPANS = { '3m': 3, '6m': 6, '1y': 12, '2y': 24 };
const OWN = ['base', 'daily', 'ref', 'limit']; // settings that follow the others until the visitor types their own
const own = new Set();
let data = unpack(JSON.parse($('prices').textContent)), dates = null; // dates: a period typed by hand, or from a shared link

const usd = (n, d = Math.abs(n) >= 100 ? 0 : 2) => (n < 0 ? '−' : '') + '$' + Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
const okb = (n) => n.toLocaleString('en-US', { maximumFractionDigits: n >= 100 ? 1 : n >= 1 ? 2 : 4 }) + ' OKB';
const pct = (n) => (n >= 0 ? '+' : '−') + Math.abs(n * 100).toFixed(1) + '%';
const day = (t, y = true) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', ...(y && { year: 'numeric' }), timeZone: 'UTC' });
const iso = (t) => new Date(t).toISOString().slice(0, 10), plural = (n, w) => `${n.toLocaleString('en-US')} ${w}${n === 1 ? '' : 's'}`;
const lastHour = () => data.start + (data.avg.length - 1) * HOUR;
const pick = (name) => form.elements[name].value;
const num = (x) => String(Number(x.toPrecision(x >= 100 ? 5 : 3)));

function period() {
  const end = lastHour();
  if (dates) return { from: Math.max(data.start, Date.parse(dates.from)), to: Math.min(end, Date.parse(dates.to) + DAY - HOUR) };
  if (pick('span') === 'all') return { from: data.start, to: end };
  const d = new Date(end); d.setUTCMonth(d.getUTCMonth() - SPANS[pick('span')]);
  return { from: Math.max(data.start, Math.floor(d / DAY) * DAY), to: end };
}

/** Fill in what the visitor has not set: a size that spreads the money over the period, and the app's own starting limits. */
function suggest() {
  const dir = pick('goal') === 'buy' ? 0 : 1, mode = PLANS.indexOf(pick('plan')), { from, to } = period(), set = (id, v) => { if (!own.has(id)) $(id).value = v; };
  const top = Math.max(...curve(mode, 0)), amount = Number($('amount').value) || 0, days = Math.max(1, (to - from) / DAY);
  const turns = pick('every') === 'week' ? days / 7 : days; // hourly plans still meet the daily limit, so about one full size a day
  set('base', num(Math.max(dir === 0 ? 1 : 0.01, amount / Math.max(1, turns))));
  set('daily', num(Number($('base').value) * top));
  const i = Math.min(data.avg.length - 1, Math.max(0, Math.ceil((from - data.start) / HOUR))), p = priceAt(data.spot[i]);
  set('ref', (Math.round(p * 10) / 10).toString());
  set('limit', (dir === 0 ? Math.ceil(p * 1.2) : Math.floor(p * 10) / 10).toString());
  $('from').value = iso(from); $('to').value = iso(to);
  for (const id of ['from', 'to']) { $(id).min = iso(data.start); $(id).max = iso(lastHour()); }
  $('amount-l').textContent = dir === 0 ? 'Money to put in (USDT)' : 'OKB to put in';
  $('base-l').textContent = `Size of a 1× trade (${dir === 0 ? 'USDT' : 'OKB'})`; $('daily-l').textContent = `Most per day (${dir === 0 ? 'USDT' : 'OKB'})`;
  $('limit-l').textContent = dir === 0 ? 'Never pay more than ($)' : 'Never sell under ($)';
  $('dips-l').textContent = MODES[dir][1].name; $('plan-h').textContent = MODES[dir][mode].line;
  $('range').textContent = `${day(data.start)} to ${day(lastHour())}`;
}
function settings(mode = PLANS.indexOf(pick('plan'))) {
  const v = (id) => Number($(id).value), dir = pick('goal') === 'buy' ? 0 : 1, top = Math.max(...curve(mode, 0));
  const daily = own.has('daily') ? v('daily') : v('base') * top;
  return { dir, mode, deposit: v('amount'), base: v('base'), perTx: Math.min(v('base') * top, daily), daily, ref: v('ref'), limit: v('limit'), every: EVERY[pick('every')], ...period() };
}
function problem(s) {
  const buy = s.dir === 0, unit = buy ? ' USDT' : ' OKB', most = buy ? 100_000 : 1000, least = buy ? 1 : 0.01;
  if (!(s.deposit >= least * 1.01)) return ['amount', `Put in more than ${least}${unit}: that is the smallest trade.`];
  if (s.deposit > most) return ['amount', `Use at most ${most.toLocaleString('en-US')}${unit}. Bigger orders would move the price, which this page does not show.`];
  if (!(s.base >= least)) return ['base', `A 1× trade must be at least ${least}${unit}.`];
  if (!(s.daily >= s.base)) return ['daily', 'Most per day must be at least the size of a 1× trade.'];
  if (!(s.ref > 0)) return ['ref', 'Enter a reference price above 0.'];
  if (!(s.limit > 0)) return ['limit', `Enter a ${buy ? 'ceiling' : 'floor'} price above 0.`];
  if (!(s.to - s.from >= 7 * DAY - HOUR)) return ['to', 'Choose a period of at least a week, with the start before the end.'];
  return null;
}

/* ---------------- the address bar ---------------- */
function toUrl(shared) {
  const q = new URLSearchParams({ goal: pick('goal'), amount: $('amount').value, plan: pick('plan'), every: pick('every') }), { from, to } = period();
  if (dates || shared) { q.set('from', iso(from)); q.set('to', iso(to)); } else q.set('span', pick('span'));
  for (const id of OWN) if (own.has(id)) q.set(id, $(id).value);
  return `?${q}`;
}
function fromUrl() {
  const q = new URLSearchParams(location.search), choose = (name) => { const v = q.get(name), el = v && [...form.elements[name]].find((e) => e.value === v); if (el) el.checked = true; };
  ['goal', 'plan', 'every', 'span'].forEach(choose);
  const good = (id) => { const n = Number(q.get(id)); return q.get(id) && Number.isFinite(n) && n > 0 ? String(n) : null; };
  $('amount').value = good('amount') ?? (pick('goal') === 'buy' ? '1000' : '10');
  for (const id of OWN) if (good(id)) { own.add(id); $(id).value = good(id); }
  const ok = (d) => /^\d{4}-\d\d-\d\d$/.test(d || '') && Number.isFinite(Date.parse(d));
  if (ok(q.get('from')) && ok(q.get('to'))) dates = { from: q.get('from'), to: q.get('to') };
  if (own.size) $('more').open = true;
}

/* ---------------- charts ---------------- */
/** A line chart over time. `lines`: [{ key, color, name }]; `dots`: trades to mark on the first line. */
function chart(id, points, lines, { dots = [], label, tip }) {
  const W = Math.max(300, out.clientWidth), H = W < 520 ? 230 : 280, L = 52, R = 8, T = 12, B = 26, step = Math.max(1, Math.floor(points.length / (W / 1.5)));
  const pts = points.filter((_, i) => i % step === 0 || i === points.length - 1), t0 = pts[0].t, t1 = pts.at(-1).t, vals = pts.flatMap((p) => lines.map((l) => p[l.key]));
  let lo = Math.min(...vals), hi = Math.max(...vals); const room = (hi - lo || hi) * 0.06; lo = Math.max(0, lo - room); hi += room;
  const X = (t) => L + ((t - t0) / (t1 - t0)) * (W - L - R), Y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const rough = (hi - lo) / 4, mag = 10 ** Math.floor(Math.log10(rough)), unit = [1, 2, 2.5, 5, 10].find((m) => m * mag >= rough) * mag, grid = [];
  for (let v = Math.ceil(lo / unit) * unit; v <= hi; v += unit) grid.push(v);
  const n = W < 520 ? 3 : 5, ticks = Array.from({ length: n }, (_, i) => t0 + ((t1 - t0) * i) / (n - 1)), small = (t1 - t0) < 200 * DAY;
  const path = (k) => 'M' + pts.map((p) => `${X(p.t).toFixed(1)} ${Y(p[k]).toFixed(1)}`).join('L'), r = dots.length > 250 ? 0.6 : dots.length > 100 ? 0.8 : 1;
  const el = $(id);
  el.innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" tabindex="0" aria-label="${label}">
    ${grid.map((v) => `<path class="g" d="M${L} ${Y(v).toFixed(1)}H${W - R}"/><text x="${L - 8}" y="${(Y(v) + 4).toFixed(1)}" text-anchor="end">${usd(v, unit < 1 ? 2 : unit % 1 ? 1 : 0)}</text>`).join('')}
    ${ticks.map((t, i) => `<text x="${X(t).toFixed(1)}" y="${H - 4}" text-anchor="${i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}">${small ? day(t, false) : new Date(t).toLocaleDateString('en-GB', { month: 'short', year: 'numeric', timeZone: 'UTC' })}</text>`).join('')}
    ${lines.map((l) => `<path class="p" d="${path(l.key)}" stroke="${l.color}"/>`).join('')}
    ${dots.map((d) => `<circle class="t" cx="${X(d.t).toFixed(1)}" cy="${Y(d.price).toFixed(1)}" r="${(2.5 + d.k * 1.7) * r}"/>`).join('')}
    <path class="x" d="" /></svg><div class="tip" hidden></div>`;
  const svg = el.firstElementChild, line = svg.querySelector('.x'), box = el.querySelector('.tip'); let at = pts.length - 1;
  const show = (i) => {
    at = Math.max(0, Math.min(pts.length - 1, i)); const p = pts[at], x = X(p.t);
    line.setAttribute('d', `M${x} ${T}V${H - B}`); box.innerHTML = `<b>${day(p.t)}</b>${tip(p, pts[at + 1]?.t ?? Infinity, pts[at - 1]?.t ?? -Infinity)}`; box.hidden = false;
    const px = (x / W) * el.clientWidth; box.style.left = `${Math.max(0, Math.min(el.clientWidth - box.offsetWidth, px + (px > el.clientWidth / 2 ? -box.offsetWidth - 12 : 12)))}px`;
  };
  const hide = () => { box.hidden = true; line.setAttribute('d', ''); };
  const move = (e) => { const b = svg.getBoundingClientRect(), t = t0 + (((e.clientX - b.left) / b.width) * W - L) / (W - L - R) * (t1 - t0); show(Math.round(((t - t0) / (t1 - t0)) * (pts.length - 1))); };
  svg.onpointermove = svg.onpointerdown = move; svg.onpointerleave = hide; svg.onblur = hide; svg.onfocus = () => { if (svg.matches(':focus-visible')) show(at); };
  svg.onkeydown = (e) => { const d = { ArrowLeft: -1, ArrowRight: 1, PageUp: -20, PageDown: 20 }[e.key]; if (d) { e.preventDefault(); show(at + d); } };
}

/* ---------------- the answer ---------------- */
let result = null;
function heldBack(r, s) {
  const buy = s.dir === 0, days = (h) => plural(Math.max(1, Math.round(h / 24)), 'day'), w = r.waited, list = [];
  if (r.emptyAt) list.push(`The ${buy ? 'money' : 'OKB'} ran out on ${day(r.emptyAt)}, after ${plural(r.trades.length, 'trade')}. Nothing traded after that.`);
  if (w.limit >= 24) list.push(`OKB was ${buy ? `too close to or above your ceiling of ${usd(s.limit)}` : `too close to or under your floor of ${usd(s.limit)}`} for ${days(w.limit)}, so Latch waited.`);
  if (w.move >= 24) list.push(`For ${days(w.move)}, OKB had not ${buy ? 'dipped' : 'risen'} enough for this strategy.`);
  if (w.jumpy >= 1) list.push(`The market was too jumpy to trade for ${plural(w.jumpy, 'hour')}.`);
  return list;
}
function draw() {
  suggest();
  const s = settings(), bad = problem(s);
  form.querySelectorAll('[aria-invalid]').forEach((e) => { e.removeAttribute('aria-invalid'); e.removeAttribute('aria-describedby'); });
  $('err').hidden = !bad;
  if (bad) { $('err').textContent = bad[1]; $(bad[0]).setAttribute('aria-invalid', 'true'); $(bad[0]).setAttribute('aria-describedby', 'err'); if (bad[0] !== 'amount') $('more').open = true; return; }
  const buy = s.dir === 0, r = simulate(s, data);
  if (!r) { $('err').hidden = false; $('err').textContent = 'There are no prices for those dates.'; return; }
  result = { s, r };
  const gain = r.worth / r.start - 1, diff = r.worth - r.hold, other = buy ? 'Buying it all on day one' : 'Just keeping the OKB', n = r.trades.length, close = Math.abs(diff) < r.start * 0.005;
  const rival = buy ? `buying ${usd(r.start)} of OKB on day one` : 'keeping all the OKB', verb = buy ? 'buy' : 'sale';
  const rows = PLANS.map((id, mode) => ({ id, name: MODES[s.dir][mode].name, r: mode === s.mode ? r : simulate(settings(mode), data) }));
  const log = r.trades.slice(-200).reverse();
  $('say').innerHTML = `<p class="answer">${n ? `${buy ? usd(r.start) : `${okb(s.deposit)}, worth ${usd(r.start)},`} would have become ${usd(r.worth)} (${pct(gain)}).` : `Latch would not have traded at all.`}</p>
    <p class="verdict">${n ? '' : `Your ${buy ? 'money' : 'OKB'} would still be in the vault, worth ${usd(r.worth)}. `}${close ? `That is about the same as ${rival}: ${usd(r.hold)}.` : `That is <b>${usd(Math.abs(diff))} ${diff > 0 ? 'more' : 'less'}</b> than ${rival}, which would be worth ${usd(r.hold)} (${pct(r.hold / r.start - 1)}).`}</p>`;
  out.innerHTML = `<dl class="keys">
    <div><dt>${buy ? 'Buys' : 'Sales'}</dt><dd>${n.toLocaleString('en-US')}</dd></div>
    <div><dt>${buy ? 'OKB bought' : 'OKB sold'}</dt><dd>${okb(r.okb)}</dd></div>
    <div><dt>Average price</dt><dd>${r.avgPrice ? usd(r.avgPrice, 2) : 'none'}</dd></div>
    <div><dt>Latch fees, included</dt><dd>${usd(r.fees, 2)}</dd></div>
    <div><dt>${buy ? 'Money not spent' : 'OKB not sold'}</dt><dd>${buy ? usd(r.left) : okb(r.left)}</dd></div>
    <div><dt>Lowest value on the way</dt><dd>${usd(r.low)}</dd></div>
    <div><dt>${buy ? 'Day-one buyer’s lowest' : 'Lowest if you kept it'}</dt><dd>${usd(r.holdLow)}</dd></div>
    <div><dt>OKB price, start to end</dt><dd>${usd(r.startPrice, 2)} to ${usd(r.endPrice, 2)}</dd></div>
  </dl>
  ${heldBack(r, s).length ? `<ul class="held">${heldBack(r, s).map((x) => `<li>${x}</li>`).join('')}</ul>` : ''}
  <h2>${n ? `Every ${verb} on the OKB price` : 'The OKB price'}</h2><p>${day(s.from)} to ${day(s.to)}${n ? '. Bigger dots are bigger trades: 1×, 2× or 3×' : ''}.</p>
  <div class="chart" id="c-price"></div>
  <h2>What it was worth along the way</h2>
  <div class="legend" style="margin-top:8px"><span><i style="background:var(--latch)"></i>With Latch</span><span><i style="background:var(--other)"></i>${other}</span></div>
  <div class="chart" id="c-worth"></div>
  <h2>The four strategies, same settings</h2><p>Choose one to see it in full.</p>
  <div class="scroll" tabindex="0" role="region" aria-label="The four strategies compared"><table class="cmp"><thead><tr><th scope="col">Strategy</th><th scope="col">Trades</th><th scope="col">End value</th><th scope="col">Change</th></tr></thead><tbody>
    ${rows.map((x) => `<tr class="${x.id === PLANS[s.mode] ? 'on' : ''}"><th scope="row">${x.id === PLANS[s.mode] ? x.name : `<button type="button" data-plan="${x.id}">${x.name}</button>`}</th><td>${x.r.trades.length.toLocaleString('en-US')}</td><td>${usd(x.r.worth)}</td><td>${pct(x.r.worth / x.r.start - 1)}</td></tr>`).join('')}
    <tr><th scope="row">${other}</th><td>${buy ? 1 : 0}</td><td>${usd(r.hold)}</td><td>${pct(r.hold / r.start - 1)}</td></tr></tbody></table></div>
  ${n ? `<details style="margin-top:20px"><summary>See ${n > 200 ? 'the last 200 trades' : n === 1 ? 'the trade' : `all ${n} trades`}</summary><div class="log scroll" tabindex="0" role="region" aria-label="Trades"><table><thead><tr><th scope="col">Date (UTC)</th><th scope="col">Size</th><th scope="col">Price</th><th scope="col">${buy ? 'Spent' : 'Sold'}</th><th scope="col">Got</th><th scope="col">Fee</th></tr></thead><tbody>
    ${log.map((t) => `<tr><td>${day(t.t)}, ${new Date(t.t).toISOString().slice(11, 16)}</td><td>${t.k}×</td><td>${usd(t.price, 2)}</td><td>${buy ? usd(t.amount, 2) : okb(t.amount)}</td><td>${buy ? okb(t.got) : usd(t.got, 2)}</td><td>${usd(t.fee, 2)}</td></tr>`).join('')}</tbody></table></div></details>` : ''}
  <div class="act"><a class="btn main" id="use" href="/#/create?${buy ? 'buy' : 'sell'}&amp;strategy=${s.mode}&amp;every=${s.every / 1000}">Create a vault with this plan</a><button type="button" class="btn" id="post">Post this result on X</button><button type="button" class="btn" id="copy">Copy link</button></div>
  <p class="hint">Creating a vault opens the app with this goal, strategy and timing. Amounts start small there, and prices start from today’s.</p>`;
  charts();
  history.replaceState(null, '', location.pathname + toUrl());
}
function charts() {
  if (!result) return;
  const { s, r } = result, buy = s.dir === 0, near = (p, next, prev) => r.trades.filter((t) => t.t > (p.t + prev) / 2 && t.t <= (p.t + next) / 2);
  chart('c-price', r.points, [{ key: 'price', color: 'var(--muted)' }], {
    dots: r.trades, label: `OKB price from ${usd(r.startPrice, 2)} to ${usd(r.endPrice, 2)}, with ${plural(r.trades.length, 'trade')} marked. Use the arrow keys to read values.`,
    tip: (p, next, prev) => `OKB ${usd(p.price, 2)}${near(p, next, prev).slice(0, 3).map((t) => `<br>${buy ? 'Bought' : 'Sold'} ${t.k}×: ${buy ? usd(t.amount, 2) : okb(t.amount)}`).join('')}`
  });
  chart('c-worth', r.points, [{ key: 'hold', color: 'var(--other)' }, { key: 'worth', color: 'var(--latch)' }], {
    label: `Value over time. With Latch: ${usd(r.start)} to ${usd(r.worth)}. ${buy ? 'Buying it all on day one' : 'Just keeping the OKB'}: ${usd(r.hold)} at the end. Use the arrow keys to read values.`,
    tip: (p) => `With Latch: ${usd(p.worth)}<br>${buy ? 'All on day one' : 'Kept'}: ${usd(p.hold)}`
  });
}

/* ---------------- events ---------------- */
const link = () => 'https://okblatch.xyz/simulator' + toUrl(true);
form.addEventListener('submit', (e) => { e.preventDefault(); draw(); });
form.addEventListener('input', (e) => {
  const { name, type, value } = e.target;
  if (type === 'date') return; // half-typed dates: wait for the change event
  if (name === 'goal') { own.clear(); $('amount').value = value === 'buy' ? '1000' : '10'; }
  if (name === 'span') { dates = null; own.delete('ref'); own.delete('limit'); }
  if (OWN.includes(name)) { if (value === '') return; own.add(name); }
  draw();
});
form.addEventListener('change', (e) => {
  const { name, type, value } = e.target;
  if (OWN.includes(name) && value === '') { own.delete(name); draw(); }
  if (type !== 'date') return;
  if (!$('from').value || !$('to').value) return draw(); // cleared: put the period back
  dates = { from: $('from').value, to: $('to').value }; form.elements.span.forEach((x) => { x.checked = false; }); draw();
});
$('reset').onclick = () => { own.clear(); if (dates) { dates = null; form.querySelector('[name=span][value="1y"]').checked = true; } draw(); };
out.addEventListener('click', async (e) => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.plan) { form.querySelector(`[name=plan][value=${b.dataset.plan}]`).checked = true; draw(); $('say').scrollIntoView({ block: 'start' }); }
  if (b.id === 'copy') { try { await navigator.clipboard.writeText(link()); b.textContent = 'Link copied'; } catch { prompt('Copy this link:', link()); } setTimeout(() => { b.textContent = 'Copy link'; }, 2500); }
  if (b.id === 'post') {
    const { s, r } = result, buy = s.dir === 0;
    const text = `What if Latch had been ${buy ? 'buying OKB' : 'taking profit on OKB'} for me from ${day(s.from)} to ${day(s.to)}?\n\n${usd(r.start)} → ${usd(r.worth)} (${pct(r.worth / r.start - 1)})\n${buy ? 'All in on day one' : 'Just holding'}: ${usd(r.hold)} (${pct(r.hold / r.start - 1)})\n\nReal past prices, fees included. Not a forecast. Try yours:`;
    window.open(`https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(link())}`, '_blank', 'noopener');
  }
});
let wide = innerWidth; window.addEventListener('resize', () => { if (innerWidth !== wide) { wide = innerWidth; charts(); } });

fromUrl();
if (dates) form.elements.span.forEach((x) => { x.checked = false; });
draw();
withLatest(data).then((d) => { if (d !== data && d.avg.length > data.avg.length) { data = d; if (!form.contains(document.activeElement) || !['INPUT'].includes(document.activeElement.tagName) || document.activeElement.type === 'radio') draw(); } });
