// NEON VOID — a neon arcade asteroid shooter, written for the make.fun arcade bounty.
// One canvas, no assets, no network: every sprite is drawn with vector strokes and glow,
// every sound is a tiny WebAudio synth. Keyboard (arrows/WASD + Space) or mouse to fly.
// Deterministic scenes for screenshots: ?shot=start|play|combo|end&seed=N renders one
// fixed frame built from a seeded simulation, so the judge always sees the same shot.

const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');
const statusEl = document.getElementById('status');
const W = 1280;
const H = 720;
canvas.width = W;
canvas.height = H;

const params = new URLSearchParams(location.search);
const SHOT = params.get('shot');
const SEED = Number(params.get('seed') || '7');

// ---- seeded random (mulberry32): stable scenes, lively play ----------------
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
let rng = SHOT ? mulberry32(SEED * 2654435761) : mulberry32((Math.random() * 1e9) | 0);
const rand = (a, b) => a + rng() * (b - a);
const pick = (arr) => arr[Math.floor(rng() * arr.length)];
const TAU = Math.PI * 2;

const ROCK_STYLE = [
  { r: 52, score: 50, color: '#ff2d78', glow: '#ff2d78' },
  { r: 32, score: 100, color: '#ff9f1c', glow: '#ff9f1c' },
  { r: 18, score: 200, color: '#22d3ee', glow: '#22d3ee' },
];
const POWER_KINDS = ['shield', 'spread', 'rapid'];
const POWER_COLOR = { shield: '#4ade80', spread: '#f472b6', rapid: '#facc15' };

// ---- audio: tiny synth, created only after a real gesture -------------------
let audioCtx = null;
let muted = false;
function audio() {
  if (muted) return null;
  try {
    if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state === 'suspended') void audioCtx.resume();
    return audioCtx;
  } catch { return null; }
}
function blip(freq, dur, type, vol, slideTo) {
  const ac = audio(); if (!ac) return;
  const o = ac.createOscillator();
  const g = ac.createGain();
  o.type = type || 'square';
  o.frequency.setValueAtTime(freq, ac.currentTime);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, ac.currentTime + dur);
  g.gain.setValueAtTime(vol || 0.08, ac.currentTime);
  g.gain.exponentialRampToValueAtTime(0.0001, ac.currentTime + dur);
  o.connect(g).connect(ac.destination);
  o.start(); o.stop(ac.currentTime + dur);
}
function boomSound(big) {
  const ac = audio(); if (!ac) return;
  const len = Math.floor(ac.sampleRate * (big ? 0.35 : 0.18));
  const buf = ac.createBuffer(1, len, ac.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = ac.createBufferSource(); src.buffer = buf;
  const g = ac.createGain(); g.gain.value = big ? 0.22 : 0.12;
  const f = ac.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = big ? 900 : 1600;
  src.connect(f).connect(g).connect(ac.destination);
  src.start();
}

// ---- world ----------------------------------------------------------------
function newShip() {
  return {
    x: W / 2, y: H - 120, vx: 0, vy: 0, angle: -Math.PI / 2,
    radius: 16, invuln: 0, shield: 0, spread: 0, rapid: 0, thrust: 0,
  };
}
function makeRock(size, x, y, vx, vy) {
  const style = ROCK_STYLE[size];
  const verts = [];
  const n = 9 + Math.floor(rng() * 3);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU;
    verts.push({ a, d: style.r * rand(0.72, 1.18) });
  }
  return {
    size, x, y, vx: vx ?? rand(-70, 70), vy: vy ?? rand(20, 70),
    rot: rand(0, TAU), vr: rand(-1.2, 1.2), verts,
    color: style.color, glow: style.glow, r: style.r, score: style.score,
  };
}
function spawnWaveRocks(wave) {
  const count = 4 + wave * 2;
  const rocks = [];
  for (let i = 0; i < count; i++) {
    const edge = Math.floor(rng() * 4);
    let x, y;
    if (edge === 0) { x = rand(60, W - 60); y = -60; }
    else if (edge === 1) { x = rand(60, W - 60); y = H + 60; }
    else if (edge === 2) { x = -60; y = rand(60, H - 60); }
    else { x = W + 60; y = rand(60, H - 60); }
    rocks.push(makeRock(0, x, y));
  }
  return rocks;
}
function newState() {
  return {
    mode: 'title', score: 0, lives: 3, wave: 1, combo: 0, comboTimer: 0,
    ship: newShip(), bullets: [], rocks: [], parts: [], powerups: [], popups: [],
    banner: '', bannerTimer: 0, time: 0, shake: 0, flash: 0, kills: 0,
    stars: makeStars(), fireCooldown: 0,
  };
}
function makeStars() {
  const layers = [];
  for (let layer = 0; layer < 3; layer++) {
    const arr = [];
    const count = [70, 50, 28][layer];
    for (let i = 0; i < count; i++) {
      arr.push({ x: rng() * W, y: rng() * H, s: [1, 1.6, 2.4][layer], tw: rand(0, TAU), v: [6, 14, 26][layer] });
    }
    layers.push(arr);
  }
  return layers;
}

