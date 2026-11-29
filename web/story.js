// Home page motion: "one dip, told in scenes" and "use Latch your way" (website / terminal / AI agent).
// Both are built once and kept alive across the app's re-renders (render() replaces #app's HTML; the app moves these
// nodes back into their slots), so the animation never restarts when the page refreshes its numbers.
// Every chip answer shown is computed by the real circuit #2 netlist (evalChip) for the scene's 16 inputs.
import { evalChip, pack, SAFE, GATE_COUNT } from './strategy.js';

const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
const el = (html) => { const t = document.createElement('template'); t.innerHTML = html.trim(); return t.content.firstElementChild; };
const fmt = (n, d) => n.toFixed(d);

/* ------------------------------------------------------------------ the story */

const REF = 82.8, CEIL = 95, BASE = 3, START = 30;
// Smart Buy vault. Each beat: price, the 16 chip inputs, and what the chip answered.
const BEATS = [
  { x: 70, price: 82.8, inputs: pack({ depth: 0, vol: 0, mode: 2 }),
    say: 'A normal day. OKB sits at your 82.80 reference. The chip says: buy 1×.' },
  { x: 170, price: 72.86, inputs: pack({ depth: 3, vol: 0, mode: 2 }),
    say: 'OKB drops 12%. The chip reads the move and buys twice as much: 2×.' },
  { x: 255, price: 64.58, inputs: pack({ depth: 5, vol: 0, mode: 2 }),
    say: 'Down 22%. A deeper dip, a bigger buy: 3×.' },
  { x: 345, price: 98, inputs: pack({ depth: 0, vol: 2, mode: 2, safety: SAFE & ~8 }),
    say: 'OKB spikes to 98, past your 95 ceiling. The chip says no. Nothing trades.' },
];
for (const b of BEATS) { const r = evalChip(b.inputs); b.allow = r.allow; b.k = r.k; b.gates = r.gates; b.usdt = r.allow ? BASE * r.k : 0; b.okb = b.usdt / b.price; }
const PATH = [[0, 83.6], [35, 82.3], [70, 82.8], [110, 80.1], [140, 75.5], [170, 72.86], [200, 70.2], [230, 66], [255, 64.58], [285, 72], [315, 88], [345, 98], [375, 93], [400, 90]];
const Y = (p) => 140 - ((p - 60) / (102 - 60)) * 125;
const spent = BEATS.reduce((a, b) => a + b.usdt, 0), got = BEATS.reduce((a, b) => a + b.okb, 0);
const SUMMARY = `${spent} USDT0 became ${fmt(got, 3)} OKB, an average of ${fmt(spent / got, 2)}: it bought more when OKB was cheaper. All of it is in your wallet.`;

let storyEl = null;
export function storyNode() {
  if (storyEl) return storyEl;
  const d = PATH.map(([x, p], i) => `${i ? 'L' : 'M'}${x} ${Y(p).toFixed(1)}`).join(' ');
  const marks = BEATS.map((b, i) => `<g class="st-mark ${b.allow ? 'buy' : 'no'}" data-i="${i}" transform="translate(${b.x} ${Y(b.price).toFixed(1)})">
      <circle r="4.5"></circle><text y="17" text-anchor="middle">${b.allow ? b.k + '×' : 'no'}</text></g>`).join('');
  const gates = Array.from({ length: GATE_COUNT }, (_, i) => `<span style="--i:${i}"></span>`).join('');
  storyEl = el(`<figure class="story" aria-label="How a Latch vault behaves, an animated example">
    <div class="st-cap" aria-live="polite"><span class="st-n">1 of 5</span><p class="st-say"></p></div>
    <svg class="st-chart" viewBox="0 0 400 150" role="img" aria-label="Example OKB price with the vault's reference and ceiling">
      <line class="st-ceil" x1="0" x2="400" y1="${Y(CEIL).toFixed(1)}" y2="${Y(CEIL).toFixed(1)}"></line>
      <text class="st-lbl" x="2" y="${(Y(CEIL) - 4).toFixed(1)}">your ceiling ${CEIL}</text>
      <line class="st-ref" x1="0" x2="400" y1="${Y(REF).toFixed(1)}" y2="${Y(REF).toFixed(1)}"></line>
      <text class="st-lbl" x="2" y="${(Y(REF) - 4).toFixed(1)}">reference ${REF.toFixed(2)}</text>
      <path class="st-price" d="${d}"></path>
      ${marks}
      <g class="st-dot"><circle r="6"></circle><text class="st-p" x="-9" y="-9" text-anchor="end"></text></g>
    </svg>
    <div class="st-mid">
      <div class="st-die"><div class="gates sm st-gates">${gates}</div><p class="st-chipname">circuit #2 · ${GATE_COUNT} NAND</p></div>
      <div class="st-ans"><p class="st-word"></p><p class="st-in hex"></p></div>
    </div>
    <div class="st-flow">
      <div class="st-node"><b>Your vault</b><span class="num st-vault"></span></div>
      <div class="st-track"><span class="st-tok in"></span></div>
      <div class="st-node"><b>Uniswap</b><span>swaps at the fair price</span></div>
      <div class="st-track"><span class="st-tok out"></span></div>
      <div class="st-node"><b>Your wallet</b><span class="num st-wallet"></span></div>
    </div>
    <div class="st-ctl">
      <div class="st-dots" role="group" aria-label="Scenes">${[0, 1, 2, 3, 4].map((i) => `<button type="button" data-s="${i}" aria-label="Scene ${i + 1}"></button>`).join('')}</div>
      <button type="button" class="st-play" aria-pressed="false">Pause</button>
    </div>
    <p class="fine st-fine">Example prices. Every answer above comes from the real circuit #2 logic, run in your browser on the scene's 16 inputs. The 1% fee is left out.</p>
  </figure>`);
  wireStory(storyEl);
  return storyEl;
}

