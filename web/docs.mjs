// The user guide at okblatch.xyz/docs, written by scripts/build-web.mjs into public/docs.html.
// Live pairs, minimums and addresses come from the site's config, and the strategy table is the taped-out circuit's own
// answers, so the guide says what is deployed. The rules it describes are the ones in contracts/LatchVault.sol.
import { formatUnits } from 'viem';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/* ---------- Diagram 1: the whole operation, drawn twice (wide and phone) from the same words ---------- */
const box = (x, y, w, h, title, lines, cls = '') => `<g class="${cls}"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10"/>
  <text class="t" x="${x + w / 2}" y="${y + (h - lines.length * 19) / 2 + 6}">${esc(title)}</text>
  ${lines.map((l, i) => `<text x="${x + w / 2}" y="${y + (h - lines.length * 19) / 2 + 26 + i * 19}">${esc(l)}</text>`).join('')}</g>`;
// arrowheads have their own ids in each drawing: one defined in the hidden drawing would not show in the visible one
const wireIn = (id) => (d, kind) => `<path class="${kind}" d="${d}" marker-end="url(#${id}-${kind})"/>`;
const dot = (x, y, n) => `<g class="n"><circle cx="${x}" cy="${y}" r="13"/><text x="${x}" y="${y + 5}">${n}</text></g>`;
const note = (x, y, t, a = 'middle') => `<text class="w" x="${x}" y="${y}" style="text-anchor:${a}">${esc(t)}</text>`;
const markers = (id) => `<defs>${['money', 'ask'].map((k) => `<marker id="${id}-${k}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path class="m-${k}" d="M0 0 10 5 0 10z"/></marker>`).join('')}</defs>`;
const mapWide = (wire = wireIn('mw')) => `<svg class="map wide" viewBox="0 0 960 480" role="img" aria-labelledby="map-t">${markers('mw')}
  ${wire('M210 215H345', 'money')}${wire('M345 262H210', 'money')}
  ${wire('M425 165V101', 'ask')}${wire('M515 101V165', 'ask')}
  ${wire('M470 385V316', 'ask')}
  ${wire('M595 240H735', 'money')}${wire('M835 286V384', 'money')}
  ${box(20, 190, 190, 100, 'Your wallet', ['you hold the keys'])}
  ${box(345, 165, 250, 150, 'Your vault', ['holds your money', 'enforces your limits', 'only you can withdraw'], 'main')}
  ${box(370, 20, 200, 80, 'Strategy chip', ['circuit #2, on chain'], 'chip')}
  ${box(370, 385, 200, 80, 'Latch’s agent', ['checks every minute'])}
  ${box(735, 194, 200, 92, 'Uniswap pool', ['swaps at market price'])}
  ${box(735, 385, 200, 80, 'Savings wallet', ['fixed forever by you'], 'main')}
  ${dot(277, 215, 1)}${note(277, 192, 'create and fund')}${note(277, 285, 'withdraw any time')}
  ${dot(470, 350, 2)}${note(488, 355, 'time to trade?', 'start')}
  ${dot(425, 133, 3)}${note(406, 138, 'the facts', 'end')}${dot(515, 133, 4)}${note(534, 138, 'wait, 1×, 2× or 3×', 'start')}
  ${dot(665, 240, 5)}${note(665, 217, 'swap')}
  ${dot(835, 335, 6)}${note(816, 340, 'output', 'end')}</svg>`;
const mapTall = (wire = wireIn('mt')) => `<svg class="map tall" viewBox="0 0 350 640" role="img" aria-labelledby="map-t">${markers('mt')}
  ${wire('M40 80V163', 'money')}${wire('M155 165V82', 'money')}
  ${wire('M180 195H217', 'ask')}${wire('M218 232H182', 'ask')}
  ${wire('M218 318H182', 'ask')}
  ${wire('M92 360V443', 'money')}${wire('M92 520V563', 'money')}
  ${box(5, 5, 175, 75, 'Your wallet', ['you hold the keys'])}
  ${box(5, 165, 175, 195, 'Your vault', ['holds your money', 'enforces limits', 'only you withdraw'], 'main')}
  ${box(218, 165, 127, 95, 'Chip', ['circuit #2,', 'on chain'], 'chip')}
  ${box(218, 280, 127, 80, 'Agent', ['every minute'])}
  ${box(5, 445, 175, 75, 'Uniswap pool', ['market price'])}
  ${box(5, 565, 175, 70, 'Savings wallet', ['fixed by you'], 'main')}
  ${dot(40, 118, 1)}${note(60, 110, 'create', 'start')}${note(60, 136, 'and fund', 'start')}${note(170, 123, 'withdraw any time', 'start')}
  ${dot(200, 318, 2)}${dot(200, 180, 3)}${dot(200, 247, 4)}
  ${dot(92, 400, 5)}${note(112, 405, 'swap', 'start')}${dot(92, 541, 6)}${note(112, 546, 'output', 'start')}</svg>`;

