// Skull Match — PewPlay
// Match-3 duel on one shared board: you against a bot or a friend, five rounds.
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

  const store = {
    get(k, d) { try { const v = localStorage.getItem(GAME_ID + ':' + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(GAME_ID + ':' + k, JSON.stringify(v)); } catch (e) { /* blocked */ } },
  };

  // ── palette ───────────────────────────────────────
  const C = {
    bg1: '#12121a', bg2: '#0a0a0f',
    board: '#14141d', slot: '#1a1a25', slotHi: '#20202d',
    p1: '#3ee0c5', p2: '#ff6b8b',
    text: '#f2f2f7', muted: '#a1a1b3', accent: '#7c5cfc',
  };
  // piece colours: skull, pumpkin, bat, ghost, potion, moon
  const PIECE = [
    { base: '#5b5470', hi: '#efe7d6' },
    { base: '#7a3510', hi: '#ff8a2a' },
    { base: '#3e2a7a', hi: '#a98bff' },
    { base: '#1d5b56', hi: '#7ff0d8' },
    { base: '#6e1530', hi: '#ff4d6d' },
    { base: '#6b5410', hi: '#ffd23f' },
  ];

  // ── DOM ───────────────────────────────────────────
  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');
  const overlay = document.getElementById('overlay');
  const ovTitle = document.getElementById('ov-title');
  const ovText = document.getElementById('ov-text');
  const menuMode = document.getElementById('menu-mode');
  const menuActions = document.getElementById('menu-actions');
  const ovPrimary = document.getElementById('ov-primary');
  const ovSecondary = document.getElementById('ov-secondary');
  const btnMenu = document.getElementById('btn-menu');
  const btnSound = document.getElementById('btn-sound');

  // ── state ─────────────────────────────────────────
  let W = 0, H = 0, dpr = 1;
  let geo = { bx: 0, by: 0, cs: 40, landscape: false };
  let grid = [];            // grid[r][c] = piece | null
  let nextId = 1;
  let mode = 'bot';         // 'bot' | 'duo'
  let level = store.get('level', 1);
  let soundOn = store.get('sound', true);
  let scores = [0, 0];
  let current = 0;          // 0 = player 1, 1 = player 2 / bot
  let round = 1;
  let movesLeft = MOVES_PER_TURN;
  let timeLeft = TURN_SECONDS;
  let phase = 'menu';       // menu | idle | busy | over
  let paused = false;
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
  function rnd(n) { return Math.floor(Math.random() * n); }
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
  function resize() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    W = window.innerWidth; H = window.innerHeight;
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const landscape = W > H * 1.15;
    let S;
    if (landscape) {
      const side = Math.min(200, Math.max(120, W * 0.18));
      S = Math.min(H - 64, W - side * 2 - 48);
      geo = { landscape, side, S, cs: S / N, bx: (W - S) / 2, by: (H - S) / 2 + 18 };
    } else {
      const hud = 160;
      S = Math.min(W - 20, H - hud - 16);
      const oy = Math.max(0, (H - hud - S - 16) / 2);
      geo = { landscape, S, cs: S / N, bx: (W - S) / 2, by: oy + hud, oy };
    }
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
    const pulse = 1 + Math.sin(tt * 6) * 0.05;
    const grd = ctx.createRadialGradient(cx, cy, 2, cx, cy, s * 0.42);
    grd.addColorStop(0, '#fff6d8'); grd.addColorStop(0.45, '#ffb84d'); grd.addColorStop(1, 'rgba(255,120,60,0)');
    ctx.fillStyle = grd;
    ctx.beginPath(); ctx.arc(cx, cy, s * 0.42 * pulse, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#2b1a14';
    ctx.strokeStyle = '#2b1a14';
    ctx.lineWidth = s * 0.06;
    ctx.lineCap = 'round';
    const a = s * 0.22;
    if (p === 'h' || p === 'v') {
      ctx.save(); ctx.translate(cx, cy); if (p === 'v') ctx.rotate(Math.PI / 2);
      ctx.beginPath(); ctx.moveTo(-a, 0); ctx.lineTo(a, 0); ctx.stroke();
      for (const sgn of [-1, 1]) {
        ctx.beginPath(); ctx.moveTo(sgn * (a + s * 0.04), 0); ctx.lineTo(sgn * (a - s * 0.08), -s * 0.1); ctx.lineTo(sgn * (a - s * 0.08), s * 0.1); ctx.closePath(); ctx.fill();
      }
      ctx.restore();
    } else if (p === 'bomb') {
      ctx.beginPath(); ctx.arc(cx - s * 0.02, cy + s * 0.04, s * 0.16, 0, Math.PI * 2); ctx.fill();
      ctx.lineWidth = s * 0.04;
      ctx.beginPath(); ctx.moveTo(cx + s * 0.08, cy - s * 0.08); ctx.quadraticCurveTo(cx + s * 0.16, cy - s * 0.2, cx + s * 0.22, cy - s * 0.16); ctx.stroke();
      ctx.fillStyle = '#fff';
      ctx.beginPath(); ctx.arc(cx + s * 0.23, cy - s * 0.17, s * 0.035 * pulse, 0, Math.PI * 2); ctx.fill();
    } else {
      ctx.save(); ctx.translate(cx, cy); ctx.rotate(tt * 1.5);
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const rad = i % 2 ? s * 0.07 : s * 0.22;
        const ang = (i / 8) * Math.PI * 2;
        ctx.lineTo(Math.cos(ang) * rad, Math.sin(ang) * rad);
      }
      ctx.closePath(); ctx.fill(); ctx.restore();
    }
  }

  function cellXY(x, y) { return [geo.bx + (x + 0.5) * geo.cs, geo.by + (y + 0.5) * geo.cs]; }

  function draw() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const bg = ctx.createLinearGradient(0, 0, 0, H);
    bg.addColorStop(0, C.bg1); bg.addColorStop(1, C.bg2);
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);

    const sx = shake ? (Math.random() - 0.5) * shake : 0;
    const sy = shake ? (Math.random() - 0.5) * shake : 0;
    ctx.save(); ctx.translate(sx, sy);

    const { bx, by, S, cs } = geo;
    ctx.fillStyle = C.board;
    rr(bx - 8, by - 8, S + 16, S + 16, 18); ctx.fill();
    const active = phase === 'idle' || phase === 'busy' ? (current === 0 ? C.p1 : C.p2) : 'rgba(255,255,255,.08)';
    ctx.strokeStyle = active; ctx.globalAlpha = 0.55; ctx.lineWidth = 2; ctx.stroke(); ctx.globalAlpha = 1;

    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
      ctx.fillStyle = (r + c) % 2 ? C.slot : C.slotHi;
      rr(bx + c * cs + 2, by + r * cs + 2, cs - 4, cs - 4, cs * 0.18); ctx.fill();
    }

    if (selected) {
      ctx.strokeStyle = '#fff4dc'; ctx.lineWidth = 3;
      rr(bx + selected[1] * cs + 3, by + selected[0] * cs + 3, cs - 6, cs - 6, cs * 0.18); ctx.stroke();
    }

    ctx.save();
    rr(bx - 4, by - 4, S + 8, S + 8, 14); ctx.clip();
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) {
      const p = grid[r] && grid[r][c];
      if (!p) continue;
      drawPiece(p);
    }
    for (const p of dying) drawPiece(p);
    ctx.restore();

    if (cursor && isHumanTurn()) {
      ctx.strokeStyle = current === 0 ? C.p1 : C.p2; ctx.lineWidth = 3; ctx.setLineDash([6, 5]);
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
      ctx.fillStyle = f.color;
      ctx.font = '800 ' + Math.round(cs * 0.42) + 'px system-ui, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(f.text, f.x, f.y);
    }
    ctx.globalAlpha = 1;
    ctx.restore();

    drawHud();

    if (banner && banner.t > 0) {
      const a = Math.min(1, banner.t * 2.5);
      ctx.globalAlpha = a;
      const bw = Math.min(S, 320), bh = 54;
      const x = (W - bw) / 2, y = by + S / 2 - bh / 2;
      ctx.fillStyle = 'rgba(20,20,29,.94)'; rr(x, y, bw, bh, 16); ctx.fill();
      ctx.strokeStyle = banner.color; ctx.lineWidth = 2; ctx.stroke();
      ctx.fillStyle = banner.color; ctx.font = '800 20px system-ui, sans-serif';
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(banner.text, W / 2, y + bh / 2);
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
      const k = PIECE[p.t];
      ctx.fillStyle = k.base;
      ctx.beginPath(); ctx.arc(cx, cy, s * 0.4, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,.06)';
      ctx.beginPath(); ctx.arc(cx, cy - s * 0.06, s * 0.34, Math.PI, 0); ctx.fill();
      drawIcon(p.t, cx, cy, s);
    }
    ctx.restore();
  }

  function names() {
    return mode === 'bot' ? ['You', ['Easy bot', 'Bot', 'Hard bot'][level]] : ['Player 1', 'Player 2'];
  }

  function drawHud() {
    if (phase === 'menu') return;
    const nm = names();
    const { bx, by, S } = geo;
    ctx.textBaseline = 'middle';
    if (geo.landscape) {
      const sw = geo.side;
      card(0, bx - sw - 22, by + S / 2 - 70, sw, 140, nm[0]);
      card(1, bx + S + 22, by + S / 2 - 70, sw, 140, nm[1]);
      roundLabel(W / 2, by - 34);
      timerBar(bx, by - 18, S);
    } else {
      const top = geo.oy + 62;
      const cw = Math.min((S - 12) / 2, 200);
      card(0, W / 2 - cw - 6, top, cw, 72, nm[0]);
      card(1, W / 2 + 6, top, cw, 72, nm[1]);
      roundLabel(W / 2, geo.oy + 32);
      timerBar(bx, by - 16, S);
    }
  }
  function card(i, x, y, w, h, name) {
    const col = i === 0 ? C.p1 : C.p2;
    const on = current === i && phase !== 'over';
    ctx.fillStyle = on ? 'rgba(255,255,255,.08)' : 'rgba(255,255,255,.035)';
    rr(x, y, w, h, 16); ctx.fill();
    if (on) { ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.stroke(); }
    ctx.textAlign = 'center';
    ctx.fillStyle = col; ctx.font = '700 13px system-ui, sans-serif';
    ctx.fillText(name.toUpperCase(), x + w / 2, y + h * 0.22);
    ctx.fillStyle = C.text; ctx.font = '900 ' + Math.round(h * 0.38) + 'px system-ui, sans-serif';
    ctx.fillText(String(scores[i]), x + w / 2, y + h * 0.55);
    if (on && phase !== 'menu') {
      const n = Math.max(movesLeft, 0);
      const dot = 7, gap = 6, total = n * dot * 2 + (n - 1) * gap;
      for (let k = 0; k < n; k++) {
        ctx.fillStyle = col;
        ctx.beginPath(); ctx.arc(x + w / 2 - total / 2 + dot + k * (dot * 2 + gap), y + h * 0.86, dot * 0.7, 0, Math.PI * 2); ctx.fill();
      }
    }
  }
  function roundLabel(x, y) {
    ctx.textAlign = 'center';
    ctx.fillStyle = C.muted; ctx.font = '700 14px system-ui, sans-serif';
    ctx.fillText('ROUND ' + Math.min(round, ROUNDS) + ' / ' + ROUNDS, x, y);
  }
  function timerBar(x, y, w) {
    const f = Math.max(0, timeLeft / TURN_SECONDS);
    ctx.fillStyle = 'rgba(255,255,255,.08)'; rr(x, y, w, 6, 3); ctx.fill();
    if (isHumanTurn()) {
      ctx.fillStyle = f < 0.25 ? '#ff5f7e' : current === 0 ? C.p1 : C.p2;
      rr(x, y, Math.max(6, w * f), 6, 3); ctx.fill();
    }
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

  // ── turn flow ─────────────────────────────────────
  function isHumanTurn() { return phase === 'idle' && (mode === 'duo' || current === 0); }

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
      floats.push({ text: '+' + gained, x: fx, y: fy, life: 1, color: who === 0 ? C.p1 : C.p2 });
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

  async function cascade(who, focus, first) {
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

  async function doMove(m) {
    const token = matchToken;
    const who = current;
    phase = 'busy';
    selected = null;
    let step = null;
    let focus = null;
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
        focus = [m.a, m.b];
        step = matchStep(grid, focus);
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
    const powers = await cascade(who, focus, step);
    if (token !== matchToken) return;
    movesLeft = Math.min(MAX_MOVES, movesLeft - 1 + powers);
    if (powers) floatsNote('+' + powers + ' move' + (powers > 1 ? 's' : ''), who);
    if (allMoves(grid).length === 0) await reshuffle();
    if (token !== matchToken) return;
    if (movesLeft <= 0) await endTurn();
    else { phase = 'idle'; botMaybe(); }
  }

  function floatsNote(text, who) {
    floats.push({ text, x: W / 2, y: geo.by + geo.S / 2, life: 1.2, color: who === 0 ? C.p1 : C.p2 });
  }

  async function reshuffle() {
    const token = matchToken;
    showBanner('No moves: new board', '#ffd23f');
    await wait(700);
    if (token !== matchToken) return;
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) if (grid[r][c]) { grid[r][c].die = 0.001; dying.push(grid[r][c]); }
    await wait(250);
    dying = [];
    grid = freshBoard(true);
    await settle();
  }

  async function endTurn() {
    const token = matchToken;
    phase = 'busy';
    selected = null;
    if (current === 1) round++;
    if (round > ROUNDS) return finishMatch();
    current = 1 - current;
    movesLeft = MOVES_PER_TURN;
    timeLeft = TURN_SECONDS;
    const nm = names();
    sfx.turn();
    showBanner(mode === 'bot' && current === 0 ? 'Your turn' : nm[current] + "'s turn", current === 0 ? C.p1 : C.p2);
    await wait(650);
    if (token !== matchToken) return;
    phase = 'idle';
    botMaybe();
  }

  function finishMatch() {
    phase = 'over';
    const nm = names();
    const [a, b] = scores;
    let title, text;
    if (a === b) { title = 'A draw!'; text = 'Both sides cleared ' + a + ' pieces.'; }
    else if (mode === 'bot') {
      title = a > b ? 'You win!' : 'The bot wins';
      text = a + ' – ' + b + (a > b ? '. Nicely haunted.' : '. Try again?');
      if (a > b) { const wins = store.get('wins' + level, 0) + 1; store.set('wins' + level, wins); text += ' Wins at this level: ' + wins + '.'; }
    } else {
      title = (a > b ? nm[0] : nm[1]) + ' wins!';
      text = a + ' – ' + b;
    }
    sfx.end(mode === 'duo' || a >= b);
    showOverlay(title, text, 'Play again', () => startMatch(mode, level), 'Main menu', openMenu);
  }

  function showBanner(text, color) { banner = { text, color, t: 1.1 }; }

  // ── bot ───────────────────────────────────────────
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
    if (m.tap) { selected = m.tap; } else { selected = m.a; }
    setTimeout(() => { if (phase === 'idle' && current === 1) doMove(m); }, 260);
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

    if (isHumanTurn()) {
      const before = Math.ceil(timeLeft);
      timeLeft -= dt;
      if (timeLeft <= 5 && Math.ceil(timeLeft) !== before && timeLeft > 0) sfx.tick();
      if (timeLeft <= 0) { timeLeft = 0; showBanner("Time's up", '#ff5f7e'); endTurn(); }
    }
    if (botTimer > 0) {
      botTimer -= dt;
      if (botTimer <= 0 && phase === 'idle' && current === 1 && mode === 'bot') botPlay();
    }

    waiters = waiters.filter(w => {
      if ((w.at !== undefined && clock >= w.at) || (w.until && w.until())) { w.res(); return false; }
      return true;
    });
  }

  // ── menus & overlays ──────────────────────────────
  function startMatch(m, lv) {
    matchToken++;
    waiters = [];
    mode = m; level = lv;
    store.set('level', lv);
    scores = [0, 0]; current = 0; round = 1;
    movesLeft = MOVES_PER_TURN; timeLeft = TURN_SECONDS;
    selected = null; cursor = null; dying = []; particles = []; floats = [];
    grid = freshBoard(true);
    paused = false;
    phase = 'busy';
    overlay.classList.add('hidden');
    const token = matchToken;
    settle().then(() => {
      if (token !== matchToken) return;
      showBanner(mode === 'bot' ? 'Your turn' : "Player 1's turn", C.p1);
      phase = 'idle';
    });
  }

  function openMenu() {
    matchToken++;
    waiters = [];
    phase = 'menu';
    paused = false;
    ovTitle.textContent = 'Main menu';
    paintLevel();
    ovText.textContent = 'A spooky match-3 duel. Clear more pieces than your rival in five rounds.';
    menuMode.classList.remove('hidden');
    menuActions.classList.add('hidden');
    overlay.classList.remove('hidden');
    const b = document.getElementById('btn-bot');
    if (b && matchMedia('(hover: hover)').matches) b.focus({ preventScroll: true });
  }

  function showOverlay(title, text, primary, onPrimary, secondary, onSecondary) {
    ovTitle.textContent = title;
    ovText.textContent = text;
    menuMode.classList.add('hidden');
    menuActions.classList.remove('hidden');
    ovPrimary.textContent = primary;
    ovSecondary.textContent = secondary;
    ovActions = { primary: onPrimary, secondary: onSecondary };
    overlay.classList.remove('hidden');
  }

  function pause() {
    if (paused || phase === 'menu' || phase === 'over') return;
    paused = true;
    showOverlay('Paused', 'Round ' + Math.min(round, ROUNDS) + ' of ' + ROUNDS + ' · ' + scores[0] + ' – ' + scores[1], 'Resume', resume, 'Main menu', openMenu);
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

  let press = null;
  canvas.addEventListener('pointerdown', e => {
    audio();
    if (!isHumanTurn() || paused) return;
    const cell = cellAt(e.clientX, e.clientY);
    cursor = null;
    if (!cell) { selected = null; return; }
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    press = { cell, x: e.clientX, y: e.clientY, moved: false, id: e.pointerId };
  });
  canvas.addEventListener('pointermove', e => {
    if (!press || press.moved || e.pointerId !== press.id || !isHumanTurn()) return;
    const dx = e.clientX - press.x, dy = e.clientY - press.y;
    if (Math.max(Math.abs(dx), Math.abs(dy)) < geo.cs * 0.35) return;
    press.moved = true;
    const [r, c] = press.cell;
    const to = Math.abs(dx) > Math.abs(dy) ? [r, c + Math.sign(dx)] : [r + Math.sign(dy), c];
    if (to[0] < 0 || to[1] < 0 || to[0] >= N || to[1] >= N) return;
    doMove({ a: press.cell, b: to });
  });
  canvas.addEventListener('pointerup', e => {
    if (!press || e.pointerId !== press.id) return;
    const p = press; press = null;
    if (p.moved || !isHumanTurn()) return;
    tapCell(p.cell);
  });
  canvas.addEventListener('pointercancel', () => { press = null; });

  function tapCell(cell) {
    const [r, c] = cell;
    const pc = grid[r][c];
    if (selected && adjacent(selected, cell)) { const a = selected; selected = null; doMove({ a, b: cell }); return; }
    if (pc && pc.p && !(selected && selected[0] === r && selected[1] === c)) { selected = null; doMove({ tap: cell }); return; }
    if (selected && selected[0] === r && selected[1] === c) selected = null;
    else selected = cell;
  }

  const DIRS = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1], w: [-1, 0], s: [1, 0], a: [0, -1], d: [0, 1] };
  document.addEventListener('keydown', e => {
    const k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (k in DIRS || k === ' ' || k === 'Enter') {
      if (!overlay.classList.contains('hidden')) {
        if ((k === ' ' || k === 'Enter') && !menuActions.classList.contains('hidden') && document.activeElement === document.body) { e.preventDefault(); ovActions.primary && ovActions.primary(); }
        return; // let menu buttons handle their own keys
      }
      e.preventDefault();
      if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
      if (!isHumanTurn() || paused) return;
      if (!cursor) { cursor = selected ? selected.slice() : [3, 3]; if (k in DIRS) return; }
      if (k in DIRS) {
        const [dr, dc] = DIRS[k];
        const to = [cursor[0] + dr, cursor[1] + dc];
        if (to[0] < 0 || to[1] < 0 || to[0] >= N || to[1] >= N) return;
        if (selected) { const a = selected; selected = null; cursor = to; doMove({ a, b: to }); }
        else cursor = to;
      } else {
        tapCell(cursor.slice());
      }
      return;
    }
    if (k === 'Escape' || k === 'p') {
      if (paused) resume(); else if (selected) selected = null; else pause();
    }
  });

  const segBtns = Array.from(menuMode.querySelectorAll('.seg-btn'));
  function paintLevel() { segBtns.forEach(b => b.setAttribute('aria-pressed', String(Number(b.dataset.level) === level))); }
  segBtns.forEach(b => b.addEventListener('click', () => { audio(); b.blur(); level = Number(b.dataset.level); store.set('level', level); paintLevel(); }));
  document.getElementById('btn-bot').addEventListener('click', e => { audio(); e.currentTarget.blur(); startMatch('bot', level); });
  document.getElementById('btn-duo').addEventListener('click', e => { audio(); e.currentTarget.blur(); startMatch('duo', level); });
  ovPrimary.addEventListener('click', () => { audio(); ovPrimary.blur(); ovActions.primary && ovActions.primary(); });
  ovSecondary.addEventListener('click', () => { ovSecondary.blur(); ovActions.secondary && ovActions.secondary(); });
  btnMenu.addEventListener('click', () => { btnMenu.blur(); if (paused) resume(); else if (phase === 'over' || phase === 'menu') openMenu(); else pause(); });
  btnSound.addEventListener('click', () => { setSound(!soundOn); btnSound.blur(); audio(); });

  document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); });
  window.addEventListener('resize', resize);

  // ── start ─────────────────────────────────────────
  setSound(soundOn);
  resize();
  grid = freshBoard(false);
  openMenu();
  requestAnimationFrame(frame);
})();