function wireStory(root) {
  const $ = (s) => root.querySelector(s);
  const path = $('.st-price');
  const spans = [...root.querySelectorAll('.st-gates span')];
  let len = 0, lenAt = [];
  const measure = () => { // where along the line each beat sits (the line isn't straight)
    try {
      len = path.getTotalLength(); if (!len) return;
      lenAt = BEATS.map((b) => { let lo = 0, hi = len; for (let i = 0; i < 24; i++) { const m = (lo + hi) / 2; if (path.getPointAtLength(m).x < b.x) lo = m; else hi = m; } return hi; });
      path.style.strokeDasharray = `${len}`;
    } catch { len = 0; }
  };
  let scene = -1, timers = [], playing = !reduced(), visible = true, vault = START, wallet = 0;
  const later = (ms, fn) => timers.push(setTimeout(fn, reduced() ? 0 : ms));
  const clear = () => { timers.forEach(clearTimeout); timers = []; };
  // draw the price line up to beat `to` (BEATS.length = the whole line) and show the answers of beats before `marks`
  const setLine = (to, marks) => {
    if (!len) measure();
    const end = to >= BEATS.length;
    if (len) path.style.strokeDashoffset = `${end ? 0 : len - lenAt[to]}`;
    const x = end ? 400 : BEATS[to].x, p = end ? 90 : BEATS[to].price;
    $('.st-dot').setAttribute('transform', `translate(${x} ${Y(p).toFixed(1)})`);
    const t = $('.st-p'); t.textContent = p.toFixed(2);
    // near the left edge the reference/ceiling labels live: put the price on the dot's right there
    if (x < 200) { t.setAttribute('x', '9'); t.setAttribute('text-anchor', 'start'); } else { t.setAttribute('x', '-9'); t.setAttribute('text-anchor', 'end'); }
    root.querySelectorAll('.st-mark').forEach((m) => m.classList.toggle('on', Number(m.dataset.i) < marks));
  };
  const setGates = (g) => spans.forEach((s, i) => s.classList.toggle('hi', !!(g && g[i])));
  const money = () => { $('.st-vault').textContent = `${vault.toFixed(2)} USDT0`; $('.st-wallet').textContent = `${wallet.toFixed(4)} OKB`; };
  const show = (i) => {
    clear(); scene = i;
    if (i === 0) { root.classList.add('reset'); requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove('reset'))); } // loop back without un-drawing
    root.querySelectorAll('.st-dots button').forEach((b, j) => { b.classList.toggle('on', j === i); b.setAttribute('aria-current', j === i ? 'step' : 'false'); });
    $('.st-n').textContent = `${i + 1} of 5`;
    // replaying from scene i: balances as they were before it
    vault = START - BEATS.slice(0, Math.min(i, 4)).reduce((a, b) => a + b.usdt, 0);
    wallet = BEATS.slice(0, Math.min(i, 4)).reduce((a, b) => a + b.okb, 0); money();
    root.classList.remove('buy', 'no', 'done'); $('.st-tok.in').className = 'st-tok in'; $('.st-tok.out').className = 'st-tok out';
    if (i === 4) {
      $('.st-say').textContent = SUMMARY; setLine(BEATS.length, BEATS.length); setGates(null);
      $('.st-word').textContent = `${fmt(got, 3)} OKB`; $('.st-in').textContent = `for ${spent} USDT0, average ${fmt(spent / got, 2)}`;
      root.classList.add('done');
    } else {
      const b = BEATS[i];
      $('.st-say').textContent = b.say; setGates(null);
      setLine(Math.max(0, i - 1), i); later(300, () => setLine(i, i)); // the price moves to this beat
      $('.st-word').textContent = '…'; $('.st-in').textContent = `input 0x${b.inputs.toString(16).padStart(4, '0')}`;
      later(900, () => { setGates(b.gates); }); // gates light in a ripple (CSS delay per gate)
      later(1700, () => {
        $('.st-word').textContent = b.allow ? `Buy ${b.k}×` : 'Wait'; root.classList.add(b.allow ? 'buy' : 'no'); setLine(i, i + 1);
        if (!b.allow) return;
        const tin = $('.st-tok.in'), tout = $('.st-tok.out');
        tin.textContent = `${b.usdt} USDT0`; tout.textContent = `${fmt(b.okb, 4)} OKB`;
        later(400, () => { tin.classList.add('go'); vault -= b.usdt; money(); });
        later(1300, () => { tout.classList.add('go'); });
        later(2200, () => { wallet += b.okb; money(); });
      });
    }
    if (playing && visible) later(i === 4 ? 6500 : 5600, () => show((i + 1) % 5));
  };
  const setPlaying = (on) => {
    playing = on; const btn = $('.st-play');
    btn.textContent = on ? 'Pause' : 'Play'; btn.setAttribute('aria-pressed', String(!on));
    if (on && visible) show((scene + 1) % 5); else clear();
  };
  root.addEventListener('click', (e) => {
    const dot = e.target.closest('[data-s]'); if (dot) { show(Number(dot.dataset.s)); return; }
    if (e.target.closest('.st-play')) setPlaying(!playing);
  });
  // only animate while it can be seen (saves battery; starts the story when you scroll to it)
  if (typeof IntersectionObserver === 'function') {
    new IntersectionObserver((es) => { const v = es.some((x) => x.isIntersecting); if (v === visible) return; visible = v; if (v && playing) show(scene < 0 ? 0 : scene); else clear(); }, { threshold: 0.25 }).observe(root);
  }
  document.addEventListener('visibilitychange', () => { if (document.hidden) clear(); else if (playing && visible) show(scene < 0 ? 0 : scene); });
  if (!playing) { $('.st-play').textContent = 'Play'; $('.st-play').setAttribute('aria-pressed', 'true'); }
  requestAnimationFrame(() => { measure(); show(0); });
}