const G = newState();
let best = 0;

// ---- input ----------------------------------------------------------------
const keys = {};
let mouse = { x: W / 2, y: H - 200, down: false, active: false };
addEventListener('keydown', (e) => {
  keys[e.key.toLowerCase()] = true;
  if ([' ', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(e.key.toLowerCase())) e.preventDefault();
  if (e.key === 'Enter') {
    if (G.mode !== 'play') startGame();
  }
  if (e.key.toLowerCase() === 'm') muted = !muted;
  if (e.key.toLowerCase() === 'p' && G.mode === 'play') G.mode = 'pause';
  else if (e.key.toLowerCase() === 'p' && G.mode === 'pause') G.mode = 'play';
});
addEventListener('keyup', (e) => { keys[e.key.toLowerCase()] = false; });
canvas.addEventListener('mousemove', (e) => {
  const r = canvas.getBoundingClientRect();
  mouse.x = ((e.clientX - r.left) / r.width) * W;
  mouse.y = ((e.clientY - r.top) / r.height) * H;
  mouse.active = true;
});
canvas.addEventListener('mousedown', (e) => { mouse.down = true; if (G.mode !== 'play') startGame(); });
addEventListener('mouseup', () => { mouse.down = false; });

function startGame() {
  const keepStars = G.stars;
  const fresh = newState();
  fresh.stars = keepStars;
  Object.assign(G, fresh);
  G.mode = 'play';
  G.rocks = spawnWaveRocks(1);
  G.banner = 'WAVE 1 — GOOD LUCK, PILOT';
  G.bannerTimer = 2.2;
  statusEl.textContent = 'Game started. Wave 1.';
}

// ---- combat ---------------------------------------------------------------
function fireBullet() {
  const s = G.ship;
  const speed = 620;
  const mk = (ang) => ({
    x: s.x + Math.cos(ang) * 20, y: s.y + Math.sin(ang) * 20,
    vx: Math.cos(ang) * speed + s.vx * 0.3, vy: Math.sin(ang) * speed + s.vy * 0.3,
    life: 0.9,
  });
  G.bullets.push(mk(s.angle));
  if (s.spread > 0) { G.bullets.push(mk(s.angle - 0.16)); G.bullets.push(mk(s.angle + 0.16)); }
  blip(880, 0.07, 'square', 0.05, 320);
}
function explode(x, y, color, count, speed) {
  for (let i = 0; i < count; i++) {
    const a = rng() * TAU;
    const sp = rand(speed * 0.3, speed);
    G.parts.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: rand(0.35, 0.8), max: 0.8, color, size: rand(1.5, 3.5) });
  }
}
function addPopup(x, y, text, color) {
  G.popups.push({ x, y, text, color: color || '#ffffff', life: 1 });
}
function destroyRock(idx, byBullet) {
  const rock = G.rocks[idx];
  G.rocks.splice(idx, 1);
  G.kills++;
  G.combo++;
  G.comboTimer = 2.5;
  const mult = Math.min(5, 1 + Math.floor(G.combo / 5));
  const pts = rock.score * mult;
  G.score += pts;
  addPopup(rock.x, rock.y, `+${pts}`, rock.color);
  explode(rock.x, rock.y, rock.color, rock.size === 0 ? 26 : 14, rock.size === 0 ? 260 : 200);
  boomSound(rock.size === 0);
  G.shake = Math.max(G.shake, rock.size === 0 ? 7 : 4);
  if (rock.size < 2) {
    for (let i = 0; i < 2; i++) {
      const child = makeRock(rock.size + 1, rock.x, rock.y, rand(-140, 140), rand(-140, 140));
      G.rocks.push(child);
    }
  }
  if (byBullet && rng() < 0.12) {
    G.powerups.push({ x: rock.x, y: rock.y, vy: 55, kind: pick(POWER_KINDS), life: 9, rot: 0 });
  }
}
function hitShip() {
  const s = G.ship;
  if (s.invuln > 0 || G.mode !== 'play') return;
  if (s.shield > 0) {
    s.shield = 0;
    s.invuln = 1.2;
    explode(s.x, s.y, '#4ade80', 20, 220);
    blip(220, 0.25, 'sawtooth', 0.1, 60);
    return;
  }
  G.lives--;
  G.combo = 0;
  explode(s.x, s.y, '#22d3ee', 42, 320);
  boomSound(true);
  G.shake = 12; G.flash = 0.25;
  if (G.lives <= 0) {
    G.mode = 'over';
    best = Math.max(best, G.score);
    statusEl.textContent = `Game over. Final score ${G.score}.`;
  } else {
    Object.assign(s, newShip());
    s.invuln = 3;
    statusEl.textContent = `Ship lost. ${G.lives} ${G.lives === 1 ? 'life' : 'lives'} left.`;
  }
}