export function renderDocs({ config, chip, fonts, script }) {
  const { MODES, DEPTHS, VOLS, curve, GATE_COUNT } = chip;
  const link = (addr, text) => `<a href="${config.explorer}/address/${addr}" target="_blank" rel="noopener">${esc(text || addr)}</a>`;
  const pairs = [{ base: { name: 'OKB', symbol: 'WOKB', decimals: 18, wrapsOkb: true }, quote: { symbol: 'USDT0', decimals: 6 }, minBuy: '1000000', minSell: '10000000000000000', factory: config.factory2, depositor: config.depositor }, ...(config.pairs || [])];
  const list = (xs, w = 'and') => (xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} ${w} ${xs.at(-1)}`);
  const uniq = (xs) => [...new Set(xs)];
  const assets = uniq(pairs.map((p) => p.base.name)), dollars = uniq(pairs.map((p) => p.quote.symbol));
  const minBuy = (p) => `${formatUnits(BigInt(p.minBuy), p.quote.decimals)} ${p.quote.symbol}`;
  const minSell = (p) => `${formatUnits(BigInt(p.minSell), p.base.decimals)} ${p.base.name}`;
  const table = (head, rows, cls = '') => `<div class="scroll" tabindex="0" role="region" aria-label="${esc(head.join(', '))}"><table class="${cls}"><thead><tr>${head.map((h) => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c, i) => (i ? `<td${/^[1-3]×$/.test(c) ? ` class="k${c[0]}"` : ''}>${c}</td>` : `<th scope="row">${c}</th>`)).join('')}</tr>`).join('')}</tbody></table></div>`;
  const chipTable = (vol) => table(['Strategy', 'No move', ...DEPTHS.slice(1).map((d) => d.replace(' or more', '+'))], MODES[0].map((m, i) => [i === 1 ? 'Dips or Rises only' : m.name, ...curve(i, vol).map((k) => (k ? k + '×' : 'wait'))]), 'chipt');

  const sections = [
    ['overview', 'What Latch is', `
      <p class="lead">Latch buys ${list(assets, 'or')} when the price dips, or takes profit when it rises, by rules you set once. Your money sits in a vault on X Layer that belongs to your wallet. Nobody else can withdraw from it, Latch included.</p>
      <figure><figcaption id="map-t"><b>How Latch works, from your wallet to your savings.</b> Gold lines are money. Green dashed lines are questions and answers.</figcaption>${mapWide()}${mapTall()}</figure>
      <ol class="num">
        <li><b>You create a vault and fund it.</b> You choose the strategy, the limits and the one wallet that receives the results.</li>
        <li><b>Latch’s agent asks the vault, about once a minute, whether to trade.</b> The agent can ask. It cannot decide, withdraw or change a rule.</li>
        <li><b>The vault sends the facts to the chip:</b> seven safety checks, how far the price has moved, how jumpy the market is, and your strategy.</li>
        <li><b>The chip answers:</b> wait, or trade 1×, 2× or 3× your base amount. The chip is TapeOut circuit #2, ${GATE_COUNT} logic gates stored on X Layer. Nobody can change it.</li>
        <li><b>The vault checks the same rules again in its own code,</b> then swaps on Uniswap.</li>
        <li><b>The result goes straight to your savings wallet.</b> It does not stop in the vault or pass through Latch.</li>
      </ol>
      <h3>What you can trade</h3>
      ${table(['Pair', 'Buy vault holds', 'Take Profit vault holds', 'Smallest trade'], pairs.map((p) => [`${p.base.name}/${p.quote.symbol}`, p.quote.symbol, p.base.wrapsOkb ? 'WOKB (wrapped OKB)' : p.base.symbol, `${minBuy(p)} or ${minSell(p)}`]))}`],

    ['before', 'Before you start', `
      <ul>
        <li><b>A wallet that supports X Layer</b> (chain 196). OKX Wallet, MetaMask, Bitget Wallet, Trust Wallet and other WalletConnect wallets work, if they support X Layer.</li>
        <li><b>A little OKB on X Layer for network fees.</b> Each action you take costs less than $0.01. Latch’s agent pays the network fee on trades.</li>
        <li><b>Something to put in the vault.</b> To buy: ${list(dollars, 'or')}. To take profit: ${list(assets, 'or')}.</li>
      </ul>
      <p>No sign-up, email or account is needed. If you want to look around first, the <a href="/simulator">Simulator</a> runs a plan through real past prices, <a href="/#/demo">Demo</a> runs the whole journey with play money, and <a href="/#/try">Try it</a> shows what the real chip would answer right now. Neither needs a wallet.</p>`],

    ['quickstart', 'Quick start', `
      <ol class="num">
        <li><b>Connect your wallet.</b> Open <a href="/">okblatch.xyz</a> and choose Connect wallet. Connecting only shares your address.</li>
        <li><b>Open <a href="/#/create">Create</a> and pick a goal:</b> buy, or take profit.</li>
        <li><b>Pick a strategy.</b> Smart is already selected.</li>
        <li><b>Check the amounts.</b> The page fills in sensible starting values. Look hardest at the wallet that receives the output, because it can never be changed.</li>
        <li><b>Review, then choose Create my vault</b> and approve in your wallet.</li>
        <li><b>Add funds.</b> Start small. The vault begins checking for trades within about a minute.</li>
      </ol>
      <p>Follow it from <a href="/#/vaults">My vaults</a>. A vault can wait for days without trading. That is normal when your rules say to wait.</p>`],

    ['settings', 'Every setting explained', `
      ${table(['Setting', 'What it does', 'Starting value', 'Change later?'], [
        ['Goal', 'Buy spends your dollar token on the asset. Take profit sells the asset for your dollar token. One vault does one job.', 'Buy', 'No. Create another vault'],
        ['What to trade', 'The pair the vault trades.', pairs[0].base.name + '/' + pairs[0].quote.symbol, 'No. Create another vault'],
        ['Strategy', 'How the chip sizes each trade. See <a href="#strategies">Strategies</a>.', 'Smart', 'Yes'],
        ['Base amount per trade', 'The size of a 1× trade. The chip can make it 2× or 3×.', 'Buy: 2 dollars. OKB sale: 0.02 OKB', 'Yes, up to your per-trade limit'],
        ['How often, at most', 'The shortest gap between two trades: hour, day, week, or whenever the chip allows.', 'Every day', 'Yes'],
        ['Reference price', 'The price that dips and rises are measured from.', 'The price now', 'Yes'],
        ['Never pay more than (Buy)', 'A ceiling. No buying while the 30-minute average is above it.', 'About 20% above the price now', 'Yes'],
        ['Never sell under (Take profit)', 'A floor. No selling while the 30-minute average is below it.', 'The price now', 'Yes'],
        ['Most per trade', 'A hard limit on one trade.', 'Base amount × the strategy’s largest size', 'Not in the app. It can never be raised'],
        ['Most per day', 'A hard limit on one day. Days start at midnight UTC.', 'Same as most per trade', 'Not in the app. It can never be raised'],
        ['Send to', 'Your savings wallet: the only place results can go.', 'The wallet you connected', '<b>Never</b>'],
        ['Use my own agent', 'Your own bot triggers trades in place of Latch’s. It gets the same limits and pays its own network fees.', 'Off', 'Not in the app']
      ])}
      <div class="tip"><p><b>Limits only go down.</b> That way nobody who gets hold of an agent key can raise what your vault may spend. If you need higher limits, withdraw and create a new vault.</p></div>`],

    ['strategies', 'Strategies', `
      <dl class="defs">
        <div><dt>Steady</dt><dd>The same amount every time, whatever the move. It still respects your ceiling or floor.</dd></div>
        <div><dt>Dips only / Rises only</dt><dd>1× when the price is on the right side of your reference. Otherwise it waits.</dd></div>
        <div><dt>Smart</dt><dd>1× every time, growing to 2× from a 10% move and 3× from a 20% move.</dd></div>
        <div><dt>Ladder</dt><dd>Waits for a 5% move, then trades 1×. It trades 2× from 15% and 3× from 30%.</dd></div>
      </dl>
      <h3>What the chip answers</h3>
      <p>For a Buy vault the columns are how far the price is below your reference. For Take Profit, how far above. These are the circuit’s own answers in a ${VOLS[0]} market with every safety check passing.</p>
      ${chipTable(0)}
      <h3>When the market is jumpy</h3>
      <p>The chip compares the live price with its 30-minute average. When they are about 0.35% to 0.6% apart, Smart and Ladder drop to 1×. Above about 0.6% they wait. Above about 1%, no strategy trades.</p>
      <h3>Example</h3>
      <p>You make a Smart Buy vault with a base amount of 2 USDT0, a reference of $100 and room for 6 USDT0 per trade and per day. OKB’s 30-minute average is $88, which is 12% below your reference, and the market is calm. The chip answers 2×, so the vault buys with 4 USDT0. At $78, 22% below, it would answer 3× and use 6 USDT0.</p>`],

    ['funding', 'Adding money', `
      <h3>From the app</h3>
      <p>Enter an amount and choose Add. The first time, your wallet asks for two approvals: one lets Latch’s deposit helper move that token, and one makes the deposit. The helper can only move your own tokens, only into a Latch vault, and only when you ask. Your wallet may label it “Approve Unknown” because it has no name for the address. Check it against <a href="#addresses">Addresses</a>.</p>
      <h3>From your wallet app</h3>
      <ol class="num">
        <li>Copy the vault’s own address from My vaults. It is different from your wallet’s address.</li>
        <li>In your wallet, send the token the vault holds, on the <b>X Layer</b> network, to that address.</li>
        <li>Come back and choose Refresh.</li>
      </ol>
      <p>OKX Wallet refuses some plain transfers on X Layer when a website asks for them. If one way shows an error, use the other.</p>
      ${assets.includes('OKB') ? `<h3>OKB and WOKB</h3><p>Uniswap trades WOKB, the wrapped form of OKB. One WOKB is always worth one OKB. If you take profit on OKB and hold plain OKB, choose <b>Wrap OKB → WOKB</b> on the Add funds step first. When you buy OKB, it reaches your savings wallet as WOKB, and you can unwrap it any time in a wallet or app that supports wrapping. Add the WOKB token in your wallet to see it.</p>` : ''}
      <h3>How much is enough?</h3>
      <p>The fee is paid on top of the trade, so a vault needs the smallest trade plus the fee. At the 1% rate, a ${minBuy(pairs[0])} trade needs ${(Number(formatUnits(BigInt(pairs[0].minBuy), pairs[0].quote.decimals)) * 1.01).toFixed(2)} ${pairs[0].quote.symbol}. The app warns you before you add an amount that could never trade.</p>`],

    ['trade', 'What happens before a trade', `
      <p>Every check runs again for every trade. If any step says no, nothing moves and the agent asks again later.</p>
      <ol class="gatepath">
        ${[['The agent compares prices', 'At least two major exchanges must answer, and Uniswap’s 30-minute average must be within 2% of them.', 'No trade this time'],
          ['The vault gathers seven safety facts', 'Not paused. Called by its own agent. Output goes to your savings wallet. Price inside your limit and steady. Size inside your per-trade limit. Inside today’s limit and spacing. Enough money for the trade and the fee.', 'The chip says no'],
          ['The chip picks the size', 'It weighs those facts with the price move, the jumpiness and your strategy.', 'Wait'],
          ['The vault caps the size', 'It cuts the trade to your per-trade limit, what is left of today’s limit, and what the vault can pay.', 'Below the smallest trade: wait'],
          ['The vault checks the rules itself', 'Its own code repeats the checks, so a faulty chip could not push a trade through.', 'The transaction is cancelled'],
          ['The swap must pay enough', 'Your savings wallet must receive at least the minimum the vault worked out from the average price, less 1% slippage, and still inside your ceiling or floor.', 'The whole trade is undone']]
          .map(([t, d, no]) => `<li><div><b>${t}</b><p>${d}</p></div><span class="no"><span class="vh">If not: </span>${no}</span></li>`).join('')}
        <li class="done"><div><b>Traded</b><p>The result is in your savings wallet, and the trade is public in <a href="/#/activity">Activity</a>.</p></div></li>
      </ol>
      <p>You can audit any trade yourself. In Activity, choose <b>Check this trade</b> to see the exact facts the chip received, re-run the circuit in your browser, and ask the live chip the same question.</p>`],

    ['manage', 'Managing a vault', `
      ${table(['Button', 'What happens'], [
        ['Add', 'Puts more money in. Your settings stay the same.'],
        ['Pause', 'Stops all trading until you resume. You can still withdraw.'],
        ['Resume', 'Trading can start again on the next check.'],
        ['Change strategy', 'Changes the strategy, base amount, reference price, ceiling or floor, and spacing.'],
        ['Withdraw all', 'Sends everything in the vault to your connected wallet. It works while paused. The vault stays open, so you can fund it again.']
      ])}
      <p>Each button sends a transaction that you approve in your wallet. <b>Withdraw all</b> returns only what is still in the vault. What has already been bought or sold is in your savings wallet.</p>
      <h3>What the status line means</h3>
      ${table(['The vault says', 'Meaning', 'What to do'], [
        ['Buying or Selling', 'The chip says yes. The agent trades within about a minute.', 'Nothing'],
        ['Waiting: not below (or above) the reference', 'The price has not moved far enough for your strategy.', 'Nothing, or change the reference price'],
        ['Waiting: above your ceiling, or under your floor', 'The price is outside the limit you set, or moving too fast.', 'Nothing, or change the limit'],
        ['The market is very jumpy', 'Smart and Ladder are waiting for calm.', 'Nothing'],
        ['Next trade possible in…', 'Your spacing has not passed yet.', 'Nothing'],
        ['Today’s limit is used', 'The daily limit resets at midnight UTC.', 'Nothing'],
        ['The vault holds less than the smallest trade needs', 'Too little money for a trade and its fee.', 'Add funds, or withdraw'],
        ['Paused', 'You paused it.', 'Resume when you are ready']
      ])}`],

    ['fees', 'Fees', `
      ${table(['Traded by this vault so far', 'Latch fee per trade'], [['Under $1,000', '1%'], ['$1,000 to $5,000', '0.75%'], ['$5,000 to $20,000', '0.5%'], ['Over $20,000', '0.25%']])}
      <ul>
        <li>The fee is charged only when a trade happens. Creating, funding, pausing and withdrawing have no Latch fee.</li>
        <li>It is paid on top of the trade, in the token the vault holds. A 2 USDT0 buy at 1% takes 2.02 USDT0 from the vault. A 0.02 OKB sale takes 0.0202 OKB.</li>
        <li>Each vault counts its own volume. Two vaults do not add up.</li>
        <li>Your ceiling or floor applies to the swap price, so your all-in price can be worse than it by up to the fee.</li>
        <li>Uniswap’s pool keeps its own 0.05%, already inside the swap price.</li>
        <li>You pay the network fee for your own actions. Latch’s agent pays it for trades.</li>
      </ul>`],

    ['dos', 'Do and don’t', `
      <div class="dd">
        <div class="do"><h3>Do</h3><ul>
          <li>Try the demo first, then start with an amount you can afford to lose.</li>
          <li>Check the savings address character by character before you create the vault.</li>
          <li>Use a savings wallet whose keys you hold.</li>
          <li>Set a ceiling or floor you would really accept.</li>
          <li>Keep a little OKB in your wallet so you can always withdraw.</li>
          <li>Check what your wallet shows before you approve, every time.</li>
          <li>Pause before you withdraw if you also want trading to stop.</li>
          <li>Back up your wallet’s recovery phrase offline.</li>
        </ul></div>
        <div class="dont"><h3>Don’t</h3><ul>
          <li>Don’t share your recovery phrase or private key. Latch never asks for it, on the site, in Telegram or anywhere else.</li>
          <li>Don’t use an exchange deposit address as your savings wallet. The exchange may not credit the token, and the address can never be changed.</li>
          <li>Don’t send tokens to a vault on another network. They will not reach it.</li>
          <li>Don’t send a token the vault does not trade. The vault cannot use it, and the app may not be able to return it.</li>
          <li>Don’t send money to the chip, the factory or the deposit helper. Only a vault’s own address holds your money.</li>
          <li>Don’t expect a trade every day. Waiting is part of the strategy.</li>
          <li>Don’t trust a link in a private message. Type okblatch.xyz yourself.</li>
          <li>Don’t treat Latch as financial advice or a promise of profit.</li>
        </ul></div>
      </div>`],

    ['safety', 'Safety and risks', `
      ${table(['Who can…', 'You', 'The agent', 'Latch'], [
        ['Withdraw your money', 'Yes', 'No', 'No'],
        ['Pause or resume the vault', 'Yes', 'No', 'No'],
        ['Change strategy, ceiling or floor', 'Yes', 'No', 'No'],
        ['Raise your limits', 'No', 'No', 'No'],
        ['Change the savings wallet', 'No', 'No', 'No'],
        ['Trigger a trade your rules allow', 'With your own agent', 'Yes', 'Through its agent'],
        ['Switch off an agent key for every vault', 'No', 'No', 'Yes. It can only stop trades']
      ], 'who')}
      <h3>If an agent key is stolen</h3>
      <p>The thief could only trigger trades your rules already allow, with the result still going to your savings wallet. Picking a bad moment on purpose could cost you about 2% of each trade on the standard settings.</p>
      <h3>If Latch or this site goes away</h3>
      <p>Your money stays in your vault and only your wallet can take it out. Trading stops without the agent. You can still withdraw from the copy of the app stored on X Layer${config.deweb ? ` (<a href="${esc(config.deweb.url)}" target="_blank" rel="noopener">${esc(config.deweb.name)}</a>)` : ''} or with the command-line tool.</p>
      <h3>What Latch does not protect you from</h3>
      <ul>
        <li><b>The market.</b> The price can keep falling after you buy, or keep rising after you sell. You can lose money.</li>
        <li><b>Bugs.</b> The contracts are open source, tested and reviewed, but they have not had a professional audit.</li>
        <li><b>Losing your wallet.</b> The vault answers only to it. Nobody can recover it for you.</li>
        <li><b>A wrong savings address.</b> It cannot be corrected, so results sent there may be lost.</li>
      </ul>
      <p>The full account, with the tests behind it, is on the app’s <a href="/#/safety">Safety</a> page.</p>`],

    ['telegram', 'Latch in Telegram', `
      <p>Open <a href="https://t.me/okblatchbot" target="_blank" rel="noopener">@okblatchbot</a> and choose <b>Open Latch</b>. It is the same app, with your own wallet. Approve requests in your wallet app, then return to Telegram.</p>
      ${table(['Command', 'What you get'], [
        ['/market', 'The price now'], ['/trades', 'The latest Latch trades'], ['/vaults 0x…', 'The vaults a wallet owns'],
        ['/watch 0x…', 'A message whenever that wallet’s vaults trade'], ['/unwatch', 'Stops those messages']])}
      <p>The commands need only a public wallet address. They read public data and cannot touch a vault.</p>`],

    ['agents', 'AI agents and the command line', `
      <p>With the OKX Agentic Wallet, an AI assistant can create and manage vaults when you ask in plain words. The wallet keeps the keys, and you confirm every step that moves money. Add the skill:</p>
      <pre tabindex="0"><code>npx skills add sollid-web/latch</code></pre>
      <p>The same tool works without AI. Reading needs no wallet:</p>
      <pre tabindex="0"><code>npx -y latch-xlayer pairs
npx -y latch-xlayer market
npx -y latch-xlayer try --dir buy --mode smart --ref 85 --limit 95 --base 1
npx -y latch-xlayer vaults --owner 0xYourWallet
npx -y latch-xlayer status --vault 0xYourVault</code></pre>
      <p><code>create</code>, <code>fund</code>, <code>wrap</code>, <code>pause</code>, <code>resume</code>, <code>strategy</code> and <code>withdraw</code> only prepare a transaction for your wallet to sign. The tool never holds a private key. Add <code>--pair</code> to choose a pair, and run <code>latch-xlayer --help</code> for every option.</p>`],

    ['help', 'Fixing problems', `
      <div class="faq">
      ${[['My wallet will not connect', 'Make sure the wallet supports X Layer. On a phone, open the wallet app’s own browser (often called Discover), go to okblatch.xyz there and connect.'],
        ['My wallet refuses every transaction', 'Check that it holds a little OKB on X Layer for network fees, and that it is on the X Layer network.'],
        ['My wallet shows an error when I add funds', 'Send the token from your wallet app to the vault’s own address instead. See <a href="#funding">Adding money</a>.'],
        ['I added money and the balance has not changed', 'Wait a minute and choose Refresh. If it still has not changed, open the transaction on OKLink and check that the network was X Layer and the address was the vault’s.'],
        ['My vault is not trading', 'Read the status line on the vault: it names the reason. The most common are a price that has not moved far enough, and too little money for the smallest trade plus the fee.'],
        ['The status says Buying or Selling but no trade appears', 'The agent also compares Uniswap with major exchanges and holds back when they disagree. It asks again on later checks.'],
        ['I cannot see the OKB my vault bought', 'It arrives in your savings wallet as WOKB. Add the WOKB token in your wallet to see it.'],
        ['I want higher limits or a different savings wallet', 'Neither can be changed on an existing vault. Withdraw, then create a new vault.'],
        ['I see a retired vault', 'It was made with an earlier version and no longer trades. Choose Withdraw all, then create a new vault if you like.'],
        ['I found a bug, or need help', `Open an issue on <a href="${config.repo}/issues" target="_blank" rel="noopener">GitHub</a>. Issues are public, so never include a recovery phrase or private key.`]]
        .map(([q, a]) => `<details><summary>${q}</summary><p>${a}</p></details>`).join('')}
      </div>`],

    ['words', 'Words used here', `
      <dl class="defs">
        ${[['Agent', 'A program that asks vaults whether to trade. It can trigger a trade and nothing else.'],
          ['Base amount', 'The size of a 1× trade.'],
          ['Ceiling and floor', 'The highest price a Buy vault pays, and the lowest a Take Profit vault accepts.'],
          ['Chip', 'TapeOut circuit #2: a small logic circuit stored on X Layer that decides the size of every trade.'],
          ['Network fee', 'The small amount of OKB X Layer charges for a transaction, also called gas.'],
          ['Reference price', 'The price your strategy measures dips and rises from.'],
          ['Savings wallet', 'The wallet that receives every trade’s result.'],
          ['Slippage', 'The difference between the expected price and the price a swap really gets.'],
          ['30-minute average', 'Uniswap’s average price over the last half hour. Harder to manipulate than the live price.'],
          ['Vault', 'A contract that holds your money and trades only by your rules.'],
          ['X Layer', 'The blockchain Latch runs on, chain 196.']]
          .map(([t, d]) => `<div><dt>${t}</dt><dd>${d}</dd></div>`).join('')}
      </dl>`],

    ['addresses', 'Addresses', `
      <p>All on X Layer mainnet. Compare these with what your wallet shows. Each link opens the contract on OKLink.</p>
      ${table(['Contract', 'Address'], [
        ['Strategy chip (TapeOut processor)', link(config.processor)],
        ...pairs.flatMap((p) => { const n = `${p.base.name}/${p.quote.symbol}`; return [[`${n} vault factory`, link(p.factory)], [`${n} deposit helper`, link(p.depositor)]]; })
      ], 'addr')}
      <h3>Official links</h3>
      <ul>
        <li>App: <a href="/">okblatch.xyz</a></li>
        ${config.deweb ? `<li>On-chain copy: <a href="${esc(config.deweb.url)}" target="_blank" rel="noopener">${esc(new URL(config.deweb.url).host)}</a></li>` : ''}
        <li>Telegram: <a href="https://t.me/okblatchbot" target="_blank" rel="noopener">@okblatchbot</a></li>
        <li>Source code: <a href="${config.repo}" target="_blank" rel="noopener">${esc(config.repo.replace('https://', ''))}</a></li>
        ${config.npm ? `<li>Command-line tool: <a href="${esc(config.npm)}" target="_blank" rel="noopener">latch-xlayer on npm</a></li>` : ''}
      </ul>`]
  ];
  const toc = sections.map(([id, t]) => `<li><a href="#${id}">${t}</a></li>`).join('');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Latch user guide</title>
