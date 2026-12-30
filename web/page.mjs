// What Latch's own pages share (simulator, journey): colours, type, buttons, and the bar at the top.
export const LOOK = `:root{--substrate:#0c1714;--mask:#11211d;--mask-2:#172c26;--line:#23403a;--line-2:#2f5249;--paper:#e9f1ec;--soft:#c9d8d1;--muted:#93a89f;--gold:#e3b04b;--gold-hi:#f2c86d;--gold-ink:#1b1405;--deny:#ff8a70;
  --latch:#c98500;--other:#3987e5;--sans:"IBM Plex Sans",system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;color-scheme:dark}
*{box-sizing:border-box;margin:0;padding:0}
html{background:var(--substrate);-webkit-text-size-adjust:100%}
body{color:var(--soft);font:400 1rem/1.6 var(--sans);-webkit-font-smoothing:antialiased}
a{color:var(--gold-hi);text-underline-offset:3px}a:hover{color:#fff}
button,input,select{font:inherit;color:inherit}
:focus-visible{outline:2px solid var(--gold-hi);outline-offset:3px;border-radius:4px}
h1,h2,h3,b,th{color:var(--paper)}h1,h2,h3,b,th{font-weight:600}
.top{border-bottom:1px solid var(--line)}
.top>div,main{max-width:1180px;margin:0 auto;padding:0 24px}
.top>div{height:64px;display:flex;align-items:center;justify-content:space-between;gap:16px}
.mark{display:flex;align-items:center;gap:10px;min-height:44px;color:var(--gold);text-decoration:none;font-weight:700;font-size:1.15rem}.mark span{color:var(--paper)}
.btn{display:inline-flex;align-items:center;justify-content:center;min-height:46px;padding:0 20px;border-radius:6px;border:1px solid var(--line-2);background:none;color:var(--paper);font-weight:600;text-decoration:none;cursor:pointer}.btn:hover{border-color:var(--gold);color:var(--paper)}
.btn.main{background:var(--gold);border-color:var(--gold);color:var(--gold-ink)}.btn.main:hover{background:var(--gold-hi);color:var(--gold-ink)}
.top .btn{min-height:44px;font-size:.95rem}
.intro{padding:44px 0 32px}h1{font-size:clamp(2rem,4.6vw,3.1rem);line-height:1.06;letter-spacing:-.025em;max-width:20ch;text-wrap:balance}
.intro p{margin-top:14px;font-size:1.13rem;max-width:62ch}
`;
export const TOP = `<header class="top"><div><a class="mark" href="/" aria-label="Latch home"><svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="3" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8 3v4M12 3v4M16 3v4M8 17v4M12 17v4M16 17v4M3 8h4M3 12h4M3 16h4M17 8h4M17 12h4M17 16h4" stroke="currentColor" stroke-width="1.6"/><rect x="8.5" y="8.5" width="7" height="7" rx="1" fill="currentColor"/></svg><span>Latch</span></a><a class="btn" href="/">Open the app</a></div></header>`;