/* ------------------------------------------------------------------ use Latch your way */

const T_TRY = pack({ depth: 1, vol: 0, mode: 2 });
const TERM = [
  ['c', 'npm i -g latch-xlayer'],
  ['o', '# one install; the command is just "latch"'],
  ['c', 'latch market'],
  ['o', '"avg30min": 82.79,  "market": "calm",  "stable": true'],
  ['c', 'latch try --dir buy --mode smart --ref 85 --limit 95 --base 3'],
  ['o', `"answer": "buy ${evalChip(T_TRY).k}× = ${3 * evalChip(T_TRY).k} USDT0",  "why": "OKB is under 5% below 85; market calm"`],
  ['o', `"chip": { "circuit": 2, "input": "0x${T_TRY.toString(16).padStart(4, '0')}" }`],
  ['c', 'latch create --dir buy --mode smart --base 3 --ref 85 --limit 95 --savings 0xYourWallet'],
  ['o', '"description": "Create a Buy OKB vault (smart): 3 USDT0 per trade, up to 9 USDT0 per trade…"'],
  ['o', '"onchainos": "onchainos wallet contract-call --to 0x6950…74d9 --chain 196 …"'],
  ['o', '# you sign it in your OKX Agentic Wallet; the tool never sees a key'],
];
const CHAT = [
  ['you', 'Buy OKB for me when it dips. 3 USDT0 a time, never above 95, OKB to my wallet.'],
  ['ai', 'I\'ll set up a Latch Smart vault: 3 USDT0 per buy, 6 on a 10% dip, 9 on a 20% dip, never above 95.'],
  ['tool', 'latch create --dir buy --mode smart --base 3 --ref 82.8 --limit 95 --savings 0xYourWallet'],
  ['ai', 'Please approve it in your OKX Agentic Wallet.'],
  ['sys', 'You approved it in OKX Agentic Wallet'],
  ['ai', 'Your vault is live. Add USDT0 with latch fund when you like; Latch\'s agent does the rest.'],
];

