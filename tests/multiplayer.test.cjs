// Automated multiplayer test (two simulated remote users, relay path).
// Run: node tests/multiplayer.test.cjs [--delay ms] [--jitter ms] [--duplicate 0..1] [--seed n]
// See tests/README.md.
// skull-match online relay, finto Firebase semantica RTDB vera, diretto off.
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path'), http = require('http');
const root = path.join(__dirname, '..');
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.json': 'application/json' };
const server = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split('?')[0]); if (p === '/') p = '/index.html';
  fs.readFile(path.join(root, p), (e, d) => { if (e) { res.writeHead(404); res.end(); } else { res.writeHead(200, { 'Content-Type': types[path.extname(p)] || 'text/plain' }); res.end(d); } });
});
const sleep = ms => new Promise(r => setTimeout(r, ms));
const logs = [];
const N = 7;
function findMove(g) {
  const at = (r, c) => g[r * N + c];
  const isPow = ch => 'hvcsb'.includes(ch) && ch !== undefined && !/[0-9.]/.test(ch);
  // tap power-up first if present (valid move)
  for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) if (isPow(at(r, c))) return { tap: [r, c] };
  const run = a => {
    for (let r = 0; r < N; r++) { let n = 1; for (let c = 1; c < N; c++) { n = a[r * N + c] === a[r * N + c - 1] && /[0-9]/.test(a[r * N + c]) ? n + 1 : 1; if (n >= 3) return true; } }
    for (let c = 0; c < N; c++) { let n = 1; for (let r = 1; r < N; r++) { n = a[r * N + c] === a[(r - 1) * N + c] && /[0-9]/.test(a[r * N + c]) ? n + 1 : 1; if (n >= 3) return true; } }
    // 2x2 square also counts in game (Spark)
    for (let r = 0; r < N - 1; r++) for (let c = 0; c < N - 1; c++) {
      const v = a[r * N + c];
      if (/[0-9]/.test(v) && a[r * N + c + 1] === v && a[(r + 1) * N + c] === v && a[(r + 1) * N + c + 1] === v) return true;
    }
    return false;
  };
  for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) for (const [dr, dc] of [[0, 1], [1, 0]]) {
    const r2 = r + dr, c2 = c + dc; if (r2 >= N || c2 >= N) continue;
    const a = g.split(''); const i = r * N + c, j = r2 * N + c2;
    [a[i], a[j]] = [a[j], a[i]];
    if (run(a)) return { a: [r, c], b: [r2, c2] };
  }
  return null;
}
(async () => {
  await new Promise(r => server.listen(0, r));
  const url = 'http://127.0.0.1:' + server.address().port + '/index.html';
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 900, height: 650 }, reducedMotion: 'reduce' });
  const fake = fs.readFileSync(path.join(__dirname, 'fake-firebase.js'), 'utf8');
  await ctx.addInitScript(() => {
    delete window.RTCPeerConnection;
    window.requestAnimationFrame = cb => setTimeout(() => cb(performance.now()), 50);
    window.__msgs = [];
    try { const bc = new BroadcastChannel('fakefb'); bc.onmessage = m => { try { const s = JSON.stringify(m.data); if (s.includes('"mid"') && s.includes('"g"')) window.__msgs.push(s); } catch (e) {} }; } catch (e) {}
    try { localStorage.setItem('skull-match:sound', 'false'); } catch (e) {}
  });
  const __arg=(n,d)=>{const i=process.argv.indexOf('--'+n);return i>=0?+process.argv[i+1]:d;};
  await ctx.addInitScript(o=>{window.__FAKE_FB__=o;},{delay:__arg('delay',0),jitter:__arg('jitter',0),duplicate:__arg('duplicate',0),seed:__arg('seed',12345)});
  await ctx.route('https://www.gstatic.com/firebasejs/**', r => r.fulfill({ status: 200, contentType: 'text/javascript', headers: { 'Access-Control-Allow-Origin': '*' }, body: fake }));
  async function mkPage(name) {
    const p = await ctx.newPage();
    p.on('console', m => { if ((m.type() === 'error' || m.type() === 'warning') && !/AudioContext/.test(m.text())) logs.push(name + ' console.' + m.type() + ': ' + m.text()); });
    p.on('pageerror', e => logs.push(name + ' PAGEERROR: ' + e.message + (e.stack ? ' | ' + e.stack.split('\n').slice(0, 3).join(' ') : '')));
    await p.goto(url);
    return p;
  }
  const host = await mkPage('HOST'), guest = await mkPage('GUEST');
  const pages = [host, guest];
  await sleep(500);
  await host.click('#btn-online');
  await host.waitForSelector('.ppl-btn.primary', { timeout: 20000 });
  await host.click('.ppl-btn.primary');
  await host.waitForSelector('.ppl-code', { timeout: 30000 });
  const code = (await host.$eval('.ppl-code', e => e.textContent)).trim();
  console.log('CODE', code);
  await guest.click('#btn-online');
  await guest.waitForSelector('.ppl-box .ppl-btn', { timeout: 20000 });
  const btns = await guest.$$('.ppl-box .ppl-btn');
  await btns[1].click();
  await guest.fill('.ppl-input', code);
  await guest.keyboard.press('Enter');
  await sleep(3500);
  const info = async p => p.evaluate(() => ({
    panel: !document.getElementById('overlay').classList.contains('hidden'),
    title: document.getElementById('ov-title').textContent,
    name: document.getElementById('ov-name').textContent,
    text: document.getElementById('ov-text').textContent,
    primary: document.getElementById('ov-primary').textContent,
    live: (document.getElementById('sr-live') || {}).textContent || '',
    msgs: (window.__msgs || []).length,
  }));
  const show = async label => console.log(label, 'HOST', JSON.stringify(await info(host)), 'GUEST', JSON.stringify(await info(guest)));
  await show('join');
  async function latestSnap() {
    return guest.evaluate(() => {
      for (let i = window.__msgs.length - 1; i >= 0; i--) {
        try { const m = JSON.parse(window.__msgs[i]); const v = m && m.v;
          if (v && typeof v === 'object' && 'mid' in v && 'g' in v && 'sc' in v)
            return { mid: v.mid, n: v.n, g: v.g, sc: v.sc, cur: v.cur, rd: v.rd, mv: v.mv, over: !!v.over,
              hasSc: 'sc' in v, scIsArray: Array.isArray(v.sc), hasOver: 'over' in v };
        } catch (e) {}
      }
      return null;
    });
  }
  // geo 900x650: DOM scoreboard on top, board S=500 bx=200 by=122 cs=500/7
  const cellXY = ([r, c]) => [200 + (c + 0.5) * 500 / 7, 122 + (r + 0.5) * 500 / 7];
  async function playMatch(label, firstMid) {
    let actions = 0, lastKey = '', lastProgress = Date.now(), mid = firstMid;
    for (let step = 0; step < 400; step++) {
      const snap = await latestSnap();
      if (!snap || (mid && snap.mid !== mid)) { await sleep(400); continue; }
      mid = snap.mid;
      const key = snap.mid + ':' + snap.n + ':' + snap.cur + ':' + snap.rd + ':' + snap.mv + ':' + snap.over;
      if (key !== lastKey) { lastKey = key; lastProgress = Date.now(); }
      if (snap.over) {
        const h = await info(host), g = await info(guest);
        if (h.panel && g.panel && /Rematch/.test(h.primary) && /Rematch/.test(g.primary)) {
          await show(label + ' over');
          console.log(label, 'match over, actions', actions, 'snap', JSON.stringify({ ...snap, g: snap.g.slice(0, 14) + '…' }));
          return { ok: true, mid, scores: snap.sc, hostText: h.text, guestText: g.text };
        }
        await sleep(400);
      } else {
        const mv = findMove(snap.g);
        if (!mv) { console.log(label, 'NO MOVE on board', snap.g); await sleep(1000); }
        else {
          const page = pages[snap.cur];
          if (mv.tap) { const [x, y] = cellXY(mv.tap); await page.mouse.click(x, y); }
          else { const [x1, y1] = cellXY(mv.a), [x2, y2] = cellXY(mv.b); await page.mouse.click(x1, y1); await sleep(250); await page.mouse.click(x2, y2); }
          actions++;
          if (actions % 10 === 0) console.log(label, 'actions', actions, 'snap n', snap.n, 'rd', snap.rd, 'cur', snap.cur, 'sc', JSON.stringify(snap.sc));
          // wait for snap n to advance (or over)
          const t0 = Date.now();
          while (Date.now() - t0 < 9000) {
            const s2 = await latestSnap();
            if (s2 && (s2.n !== snap.n || s2.over !== snap.over || s2.mid !== snap.mid)) break;
            await sleep(300);
          }
          await sleep(600); // settle animations on both screens
        }
      }
      if (Date.now() - lastProgress > 35000) {
        await guest.screenshot({ path: 'skull-match-stuck-guest.png' }); await host.screenshot({ path: 'skull-match-stuck-host.png' });
        await show(label + ' STUCK'); console.log(label, 'snap', JSON.stringify(snap), 'actions', actions);
        return { ok: false, mid };
      }
    }
    await show(label + ' end-loop');
    return { ok: false, mid };
  }
  const r1 = await playMatch('match1', null);
  console.log('match1', JSON.stringify(r1));
  let r2 = { ok: false };
  if (r1.ok) {
    await guest.click('#ov-primary'); await sleep(800);   // guest asks first
    await host.click('#ov-primary'); await sleep(2500);   // host consents -> new match
    await show('rematch');
    const s = await latestSnap();
    console.log('rematch snap', JSON.stringify(s && { ...s, g: s.g.slice(0, 14) + '…' }), 'oldMid', r1.mid);
    r2 = await playMatch('match2-rematch', s && s.mid !== r1.mid ? s.mid : null);
    console.log('match2', JSON.stringify(r2));
  }
  console.log('--- ERROR LOGS (' + logs.length + ') ---');
  logs.slice(0, 15).forEach(l => console.log(l));
  await browser.close(); server.close();
  process.exit(logs.length || !r1.ok || !r2.ok ? 2 : 0);
})().catch(e => { console.error('SCRIPT FAIL', e.message); logs.slice(0, 15).forEach(l => console.log(l)); process.exit(1); });