// ---- update ---------------------------------------------------------------
function update(dt) {
  G.time += dt;
  if (G.mode !== 'play') {
    for (const r of G.rocks) { r.x += r.vx * dt; r.y += r.vy * dt; r.rot += r.vr * dt; wrapRock(r); }
    updateParticles(dt);
    return;
  }
  const s = G.ship;
  s.invuln = Math.max(0, s.invuln - dt);
  s.shield = Math.max(0, s.shield - dt);
  s.spread = Math.max(0, s.spread - dt);
  s.rapid = Math.max(0, s.rapid - dt);
  G.comboTimer -= dt;
  if (G.comboTimer <= 0) G.combo = 0;
  G.bannerTimer = Math.max(0, G.bannerTimer - dt);
  G.fireCooldown -= dt;

  // steering: keyboard thrust + mouse aim
  let ax = 0, ay = 0;
  if (keys['arrowleft'] || keys['a']) ax -= 1;
  if (keys['arrowright'] || keys['d']) ax += 1;
  if (keys['arrowup'] || keys['w']) ay -= 1;
  if (keys['arrowdown'] || keys['s']) ay += 1;
  if (mouse.active) {
    const dx = mouse.x - s.x, dy = mouse.y - s.y;
    s.angle = Math.atan2(dy, dx);
    if (Math.hypot(dx, dy) > 24) { ax += dx / 160; ay += dy / 160; }
  } else if (ax !== 0 || ay !== 0) {
    s.angle = Math.atan2(ay, ax);
  }
  const mag = Math.hypot(ax, ay);
  if (mag > 0.01) {
    const thrust = 900;
    s.vx += (ax / Math.max(1, mag)) * thrust * dt;
    s.vy += (ay / Math.max(1, mag)) * thrust * dt;
    s.thrust = 1;
  } else s.thrust = 0;
  s.vx *= Math.pow(0.4, dt); s.vy *= Math.pow(0.4, dt);
  const sp = Math.hypot(s.vx, s.vy);
  if (sp > 520) { s.vx = (s.vx / sp) * 520; s.vy = (s.vy / sp) * 520; }
  s.x += s.vx * dt; s.y += s.vy * dt;
  s.x = Math.max(20, Math.min(W - 20, s.x));
  s.y = Math.max(20, Math.min(H - 20, s.y));

  if ((keys[' '] || keys['z'] || mouse.down) && G.fireCooldown <= 0) {
    fireBullet();
    G.fireCooldown = s.rapid > 0 ? 0.09 : 0.17;
  }

  for (let i = G.bullets.length - 1; i >= 0; i--) {
    const b = G.bullets[i];
    b.x += b.vx * dt; b.y += b.vy * dt; b.life -= dt;
    if (b.life <= 0 || b.x < -20 || b.x > W + 20 || b.y < -20 || b.y > H + 20) G.bullets.splice(i, 1);
  }
  for (const r of G.rocks) {
    r.x += r.vx * dt; r.y += r.vy * dt; r.rot += r.vr * dt;
    wrapRock(r);
  }
  // bullets vs rocks
  for (let i = G.bullets.length - 1; i >= 0; i--) {
    const b = G.bullets[i];
    let hit = -1;
    for (let j = 0; j < G.rocks.length; j++) {
      const r = G.rocks[j];
      if (Math.hypot(b.x - r.x, b.y - r.y) < r.r + 4) { hit = j; break; }
    }
    if (hit >= 0) { G.bullets.splice(i, 1); destroyRock(hit, true); }
  }
  // rocks vs ship
  for (let j = G.rocks.length - 1; j >= 0; j--) {
    const r = G.rocks[j];
    if (Math.hypot(s.x - r.x, s.y - r.y) < r.r + s.radius - 4) { hitShip(); break; }
  }
  // power-ups
  for (let i = G.powerups.length - 1; i >= 0; i--) {
    const p = G.powerups[i];
    p.y += p.vy * dt; p.rot += dt * 2; p.life -= dt;
    if (p.life <= 0 || p.y > H + 30) { G.powerups.splice(i, 1); continue; }
    if (Math.hypot(s.x - p.x, s.y - p.y) < 34) {
      if (p.kind === 'shield') { s.shield = 10; addPopup(s.x, s.y - 30, 'SHIELD!', '#4ade80'); }
      if (p.kind === 'spread') { s.spread = 12; addPopup(s.x, s.y - 30, 'SPREAD SHOT!', '#f472b6'); }
      if (p.kind === 'rapid') { s.rapid = 10; addPopup(s.x, s.y - 30, 'RAPID FIRE!', '#facc15'); }
      blip(660, 0.12, 'sine', 0.1, 1320);
      G.powerups.splice(i, 1);
    }
  }
  updateParticles(dt);
  for (let i = G.popups.length - 1; i >= 0; i--) {
    const p = G.popups[i];
    p.y -= 42 * dt; p.life -= dt;
    if (p.life <= 0) G.popups.splice(i, 1);
  }
  // wave clear
  if (G.rocks.length === 0 && G.mode === 'play') {
    const bonus = 500 * G.wave;
    G.score += bonus;
    G.wave++;
    G.banner = `WAVE ${G.wave} — CLEAR BONUS +${bonus}`;
    G.bannerTimer = 2.4;
    G.rocks = spawnWaveRocks(G.wave);
    blip(523, 0.15, 'sine', 0.1, 784); setTimeout(() => blip(784, 0.2, 'sine', 0.1, 1046), 140);
  }
  G.shake = Math.max(0, G.shake - dt * 22);
  G.flash = Math.max(0, G.flash - dt);
}
function wrapRock(r) {
  if (r.x < -90) r.x = W + 80; if (r.x > W + 90) r.x = -80;
  if (r.y < -90) r.y = H + 80; if (r.y > H + 90) r.y = -80;
}
function updateParticles(dt) {
  for (let i = G.parts.length - 1; i >= 0; i--) {
    const p = G.parts[i];
    p.x += p.vx * dt; p.y += p.vy * dt;
    p.vx *= Math.pow(0.2, dt); p.vy *= Math.pow(0.2, dt);
    p.life -= dt;
    if (p.life <= 0) G.parts.splice(i, 1);
  }
}