<meta name="description" content="How Latch works and how to use it: creating a vault, strategies, funding, fees, safety, dos and don’ts, and fixing problems.">
<link rel="canonical" href="https://okblatch.xyz/docs">
<link rel="icon" href="/icon.png">
<meta name="theme-color" content="#0c1714">
<style>${fonts}</style>
<style>
:root{--substrate:#0c1714;--mask:#11211d;--mask-2:#172c26;--line:#23403a;--line-2:#2f5249;--paper:#e9f1ec;--soft:#c9d8d1;--muted:#93a89f;--gold:#e3b04b;--gold-hi:#f2c86d;--gold-ink:#1b1405;--pass:#79e0be;--deny:#ff8a70;
  --sans:"IBM Plex Sans",system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;--mono:"IBM Plex Mono",ui-monospace,Menlo,Consolas,monospace}
*{box-sizing:border-box;margin:0;padding:0}
html{background:var(--substrate);scroll-padding-top:84px;-webkit-text-size-adjust:100%}
@media (prefers-reduced-motion:no-preference){html{scroll-behavior:smooth}}
body{color:var(--soft);font:400 1.03rem/1.65 var(--sans);-webkit-font-smoothing:antialiased;overflow-wrap:break-word}
a{color:var(--gold-hi);text-underline-offset:3px}a:hover{color:#fff}
:focus-visible{outline:2px solid var(--gold-hi);outline-offset:3px;border-radius:4px}
b,dt,h1,h2,h3,th{color:var(--paper)}b,dt{font-weight:600}
.top{position:sticky;top:0;z-index:5;background:var(--substrate);border-bottom:1px solid var(--line)}
.top>div{max-width:1180px;margin:0 auto;padding:0 24px;height:64px;display:flex;align-items:center;justify-content:space-between;gap:16px}
.mark{display:flex;align-items:center;gap:10px;min-height:44px;color:var(--gold);text-decoration:none;font-weight:700;font-size:1.15rem}.mark span{color:var(--paper)}
.back{display:inline-flex;align-items:center;min-height:44px;padding:0 18px;border-radius:6px;background:var(--gold);color:var(--gold-ink);font-weight:600;font-size:.95rem;text-decoration:none}.back:hover{background:var(--gold-hi);color:var(--gold-ink)}
.page{max-width:1180px;margin:0 auto;padding:0 24px;display:grid;grid-template-columns:220px minmax(0,1fr);gap:64px}
.toc{position:sticky;top:64px;align-self:start;max-height:calc(100vh - 64px);overflow:auto;padding:56px 0 32px;font-size:.93rem}
.toc ul{list-style:none}.toc a{display:block;padding:5px 0 5px 14px;border-left:2px solid var(--line);color:var(--muted);text-decoration:none}.toc a:hover{color:var(--paper)}.toc a[aria-current]{color:var(--paper);border-color:var(--gold)}
.jump{display:none}
main{padding:52px 0 40px;min-width:0}
h1{font-size:clamp(2.2rem,5vw,3.3rem);line-height:1.05;letter-spacing:-.025em;font-weight:600}
.meta{margin-top:14px;color:var(--muted);font-size:.93rem}.meta button{font:inherit;color:var(--gold-hi);background:none;border:0;text-decoration:underline;text-underline-offset:3px;cursor:pointer}
section{padding-top:60px}h2{font-size:1.75rem;line-height:1.2;letter-spacing:-.015em;font-weight:600;margin-bottom:16px}
h3{font-size:1.12rem;font-weight:600;margin:32px 0 8px}
p,main ul,main ol,.defs{max-width:70ch}p+p{margin-top:12px}.lead{font-size:1.2rem;line-height:1.55;color:var(--paper)}
main ul:not([class]){padding-left:20px;display:grid;gap:8px;margin:12px 0}main li::marker{color:var(--gold)}
.num{padding-left:26px;display:grid;gap:10px;margin:14px 0}.num li::marker{font-weight:600}
figure{margin:32px 0;padding:22px;background:var(--mask);border:1px solid var(--line);border-radius:16px}figcaption{font-size:.93rem;color:var(--muted);margin-bottom:18px}
.map{display:block;width:100%;height:auto;font-family:var(--sans)}.map.tall{display:none;max-width:420px;margin:0 auto}
.map rect{fill:var(--mask-2);stroke:var(--line-2);stroke-width:1.5}.map .main rect{stroke:var(--gold)}.map .chip rect{stroke:var(--pass)}
.map text{fill:var(--soft);font-size:15px;text-anchor:middle}.map .t{fill:var(--paper);font-weight:600;font-size:18px}
.map .w{fill:var(--paper)}
.map path.money,.map path.ask{fill:none;stroke:var(--gold);stroke-width:2.5}.map path.ask{stroke:var(--pass);stroke-dasharray:6 5}.m-money{fill:var(--gold)}.m-ask{fill:var(--pass)}
.map .n circle{fill:var(--paper)}.map .n text{fill:var(--substrate);font-weight:700;font-size:14px}
.scroll{overflow-x:auto;margin:16px 0}table{width:100%;border-collapse:collapse;font-size:.95rem;line-height:1.5}
th,td{text-align:left;vertical-align:top;padding:11px 18px 11px 0;border-bottom:1px solid var(--line)}thead th{color:var(--muted);font-weight:500;font-size:.88rem}tbody th{font-weight:600}
.chipt{min-width:640px}.chipt td,.chipt thead th:not(:first-child){text-align:center;padding:11px 6px;border-left:2px solid var(--substrate)}.chipt td{color:var(--muted)}
.chipt .k1,.chipt .k2,.chipt .k3{font-weight:600;color:var(--paper)}.chipt .k1{background:#3d3a22}.chipt .k2{background:#7d6430}.chipt .k3{background:var(--gold);color:var(--gold-ink)}
.who td{white-space:normal}.addr td{font-family:var(--mono);font-size:.86rem;overflow-wrap:anywhere}
.tip{margin-top:20px;padding:16px 20px;background:var(--mask);border-radius:10px;border:1px solid var(--line)}
.defs{display:grid;margin:12px 0}.defs>div{display:grid;grid-template-columns:190px 1fr;gap:18px;padding:11px 0;border-bottom:1px solid var(--line)}
.gatepath{list-style:none;counter-reset:g;margin:24px 0;max-width:none!important}
.gatepath li{counter-increment:g;position:relative;display:grid;grid-template-columns:minmax(0,1fr) 210px;gap:28px;padding:0 0 26px 52px}
.gatepath li::before{content:counter(g);position:absolute;left:0;top:0;width:30px;height:30px;border-radius:6px;background:var(--mask-2);border:1.5px solid var(--gold);color:var(--paper);font-weight:600;font-size:.9rem;display:grid;place-items:center}
.gatepath li:not(:last-child)::after{content:"";position:absolute;left:14px;top:30px;bottom:0;width:2px;background:var(--gold)}
.gatepath p{margin-top:2px}.gatepath .no{align-self:start;color:var(--deny);font-size:.92rem;line-height:1.4;padding:5px 0 5px 16px;border-left:2px dashed var(--deny)}
.gatepath .done::before{content:"✓";background:var(--pass);border-color:var(--pass);color:var(--substrate)}
.dd{display:grid;grid-template-columns:1fr 1fr;gap:44px}.dd h3{margin:0 0 4px;padding-bottom:10px;font-size:1.25rem;border-bottom:3px solid var(--pass)}.dd .dont h3{border-color:var(--deny)}
.faq details{border-bottom:1px solid var(--line)}.faq summary{cursor:pointer;padding:13px 0;color:var(--paper);font-weight:500}.faq summary::marker{color:var(--gold)}.faq details p{padding:0 0 16px 18px}
pre{margin:12px 0;padding:14px 16px;background:#0a1411;border:1px solid var(--line);border-radius:6px;overflow-x:auto;font:.88rem/1.7 var(--mono);color:var(--paper)}code{font-family:var(--mono);font-size:.92em}pre code{font-size:1em}
footer{margin-top:72px;padding-top:24px;border-top:1px solid var(--line);font-size:.9rem;color:var(--muted)}
.vh{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
@media screen and (max-width:900px){.page{display:block}.toc{display:none}.jump{display:block;margin-top:26px;border:1px solid var(--line-2);border-radius:10px;background:var(--mask)}.jump summary{cursor:pointer;padding:12px 16px;color:var(--paper);font-weight:600}.jump ul{list-style:none!important;padding:0 16px 12px!important;display:block!important;margin:0!important}.jump a{display:block;padding:9px 0}}
@media screen and (max-width:680px){.top>div,.page{padding-left:18px;padding-right:18px}main{padding-top:34px}section{padding-top:48px}
  figure{padding:18px 12px}.map.wide{display:none}.map.tall{display:block}
  .dd{grid-template-columns:1fr;gap:32px}.defs>div{grid-template-columns:1fr;gap:2px}
  .gatepath li{grid-template-columns:1fr;gap:10px;padding-left:46px}
  table:not(.chipt):not(.who) thead{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
  table:not(.chipt):not(.who),table:not(.chipt):not(.who) tbody{display:block}table:not(.chipt):not(.who) tr{display:block;padding:13px 0;border-bottom:1px solid var(--line)}
  table:not(.chipt):not(.who) :is(th,td){display:block;border:0;padding:1px 0}table:not(.chipt):not(.who) td[data-h]::before{content:attr(data-h) ": ";color:var(--muted)}
  .who{font-size:.88rem}.who :is(th,td){padding-right:10px}}
@media print{.chipt{min-width:0}.scroll{overflow:visible}:root{--substrate:#fff;--mask:#fff;--mask-2:#fff;--paper:#000;--soft:#222;--muted:#555;--line:#ccc;--line-2:#888;--gold-hi:#6b4c00;--pass:#0d7a57;--deny:#b3341a}
  .top,.toc,.jump,.meta button{display:none!important}.page{display:block;max-width:none}body{font-size:10.5pt}section{padding-top:26px}figure,tr,.gatepath li,.dd li{break-inside:avoid}h2,h3{break-after:avoid}
  *{-webkit-print-color-adjust:exact;print-color-adjust:exact}.chipt .k1{background:#f6eccf}.chipt .k2{background:#ecd08a}.map .n text{fill:#fff}pre{background:#f5f5f5}}
</style>
</head>
<body>
<header class="top"><div><a class="mark" href="/" aria-label="Latch home"><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8 3v4M12 3v4M16 3v4M8 17v4M12 17v4M16 17v4M3 8h4M3 12h4M3 16h4M17 8h4M17 12h4M17 16h4" stroke="currentColor" stroke-width="1.6"/><rect x="8.5" y="8.5" width="7" height="7" rx="1" fill="currentColor"/></svg><span>Latch</span></a><a class="back" href="/">Back to the app</a></div></header>
<div class="page">
<nav class="toc" aria-label="Contents"><ul>${toc}</ul></nav>
<main>
<h1>Latch user guide</h1>
<p class="meta">Everything Latch does, how to use it, and what to watch for. Reviewed 27 December 2026. <button type="button" id="print">Print or save as PDF</button></p>
<details class="jump"><summary>Contents</summary><ul>${toc}</ul></details>
${sections.map(([id, t, body]) => `<section id="${id}" aria-labelledby="h-${id}"><h2 id="h-${id}">${t}</h2>${body}</section>`).join('\n')}
<footer><p>Latch is an independent project on X Layer, not affiliated with OKX. This guide explains how the software works. It is not financial advice or an offer to invest, and nothing in it promises a return.</p></footer>
</main></div>
<script>${script}</script>
</body></html>`.replace(/<table class="(?!chipt|who)[^"]*"><thead><tr>(.*?)<\/tr><\/thead><tbody>.*?<\/tbody>/gs, (t, head) => {
    // on a phone each row stacks: give every cell its column's name (two-column tables read fine without)
    const names = [...head.matchAll(/<th scope="col">(.*?)<\/th>/g)].map((m) => m[1]);
    return names.length < 3 ? t : t.replace(/<tr><th scope="row">.*?<\/tr>/gs, (r) => { let i = 0; return r.replace(/<td>/g, () => `<td data-h="${names[++i]}">`); });
  });
}