let waysEl = null;
export function waysNode() {
  if (waysEl) return waysEl;
  waysEl = el(`<div class="ways">
    <div class="ways-tabs" role="tablist" aria-label="Ways to use Latch">
      <button role="tab" aria-selected="true" data-w="web">Website</button>
      <button role="tab" aria-selected="false" data-w="term">Terminal</button>
      <button role="tab" aria-selected="false" data-w="ai">AI agent</button>
    </div>
    <div class="ways-pane" data-p="web" role="tabpanel">
      <ol class="ways-steps">
        <li><b>Pick a job and a strategy</b><span>Buy OKB or take profit; steady, dips only, smart or ladder.</span></li>
        <li><b>Read one sentence</b><span>Latch spells out exactly what your vault will do, with your limits.</span></li>
        <li><b>Sign once, add funds</b><span>Then Latch's agent checks every minute and the chip decides.</span></li>
      </ol>
      <p class="ways-cta"><a class="btn primary" href="#/demo">Try it with play money</a> <a class="btn quiet" href="#/create?buy">Create a vault</a></p>
    </div>
    <div class="ways-pane" data-p="term" role="tabpanel" hidden>
      <pre class="term" aria-label="Latch's command-line tool, an animated example"><code></code></pre>
      <p class="fine">Real commands; output shortened. <code>market</code> and <code>try</code> need no wallet. Changes are only prepared: your OKX Agentic Wallet signs them. <a href="#/agents">All commands</a></p>
    </div>
    <div class="ways-pane" data-p="ai" role="tabpanel" hidden>
      <div class="chat" aria-live="polite"></div>
      <p class="fine">Give any AI agent the Latch skill (<code>npx skills add sollid-web/latch</code>). GitHub Copilot and Manus created and checked Latch vaults this way on mainnet. <a href="#/agents">How agents use Latch</a></p>
    </div>
  </div>`);
  wireWays(waysEl);
  return waysEl;
}

function wireWays(root) {
  let timers = [];
  const clear = () => { timers.forEach(clearTimeout); timers = []; };
  const later = (ms, fn) => timers.push(setTimeout(fn, ms));
  const code = root.querySelector('.term code'), chat = root.querySelector('.chat');
  const esc = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  const playTerm = () => {
    code.innerHTML = '';
    if (reduced()) { code.innerHTML = TERM.map(([k, t]) => `<span class="${k === 'c' ? 'tc' : 'to'}">${k === 'c' ? '$ ' : ''}${esc(t)}</span>`).join('\n'); return; }
    let at = 300;
    TERM.forEach(([k, t]) => {
      if (k === 'o') { later(at, () => { code.insertAdjacentHTML('beforeend', `<span class="to">${esc(t)}</span>\n`); }); at += 420; return; }
      later(at, () => code.insertAdjacentHTML('beforeend', '<span class="tc">$ <i></i></span>'));
      for (let n = 1; n <= t.length; n++) later(at + 120 + n * 22, () => { const i = code.querySelector('.tc:last-of-type i'); if (i) i.textContent = t.slice(0, n); });
      at += 120 + t.length * 22 + 380;
      later(at - 200, () => code.insertAdjacentHTML('beforeend', '\n'));
    });
    later(at + 5000, playTerm);
  };
  const playChat = () => {
    chat.innerHTML = '';
    const add = ([who, t]) => chat.insertAdjacentHTML('beforeend', `<p class="msg ${who}">${who === 'tool' ? `<code>${esc(t)}</code>` : esc(t)}</p>`);
    if (reduced()) { CHAT.forEach(add); return; }
    let at = 300; CHAT.forEach((m) => { later(at, () => add(m)); at += m[0] === 'you' ? 1500 : 1300; });
    later(at + 5000, playChat);
  };
  const open = (w) => {
    clear();
    root.querySelectorAll('[role=tab]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.w === w)));
    root.querySelectorAll('.ways-pane').forEach((p) => { p.hidden = p.dataset.p !== w; });
    if (w === 'term') playTerm(); if (w === 'ai') playChat();
  };
  root.addEventListener('click', (e) => { const t = e.target.closest('[role=tab]'); if (t) open(t.dataset.w); });
  root.addEventListener('keydown', (e) => {
    const tabs = [...root.querySelectorAll('[role=tab]')]; const i = tabs.indexOf(document.activeElement); if (i < 0) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { const n = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length]; n.focus(); open(n.dataset.w); }
  });
}