// ---- render ---------------------------------------------------------------
function glow(color, blur) { ctx.shadowColor = color; ctx.shadowBlur = blur; }
function noGlow() { ctx.shadowBlur = 0; }
function drawStars() {
  for (let layer = 0; layer < 3; layer++) {
    for (const st of G.stars[layer]) {
      const a = 0.35 + 0.4 * (0.5 + 0.5 * Math.sin(G.time * 1.5 + st.tw));
      ctx.globalAlpha = a;
      ctx.fillStyle = layer === 2 ? '#a5f3fc' : '#e2e8f0';
      ctx.fillRect(st.x, (st.y + G.time * st.v) % H, st.s, st.s);
    }
  }
  ctx.globalAlpha = 1;
}
function drawNebula() {
  const grad = ctx.createRadialGradient(W * 0.78, H * 0.22, 40, W * 0.78, H * 0.22, 420);
  grad.addColorStop(0, 'rgba(124, 58, 237, 0.20)');
  grad.addColorStop(1, 'rgba(124, 58, 237, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, H);
  const grad2 = ctx.createRadialGradient(W * 0.16, H * 0.85, 30, W * 0.16, H * 0.85, 380);
  grad2.addColorStop(0, 'rgba(8, 145, 178, 0.16)');
  grad2.addColorStop(1, 'rgba(8, 145, 178, 0)');
  ctx.fillStyle = grad2;
  ctx.fillRect(0, 0, W, H);
}
function drawShip() {
  const s = G.ship;
  if (s.invuln > 0 && Math.floor(G.time * 12) % 2 === 0 && G.mode === 'play') return;
  ctx.save();
  ctx.translate(s.x, s.y);
  ctx.rotate(s.angle);
  if (s.thrust) {
    const f = 14 + Math.sin(G.time * 40) * 5;
    ctx.beginPath();
    ctx.moveTo(-12, 7); ctx.lineTo(-12 - f, 0); ctx.lineTo(-12, -7); ctx.closePath();
    glow('#fb923c', 18); ctx.fillStyle = '#fb923c'; ctx.fill();
  }
  glow('#22d3ee', 20);
  ctx.beginPath();
  ctx.moveTo(22, 0); ctx.lineTo(-14, 12); ctx.lineTo(-7, 0); ctx.lineTo(-14, -12); ctx.closePath();
  ctx.fillStyle = '#0e7490'; ctx.fill();
  ctx.strokeStyle = '#67e8f9'; ctx.lineWidth = 2; ctx.stroke();
  ctx.beginPath(); ctx.arc(4, 0, 4, 0, TAU);
  ctx.fillStyle = '#ecfeff'; ctx.fill();
  noGlow();
  ctx.restore();
  if (s.shield > 0) {
    ctx.beginPath(); ctx.arc(s.x, s.y, 30 + Math.sin(G.time * 5) * 3, 0, TAU);
    glow('#4ade80', 16); ctx.strokeStyle = 'rgba(74, 222, 128, 0.8)'; ctx.lineWidth = 2.5; ctx.stroke(); noGlow();
  }
}
function drawRock(r) {
  ctx.save();
  ctx.translate(r.x, r.y);
  ctx.rotate(r.rot);
  ctx.beginPath();
  r.verts.forEach((v, i) => { const x = Math.cos(v.a) * v.d, y = Math.sin(v.a) * v.d; if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); });
  ctx.closePath();
  ctx.fillStyle = 'rgba(10, 10, 30, 0.85)';
  ctx.fill();
  glow(r.glow, 14);
  ctx.strokeStyle = r.color; ctx.lineWidth = 2.5; ctx.stroke();
  noGlow();
  ctx.beginPath();
  ctx.arc(0, 0, r.r * 0.28, 0, TAU);
  ctx.strokeStyle = 'rgba(255,255,255,0.25)'; ctx.lineWidth = 1.5; ctx.stroke();
  ctx.restore();
}
function drawHUD() {
  ctx.textAlign = 'center';
  ctx.font = '700 34px "Courier New", monospace';
  glow('#22d3ee', 12);
  ctx.fillStyle = '#e0f2fe';
  ctx.fillText(`SCORE ${String(G.score).padStart(6, '0')}`, W / 2, 44);
  noGlow();
  if (G.combo >= 3) {
    const mult = Math.min(5, 1 + Math.floor(G.combo / 5));
    ctx.font = '700 20px "Courier New", monospace';
    glow('#f472b6', 12);
    ctx.fillStyle = '#f9a8d4';
    ctx.fillText(`COMBO x${mult}  (${G.combo} HITS)`, W / 2, 74);
    noGlow();
  }
  ctx.textAlign = 'left';
  ctx.font = '700 22px "Courier New", monospace';
  ctx.fillStyle = '#67e8f9';
  ctx.fillText('♥'.repeat(Math.max(0, G.lives)) + '♡'.repeat(Math.max(0, 3 - G.lives)), 24, 46);
  ctx.font = '700 16px "Courier New", monospace';
  ctx.fillStyle = '#94a3b8';
  ctx.fillText('LIVES', 24, 72);
  ctx.textAlign = 'right';
  ctx.font = '700 22px "Courier New", monospace';
  ctx.fillStyle = '#fbbf24';
  ctx.fillText(`WAVE ${G.wave}`, W - 24, 46);
  ctx.font = '700 16px "Courier New", monospace';
  ctx.fillStyle = '#94a3b8';
  ctx.fillText(`BEST ${best}`, W - 24, 72);
  if (G.bannerTimer > 0) {
    ctx.textAlign = 'center';
    ctx.globalAlpha = Math.min(1, G.bannerTimer);
    ctx.font = '700 30px "Courier New", monospace';
    glow('#facc15', 16);
    ctx.fillStyle = '#fef08a';
    ctx.fillText(G.banner, W / 2, H / 2 - 120);
    noGlow();
    ctx.globalAlpha = 1;
  }
}
function drawTitle() {
  ctx.textAlign = 'center';
  glow('#22d3ee', 30);
  ctx.font = '900 110px "Courier New", monospace';
  ctx.fillStyle = '#67e8f9';
  ctx.fillText('NEON', W / 2, H / 2 - 60);
  glow('#ff2d78', 30);
  ctx.fillStyle = '#f472b6';
  ctx.fillText('VOID', W / 2, H / 2 + 50);
  noGlow();
  ctx.font = '700 24px "Courier New", monospace';
  ctx.fillStyle = '#e2e8f0';
  ctx.fillText('BLAST THE ASTEROIDS • CHAIN THE COMBO • SURVIVE THE VOID', W / 2, H / 2 + 110);
  if (Math.floor(G.time * 2) % 2 === 0) {
    ctx.font = '700 26px "Courier New", monospace';
    glow('#facc15', 14);
    ctx.fillStyle = '#fde68a';
    ctx.fillText('PRESS ENTER OR CLICK TO LAUNCH', W / 2, H / 2 + 170);
    noGlow();
  }
  ctx.font = '18px "Courier New", monospace';
  ctx.fillStyle = '#94a3b8';
  ctx.fillText('ARROWS / WASD TO FLY  •  SPACE OR CLICK TO FIRE  •  P PAUSE  •  M MUTE', W / 2, H - 40);
}
function drawGameOver() {
  ctx.fillStyle = 'rgba(2, 2, 12, 0.62)';
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  glow('#ff2d78', 30);
  ctx.font = '900 92px "Courier New", monospace';
  ctx.fillStyle = '#fb7185';
  ctx.fillText('GAME OVER', W / 2, H / 2 - 40);
  noGlow();
  ctx.font = '700 34px "Courier New", monospace';
  ctx.fillStyle = '#e0f2fe';
  ctx.fillText(`FINAL SCORE  ${G.score}`, W / 2, H / 2 + 30);
  ctx.font = '700 24px "Courier New", monospace';
  ctx.fillStyle = '#fbbf24';
  ctx.fillText(`YOU REACHED WAVE ${G.wave}  •  ${G.kills} ASTEROIDS SHATTERED`, W / 2, H / 2 + 80);
  if (Math.floor(G.time * 2) % 2 === 0) {
    ctx.font = '700 24px "Courier New", monospace';
    ctx.fillStyle = '#fde68a';
    ctx.fillText('PRESS ENTER TO FLY AGAIN', W / 2, H / 2 + 150);
    noGlow();
  }
}
function drawPaused() {
  ctx.fillStyle = 'rgba(2, 2, 12, 0.6)';
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.font = '900 64px "Courier New", monospace';
  glow('#22d3ee', 20);
  ctx.fillStyle = '#67e8f9';
  ctx.fillText('PAUSED', W / 2, H / 2);
  noGlow();
}
function render() {
  ctx.save();
  if (G.shake > 0) ctx.translate(rand(-G.shake, G.shake), rand(-G.shake, G.shake));
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#050516'); bg.addColorStop(0.55, '#0a0624'); bg.addColorStop(1, '#04040d');
  ctx.fillStyle = bg;
  ctx.fillRect(-20, -20, W + 40, H + 40);
  drawNebula();
  drawStars();
  for (const p of G.powerups) {
    ctx.save();
    ctx.translate(p.x, p.y); ctx.rotate(p.rot);
    glow(POWER_COLOR[p.kind], 16);
    ctx.fillStyle = POWER_COLOR[p.kind];
    ctx.fillRect(-11, -11, 22, 22);
    ctx.fillStyle = '#04040d';
    ctx.font = '900 15px "Courier New", monospace';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(p.kind[0].toUpperCase(), 0, 1);
    ctx.restore();
  }
  for (const r of G.rocks) drawRock(r);
  ctx.strokeStyle = '#fef08a';
  for (const b of G.bullets) {
    glow('#fde047', 12);
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(b.x - b.vx * 0.012, b.y - b.vy * 0.012);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
  }
  noGlow();
  for (const p of G.parts) {
    ctx.globalAlpha = Math.max(0, p.life / p.max);
    ctx.fillStyle = p.color;
    ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
  }
  ctx.globalAlpha = 1;
  if (G.mode !== 'title') drawShip();
  for (const p of G.popups) {
    ctx.globalAlpha = Math.max(0, p.life);
    ctx.font = '700 20px "Courier New", monospace';
    ctx.textAlign = 'center';
    ctx.fillStyle = p.color;
    ctx.fillText(p.text, p.x, p.y);
  }
  ctx.globalAlpha = 1;
  drawHUD();
  if (G.mode === 'title') drawTitle();
  if (G.mode === 'over') drawGameOver();
  if (G.mode === 'pause') drawPaused();
  if (G.flash > 0) {
    ctx.fillStyle = `rgba(255, 45, 120, ${G.flash * 0.5})`;
    ctx.fillRect(-20, -20, W + 40, H + 40);
  }
  ctx.restore();
}

