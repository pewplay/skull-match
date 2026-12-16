// Skull Match — PewPlay
// Match-3 duel on one shared graveyard board (cream, bone, teal, amber):
// against the computer, two players on one device, or online with the
// PewPlay module (host referee, seeded refills so both screens agree).
// Zero-bar HUD: mode top-left, big scoreboard top-centre with the turn
// timer as its bottom edge, red fullscreen top-right, mini ping
// bottom-left online only. Pieces are tapped/swiped directly.
// Plain script (no modules): works by opening index.html directly.
(function () {
  'use strict';

  const GAME_ID = 'skull-match';
  const N = 7;
  const TYPES = 6;
  const ROUNDS = 5;
  const MOVES_PER_TURN = 2;
  const MAX_MOVES = 4;
  const TURN_SECONDS = 20;
  const LEVELS = ['Easy', 'Normal', 'Hard'];

  const store = {
    get(k, d) { try { const v = localStorage.getItem(GAME_ID + ':' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(GAME_ID + ':' + k, JSON.stringify(v)); } catch (e) { /* blocked */ } },
  };

  // ── palette (two themes, like the site) ───────────
  const C = {};
  const THEMES = {
    dark: {
      bg: '#10251f', sky1: '#10251f', sky2: '#1a3a2e', hill: '#1d4636', hill2: '#26543f',
      stone: '#3d5a4c', fence: '#0b1a15', moon: '#f2c14e',
      board: '#14362d', edge: '#2aa79a', slot: '#1e463a', slotHi: '#255244',
      p1: '#3ee0c5', p2: '#ffa25e', text: '#f3ecd9', muted: '#b3c2ae',
      select: '#ffd23f', bannerBg: '#14362d', warn: '#ff7a5c', gold: '#ffd23f',
      power: '#ffb84d', powerInk: '#2b1a14',
    },
    light: {
      bg: '#f3ecd9', sky1: '#f7efdb', sky2: '#e9e4c8', hill: '#b7c99b', hill2: '#93ad7c',
      stone: '#d8cfb4', fence: '#4a5d4f', moon: '#f2c14e',
      board: '#175e56', edge: '#0f4a43', slot: '#f7efdb', slotHi: '#eee3c6',
      p1: '#0f766e', p2: '#c2571b', text: '#23403a', muted: '#6a7a6d',
      select: '#c2571b', bannerBg: '#faf5e6', warn: '#c22f1a', gold: '#b57f14',
      power: '#ffb84d', powerInk: '#2b1a14',
    },
  };
  let themeName = 'dark';
  function applyTheme() {
    themeName = (window.PewPlayTheme && window.PewPlayTheme.get()) === 'light' ? 'light' : 'dark';
    Object.assign(C, THEMES[themeName]);
  }
  applyTheme();
  window.addEventListener('pewplay-theme', applyTheme);

  // piece colours: skull, pumpkin, bat, ghost, potion, moon (same in both themes)
  const PIECE = [
    { base: '#41635f', hi: '#efe7d6' },   // skull: bone on slate-teal
    { base: '#8a3d12', hi: '#f07f24' },   // pumpkin
    { base: '#33565e', hi: '#cfe8dd' },   // bat: pale wings, amber eyes
    { base: '#1d7a6b', hi: '#eafff6' },   // ghost: white on teal
    { base: '#6e1530', hi: '#ff4d6d' },   // potion
    { base: '#7a5510', hi: '#ffd23f' },   // moon: amber
  ];

  // ── DOM ───────────────────────────────────────────
  const $ = id => document.getElementById(id);
  const canvas = $('game');
  const ctx = canvas.getContext('2d');
  const overlay = $('overlay'), ovTitle = $('ov-title'), ovText = $('ov-text'), ovHelp = $('ov-help');
  const startEl = $('start'), recordEl = $('record');
  const ovPrimary = $('ov-primary'), ovSecondary = $('ov-secondary');
  const btnPause = $('btn-pause'), btnSound = $('btn-sound'), btnFs = $('btn-fullscreen');
  const hudModeEl = $('hud-mode'), hudModeName = $('hud-mode-name'), hudModeSub = $('hud-mode-sub');
  const scoreboardEl = $('scoreboard'), pingEl = $('ping'), pingMs = $('ping-ms');
  const sbNameL = $('sb-name-l'), sbNameR = $('sb-name-r');
  const sbScoreL = $('sb-score-l'), sbScoreR = $('sb-score-r');
  const sbRound = $('sb-round'), sbMoves = $('sb-moves'), sbTurn = $('sb-turn');
  const sbTimer = $('sb-timer-fill'), sbTimerBox = sbTimer.parentElement;
  const sbSideL = sbNameL.parentElement, sbSideR = sbNameR.parentElement;
  let hudCache = '';
  const segBtns = Array.from(document.querySelectorAll('.seg-btn'));

  // ── state ─────────────────────────────────────────
  let W = 0, H = 0, dpr = 1;
  let geo = { bx: 0, by: 0, cs: 40, landscape: false };
  let grid = [];            // grid[r][c] = piece | null
  let nextId = 1;
  let mode = 'bot';         // 'bot' | 'duo' | 'online'
  let level = store.get('level', 1);
  let soundOn = store.get('sound', true);
  let scores = [0, 0];
  let current = 0;          // whose turn: 0 = player 1 (teal), 1 = player 2 (pink)
  let round = 1;
  let movesLeft = MOVES_PER_TURN;
  let timeLeft = TURN_SECONDS;
  let phase = 'menu';       // menu | idle | busy | over
  let paused = false;       // offline pause (freezes the game)
  let selected = null;      // [r,c]
  let cursor = null;        // [r,c] keyboard cursor
  let banner = null;        // { text, color, t }
  let floats = [];          // score pop-ups
  let particles = [];
  let shake = 0;
  let clock = 0;            // game time (stops while paused)
  let waiters = [];
  let ovActions = {};
  let matchToken = 0;       // invalidates async flows from an old match
  let room = null, net = null;   // online

  // ── random numbers: seeded online, so both screens refill the board the same way ──
  let rng = Math.random;
  function seeded(a) {
    return function () {
      a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function seedFor(seed, n) { return seeded((seed ^ Math.imul(n + 1, 0x9E3779B1)) >>> 0); }

  // ── sound (generated) ─────────────────────────────
  let actx = null;
  function audio() {
    if (!soundOn) return null;
    if (!actx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      try { actx = new AC(); } catch (e) { return null; }
    }
    if (actx.state === 'suspended') actx.resume();
    return actx;
  }
  function tone(f, dur, type, vol, delay, slide) {
    const a = audio(); if (!a) return;
    const t = a.currentTime + (delay || 0);
    const o = a.createOscillator(), g = a.createGain();
    o.type = type || 'sine';
    o.frequency.setValueAtTime(f, t);
    if (slide) o.frequency.exponentialRampToValueAtTime(f * slide, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol || 0.1, t + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(a.destination);
    o.start(t); o.stop(t + dur + 0.03);
  }
  function noise(dur, vol) {
    const a = audio(); if (!a) return;
    const len = Math.floor(a.sampleRate * dur);
    const buf = a.createBuffer(1, len, a.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2);
    const s = a.createBufferSource(), g = a.createGain(), f = a.createBiquadFilter();
    f.type = 'lowpass'; f.frequency.value = 900;
    g.gain.value = vol || 0.25;
    s.buffer = buf; s.connect(f).connect(g).connect(a.destination); s.start();
  }
  const sfx = {
    click() { tone(520, 0.05, 'triangle', 0.04); },
    swap() { tone(300, 0.08, 'triangle', 0.06, 0, 1.6); },
    bad() { tone(140, 0.16, 'square', 0.05, 0, 0.8); },
    clear(chain) { tone(380 + chain * 90, 0.12, 'sine', 0.1, 0, 1.4); },
    power() { [520, 780].forEach((f, i) => tone(f, 0.14, 'triangle', 0.09, i * 0.06)); },
    boom() { noise(0.45, 0.3); tone(90, 0.3, 'sine', 0.18, 0, 0.5); },
    turn() { tone(660, 0.12, 'sine', 0.07); tone(880, 0.12, 'sine', 0.06, 0.08); },
    tick() { tone(1200, 0.03, 'square', 0.025); },
    end(win) { (win ? [523, 659, 784, 1046] : [440, 370, 311]).forEach((f, i) => tone(f, 0.24, 'triangle', 0.1, i * 0.11)); },
  };

  // ── timing helpers (paused time does not count) ───
  function wait(ms) {
    return new Promise(res => waiters.push({ at: clock + ms / 1000, res }));
  }
  function settle() {
    return new Promise(res => waiters.push({ until: settled, res }));
  }

  // ── board logic (works on any grid of {t, p}) ─────
  function rnd(n) { return Math.floor(rng() * n); }
  function piece(t, p, r, c, fromRow) {
    return { id: nextId++, t, p: p || null, x: c, y: fromRow === undefined ? r : fromRow, vy: 0, s: 1, die: 0 };
  }
  function cloneGrid(g) { return g.map(row => row.map(p => (p ? { t: p.t, p: p.p } : null))); }
  function isPlain(p) { return p && !p.p && p.t >= 0; }

  function findGroups(g) {
    const runH = [], runV = [], mark = [], sq = [];
    for (let r = 0; r < N; r++) { runH.push(Array(N).fill(0)); runV.push(Array(N).fill(0)); mark.push(Array(N).fill(false)); sq.push(Array(N).fill(false)); }
    for (let r = 0; r < N; r++) {
      let c = 0;
      while (c < N) {
        let e = c + 1;
        if (isPlain(g[r][c])) while (e < N && isPlain(g[r][e]) && g[r][e].t === g[r][c].t) e++;
        if (isPlain(g[r][c]) && e - c >= 3) for (let k = c; k < e; k++) { runH[r][k] = e - c; mark[r][k] = true; }
        c = e;
      }
    }
    for (let c = 0; c < N; c++) {
      let r = 0;
      while (r < N) {
        let e = r + 1;
        if (isPlain(g[r][c])) while (e < N && isPlain(g[e][c]) && g[e][c].t === g[r][c].t) e++;
        if (isPlain(g[r][c]) && e - r >= 3) for (let k = r; k < e; k++) { runV[k][c] = e - r; mark[k][c] = true; }
        r = e;
      }
    }
    for (let r = 0; r < N - 1; r++) for (let c = 0; c < N - 1; c++) {
      const a = g[r][c];
      if (isPlain(a) && isPlain(g[r][c + 1]) && isPlain(g[r + 1][c]) && isPlain(g[r + 1][c + 1]) &&
          g[r][c + 1].t === a.t && g[r + 1][c].t === a.t && g[r + 1][c + 1].t === a.t) {
        sq[r][c] = sq[r][c + 1] = sq[r + 1][c] = sq[r + 1][c + 1] = true;
        mark[r][c] = mark[r][c + 1] = mark[r + 1][c] = mark[r + 1][c + 1] = true;
      }
    }
    const seen = mark.map(row => row.map(() => false));
    const groups = [];
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
      if (!mark[r][c] || seen[r][c]) continue;
      const t = g[r][c].t, cells = [], stack = [[r, c]];
      seen[r][c] = true;
      let maxH = 0, maxV = 0, hasSq = false;
      while (stack.length) {
        const [y, x] = stack.pop();
        cells.push([y, x]);
        maxH = Math.max(maxH, runH[y][x]); maxV = Math.max(maxV, runV[y][x]); hasSq = hasSq || sq[y][x];
        for (const [dy, dx] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const ny = y + dy, nx = x + dx;
          if (ny < 0 || nx < 0 || ny >= N || nx >= N || seen[ny][nx] || !mark[ny][nx] || g[ny][nx].t !== t) continue;
          seen[ny][nx] = true; stack.push([ny, nx]);
        }
      }
      let kind = null;
      if ((maxH >= 3 && maxV >= 3) || maxH >= 5 || maxV >= 5) kind = 'bomb';
      else if (maxH === 4) kind = 'h';
      else if (maxV === 4) kind = 'v';
      else if (hasSq) kind = 'charge';
      groups.push({ t, cells, kind });
    }
    return groups;
  }

  function blastArea(r, c, p) {
    const out = [];
    if (p === 'h') for (let x = 0; x < N; x++) out.push([r, x]);
    else if (p === 'v') for (let y = 0; y < N; y++) out.push([y, c]);
    else {
      const k = p === 'bomb' ? 2 : 1;
      for (let y = r - k; y <= r + k; y++) for (let x = c - k; x <= c + k; x++)
        if (y >= 0 && x >= 0 && y < N && x < N) out.push([y, x]);
    }
    return out;
  }

  // Adds blasts of every power-up inside `set` (chain reactions). Returns list of blasts.
  function chainBlasts(g, set, keep) {
    const blasts = [];
    const fired = new Set();
    let again = true;
    while (again) {
      again = false;
      for (const key of Array.from(set)) {
        const r = Math.floor(key / N), c = key % N;
        const p = g[r][c];
        if (p && p.p && !fired.has(key)) {
          fired.add(key); again = true;
          blasts.push({ r, c, p: p.p });
          for (const [y, x] of blastArea(r, c, p.p)) { const k = y * N + x; if (!keep.has(k)) set.add(k); }
        }
      }
    }
    return blasts;
  }

  // One resolution step: matches on the board → { clear:Set, created:[], blasts:[] } or null
  function matchStep(g, focus) {
    const groups = findGroups(g);
    if (!groups.length) return null;
    const clear = new Set(), keep = new Set(), created = [];
    for (const gr of groups) {
      let spot = null;
      if (gr.kind) {
        spot = gr.cells.find(([r, c]) => focus && focus.some(f => f[0] === r && f[1] === c));
        if (!spot) {
          const cy = gr.cells.reduce((s, v) => s + v[0], 0) / gr.cells.length;
          const cx = gr.cells.reduce((s, v) => s + v[1], 0) / gr.cells.length;
          spot = gr.cells.slice().sort((a, b) => (Math.hypot(a[0] - cy, a[1] - cx) - Math.hypot(b[0] - cy, b[1] - cx)))[0];
        }
        keep.add(spot[0] * N + spot[1]);
        created.push({ r: spot[0], c: spot[1], kind: gr.kind });
      }
      for (const [r, c] of gr.cells) if (!(spot && spot[0] === r && spot[1] === c)) clear.add(r * N + c);
    }
    const blasts = chainBlasts(g, clear, keep);
    return { clear, created, blasts };
  }

  function detonateStep(g, r, c) {
    const clear = new Set([r * N + c]);
    const blasts = chainBlasts(g, clear, new Set());
    return { clear, created: [], blasts };
  }

  function swapCells(g, a, b) {
    const t = g[a[0]][a[1]]; g[a[0]][a[1]] = g[b[0]][b[1]]; g[b[0]][b[1]] = t;
  }

  function allMoves(g) {
    const moves = [];
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
      if (g[r][c] && g[r][c].p) moves.push({ tap: [r, c] });
      for (const [dr, dc] of [[0, 1], [1, 0]]) {
        const r2 = r + dr, c2 = c + dc;
        if (r2 >= N || c2 >= N || !g[r][c] || !g[r2][c2]) continue;
        const a = g[r][c], b = g[r2][c2];
        if (a.p || b.p) { moves.push({ a: [r, c], b: [r2, c2] }); continue; }
        if (a.t === b.t) continue;
        swapCells(g, [r, c], [r2, c2]);
        if (findGroups(g).length) moves.push({ a: [r, c], b: [r2, c2] });
        swapCells(g, [r, c], [r2, c2]);
      }
    }
    return moves;
  }

  // Quick value estimate of a move for the bot (first step plus one cascade guess)
  function evaluate(g0, m) {
    const g = cloneGrid(g0);
    let step;
    if (m.tap) step = detonateStep(g, m.tap[0], m.tap[1]);
    else {
      const pa = g[m.a[0]][m.a[1]], pb = g[m.b[0]][m.b[1]];
      swapCells(g, m.a, m.b);
      if (pa.p || pb.p) {
        const set = new Set();
        if (pa.p) set.add(m.b[0] * N + m.b[1]);
        if (pb.p) set.add(m.a[0] * N + m.a[1]);
        const blasts = chainBlasts(g, set, new Set());
        step = { clear: set, created: [], blasts };
      } else step = matchStep(g, [m.a, m.b]);
    }
    if (!step) return -1;
    let v = step.clear.size + step.created.length * 6;
    // pieces lower on the board shift more, small bonus for cascades potential
    for (const k of step.clear) v += Math.floor(k / N) * 0.05;
    return v;
  }

  function randomType(g, r, c) {
    for (let tries = 0; tries < 20; tries++) {
      const t = rnd(TYPES);
      const left = c >= 2 && isPlain(g[r][c - 1]) && isPlain(g[r][c - 2]) && g[r][c - 1].t === t && g[r][c - 2].t === t;
      const up = r >= 2 && isPlain(g[r - 1][c]) && isPlain(g[r - 2][c]) && g[r - 1][c].t === t && g[r - 2][c].t === t;
      const sqr = r >= 1 && c >= 1 && isPlain(g[r - 1][c]) && isPlain(g[r][c - 1]) && isPlain(g[r - 1][c - 1]) &&
        g[r - 1][c].t === t && g[r][c - 1].t === t && g[r - 1][c - 1].t === t;
      if (!left && !up && !sqr) return t;
    }
    return rnd(TYPES);
  }

  function freshBoard(fromAbove) {
    let g;
    do {
      g = [];
      for (let r = 0; r < N; r++) { g.push([]); for (let c = 0; c < N; c++) g[r].push(null); }
      for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) g[r][c] = piece(randomType(g, r, c), null, r, c, fromAbove ? r - N - 1 : undefined);
    } while (allMoves(g).length < 4);
    return g;
  }

  // ── geometry & drawing ────────────────────────────
  // The DOM HUD owns the top of the screen (mode panel, big scoreboard,
  // fullscreen/pause/sound); the board sits below it, centred, with the
  // graveyard scenery filling the rest. Portrait phones get a second HUD
  // row (scoreboard under mode/topbar), so more top room is reserved.
  const FRAME = 10;
  let SAFE = { t: 0, r: 0, b: 0, l: 0 }, safeEl = null;
  function readSafe() {
    if (!safeEl) {
      safeEl = document.createElement('div');
      safeEl.style.cssText = 'position:fixed;left:0;top:0;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
      document.body.appendChild(safeEl);
    }
    const cs = getComputedStyle(safeEl);
    SAFE = { t: parseFloat(cs.paddingTop) || 0, r: parseFloat(cs.paddingRight) || 0, b: parseFloat(cs.paddingBottom) || 0, l: parseFloat(cs.paddingLeft) || 0 };
  }
  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth; H = window.innerHeight;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    readSafe();
    const topReserve = SAFE.t + (W <= 640 ? 152 : H <= 520 ? 92 : 112);
    const bottom = SAFE.b + 18;
    const S = Math.max(210, Math.min(H - topReserve - bottom - FRAME * 2, W - SAFE.l - SAFE.r - 44));
    const by = topReserve + Math.max(0, (H - bottom - topReserve - S) / 2);
    geo = { landscape: W > H, S, cs: S / N, bx: (SAFE.l + W - SAFE.r) / 2 - S / 2, by };
  }

  function rr(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function drawIcon(t, cx, cy, s) {
    const k = PIECE[t];
    ctx.fillStyle = k.hi;
    ctx.strokeStyle = k.hi;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    switch (t) {
      case 0: { // skull
        ctx.beginPath(); ctx.arc(cx, cy - s * 0.08, s * 0.3, Math.PI, 0); ctx.lineTo(cx + s * 0.3, cy + s * 0.05);
        ctx.quadraticCurveTo(cx + s * 0.3, cy + s * 0.14, cx + s * 0.18, cy + s * 0.16);
        ctx.lineTo(cx + s * 0.18, cy + s * 0.3); ctx.lineTo(cx - s * 0.18, cy + s * 0.3); ctx.lineTo(cx - s * 0.18, cy + s * 0.16);
        ctx.quadraticCurveTo(cx - s * 0.3, cy + s * 0.14, cx - s * 0.3, cy + s * 0.05); ctx.closePath(); ctx.fill();
        ctx.fillStyle = PIECE[0].base;
        ctx.beginPath(); ctx.ellipse(cx - s * 0.12, cy - s * 0.03, s * 0.075, s * 0.09, 0, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.ellipse(cx + s * 0.12, cy - s * 0.03, s * 0.075, s * 0.09, 0, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.moveTo(cx, cy + s * 0.06); ctx.lineTo(cx - s * 0.04, cy + s * 0.13); ctx.lineTo(cx + s * 0.04, cy + s * 0.13); ctx.fill();
        ctx.fillRect(cx - s * 0.07, cy + s * 0.2, s * 0.03, s * 0.1); ctx.fillRect(cx + s * 0.04, cy + s * 0.2, s * 0.03, s * 0.1);
        break;
      }
      case 1: { // pumpkin
        for (const [dx, rx] of [[-0.14, 0.17], [0.14, 0.17], [0, 0.17]]) {
          ctx.beginPath(); ctx.ellipse(cx + dx * s, cy + s * 0.05, rx * s, s * 0.25, 0, 0, Math.PI * 2); ctx.fill();
        }
        ctx.strokeStyle = PIECE[1].base; ctx.lineWidth = s * 0.03;
        ctx.beginPath(); ctx.moveTo(cx - s * 0.07, cy - s * 0.17); ctx.quadraticCurveTo(cx - s * 0.1, cy + s * 0.05, cx - s * 0.07, cy + s * 0.27); ctx.stroke();
        ctx.beginPath(); ctx.moveTo(cx + s * 0.07, cy - s * 0.17); ctx.quadraticCurveTo(cx + s * 0.1, cy + s * 0.05, cx + s * 0.07, cy + s * 0.27); ctx.stroke();
        ctx.fillStyle = '#7bd06b';
        rr(cx - s * 0.035, cy - s * 0.32, s * 0.07, s * 0.13, s * 0.03); ctx.fill();
        break;
      }
      case 2: { // bat
        ctx.beginPath();
        ctx.moveTo(cx, cy - s * 0.06);
        ctx.quadraticCurveTo(cx - s * 0.2, cy - s * 0.24, cx - s * 0.38, cy - s * 0.1);
        ctx.quadraticCurveTo(cx - s * 0.3, cy - s * 0.02, cx - s * 0.32, cy + s * 0.1);
        ctx.quadraticCurveTo(cx - s * 0.22, cy + s * 0.02, cx - s * 0.15, cy + s * 0.12);
        ctx.quadraticCurveTo(cx - s * 0.08, cy + s * 0.04, cx, cy + s * 0.16);
        ctx.quadraticCurveTo(cx + s * 0.08, cy + s * 0.04, cx + s * 0.15, cy + s * 0.12);
        ctx.quadraticCurveTo(cx + s * 0.22, cy + s * 0.02, cx + s * 0.32, cy + s * 0.1);
        ctx.quadraticCurveTo(cx + s * 0.3, cy - s * 0.02, cx + s * 0.38, cy - s * 0.1);
        ctx.quadraticCurveTo(cx + s * 0.2, cy - s * 0.24, cx, cy - s * 0.06);
        ctx.fill();
        ctx.beginPath(); ctx.arc(cx, cy - s * 0.04, s * 0.1, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.moveTo(cx - s * 0.08, cy - s * 0.1); ctx.lineTo(cx - s * 0.06, cy - s * 0.2); ctx.lineTo(cx - s * 0.02, cy - s * 0.12);
        ctx.moveTo(cx + s * 0.08, cy - s * 0.1); ctx.lineTo(cx + s * 0.06, cy - s * 0.2); ctx.lineTo(cx + s * 0.02, cy - s * 0.12); ctx.fill();
        ctx.fillStyle = '#ffd23f';
        ctx.beginPath(); ctx.arc(cx - s * 0.04, cy - s * 0.05, s * 0.022, 0, Math.PI * 2); ctx.arc(cx + s * 0.04, cy - s * 0.05, s * 0.022, 0, Math.PI * 2); ctx.fill();
        break;
      }
      case 3: { // ghost
        ctx.beginPath();
        ctx.arc(cx, cy - s * 0.06, s * 0.22, Math.PI, 0);
        ctx.lineTo(cx + s * 0.22, cy + s * 0.26);
        for (let i = 0; i < 4; i++) {
          const x0 = cx + s * 0.22 - (i + 0.5) * s * 0.11;
          ctx.quadraticCurveTo(x0, cy + s * (i % 2 ? 0.32 : 0.18), x0 - s * 0.055, cy + s * 0.26);
        }
        ctx.closePath(); ctx.fill();
        ctx.fillStyle = PIECE[3].base;
        ctx.beginPath(); ctx.ellipse(cx - s * 0.08, cy - s * 0.06, s * 0.04, s * 0.06, 0, 0, Math.PI * 2); ctx.ellipse(cx + s * 0.08, cy - s * 0.06, s * 0.04, s * 0.06, 0, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.ellipse(cx, cy + s * 0.08, s * 0.05, s * 0.04, 0, 0, Math.PI * 2); ctx.fill();
        break;
      }
      case 4: { // potion
        ctx.beginPath(); ctx.arc(cx, cy + s * 0.1, s * 0.2, 0, Math.PI * 2); ctx.fill();
        rr(cx - s * 0.07, cy - s * 0.24, s * 0.14, s * 0.2, s * 0.03); ctx.fill();
        ctx.fillStyle = '#c9a477'; rr(cx - s * 0.09, cy - s * 0.31, s * 0.18, s * 0.08, s * 0.03); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,.55)';
        ctx.beginPath(); ctx.arc(cx - s * 0.07, cy + s * 0.04, s * 0.05, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(cx + s * 0.06, cy + s * 0.16, s * 0.025, 0, Math.PI * 2); ctx.fill();
        break;
      }
      default: { // moon
        ctx.beginPath(); ctx.arc(cx, cy, s * 0.27, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = PIECE[5].base;
        ctx.beginPath(); ctx.arc(cx + s * 0.13, cy - s * 0.08, s * 0.22, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = PIECE[5].hi;
        ctx.beginPath(); ctx.arc(cx + s * 0.2, cy + s * 0.18, s * 0.035, 0, Math.PI * 2); ctx.fill();
      }
    }
  }

  function drawPower(p, cx, cy, s, tt) {
    const pulse = 1 + Math.sin(tt * 6) * 0.04;
    ctx.fillStyle = C.power;
    ctx.beginPath(); ctx.arc(cx, cy, s * 0.4 * pulse, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#ffe2a8';
    ctx.beginPath(); ctx.arc(cx, cy, s * 0.29, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = C.powerInk;
    ctx.strokeStyle = C.powerInk;
    ctx.lineWidth = s * 0.06;
    ctx.lineCap = 'round';
    const a = s * 0.2;
    if (p === 'h' || p === 'v') {
      ctx.save(); ctx.translate(cx, cy); if (p === 'v') ctx.rotate(Math.PI / 2);
      ctx.beginPath(); ctx.moveTo(-a, 0); ctx.lineTo(a, 0); ctx.stroke();
      for (const sgn of [-1, 1]) {
        ctx.beginPath(); ctx.moveTo(sgn * (a + s * 0.04), 0); ctx.lineTo(sgn * (a - s * 0.08), -s * 0.1); ctx.lineTo(sgn * (a - s * 0.08), s * 0.1); ctx.closePath(); ctx.fill();
      }
      ctx.restore();
    } else if (p === 'bomb') {
      ctx.beginPath(); ctx.arc(cx - s * 0.02, cy + s * 0.04, s * 0.15, 0, Math.PI * 2); ctx.fill();
      ctx.lineWidth = s * 0.04;
      ctx.beginPath(); ctx.moveTo(cx + s * 0.08, cy - s * 0.08); ctx.quadraticCurveTo(cx + s * 0.14, cy - s * 0.18, cx + s * 0.2, cy - s * 0.15); ctx.stroke();
      ctx.fillStyle = '#e8492b';
      ctx.beginPath(); ctx.arc(cx + s * 0.21, cy - s * 0.16, s * 0.035 * pulse, 0, Math.PI * 2); ctx.fill();
    } else {
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(tt * 1.5);
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const rad = i % 2 ? s * 0.07 : s * 0.21;
        const ang = (i / 8) * Math.PI * 2;
        ctx.lineTo(Math.cos(ang) * rad, Math.sin(ang) * rad);
      }
      ctx.closePath(); ctx.fill(); ctx.restore();
    }
  }

  function cellXY(x, y) { return [geo.bx + (x + 0.5) * geo.cs, geo.by + (y + 0.5) * geo.cs]; }
  // solo vista, come snake (ord/colorOf): online "You" ha sempre il colore del primo giocatore e sta per primo
  // (a sinistra o sopra), anche per l'ospite; logica e dati inviati restano per lato (0 = host, 1 = ospite)
  const colorOf = i => (mode === 'online' && mySide() === 1 ? 1 - i : i);
  const ord = () => (mode === 'online' && mySide() === 1 ? [1, 0] : [0, 1]);
  function pColor(i) { return colorOf(i) === 0 ? C.p1 : C.p2; }

  function hash2(a, b) {
    const h = Math.sin(a * 127.1 + b * 311.7) * 43758.5453;
    return h - Math.floor(h);
  }
  // Graveyard scenery: cream sky, amber moon, sage hills, tombstones,
  // iron fence and a bare tree. Deterministic, pure decoration.
  function drawScenery() {
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, C.sky1); g.addColorStop(1, C.sky2);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    // moon + fireflies/stars
    const mx = W - Math.max(70, W * 0.09), my = Math.max(120, H * 0.2);
    ctx.fillStyle = C.moon;
    ctx.beginPath(); ctx.arc(mx, my, 30, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(180,130,40,.35)';
    ctx.beginPath(); ctx.arc(mx - 9, my - 6, 6, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(mx + 10, my + 11, 4.5, 0, Math.PI * 2); ctx.fill();
    for (let i = 0; i < 42; i++) {
      const x = hash2(i, 3) * W, y = hash2(7, i) * H * 0.62;
      ctx.fillStyle = themeName === 'dark' ? 'rgba(243,236,217,.75)' : 'rgba(217,164,65,.55)';
      ctx.beginPath(); ctx.arc(x, y, 1 + hash2(i, 9) * 1.6, 0, Math.PI * 2); ctx.fill();
    }
    // hills
    ctx.fillStyle = C.hill;
    ctx.beginPath(); ctx.ellipse(W * 0.16, H + H * 0.16, W * 0.62, H * 0.34, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.ellipse(W * 0.88, H + H * 0.2, W * 0.58, H * 0.36, 0, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = C.hill2;
    ctx.beginPath(); ctx.ellipse(W * 0.5, H + H * 0.3, W * 0.75, H * 0.36, 0, 0, Math.PI * 2); ctx.fill();
    // tombstones along the bottom, clear of the board centre
    const stones = [[0.05, 54, 76], [0.13, 40, 56], [0.9, 48, 68], [0.965, 36, 50], [0.22, 30, 42], [0.8, 30, 42]];
    for (const [fx, w, h] of stones) {
      const x = W * fx, y = H - 26;
      if (x > geo.bx - 70 && x < geo.bx + geo.S + 70 && H < 560) continue;
      ctx.fillStyle = C.stone;
      ctx.beginPath();
      ctx.moveTo(x - w / 2, y); ctx.lineTo(x - w / 2, y - h + w / 2);
      ctx.arc(x, y - h + w / 2, w / 2, Math.PI, 0);
      ctx.lineTo(x + w / 2, y); ctx.closePath(); ctx.fill();
      ctx.strokeStyle = 'rgba(35,64,58,.35)'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(x - w * 0.22, y - h * 0.62); ctx.lineTo(x + w * 0.22, y - h * 0.62); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x, y - h * 0.78); ctx.lineTo(x, y - h * 0.46); ctx.stroke();
    }
    // iron fence along the very bottom
    ctx.fillStyle = C.fence;
    for (let x = 8; x < W; x += 26) {
      ctx.fillRect(x, H - 34, 3, 34);
      ctx.beginPath(); ctx.moveTo(x - 2, H - 34); ctx.lineTo(x + 1.5, H - 44); ctx.lineTo(x + 5, H - 34); ctx.closePath(); ctx.fill();
    }
    ctx.fillRect(0, H - 26, W, 3);
    // bare tree, left edge
    ctx.strokeStyle = C.fence; ctx.lineCap = 'round';
    const tx = Math.max(26, W * 0.035), ty = H - 30;
    ctx.lineWidth = 9;
    ctx.beginPath(); ctx.moveTo(tx, ty); ctx.quadraticCurveTo(tx + 6, ty - H * 0.22, tx - 4, ty - H * 0.4); ctx.stroke();
    ctx.lineWidth = 4.5;
    for (const [dx, dy] of [[-52, -H * 0.5], [44, -H * 0.52], [-30, -H * 0.62], [58, -H * 0.4]]) {
      ctx.beginPath();
      ctx.moveTo(tx - 2, ty - H * 0.36);
      ctx.quadraticCurveTo(tx + dx * 0.5, ty + dy * 0.72, tx + dx, ty + dy);
      ctx.stroke();
    }
    // pumpkins flanking the board base
    for (const sgn of [-1, 1]) {
      const px = geo.bx + geo.S / 2 + sgn * (geo.S / 2 + 44), py = geo.by + geo.S + FRAME + 8;
      if (px < 30 || px > W - 30 || py > H - 18) continue;
      ctx.fillStyle = '#f07f24';
      for (const [dx, rx] of [[-11, 13], [11, 13], [0, 13]]) {
        ctx.beginPath(); ctx.ellipse(px + dx, py, rx, 15, 0, 0, Math.PI * 2); ctx.fill();
      }
      ctx.fillStyle = '#5d8a3c'; ctx.fillRect(px - 2.5, py - 21, 5, 8);
    }
  }

  function draw() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawScenery();

    const sx = shake ? (Math.random() - 0.5) * shake : 0;
    const sy = shake ? (Math.random() - 0.5) * shake : 0;
    ctx.save(); ctx.translate(sx, sy);

    const { bx, by, S, cs } = geo;
    // stone slab with a carved amber line; edge glows in the mover's colour
    ctx.fillStyle = 'rgba(35,64,58,.28)';
    rr(bx - FRAME + 4, by - FRAME + 9, S + FRAME * 2, S + FRAME * 2, 14); ctx.fill();
    ctx.fillStyle = C.board;
    rr(bx - FRAME, by - FRAME, S + FRAME * 2, S + FRAME * 2, 14); ctx.fill();
    const playing = phase === 'idle' || phase === 'busy';
    ctx.strokeStyle = playing ? pColor(current) : C.edge;
    ctx.lineWidth = 3; ctx.stroke();
    ctx.strokeStyle = 'rgba(217,164,65,.75)'; ctx.lineWidth = 1.5;
    rr(bx - FRAME + 5, by - FRAME + 5, S + FRAME * 2 - 10, S + FRAME * 2 - 10, 10); ctx.stroke();

    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
      ctx.fillStyle = (r + c) % 2 ? C.slot : C.slotHi;
      rr(bx + c * cs + 2, by + r * cs + 2, cs - 4, cs - 4, cs * 0.18); ctx.fill();
    }

    if (selected) {
      ctx.strokeStyle = C.select; ctx.lineWidth = 3;
      rr(bx + selected[1] * cs + 3, by + selected[0] * cs + 3, cs - 6, cs - 6, cs * 0.18); ctx.stroke();
    }

    ctx.save();
    rr(bx - 4, by - 4, S + 8, S + 8, 14); ctx.clip();
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
      const p = grid[r] && grid[r][c];
      if (p) drawPiece(p);
    }
    for (const p of dying) drawPiece(p);
    ctx.restore();

    if (cursor && isHumanTurn()) {
      ctx.strokeStyle = pColor(current); ctx.lineWidth = 3; ctx.setLineDash([6, 5]);
      rr(bx + cursor[1] * cs + 1, by + cursor[0] * cs + 1, cs - 2, cs - 2, cs * 0.2); ctx.stroke();
      ctx.setLineDash([]);
    }

    for (const q of particles) {
      ctx.globalAlpha = Math.max(0, q.life / q.max);
      ctx.fillStyle = q.color;
      ctx.beginPath(); ctx.arc(q.x, q.y, q.r, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
    for (const f of floats) {
      ctx.globalAlpha = Math.min(1, f.life * 2);
      const fs = Math.round(cs * 0.4);
      ctx.font = '800 ' + fs + 'px system-ui, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      const w = ctx.measureText(f.text).width + fs * 0.8;
      ctx.fillStyle = C.bannerBg; rr(f.x - w / 2, f.y - fs * 0.7, w, fs * 1.4, 7); ctx.fill();
      ctx.fillStyle = pColor(f.who);
      ctx.fillText(f.text, f.x, f.y + 1);
    }
    ctx.globalAlpha = 1;
    ctx.restore();

    syncHud();

    if (banner && banner.t > 0) {
      const a = Math.min(1, banner.t * 2.5);
      ctx.globalAlpha = a;
      const bw = Math.min(S, 320), bh = 54;
      const x = bx + S / 2 - bw / 2, y = by + S / 2 - bh / 2;   // centrata sulla tavola
      ctx.fillStyle = C.bannerBg; rr(x, y, bw, bh, 8); ctx.fill();
      ctx.strokeStyle = banner.color(); ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = banner.color(); ctx.font = '800 20px system-ui, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(banner.text, bx + S / 2, y + bh / 2 + 1);
      ctx.globalAlpha = 1;
    }
  }

  function drawPiece(p) {
    const cs = geo.cs;
    const [cx, cy] = cellXY(p.x, p.y);
    const s = cs * (p.die ? Math.max(0, 1 - p.die) : p.s);
    if (s <= 0.5) return;
    ctx.save();
    ctx.translate(cx, cy);
    if (p.die) ctx.rotate(p.die * 0.8);
    ctx.translate(-cx, -cy);
    if (p.p) drawPower(p.p, cx, cy, s, clock);
    else {
      ctx.fillStyle = PIECE[p.t].base;
      ctx.beginPath(); ctx.arc(cx, cy, s * 0.4, 0, Math.PI * 2); ctx.fill();
      drawIcon(p.t, cx, cy, s);
    }
    ctx.restore();
  }

  function mySide() { return mode === 'online' && net ? net.side : 0; }
  function names() {
    if (mode === 'bot') return ['You', 'Computer'];
    if (mode === 'online') return mySide() === 0 ? ['You', 'Rival'] : ['Rival', 'You'];
    return ['Player 1', 'Player 2'];
  }
  function turnText(who) {
    const nm = names();
    return nm[who] === 'You' ? 'Your turn' : nm[who] + "'s turn";
  }

  // DOM HUD: mode panel top-left, big scoreboard top-centre (the turn
  // timer is its bottom edge), mini ping bottom-left online only.
  function syncHud() {
    const inGame = phase !== 'menu';
    hudModeEl.classList.toggle('hidden', !inGame);
    scoreboardEl.classList.toggle('hidden', !inGame);
    const ping = inGame && mode === 'online' && net && net.ping ? net.ping : 0;
    pingEl.classList.toggle('hidden', !ping);
    if (ping) {
      pingMs.textContent = ping + ' ms';
      pingEl.className = ping <= 100 ? '' : ping <= 200 ? 'warn' : 'bad';
    }
    if (!inGame) { hudCache = ''; return; }
    const nm = names();
    const [a, b] = ord();
    const modeName = mode === 'bot' ? 'vs Computer · ' + LEVELS[level]
      : mode === 'duo' ? '2 players' : 'Online duel';
    const turn = phase === 'over' ? 'Match over' : turnText(current);
    const key = [modeName, turn, nm[a], nm[b], scores[a], scores[b], current, round,
      movesLeft, phase].join('|');
    if (key !== hudCache) {
      hudCache = key;
      hudModeName.textContent = modeName;
      hudModeSub.textContent = 'Clear more pieces in ' + ROUNDS + ' rounds';
      sbNameL.textContent = nm[a]; sbNameR.textContent = nm[b];
      sbScoreL.textContent = scores[a]; sbScoreR.textContent = scores[b];
      sbSideL.classList.toggle('on', current === a && phase !== 'over');
      sbSideR.classList.toggle('on', current === b && phase !== 'over');
      sbRound.textContent = 'ROUND ' + Math.min(round, ROUNDS) + '/' + ROUNDS;
      sbMoves.innerHTML = '<i></i>'.repeat(Math.max(0, movesLeft));
      sbTurn.textContent = turn;
    }
    const f = Math.max(0, Math.min(1, timeLeft / TURN_SECONDS));
    sbTimer.style.transform = 'scaleX(' + f.toFixed(3) + ')';
    sbTimer.style.background = pColor(current);
    sbTimerBox.classList.toggle('low', f < 0.25 && phase === 'idle');
  }

  // ── effects ───────────────────────────────────────
  let dying = [];
  function burst(r, c, color, n) {
    const [x, y] = cellXY(c, r);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2, v = 60 + Math.random() * 180;
      particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, r: 2 + Math.random() * 3, life: 0.6, max: 0.6, color });
    }
  }
  function showBanner(text, colorFn) { banner = { text, color: colorFn, t: 1.1 }; }

  // ── turn flow ─────────────────────────────────────
  function isHumanTurn() {
    if (phase !== 'idle') return false;
    if (mode === 'duo') return true;
    if (mode === 'online') return !!net && current === net.side;
    return current === 0;
  }

  async function applyStep(step, chain, who) {
    const token = matchToken;
    let gained = 0;
    for (const b of step.blasts) burst(b.r, b.c, '#ffb84d', 26);
    if (step.blasts.length) { sfx.boom(); shake = Math.min(14, 6 + step.blasts.length * 3); }
    else sfx.clear(chain);
    for (const key of step.clear) {
      const r = Math.floor(key / N), c = key % N;
      const p = grid[r][c];
      if (!p) continue;
      gained++;
      p.die = 0.001;
      dying.push(p);
      grid[r][c] = null;
      burst(r, c, p.p ? '#ffd27a' : PIECE[p.t].hi, 5);
    }
    for (const cr of step.created) {
      const old = grid[cr.r][cr.c];
      if (old) { old.p = cr.kind; old.t = -1; old.s = 1.25; }
    }
    if (step.created.length) sfx.power();
    scores[who] += gained;
    if (gained) {
      let sx = 0, sy = 0;
      for (const key of step.clear) { sx += key % N; sy += Math.floor(key / N); }
      const [fx, fy] = cellXY(sx / step.clear.size, sy / step.clear.size);
      floats.push({ text: '+' + gained, x: fx, y: fy, life: 1, who });
    }
    await wait(230);
    if (token !== matchToken) return 0;
    dying = [];
    gravity();
    await settle();
    return step.created.length;
  }

  function gravity() {
    for (let c = 0; c < N; c++) {
      let write = N - 1;
      for (let r = N - 1; r >= 0; r--) {
        const p = grid[r][c];
        if (p) { if (write !== r) { grid[write][c] = p; grid[r][c] = null; } write--; }
      }
      let k = 0;
      for (let r = write; r >= 0; r--) { k++; grid[r][c] = piece(rnd(TYPES), null, r, c, -k - 0.2); }
    }
  }

  async function cascade(who, first) {
    const token = matchToken;
    let powers = 0, chain = 0;
    let step = first;
    while (step) {
      powers += await applyStep(step, chain++, who);
      if (token !== matchToken) return powers;
      step = matchStep(grid, null);
    }
    return powers;
  }

  // a move is valid if it sets off a power-up or lines up 3 or more
  function validMove(g, m) {
    if (!m) return false;
    if (m.tap) { const p = g[m.tap[0]] && g[m.tap[0]][m.tap[1]]; return !!(p && p.p); }
    if (!m.a || !m.b || !adjacent(m.a, m.b)) return false;
    const pa = g[m.a[0]] && g[m.a[0]][m.a[1]], pb = g[m.b[0]] && g[m.b[0]][m.b[1]];
    if (!pa || !pb) return false;
    if (pa.p || pb.p) return true;
    swapCells(g, m.a, m.b);
    const ok = findGroups(g).length > 0;
    swapCells(g, m.a, m.b);
    return ok;
  }

  async function doMove(m) {
    const token = matchToken;
    const who = current;
    if (m.end) {   // time ran out (online: decided by the host)
      phase = 'busy'; selected = null;
      showBanner("Time's up", () => C.warn);
      await endTurn();
      return;
    }
    phase = 'busy';
    selected = null;
    let step = null;
    if (m.tap) {
      step = detonateStep(grid, m.tap[0], m.tap[1]);
    } else {
      const pa = grid[m.a[0]][m.a[1]], pb = grid[m.b[0]][m.b[1]];
      if (!pa || !pb) { phase = 'idle'; return; }
      swapCells(grid, m.a, m.b);
      sfx.swap();
      await settle();
      if (token !== matchToken) return;
      if (pa.p || pb.p) {
        const set = new Set();
        if (pa.p) set.add(m.b[0] * N + m.b[1]);
        if (pb.p) set.add(m.a[0] * N + m.a[1]);
        const blasts = chainBlasts(grid, set, new Set());
        step = { clear: set, created: [], blasts };
      } else {
        step = matchStep(grid, [m.a, m.b]);
        if (!step) {
          sfx.bad();
          swapCells(grid, m.a, m.b);
          await settle();
          if (token !== matchToken) return;
          phase = 'idle';
          return;
        }
      }
    }
    const powers = await cascade(who, step);
    if (token !== matchToken) return;
    movesLeft = Math.min(MAX_MOVES, movesLeft - 1 + powers);
    if (powers) floats.push({ text: '+' + powers + ' move' + (powers > 1 ? 's' : ''), x: geo.bx + geo.S / 2, y: geo.by + geo.S / 2, life: 1.2, who });
    if (allMoves(grid).length === 0) await reshuffle();
    if (token !== matchToken) return;
    if (movesLeft <= 0) await endTurn();
    else { phase = 'idle'; botMaybe(); }
  }

  async function reshuffle() {
    const token = matchToken;
    showBanner('No moves: new board', () => C.gold);
    await wait(700);
    if (token !== matchToken) return;
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) if (grid[r][c]) { grid[r][c].die = 0.001; dying.push(grid[r][c]); }
    await wait(250);
    if (token !== matchToken) return;
    dying = [];
    grid = freshBoard(true);
    await settle();
  }

  async function endTurn() {
    const token = matchToken;
    phase = 'busy';
    selected = null;
    if (current === 1) round++;
    if (round > ROUNDS) { finishMatch(); return; }
    current = 1 - current;
    movesLeft = MOVES_PER_TURN;
    timeLeft = TURN_SECONDS;
    sfx.turn();
    const who = current;
    showBanner(turnText(who), () => pColor(who));
    await wait(650);
    if (token !== matchToken) return;
    phase = 'idle';
    botMaybe();
  }

  function finishMatch() {
    phase = 'over';
    selected = null;
    const nm = names();
    const [a, b] = scores;
    let title, text, win;
    if (mode === 'bot') {
      const st = store.get('stats-' + level, { w: 0, l: 0 });
      if (a > b) st.w++; else if (b > a) st.l++;
      store.set('stats-' + level, st);
      title = a === b ? 'A draw!' : a > b ? 'You win!' : 'The computer wins';
      text = a + ' – ' + b + '\n' + LEVELS[level] + ': ' + st.w + ' wins · ' + st.l + ' losses';
      win = a >= b;
    } else if (mode === 'online') {
      const me = net ? net.side : 0, mine = scores[me], theirs = scores[1 - me];
      title = mine === theirs ? 'A draw!' : mine > theirs ? 'You win!' : 'Your rival wins';
      text = 'You ' + mine + ' – ' + theirs + ' Rival';
      win = mine >= theirs;
    } else {
      title = a === b ? 'A draw!' : (a > b ? nm[0] : nm[1]) + ' wins!';
      text = a + ' – ' + b;
      win = true;
    }
    sfx.end(win);
    if (mode === 'online') {
      showActions('Match over', title, text, 'Rematch', askRematch, 'Leave', () => { leaveOnline(); openMenu(); });
    } else {
      showActions('Match over', title, text, 'Play again', () => startMatch(mode, level), 'Main menu', openMenu);
    }
  }

  // ── computer player ───────────────────────────────
  let botTimer = 0;
  function botMaybe() {
    if (mode !== 'bot' || current !== 1 || phase !== 'idle') return;
    botTimer = 0.75 + Math.random() * 0.5;
  }
  function botPlay() {
    const moves = allMoves(grid);
    if (!moves.length) return;
    const scored = moves.map(m => ({ m, v: evaluate(grid, m) })).filter(x => x.v > 0);
    if (!scored.length) return;
    scored.sort((p, q) => q.v - p.v);
    let pick;
    if (level === 0) pick = scored[Math.floor(Math.random() * scored.length * 0.8)];
    else if (level === 1) pick = scored[Math.floor(Math.random() * Math.min(4, scored.length))];
    else pick = scored[0];
    const m = pick.m;
    selected = m.tap ? m.tap : m.a;
    const token = matchToken;
    setTimeout(() => { if (token === matchToken && phase === 'idle' && current === 1 && mode === 'bot') doMove(m); }, 260);
  }

  // ── online ────────────────────────────────────────
  // The host (teal, plays first) is the referee: it numbers every action (move or time-out) and
  // sends it to the guest; refills use a random seed per action, so both boards stay identical.
  // The guest plays its own moves at once and asks the host to confirm them. After every action
  // the host also sends a full snapshot: if the two screens ever disagree, the guest takes it.
  const PCODE = { h: 'h', v: 'v', charge: 'c', bomb: 'b' };
  const PDECODE = { h: 'h', v: 'v', c: 'charge', b: 'bomb' };
  const WAIT_AFTER = 9000, GIVE_UP_AFTER = 30000, AWAY_LIMIT = 15000;
  function encode() {
    let s = '';
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
      const p = grid[r][c];
      s += !p ? '.' : p.p ? PCODE[p.p] : String(p.t);
    }
    return s;
  }
  function decode(s, fromAbove) {
    const g = [];
    for (let r = 0; r < N; r++) {
      g.push([]);
      for (let c = 0; c < N; c++) {
        const ch = s[r * N + c];
        const from = fromAbove ? r - N - 1 : undefined;
        if (ch >= '0' && ch <= '9') g[r].push(piece(Number(ch), null, r, c, from));
        else if (PDECODE[ch]) g[r].push(piece(-1, PDECODE[ch], r, c, from));
        else g[r].push(piece(rnd(TYPES), null, r, c, from));
      }
    }
    return g;
  }
  const moveKey = m => JSON.stringify(m.end ? { end: 1 } : m.tap ? { tap: m.tap } : { a: m.a, b: m.b });
  function cleanMove(m) {
    const cell = v => Array.isArray(v) && v.length === 2 && v.every(x => Number.isInteger(x) && x >= 0 && x < N) ? [v[0], v[1]] : null;
    if (!m || typeof m !== 'object') return null;
    if (m.end) return { end: 1 };
    if (m.tap) { const t = cell(m.tap); return t ? { tap: t } : null; }
    const a = cell(m.a), b = cell(m.b);
    return a && b ? { a, b } : null;
  }

  function sendMsg(k, d) {
    if (!room) return;
    if (!room.sendDirect({ k, d }, { reliable: true })) room.send(k, d).catch(() => {});
  }
  function heard() {
    if (!net) return;
    net.lastSeen = performance.now();
    if (net.waiting) {
      net.waiting = false;
      if (net.restore) { const fn = net.restore; net.restore = null; fn(); }
    }
  }

  function startOnline(r) {
    leaveOnline();
    room = r;
    mode = 'online';
    net = {
      host: r.isHost, side: r.isHost ? 0 : 1, mid: 0, seed: 0, applied: 0,
      queue: {}, log: {}, reqs: [], busy: false, resyncAt: 0, snap: null, snapAt: 0,
      again: new Set(), lastSeen: performance.now(), waiting: false, restore: null,
      hb: 0, ping: 0, pingSent: {}, timers: [],
    };
    if (net.host) r.markPlaying();
    const handle = (k, d) => {
      if (!net) return;
      heard();
      if (k === 'hb') { if (d && typeof d.p === 'number') sendMsg('hb-r', { p: d.p }); return; }
      if (k === 'hb-r') { if (d && net.pingSent[d.p]) { net.ping = Math.round(performance.now() - net.pingSent[d.p]); delete net.pingSent[d.p]; } return; }
      if (net.host) {
        if (k === 'req' && d && Number.isInteger(d.n)) { const m = cleanMove(d.m); if (m && !m.end) net.reqs.push({ n: d.n, m }); }
        else if (k === 'hi') hostSnap();
        else if (k === 'again') { net.again.add('guest'); maybeRematch(); }
      } else {
        if (k === 'act' && d && Number.isInteger(d.n) && d.mid === net.mid) {
          const m = cleanMove(d.m); if (!m) return;
          if (d.n <= net.applied) {
            if (net.log[d.n] && net.log[d.n] !== moveKey(m)) net.resyncAt = performance.now();
            delete net.log[d.n];
          } else net.queue[d.n] = m;
        } else if (k === 'rej') net.resyncAt = performance.now();
        else if (k === 'snap' && d && typeof d.g === 'string' && d.g.length === N * N) guestSnap(d);
      }
    };
    r.on('direct-message', m => { if (m && typeof m.k === 'string') handle(m.k, m.d); });
    r.on('event', e => { if (!e.mine) handle(e.type, e.d); });
    r.on('state', s => { if (net && !net.host && s) handle('snap', s); });
    r.on('players-data', all => { for (const uid in all) if (uid !== r.uid && all[uid]) heard(); });
    r.on('player-left', () => leftAlone('Your rival left the match.'));
    r.on('closed', ev => { if (ev && ev.reason !== 'left') leftAlone('The match was closed.'); });
    // heartbeat every 2 s (nothing else moves while a player is thinking) + ping
    net.timers.push(setInterval(() => {
      if (!net || !room) return;
      net.hb++;
      net.pingSent[net.hb] = performance.now();
      for (const k in net.pingSent) if (Number(k) < net.hb - 5) delete net.pingSent[k];
      if (!room.sendDirect({ k: 'hb', d: { p: net.hb } })) room.send('hb', { p: net.hb }).catch(() => {});
      room.setMine({ hb: net.hb }).catch(() => {});
    }, 2000));
    net.timers.push(setInterval(watchdog, 500));
    hideOverlay();
    if (net.host) newOnlineMatch();
    else {
      // wait for the host's board
      matchToken++; waiters = []; phase = 'busy'; scores = [0, 0]; current = 0; round = 1;
      movesLeft = MOVES_PER_TURN; timeLeft = TURN_SECONDS; selected = null; cursor = null;
      showBanner('Getting the board…', () => C.muted);
      sendMsg('hi', null);
      if (r.state) handle('snap', r.state);
    }
  }

  function newOnlineMatch() {
    net.mid = 1 + Math.floor(Math.random() * 1e9);
    net.seed = Math.floor(Math.random() * 4294967296) >>> 0;
    net.applied = 0; net.reqs = []; net.again.clear();
    rng = seedFor(net.seed, 0);
    beginMatch();
    hostSnap();
  }
  function hostSnap() {
    if (!net || !net.host || !room || !net.mid) return;
    const s = { mid: net.mid, n: net.applied, seed: net.seed, g: encode(), sc: scores.slice(), cur: current, rd: round, mv: movesLeft, over: phase === 'over' };
    room.sendDirect({ k: 'snap', d: s }, { reliable: true });
    room.replaceState(s).catch(() => {});
  }
  function guestSnap(s) {
    if (!net || net.host || !Number.isInteger(s.mid) || !Number.isInteger(s.n)) return;
    net.snap = s; net.snapAt = performance.now();
    if (s.mid !== net.mid) applySnap(s, true);   // new match (or the first one)
  }
  function applySnap(s, fresh) {
    matchToken++;
    waiters = [];
    net.busy = false;
    net.mid = s.mid; net.seed = s.seed >>> 0; net.applied = s.n;
    for (const k in net.queue) if (Number(k) <= s.n) delete net.queue[k];
    net.log = {}; net.resyncAt = 0;
    grid = decode(s.g, fresh);
    scores = [Number(s.sc && s.sc[0]) || 0, Number(s.sc && s.sc[1]) || 0];
    current = s.cur === 1 ? 1 : 0; round = Number(s.rd) || 1; movesLeft = Number(s.mv) || MOVES_PER_TURN;
    timeLeft = TURN_SECONDS; dying = []; selected = null; cursor = null; paused = false;
    if (fresh) {
      if (!net.waiting) hideOverlay();
      particles = []; floats = [];
      phase = 'busy';
      const token = matchToken, who = current;
      settle().then(() => { if (token !== matchToken) return; phase = 'idle'; showBanner(turnText(who), () => pColor(who)); });
      return;
    }
    if (s.over) { if (phase !== 'over') finishMatch(); }
    else phase = 'idle';
  }

  // run one numbered action on this screen
  function runAction(m, n) {
    net.busy = true;
    rng = seedFor(net.seed, n);
    const token = matchToken;
    doMove(m).then(() => {
      if (token !== matchToken || !net) return;
      net.busy = false;
      if (net.host) hostSnap();
    });
  }
  function hostAction(m) {
    const n = ++net.applied;
    sendMsg('act', { mid: net.mid, n, m });
    runAction(m, n);
  }
  function humanMove(m) {
    if (mode !== 'online') { doMove(m); return; }
    if (!net || net.busy) return;
    if (!validMove(grid, m)) { doMove(m); return; }   // only the bounce, nothing to send
    if (net.host) { hostAction(m); return; }
    const n = ++net.applied;
    net.log[n] = moveKey(m);
    sendMsg('req', { n, m });
    runAction(m, n);
  }

  function onlineTick() {
    if (!net || !room) return;
    if (net.host) {
      if (net.busy || phase !== 'idle') { if (phase === 'over') while (net.reqs.length) { sendMsg('rej', { n: net.reqs.shift().n }); hostSnap(); } return; }
      if (net.reqs.length) {
        const q = net.reqs.shift();
        if (current === 1 && q.n === net.applied + 1 && validMove(grid, q.m)) hostAction(q.m);
        else { sendMsg('rej', { n: q.n }); hostSnap(); }
        return;
      }
      // time-outs are decided here (a little grace for the guest's connection)
      if (timeLeft <= (current === 0 ? 0 : -1.5)) hostAction({ end: 1 });
      return;
    }
    if (net.busy || phase === 'busy') return;
    const s = net.snap;
    if (net.resyncAt && s && net.snapAt > net.resyncAt) { applySnap(s, false); return; }
    const next = net.queue[net.applied + 1];
    if (next) { delete net.queue[net.applied + 1]; net.applied++; runAction(next, net.applied); return; }
    if (!s || s.mid !== net.mid || Object.keys(net.log).length) return;
    const stale = performance.now() - net.snapAt > 1500;
    if (s.n === net.applied && (s.g !== encode() || s.sc[0] !== scores[0] || s.sc[1] !== scores[1]) && stale) applySnap(s, false);
    else if (s.n > net.applied && stale) applySnap(s, false);
  }

  function askRematch() {
    if (!net) return;
    ovText.textContent = 'Waiting for your rival…';
    if (net.host) { net.again.add('host'); maybeRematch(); }
    else sendMsg('again', null);
  }
  function maybeRematch() {
    if (!net || !net.host || net.again.size < 2 || phase !== 'over') return;
    newOnlineMatch();
  }

  function watchdog() {
    if (!net) return;
    const silent = performance.now() - net.lastSeen;
    if (silent > GIVE_UP_AFTER) { leftAlone('Your rival lost the connection or closed the game.'); return; }
    if (silent > WAIT_AFTER && !net.waiting) {
      net.waiting = true;
      const shown = !overlay.classList.contains('hidden');
      const saved = shown ? { eyebrow: ovTitle.textContent, title: $('ov-name').textContent, text: ovText.textContent, p1: ovPrimary.textContent, p2: ovSecondary.textContent, a: ovActions, sec: !ovSecondary.classList.contains('hidden') } : null;
      net.restore = () => {
        if (saved) showActions(saved.eyebrow, saved.title, saved.text, saved.p1, saved.a.primary, saved.sec ? saved.p2 : null, saved.a.secondary);
        else hideOverlay();
      };
      showActions('Connection', null, 'Waiting for your rival…\nThe match ends if they do not come back.', 'Leave match', () => { leaveOnline(); openMenu(); }, null, null);
    }
  }
  function leftAlone(msg) {
    if (!net) return;
    leaveOnline();
    matchToken++;
    phase = 'over';
    showActions('Match over', null, msg, 'Main menu', openMenu, null, null);
  }
  function leaveOnline() {
    const r = room;
    if (net) net.timers.forEach(t => clearInterval(t));
    net = null; room = null;
    if (r) r.leave().catch(() => {});
  }

  // ── main loop ─────────────────────────────────────
  let last = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    if (!paused) update(dt);
    draw();
    requestAnimationFrame(frame);
  }

  function settled() {
    if (dying.length) return false;
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
      const p = grid[r][c];
      if (p && (Math.abs(p.x - c) > 0.001 || Math.abs(p.y - r) > 0.001)) return false;
    }
    return true;
  }

  function update(dt) {
    clock += dt;
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
      const p = grid[r] && grid[r][c];
      if (!p) continue;
      if (p.y < r - 0.001) {
        p.vy += 40 * dt;
        p.y = Math.min(r, p.y + p.vy * dt);
        if (p.y >= r) p.vy = 0;
      } else if (p.y > r + 0.001) {
        p.y = Math.max(r, p.y - Math.max(0.02, (p.y - r) * dt * 16));
        if (Math.abs(p.y - r) < 0.02) p.y = r;
      } else { p.y = r; p.vy = 0; }
      if (Math.abs(p.x - c) > 0.001) {
        const d = c - p.x;
        p.x += Math.sign(d) * Math.min(Math.abs(d), Math.max(0.04, Math.abs(d) * dt * 16));
        if (Math.abs(p.x - c) < 0.02) p.x = c;
      } else p.x = c;
      if (p.s > 1) p.s = Math.max(1, p.s - dt * 1.2);
    }
    for (const p of dying) p.die = Math.min(1, p.die + dt * 4.5);
    for (const q of particles) { q.life -= dt; q.x += q.vx * dt; q.y += q.vy * dt; q.vy += 300 * dt; }
    particles = particles.filter(q => q.life > 0);
    for (const f of floats) { f.life -= dt; f.y -= 40 * dt; }
    floats = floats.filter(f => f.life > 0);
    if (banner) banner.t -= dt;
    if (shake) shake = Math.max(0, shake - dt * 40);

    if (phase === 'idle' && (mode !== 'bot' || current === 0)) {
      const before = Math.ceil(timeLeft);
      timeLeft -= dt;
      if (isHumanTurn() && timeLeft <= 5 && Math.ceil(timeLeft) !== before && timeLeft > 0) sfx.tick();
      if (mode !== 'online' && timeLeft <= 0) { timeLeft = 0; doMove({ end: 1 }); }
      else if (mode === 'online' && !(net && net.host) && timeLeft < 0) timeLeft = 0;
    }
    if (botTimer > 0) {
      botTimer -= dt;
      if (botTimer <= 0 && phase === 'idle' && current === 1 && mode === 'bot') botPlay();
    }

    waiters = waiters.filter(w => {
      if ((w.at !== undefined && clock >= w.at) || (w.until && w.until())) { w.res(); return false; }
      return true;
    });
    onlineTick();
  }

  // ── menus & overlays ──────────────────────────────
  function beginMatch() {
    matchToken++;
    waiters = [];
    scores = [0, 0]; current = 0; round = 1;
    movesLeft = MOVES_PER_TURN; timeLeft = TURN_SECONDS;
    selected = null; cursor = null; dying = []; particles = []; floats = []; botTimer = 0;
    grid = freshBoard(true);
    paused = false;
    phase = 'busy';
    hideOverlay();
    const token = matchToken;
    settle().then(() => {
      if (token !== matchToken) return;
      showBanner(turnText(0), () => pColor(0));
      phase = 'idle';
    });
  }
  function startMatch(m, lv) {
    leaveOnline();
    mode = m;
    if (lv !== undefined) { level = lv; store.set('level', lv); }
    rng = Math.random;
    beginMatch();
  }

  function recordText() {
    const st = store.get('stats-' + level, { w: 0, l: 0 });
    return st.w + st.l ? LEVELS[level] + ' record: ' + st.w + ' wins · ' + st.l + ' losses' : '';
  }
  function paintLevel() {
    segBtns.forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.level) === level)));
    recordEl.textContent = recordText();
  }
  function openMenu() {
    leaveOnline();
    matchToken++;
    waiters = [];
    phase = 'menu';
    paused = false;
    overlay.classList.add('hidden');
    startEl.classList.remove('hidden');
    startEl.scrollTop = 0;
    paintLevel();
  }

  function showActions(eyebrow, title, text, primary, onPrimary, secondary, onSecondary, help) {
    ovTitle.textContent = eyebrow;
    $('ov-name').textContent = title || 'Skull Match';
    ovText.textContent = text;
    ovPrimary.textContent = primary;
    ovSecondary.textContent = secondary || '';
    ovSecondary.classList.toggle('hidden', !secondary);
    ovHelp.classList.toggle('hidden', !help);
    if (!help) ovHelp.open = false;
    ovActions = { primary: onPrimary, secondary: onSecondary };
    overlay.classList.remove('hidden');
  }
  function hideOverlay() { overlay.classList.add('hidden'); startEl.classList.add('hidden'); }

  function overlayOpen() { return !overlay.classList.contains('hidden'); }
  function pause() {
    if (phase === 'menu' || phase === 'over' || overlayOpen()) return;
    if (mode === 'online') {
      showActions('Online match', null, 'The match keeps running while this is open.', 'Back to the board', hideOverlay, 'Leave match', () => { leaveOnline(); openMenu(); });
      return;
    }
    paused = true;
    showActions('Paused', null, 'Round ' + Math.min(round, ROUNDS) + ' of ' + ROUNDS + ' · ' + scores[0] + ' – ' + scores[1], 'Resume', resume, 'Main menu', openMenu, true);
  }
  function resume() {
    paused = false;
    last = performance.now();
    overlay.classList.add('hidden');
  }

  function setSound(on) {
    soundOn = on; store.set('sound', on);
    btnSound.setAttribute('aria-pressed', String(on));
    btnSound.setAttribute('aria-label', on ? 'Sound on' : 'Sound off');
  }

  // ── input ─────────────────────────────────────────
  function cellAt(x, y) {
    const c = Math.floor((x - geo.bx) / geo.cs), r = Math.floor((y - geo.by) / geo.cs);
    return r >= 0 && c >= 0 && r < N && c < N ? [r, c] : null;
  }
  function adjacent(a, b) { return Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) === 1; }
  function canAct() { return isHumanTurn() && !paused && !overlayOpen() && !(net && net.busy); }

  let press = null;
  canvas.addEventListener('pointerdown', e => {
    audio();
    if (!canAct()) return;
    const cell = cellAt(e.clientX, e.clientY);
    cursor = null;
    if (!cell) { selected = null; return; }
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    press = { cell, x: e.clientX, y: e.clientY, moved: false, id: e.pointerId };
  });
  canvas.addEventListener('pointermove', e => {
    if (!press || press.moved || e.pointerId !== press.id || !canAct()) return;
    const dx = e.clientX - press.x, dy = e.clientY - press.y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < geo.cs * 0.35) return;
    press.moved = true;
    const [r, c] = press.cell;
    const to = Math.abs(dx) > Math.abs(dy) ? [r, c + Math.sign(dx)] : [r + Math.sign(dy), c];
    if (to[0] < 0 || to[1] < 0 || to[0] >= N || to[1] >= N) return;
    humanMove({ a: press.cell, b: to });
  });
  canvas.addEventListener('pointerup', e => {
    if (!press || e.pointerId !== press.id) return;
    const p = press; press = null;
    if (p.moved || !canAct()) return;
    tapCell(p.cell);
  });
  canvas.addEventListener('pointercancel', () => { press = null; });
  canvas.addEventListener('contextmenu', e => e.preventDefault());

  function tapCell(cell) {
    const [r, c] = cell;
    const pc = grid[r][c];
    if (selected && adjacent(selected, cell)) { const a = selected; selected = null; humanMove({ a, b: cell }); return; }
    if (pc && pc.p && !(selected && selected[0] === r && selected[1] === c)) { selected = null; humanMove({ tap: cell }); return; }
    if (selected && selected[0] === r && selected[1] === c) selected = null;
    else selected = cell;
  }

  const DIRS = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1], KeyW: [-1, 0], KeyS: [1, 0], KeyA: [0, -1], KeyD: [0, 1] };
  document.addEventListener('keydown', e => {
    if (document.querySelector('.ppl')) return; // online lobby is open
    const onButton = e.target && (e.target.tagName === 'BUTTON' || e.target.tagName === 'SUMMARY');
    if ((e.code === 'Escape' || e.code === 'KeyP') && !e.repeat) {
      if (e.code === 'Escape' && fsElement()) return; // Esc leaves fullscreen, no pause
      e.preventDefault();
      if (paused) resume();
      else if (selected && !overlayOpen()) selected = null;
      else if (overlayOpen() && mode === 'online' && ovTitle.textContent === 'Online match') hideOverlay();
      else pause();
      return;
    }
    if (!startEl.classList.contains('hidden')) return; // start screen: keys go to its buttons
    if (overlayOpen()) {
      if ((e.code === 'Enter' || e.code === 'Space') && !onButton) { e.preventDefault(); ovActions.primary && ovActions.primary(); }
      return;
    }
    const k = e.code;
    if (!(k in DIRS) && k !== 'Space' && k !== 'Enter') return;
    e.preventDefault();
    if (onButton) e.target.blur();
    if (!canAct()) return;
    if (!cursor) { cursor = selected ? selected.slice() : [3, 3]; if (k in DIRS) return; }
    if (k in DIRS) {
      const [dr, dc] = DIRS[k];
      const to = [cursor[0] + dr, cursor[1] + dc];
      if (to[0] < 0 || to[1] < 0 || to[0] >= N || to[1] >= N) return;
      if (selected) { const a = selected; selected = null; cursor = to; humanMove({ a, b: to }); }
      else cursor = to;
    } else {
      tapCell(cursor.slice());
    }
  });

  function onClick(btn, fn) { btn.addEventListener('click', e => { audio(); sfx.click(); btn.blur(); fn(e); }); }
  segBtns.forEach(b => onClick(b, () => { level = Number(b.dataset.level); store.set('level', level); paintLevel(); }));
  onClick($('btn-cpu'), () => startMatch('bot', level));
  onClick($('btn-duo'), () => startMatch('duo'));
  onClick($('btn-online'), () => {
    if (!window.PewPlayLobby) return;
    window.PewPlayLobby.open({ game: GAME_ID, max: 2, title: 'Play online', gameTitle: 'Skull Match', onReady: startOnline, onCancel: openMenu });
  });
  onClick(ovPrimary, () => ovActions.primary && ovActions.primary());
  onClick(ovSecondary, () => ovActions.secondary && ovActions.secondary());
  onClick(btnPause, () => {
    if (paused) resume();
    else if (overlayOpen() && mode === 'online' && ovTitle.textContent === 'Online match') hideOverlay();
    else pause();
  });
  onClick(btnSound, () => setSound(!soundOn));
  // fullscreen: red button inside the game, also in the menu.
  // iPhone Safari has no element fullscreen: button hidden.
  // If the request is refused (iframe without allowfullscreen) it hides.
  function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function fsSupported() {
    const el = document.documentElement;
    return !!((document.fullscreenEnabled || document.webkitFullscreenEnabled) &&
              (el.requestFullscreen || el.webkitRequestFullscreen));
  }
  function syncFs() { btnFs.setAttribute('aria-label', fsElement() ? 'Exit fullscreen' : 'Enter fullscreen'); }
  if (!fsSupported()) btnFs.classList.add('hidden');
  document.addEventListener('fullscreenchange', syncFs);
  document.addEventListener('webkitfullscreenchange', syncFs);
  onClick(btnFs, () => {
    try {
      let pr;
      if (fsElement()) pr = document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen();
      else {
        const el = document.documentElement;
        pr = el.requestFullscreen ? el.requestFullscreen() : el.webkitRequestFullscreen();
      }
      if (pr && pr.catch) pr.catch(() => btnFs.classList.add('hidden'));
    } catch (err) { btnFs.classList.add('hidden'); }
  });
  for (const b of [btnFs, btnPause, btnSound]) b.addEventListener('pointerdown', e => e.stopPropagation());

  // online: whoever stays away too long leaves the match, so the other player is not stuck
  let awayTimer = 0;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      pause();
      if (room) awayTimer = setTimeout(() => {
        if (document.hidden && room) { leaveOnline(); matchToken++; phase = 'over'; showActions('Match over', null, 'You were away too long and left the online match.', 'Main menu', openMenu, null, null); }
      }, AWAY_LIMIT);
    } else clearTimeout(awayTimer);
  });
  window.addEventListener('pagehide', () => leaveOnline());
  window.addEventListener('beforeunload', () => leaveOnline());
  window.addEventListener('resize', resize);

  // ── start ─────────────────────────────────────────
  setSound(soundOn);
  resize();
  grid = freshBoard(false);
  openMenu();
  requestAnimationFrame(t => { last = t; frame(t); });
})();