// ---- deterministic screenshot scenes ---------------------------------------
function buildShot(shot) {
  G.stars = makeStars();
  if (shot === 'start') {
    G.mode = 'title';
    G.score = 0; G.lives = 3; G.wave = 1;
    G.rocks = [makeRock(0, 180, 150), makeRock(1, 1080, 130), makeRock(2, 980, 560), makeRock(1, 240, 580), makeRock(0, 640, 90)];
    for (const r of G.rocks) { r.vx = rand(-24, 24); r.vy = rand(8, 26); }
    G.ship.x = W / 2; G.ship.y = H - 150;
    G.time = 1.4;
  } else if (shot === 'play') {
    G.mode = 'play';
    G.score = 12450; G.lives = 3; G.wave = 3; G.combo = 6; G.comboTimer = 2.2;
    G.ship.x = 320; G.ship.y = 480; G.ship.angle = -0.5;
    G.rocks = [
      makeRock(0, 900, 200), makeRock(0, 1080, 420), makeRock(1, 760, 140),
      makeRock(1, 1120, 600), makeRock(2, 640, 300), makeRock(2, 980, 330),
    ];
    for (const r of G.rocks) { r.vx = rand(-40, 40); r.vy = rand(15, 55); }
    G.bullets = [
      { x: 430, y: 440, vx: 540, vy: -260, life: 0.8 },
      { x: 520, y: 400, vx: 540, vy: -260, life: 0.7 },
      { x: 610, y: 360, vx: 540, vy: -260, life: 0.6 },
    ];
    explode(700, 260, '#ff9f1c', 14, 200);
    G.time = 12.5;
    for (let i = 0; i < 40; i++) update(1 / 60);
    G.time = 12.5;
  } else if (shot === 'combo') {
    G.mode = 'play';
    G.score = 48900; G.lives = 2; G.wave = 5; G.combo = 12; G.comboTimer = 2.4;
    G.ship.x = 300; G.ship.y = 520; G.ship.angle = -0.35; G.ship.spread = 8;
    G.rocks = [
      makeRock(0, 860, 260), makeRock(1, 1040, 480), makeRock(1, 700, 160),
      makeRock(2, 900, 420), makeRock(2, 1120, 220),
    ];
    for (const r of G.rocks) { r.vx = rand(-50, 50); r.vy = rand(15, 60); }
    G.powerups = [{ x: 620, y: 240, vy: 55, kind: 'spread', life: 9, rot: 0.4 }];
    G.bullets = [
      { x: 420, y: 480, vx: 560, vy: -200, life: 0.8 },
      { x: 430, y: 500, vx: 580, vy: -120, life: 0.8 },
      { x: 410, y: 460, vx: 540, vy: -280, life: 0.8 },
    ];
    G.time = 28.2;
    for (let i = 0; i < 26; i++) update(1 / 60);
    // Fresh explosions AFTER the sim, so the burst is at full brightness in the shot.
    explode(860, 260, '#ff2d78', 46, 330);
    explode(700, 160, '#ff9f1c', 26, 250);
    explode(980, 380, '#22d3ee', 20, 220);
    // Let the sparks fly outward a touch so the burst reads as a cloud, not one dot.
    updateParticles(0.12); updateParticles(0.12);
    G.time = 28.2;
  } else if (shot === 'end') {
    G.mode = 'over';
    G.score = 52300; G.lives = 0; G.wave = 7; G.kills = 86;
    G.rocks = [makeRock(0, 200, 140), makeRock(1, 1060, 180), makeRock(2, 950, 590), makeRock(1, 300, 600)];
    for (const r of G.rocks) { r.vx = rand(-20, 20); r.vy = rand(8, 22); }
    explode(640, 480, '#22d3ee', 30, 260);
    G.time = 3.1;
    for (let i = 0; i < 30; i++) update(1 / 60);
    G.time = 3.1;
  } else {
    G.mode = 'title';
  }
  render();
}

// ---- boot ------------------------------------------------------------------
if (SHOT) {
  buildShot(SHOT);
} else {
  G.mode = 'title';
  G.rocks = spawnWaveRocks(1).slice(0, 5);
  for (const r of G.rocks) { r.vx = rand(-24, 24); r.vy = rand(8, 26); }
  let last = performance.now();
  const loop = (now) => {
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    update(dt);
    render();
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
