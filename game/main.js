// STARFORGE — an original arcade game.
// You pilot the Forge-Skiff along the bottom of a starfield. Molten embers rain
// from the sky: catch them in your crucible to score. Void shards rain too: let
// one hit you and you lose a life and your combo. Waves escalate; every 5th wave
// brings a Comet Surge. Dash (SPACE / click) for a burst of speed and a blink of
// invulnerability. Keyboard + mouse, static files, no network, all sound is
// synthesised with WebAudio. No libraries.
//
// Screenshot modes (deterministic demo frames for the entry's screenshots):
//   ?shot=start  title screen        ?shot=play  mid-wave action
//   ?shot=end    game-over screen     &seed=N     picks the demo layout

'use strict';

const W = 960, H = 640;
const canvas = document.getElementById('game');
const ctx = canvas.getContext('2d');

// ---------- seeded RNG (mulberry32) ----------
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const params = new URLSearchParams(location.search);
const SHOT = params.get('shot');                 // start | play | end | null
const SEED = Number(params.get('seed') || 7);
const rng = mulberry32(SHOT ? SEED : (Date.now() % 2147483647));

// ---------- audio: tiny WebAudio synth, no assets ----------
let audioCtx = null, muted = false;
function audio() {
  if (!audioCtx) {
    try { audioCtx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { return null; }
  }
  if (audioCtx && audioCtx.state === 'suspended') audioCtx.resume();
  return audioCtx;
}
function tone(freq, dur, type, vol, slideTo) {
  if (muted) return;
  const ac = audio(); if (!ac) return;
  const t = ac.currentTime;
  const o = ac.createOscillator(), g = ac.createGain();
  o.type = type || 'sine';
  o.frequency.setValueAtTime(freq, t);
  if (slideTo) o.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t + dur);
  g.gain.setValueAtTime(vol || 0.12, t);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g); g.connect(ac.destination);
  o.start(t); o.stop(t + dur + 0.02);
}
function sfx(name, combo) {
  if (SHOT) return; // screenshots stay silent
  if (name === 'catch') { const base = 520 + Math.min(combo || 0, 12) * 36; tone(base, 0.09, 'sine', 0.14); tone(base * 1.5, 0.12, 'triangle', 0.08); }
  else if (name === 'hit') { tone(160, 0.28, 'sawtooth', 0.18, 55); tone(70, 0.3, 'square', 0.1, 40); }
  else if (name === 'power') { tone(660, 0.1, 'triangle', 0.14); setTimeout(() => tone(990, 0.14, 'triangle', 0.12), 70); }
  else if (name === 'wave') { [523, 659, 784].forEach((f, i) => setTimeout(() => tone(f, 0.16, 'triangle', 0.12), i * 90)); }
  else if (name === 'dash') { tone(300, 0.12, 'sine', 0.1, 900); }
  else if (name === 'over') { [392, 330, 262, 196].forEach((f, i) => setTimeout(() => tone(f, 0.3, 'triangle', 0.13), i * 170)); }
  else if (name === 'start') { [262, 392, 523, 784].forEach((f, i) => setTimeout(() => tone(f, 0.14, 'triangle', 0.12), i * 80)); }
}

// ---------- state ----------
const STATE = { TITLE: 0, PLAY: 1, OVER: 2 };
let state = STATE.TITLE;
let score = 0, best = 0, lives = 3, wave = 1, combo = 0, bestCombo = 0;
let caughtThisWave = 0, waveQuota = 14, waveTimer = 0, spawnTimer = 0;
let surge = null;               // active comet surge
let shake = 0, flash = 0, slowmo = 0, magnet = 0, shield = 0;
let paused = false, dashCd = 0, dashTime = 0, time = 0;
let embers = [], shards = [], powers = [], parts = [], popups = [], stars = [];
try { best = Number(localStorage.getItem('starforge-best') || 0) || 0; } catch (e) { best = 0; }

const player = { x: W / 2, y: H - 64, w: 92, h: 26, vx: 0, targetX: W / 2, invuln: 0 };
const keys = {};
let mouseX = null;

// starfield: three parallax layers
for (let i = 0; i < 130; i++) {
  stars.push({ x: rng() * W, y: rng() * H, z: 0.3 + rng() * 0.7, r: 0.6 + rng() * 1.6, tw: rng() * Math.PI * 2 });
}

function resetGame() {
  score = 0; lives = 3; wave = 1; combo = 0; bestCombo = 0;
  caughtThisWave = 0; waveQuota = 14; waveTimer = 0; spawnTimer = 0;
  embers = []; shards = []; powers = []; parts = []; popups = [];
  surge = null; slowmo = 0; magnet = 0; shield = 0; shake = 0; flash = 0;
  player.x = W / 2; player.targetX = W / 2; player.invuln = 0; dashCd = 0; dashTime = 0;
  state = STATE.PLAY;
  sfx('start');
}

function nextWave() {
  wave++;
  caughtThisWave = 0;
  waveQuota = 12 + wave * 3;
  waveTimer = 2.2;
  popups.push({ x: W / 2, y: H * 0.42, text: 'WAVE ' + wave, life: 1.6, max: 1.6, size: 44, color: '#ffd166' });
  sfx('wave');
  if (wave % 5 === 0) {
    surge = { x: -120, y: 90 + rng() * 160, vx: 620, r: 46, hitDone: false };
    popups.push({ x: W / 2, y: H * 0.52, text: 'COMET SURGE!', life: 1.8, max: 1.8, size: 26, color: '#ff5d8f' });
  }
}

function spawnFalling() {
  const speedBase = 150 + wave * 22;
  const roll = rng();
  if (roll < 0.62) {
    embers.push({ x: 30 + rng() * (W - 60), y: -20, vy: speedBase * (0.8 + rng() * 0.5), vx: (rng() - 0.5) * 40, r: 11 + rng() * 5, hue: rng(), spin: rng() * Math.PI * 2 });
  } else if (roll < 0.9) {
    shards.push({ x: 30 + rng() * (W - 60), y: -20, vy: speedBase * (0.9 + rng() * 0.6), vx: (rng() - 0.5) * 70, r: 12 + rng() * 7, rot: rng() * Math.PI, vr: (rng() - 0.5) * 4 });
  } else {
    const kinds = ['shield', 'magnet', 'slow'];
    powers.push({ x: 40 + rng() * (W - 80), y: -20, vy: speedBase * 0.7, r: 14, kind: kinds[Math.floor(rng() * kinds.length)], bob: rng() * Math.PI * 2 });
  }
}

function burst(x, y, color, n, speed) {
  for (let i = 0; i < n; i++) {
    const a = rng() * Math.PI * 2, s = (0.3 + rng() * 0.7) * (speed || 220);
    parts.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s - 40, life: 0.5 + rng() * 0.5, max: 1, r: 1.5 + rng() * 3, color });
  }
}

function addScore(n, x, y) {
  score += n;
  popups.push({ x, y, text: '+' + n, life: 0.9, max: 0.9, size: 18, color: '#ffd166' });
}

function loseLife(x, y) {
  if (player.invuln > 0 || dashTime > 0) return;
  if (shield > 0) {
    shield = 0;
    burst(x, y, '#7ee7ff', 26, 260);
    popups.push({ x: player.x, y: player.y - 40, text: 'AEGIS BLOCKED IT!', life: 1.2, max: 1.2, size: 20, color: '#7ee7ff' });
    sfx('power');
    return;
  }
  lives--;
  combo = 0;
  shake = 14; flash = 0.5;
  burst(player.x, player.y, '#ff5d8f', 34, 300);
  sfx('hit');
  player.invuln = 1.6;
  if (lives <= 0) gameOver();
}

function gameOver() {
  state = STATE.OVER;
  if (score > best) {
    best = score;
    try { localStorage.setItem('starforge-best', String(best)); } catch (e) { /* private mode */ }
  }
  burst(player.x, player.y, '#ffb347', 60, 340);
  burst(player.x, player.y, '#ff5d8f', 40, 260);
  sfx('over');
}

// ---------- update ----------
function update(dt) {
  time += dt;
  for (const s of stars) { s.y += s.z * 14 * dt; s.tw += dt * 2; if (s.y > H + 2) { s.y = -2; s.x = rng() * W; } }
  if (shake > 0) shake = Math.max(0, shake - dt * 30);
  if (flash > 0) flash = Math.max(0, flash - dt * 1.6);
  if (dashCd > 0) dashCd -= dt;
  if (dashTime > 0) dashTime -= dt;
  if (player.invuln > 0) player.invuln -= dt;
  if (slowmo > 0) slowmo -= dt;
  if (magnet > 0) magnet -= dt;
  if (shield > 0) shield -= dt;
  for (const p of parts) { p.x += p.vx * dt; p.y += p.vy * dt; p.vy += 300 * dt; p.life -= dt; }
  parts = parts.filter(p => p.life > 0);
  for (const p of popups) { p.y -= 26 * dt; p.life -= dt; }
  popups = popups.filter(p => p.life > 0);
  if (state !== STATE.PLAY) return;

  const ts = slowmo > 0 ? 0.55 : 1;
  const sdt = dt * ts;

  // movement: mouse leads, keys override
  const speed = dashTime > 0 ? 980 : 520;
  let dir = 0;
  if (keys['ArrowLeft'] || keys['a'] || keys['A']) dir -= 1;
  if (keys['ArrowRight'] || keys['d'] || keys['D']) dir += 1;
  if (dir !== 0) {
    player.x += dir * speed * sdt;
    player.targetX = player.x;
    mouseX = null;
  } else if (mouseX !== null) {
    const dx = mouseX - player.x;
    player.x += Math.max(-speed * sdt, Math.min(speed * sdt, dx));
    player.targetX = player.x;
  }
  player.x = Math.max(50, Math.min(W - 50, player.x));

  // spawning
  spawnTimer -= sdt;
  const interval = Math.max(0.16, 0.62 - wave * 0.045);
  if (spawnTimer <= 0) { spawnFalling(); spawnTimer = interval * (0.7 + rng() * 0.6); }
  if (waveTimer > 0) waveTimer -= sdt;

  // comet surge
  if (surge) {
    surge.x += surge.vx * sdt;
    surge.y += Math.sin(time * 3) * 30 * sdt;
    if (!surge.hitDone && Math.abs(surge.x - player.x) < surge.r + 40 && Math.abs(surge.y - player.y) < surge.r + 20) {
      surge.hitDone = true;
      loseLife(surge.x, surge.y);
    }
    if (surge.x > W + 160) surge = null;
  }

  // embers
  for (const e of embers) {
    e.y += e.vy * sdt; e.x += e.vx * sdt; e.spin += sdt * 3;
    if (magnet > 0) { const dx = player.x - e.x; e.x += Math.max(-260 * sdt, Math.min(260 * sdt, dx * 3 * sdt)); }
    if (e.y > player.y - 34 && e.y < player.y + 16 && Math.abs(e.x - player.x) < 52) {
      e.dead = true;
      combo++; bestCombo = Math.max(bestCombo, combo);
      const mult = 1 + Math.floor(combo / 5);
      const pts = 10 * mult;
      addScore(pts, e.x, e.y - 14);
      burst(e.x, e.y, '#ffb347', 10, 160);
      sfx('catch', combo);
      caughtThisWave++;
      if (caughtThisWave >= waveQuota && waveTimer <= 0) nextWave();
    } else if (e.y > H + 24) {
      e.dead = true;
      if (combo >= 5) popups.push({ x: player.x, y: player.y - 46, text: 'COMBO LOST', life: 0.9, max: 0.9, size: 16, color: '#8b93b8' });
      combo = 0;
    }
  }
  embers = embers.filter(e => !e.dead);

  // shards
  for (const s of shards) {
    s.y += s.vy * sdt; s.x += s.vx * sdt; s.rot += s.vr * sdt;
    if (s.y > player.y - 30 && s.y < player.y + 18 && Math.abs(s.x - player.x) < 48) {
      s.dead = true;
      loseLife(s.x, s.y);
    } else if (s.y > H + 30) s.dead = true;
  }
  shards = shards.filter(s => !s.dead);

  // power-ups
  for (const p of powers) {
    p.y += p.vy * sdt; p.bob += sdt * 4;
    if (p.y > player.y - 34 && p.y < player.y + 18 && Math.abs(p.x - player.x) < 54) {
      p.dead = true;
      if (p.kind === 'shield') { shield = 8; popups.push({ x: player.x, y: player.y - 46, text: 'AEGIS SHIELD!', life: 1.2, max: 1.2, size: 20, color: '#7ee7ff' }); }
      if (p.kind === 'magnet') { magnet = 7; popups.push({ x: player.x, y: player.y - 46, text: 'EMBER MAGNET!', life: 1.2, max: 1.2, size: 20, color: '#b8ff7e' }); }
      if (p.kind === 'slow') { slowmo = 6; popups.push({ x: player.x, y: player.y - 46, text: 'CHRONO SLOW!', life: 1.2, max: 1.2, size: 20, color: '#e0aaff' }); }
      burst(p.x, p.y, '#ffffff', 14, 180);
      sfx('power');
    } else if (p.y > H + 30) p.dead = true;
  }
  powers = powers.filter(p => !p.dead);
}

// ---------- drawing ----------
function rr(x, y, w, h, r) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function drawBackground() {
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#070818');
  g.addColorStop(0.6, '#0d1030');
  g.addColorStop(1, '#1a0f2e');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  // nebula blobs
  ctx.save();
  ctx.globalAlpha = 0.16;
  const blobs = [[180, 140, 190, '#ff7a2f'], [760, 220, 220, '#3d5bff'], [480, 520, 240, '#8b2fff']];
  for (const [x, y, r, c] of blobs) {
    const rg = ctx.createRadialGradient(x, y, 0, x, y, r);
    rg.addColorStop(0, c); rg.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = rg;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  ctx.restore();
  // stars
  for (const s of stars) {
    ctx.globalAlpha = 0.35 + 0.65 * Math.abs(Math.sin(s.tw));
    ctx.fillStyle = s.z > 0.8 ? '#ffffff' : '#aab4ff';
    ctx.beginPath(); ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawHUD() {
  // score, top centre
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffd166';
  ctx.font = '700 15px "Segoe UI", Arial, sans-serif';
  ctx.fillText('SCORE', W / 2, 26);
  ctx.font = '800 34px "Segoe UI", Arial, sans-serif';
  ctx.shadowColor = '#ffb347'; ctx.shadowBlur = 14;
  ctx.fillText(String(score).padStart(6, '0'), W / 2, 60);
  ctx.shadowBlur = 0;
  if (combo >= 2) {
    const mult = 1 + Math.floor(combo / 5);
    ctx.font = '700 16px "Segoe UI", Arial, sans-serif';
    ctx.fillStyle = mult >= 3 ? '#ff5d8f' : '#ffb347';
    ctx.fillText('COMBO x' + combo + '  ·  ' + mult + 'x POINTS', W / 2, 84);
  }
  // lives, top-left corner
  ctx.textAlign = 'left';
  ctx.font = '700 14px "Segoe UI", Arial, sans-serif';
  ctx.fillStyle = '#8b93b8';
  ctx.fillText('LIVES', 20, 26);
  for (let i = 0; i < 3; i++) {
    const cx = 32 + i * 30, cy = 46;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.fillStyle = i < lives ? '#ff5d8f' : 'rgba(255,93,143,0.18)';
    ctx.shadowColor = '#ff5d8f'; ctx.shadowBlur = i < lives ? 10 : 0;
    ctx.beginPath();
    ctx.moveTo(0, 7);
    ctx.bezierCurveTo(-11, -4, -6, -12, 0, -5);
    ctx.bezierCurveTo(6, -12, 11, -4, 0, 7);
    ctx.fill();
    ctx.restore();
  }
  // wave, top-right corner
  ctx.textAlign = 'right';
  ctx.fillStyle = '#8b93b8';
  ctx.font = '700 14px "Segoe UI", Arial, sans-serif';
  ctx.fillText('WAVE', W - 20, 26);
  ctx.fillStyle = '#7ee7ff';
  ctx.font = '800 30px "Segoe UI", Arial, sans-serif';
  ctx.shadowColor = '#7ee7ff'; ctx.shadowBlur = 10;
  ctx.fillText(String(wave), W - 20, 58);
  ctx.shadowBlur = 0;
  // active power timers, under the wave
  let py = 78;
  ctx.font = '700 13px "Segoe UI", Arial, sans-serif';
  if (shield > 0) { ctx.fillStyle = '#7ee7ff'; ctx.fillText('AEGIS ' + Math.ceil(shield) + 's', W - 20, py); py += 18; }
  if (magnet > 0) { ctx.fillStyle = '#b8ff7e'; ctx.fillText('MAGNET ' + Math.ceil(magnet) + 's', W - 20, py); py += 18; }
  if (slowmo > 0) { ctx.fillStyle = '#e0aaff'; ctx.fillText('CHRONO ' + Math.ceil(slowmo) + 's', W - 20, py); py += 18; }
  if (dashCd > 0) {
    ctx.textAlign = 'left';
    ctx.fillStyle = 'rgba(139,147,184,0.8)';
    ctx.fillText('DASH …', 20, 84);
  }
  // wave progress bar
  const bw = 220, bx = W / 2 - bw / 2, by = H - 18;
  ctx.fillStyle = 'rgba(255,255,255,0.12)';
  rr(bx, by, bw, 7, 3); ctx.fill();
  ctx.fillStyle = '#ffb347';
  rr(bx, by, bw * Math.min(1, caughtThisWave / waveQuota), 7, 3); ctx.fill();
  ctx.textAlign = 'center';
  ctx.fillStyle = '#8b93b8';
  ctx.font = '700 11px "Segoe UI", Arial, sans-serif';
  ctx.fillText('WAVE PROGRESS  ' + caughtThisWave + ' / ' + waveQuota + ' EMBERS', W / 2, by - 6);
}

function drawPlayer() {
  const blink = player.invuln > 0 && Math.floor(time * 14) % 2 === 0;
  ctx.save();
  ctx.translate(player.x, player.y);
  if (blink) ctx.globalAlpha = 0.35;
  if (dashTime > 0) { ctx.shadowColor = '#7ee7ff'; ctx.shadowBlur = 26; }
  // hull
  const hg = ctx.createLinearGradient(0, -14, 0, 12);
  hg.addColorStop(0, '#ffe9b0'); hg.addColorStop(0.5, '#ffb347'); hg.addColorStop(1, '#c85a1e');
  ctx.fillStyle = hg;
  ctx.beginPath();
  ctx.moveTo(0, -16); ctx.lineTo(26, 8); ctx.lineTo(40, 12); ctx.lineTo(18, 12);
  ctx.lineTo(10, 6); ctx.lineTo(-10, 6); ctx.lineTo(-18, 12); ctx.lineTo(-40, 12); ctx.lineTo(-26, 8);
  ctx.closePath(); ctx.fill();
  // crucible glow
  ctx.fillStyle = '#fff3c4';
  ctx.beginPath(); ctx.ellipse(0, -4, 16, 6, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#ff8c2f';
  ctx.beginPath(); ctx.ellipse(0, -4, 10, 3.5, 0, 0, Math.PI * 2); ctx.fill();
  // engine flame
  const fl = 10 + Math.sin(time * 30) * 4 + (dashTime > 0 ? 14 : 0);
  const fg = ctx.createLinearGradient(0, 12, 0, 12 + fl + 10);
  fg.addColorStop(0, '#fff3c4'); fg.addColorStop(0.5, '#ff8c2f'); fg.addColorStop(1, 'rgba(255,60,60,0)');
  ctx.fillStyle = fg;
  ctx.beginPath();
  ctx.moveTo(-7, 12); ctx.lineTo(0, 12 + fl + 10); ctx.lineTo(7, 12); ctx.closePath(); ctx.fill();
  ctx.restore();
  if (shield > 0) {
    ctx.save();
    ctx.strokeStyle = 'rgba(126,231,255,0.8)';
    ctx.lineWidth = 2.5;
    ctx.shadowColor = '#7ee7ff'; ctx.shadowBlur = 16;
    ctx.beginPath(); ctx.arc(player.x, player.y, 52, 0, Math.PI * 2); ctx.stroke();
    ctx.restore();
  }
}

function drawEmber(e) {
  ctx.save();
  ctx.translate(e.x, e.y);
  ctx.rotate(e.spin * 0.4);
  ctx.shadowColor = '#ff8c2f'; ctx.shadowBlur = 16;
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, e.r);
  g.addColorStop(0, '#fff3c4'); g.addColorStop(0.45, '#ffb347'); g.addColorStop(1, '#ff5a1f');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(0, -e.r);
  ctx.quadraticCurveTo(e.r * 0.9, -e.r * 0.2, e.r * 0.55, e.r * 0.7);
  ctx.quadraticCurveTo(0, e.r * 1.15, -e.r * 0.55, e.r * 0.7);
  ctx.quadraticCurveTo(-e.r * 0.9, -e.r * 0.2, 0, -e.r);
  ctx.fill();
  ctx.restore();
}

function drawShard(s) {
  ctx.save();
  ctx.translate(s.x, s.y);
  ctx.rotate(s.rot);
  ctx.shadowColor = '#b04dff'; ctx.shadowBlur = 14;
  const g = ctx.createLinearGradient(-s.r, -s.r, s.r, s.r);
  g.addColorStop(0, '#3a0a5e'); g.addColorStop(0.55, '#7b1fa2'); g.addColorStop(1, '#d07bff');
  ctx.fillStyle = g;
  ctx.beginPath();
  ctx.moveTo(0, -s.r); ctx.lineTo(s.r * 0.75, 0); ctx.lineTo(0, s.r); ctx.lineTo(-s.r * 0.75, 0);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.65)'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(0, -s.r * 0.6); ctx.lineTo(0, s.r * 0.6); ctx.stroke();
  ctx.restore();
}

function drawPower(p) {
  const bobY = Math.sin(p.bob) * 3;
  ctx.save();
  ctx.translate(p.x, p.y + bobY);
  const colors = { shield: '#7ee7ff', magnet: '#b8ff7e', slow: '#e0aaff' };
  const c = colors[p.kind];
  ctx.shadowColor = c; ctx.shadowBlur = 14;
  ctx.fillStyle = 'rgba(7,8,24,0.9)';
  ctx.strokeStyle = c; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(0, 0, p.r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.fillStyle = c;
  ctx.font = '800 15px "Segoe UI", Arial, sans-serif';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(p.kind === 'shield' ? 'A' : p.kind === 'magnet' ? 'M' : 'C', 0, 1);
  ctx.textBaseline = 'alphabetic';
  ctx.restore();
}

function drawSurge() {
  if (!surge) return;
  ctx.save();
  ctx.translate(surge.x, surge.y);
  ctx.shadowColor = '#ff5d8f'; ctx.shadowBlur = 30;
  const g = ctx.createRadialGradient(0, 0, 0, 0, 0, surge.r);
  g.addColorStop(0, '#ffffff'); g.addColorStop(0.3, '#ffb3c8'); g.addColorStop(0.7, '#ff5d8f'); g.addColorStop(1, 'rgba(255,93,143,0)');
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(0, 0, surge.r, 0, Math.PI * 2); ctx.fill();
  // tail
  ctx.globalAlpha = 0.5;
  const tg = ctx.createLinearGradient(-surge.r * 4, 0, 0, 0);
  tg.addColorStop(0, 'rgba(255,93,143,0)'); tg.addColorStop(1, '#ff5d8f');
  ctx.fillStyle = tg;
  ctx.beginPath();
  ctx.moveTo(0, -14); ctx.lineTo(-surge.r * 4, 0); ctx.lineTo(0, 14); ctx.closePath(); ctx.fill();
  ctx.restore();
}

function drawParts() {
  for (const p of parts) {
    ctx.globalAlpha = Math.max(0, p.life / p.max);
    ctx.fillStyle = p.color;
    ctx.beginPath(); ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;
}

function drawPopups() {
  ctx.textAlign = 'center';
  for (const p of popups) {
    ctx.globalAlpha = Math.max(0, Math.min(1, p.life / (p.max * 0.5)));
    ctx.font = '800 ' + p.size + 'px "Segoe UI", Arial, sans-serif';
    ctx.fillStyle = p.color;
    ctx.shadowColor = p.color; ctx.shadowBlur = 12;
    ctx.fillText(p.text, p.x, p.y);
  }
  ctx.shadowBlur = 0;
  ctx.globalAlpha = 1;
}

function drawTitle() {
  ctx.textAlign = 'center';
  ctx.save();
  ctx.shadowColor = '#ffb347'; ctx.shadowBlur = 30;
  ctx.fillStyle = '#ffd166';
  ctx.font = '800 84px "Segoe UI", Arial, sans-serif';
  ctx.fillText('STARFORGE', W / 2, 218);
  ctx.restore();
  ctx.fillStyle = '#7ee7ff';
  ctx.font = '700 22px "Segoe UI", Arial, sans-serif';
  ctx.fillText('CATCH THE EMBERS · DODGE THE VOID', W / 2, 256);
  ctx.fillStyle = '#c9cfec';
  ctx.font = '400 17px "Segoe UI", Arial, sans-serif';
  ctx.fillText('Molten embers are worth points. Void shards cost a life.', W / 2, 300);
  ctx.fillText('Chain catches into combos — every 5 catches multiplies your score.', W / 2, 326);
  ctx.fillText('Grab Aegis, Magnet and Chrono power-ups. Survive the Comet Surge.', W / 2, 352);
  // pulsing start prompt
  const pulse = 0.65 + 0.35 * Math.sin(time * 4);
  ctx.globalAlpha = pulse;
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 24px "Segoe UI", Arial, sans-serif';
  ctx.fillText('CLICK OR PRESS ENTER TO IGNITE', W / 2, 420);
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#8b93b8';
  ctx.font = '400 15px "Segoe UI", Arial, sans-serif';
  ctx.fillText('Move with mouse or ← → / A D · Dash with SPACE or click · P pause · M mute', W / 2, 462);
  if (best > 0) {
    ctx.fillStyle = '#ffd166';
    ctx.font = '700 16px "Segoe UI", Arial, sans-serif';
    ctx.fillText('BEST SCORE  ' + best, W / 2, 496);
  }
  ctx.fillStyle = 'rgba(139,147,184,0.7)';
  ctx.font = '400 13px "Segoe UI", Arial, sans-serif';
  ctx.fillText('an original arcade game · no two waves are ever the same', W / 2, 600);
}

function drawGameOver() {
  ctx.fillStyle = 'rgba(5,6,15,0.72)';
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.save();
  ctx.shadowColor = '#ff5d8f'; ctx.shadowBlur = 26;
  ctx.fillStyle = '#ff5d8f';
  ctx.font = '800 64px "Segoe UI", Arial, sans-serif';
  ctx.fillText('FORGE COOLED', W / 2, 200);
  ctx.restore();
  ctx.fillStyle = '#c9cfec';
  ctx.font = '400 19px "Segoe UI", Arial, sans-serif';
  ctx.fillText('The skiff ran out of lives on wave ' + wave + '.', W / 2, 244);
  ctx.fillStyle = '#ffd166';
  ctx.font = '700 17px "Segoe UI", Arial, sans-serif';
  ctx.fillText('FINAL SCORE', W / 2, 300);
  ctx.save();
  ctx.shadowColor = '#ffb347'; ctx.shadowBlur = 18;
  ctx.font = '800 56px "Segoe UI", Arial, sans-serif';
  ctx.fillText(String(score), W / 2, 356);
  ctx.restore();
  ctx.fillStyle = '#c9cfec';
  ctx.font = '400 17px "Segoe UI", Arial, sans-serif';
  ctx.fillText('Best combo x' + bestCombo + '  ·  Best score ' + best, W / 2, 392);
  const pulse = 0.65 + 0.35 * Math.sin(time * 4);
  ctx.globalAlpha = pulse;
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 22px "Segoe UI", Arial, sans-serif';
  ctx.fillText('PRESS R OR CLICK TO FORGE AGAIN', W / 2, 452);
  ctx.globalAlpha = 1;
}

function drawPaused() {
  ctx.fillStyle = 'rgba(5,6,15,0.6)';
  ctx.fillRect(0, 0, W, H);
  ctx.textAlign = 'center';
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 44px "Segoe UI", Arial, sans-serif';
  ctx.fillText('PAUSED', W / 2, H / 2);
  ctx.fillStyle = '#8b93b8';
  ctx.font = '400 16px "Segoe UI", Arial, sans-serif';
  ctx.fillText('press P to resume', W / 2, H / 2 + 36);
}

function render() {
  ctx.save();
  if (shake > 0) ctx.translate((rng() - 0.5) * shake, (rng() - 0.5) * shake);
  drawBackground();
  if (state === STATE.TITLE) {
    // a few demo embers drift behind the title
    drawTitle();
  } else {
    drawSurge();
    for (const e of embers) drawEmber(e);
    for (const s of shards) drawShard(s);
    for (const p of powers) drawPower(p);
    drawParts();
    drawPlayer();
    drawHUD();
    drawPopups();
    if (state === STATE.OVER) drawGameOver();
    if (paused && state === STATE.PLAY) drawPaused();
  }
  ctx.restore();
  if (flash > 0) {
    ctx.fillStyle = 'rgba(255,60,80,' + (flash * 0.35) + ')';
    ctx.fillRect(0, 0, W, H);
  }
}

// ---------- input ----------
function dash() {
  if (state !== STATE.PLAY || paused) return;
  if (dashCd <= 0) { dashTime = 0.18; dashCd = 1.4; sfx('dash'); }
}
function startOrRestart() {
  if (state === STATE.TITLE) resetGame();
  else if (state === STATE.OVER) resetGame();
}
window.addEventListener('keydown', (e) => {
  keys[e.key] = true;
  if (['ArrowLeft', 'ArrowRight', ' '].includes(e.key)) e.preventDefault();
  if (e.key === 'Enter') startOrRestart();
  if (e.key === ' ' || e.key === 'Spacebar') dash();
  if (e.key === 'r' || e.key === 'R') { if (state === STATE.OVER) resetGame(); }
  if (e.key === 'p' || e.key === 'P') { if (state === STATE.PLAY) paused = !paused; }
  if (e.key === 'm' || e.key === 'M') muted = !muted;
});
window.addEventListener('keyup', (e) => { keys[e.key] = false; });
canvas.addEventListener('mousemove', (e) => {
  const r = canvas.getBoundingClientRect();
  mouseX = (e.clientX - r.left) * (W / r.width);
});
canvas.addEventListener('mousedown', (e) => {
  if (state === STATE.TITLE || state === STATE.OVER) { startOrRestart(); return; }
  dash();
});

// ---------- deterministic screenshot states ----------
function setupShot() {
  if (SHOT === 'start') {
    state = STATE.TITLE;
    for (let i = 0; i < 8; i++) {
      embers.push({ x: 90 + rng() * (W - 180), y: 120 + rng() * 300, vy: 0, vx: 0, r: 12 + rng() * 5, hue: 0, spin: rng() * 6 });
    }
  } else if (SHOT === 'play') {
    state = STATE.PLAY;
    score = 1240; lives = 2; wave = 3; combo = 7; caughtThisWave = 9; waveQuota = 21;
    player.x = 470; player.targetX = 470;
    const spots = [[200, 180], [330, 120], [430, 230], [560, 150], [700, 210], [820, 130], [150, 320], [640, 300]];
    for (const [x, y] of spots) embers.push({ x, y, vy: 180, vx: 0, r: 12 + rng() * 5, hue: 0, spin: rng() * 6 });
    const sh = [[280, 260], [520, 330], [760, 280], [390, 90]];
    for (const [x, y] of sh) shards.push({ x, y, vy: 200, vx: 0, r: 14 + rng() * 5, rot: rng() * 3, vr: 0 });
    powers.push({ x: 610, y: 380, vy: 120, r: 14, kind: 'shield', bob: 0 });
    burst(430, 230, '#ffb347', 8, 140);
    popups.push({ x: 430, y: 200, text: '+20', life: 0.9, max: 0.9, size: 18, color: '#ffd166' });
  } else if (SHOT === 'surge') {
    state = STATE.PLAY;
    score = 2310; lives = 1; wave = 5; combo = 11; caughtThisWave = 4; waveQuota = 27;
    player.x = 620; player.targetX = 620;
    const spots = [[160, 140], [300, 90], [480, 200], [700, 120], [850, 180], [250, 300], [560, 340], [800, 320]];
    for (const [x, y] of spots) embers.push({ x, y, vy: 210, vx: 0, r: 12 + rng() * 5, hue: 0, spin: rng() * 6 });
    const sh = [[220, 220], [420, 280], [680, 260], [880, 240], [540, 90]];
    for (const [x, y] of sh) shards.push({ x, y, vy: 230, vx: 0, r: 14 + rng() * 5, rot: rng() * 3, vr: 0 });
    powers.push({ x: 380, y: 420, vy: 120, r: 14, kind: 'magnet', bob: 0 });
    surge = { x: 300, y: 150, vx: 620, r: 46, hitDone: true };
    popups.push({ x: W / 2, y: H * 0.42, text: 'WAVE 5', life: 1.6, max: 1.6, size: 44, color: '#ffd166' });
    popups.push({ x: W / 2, y: H * 0.52, text: 'COMET SURGE!', life: 1.8, max: 1.8, size: 26, color: '#ff5d8f' });
  } else if (SHOT === 'end') {
    state = STATE.OVER;
    score = 2840; lives = 0; wave = 6; bestCombo = 14; best = 2840;
    player.x = 470;
    burst(470, 576, '#ffb347', 20, 200);
  }
  // settle one deterministic frame
  for (let i = 0; i < 3; i++) update(1 / 60);
  time = 1.2;
  render();
}

// ---------- main loop ----------
let last = performance.now();
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  if (!SHOT && !paused) update(dt);
  else if (!SHOT && paused) { for (const s of stars) { s.tw += dt * 2; } }
  render();
  requestAnimationFrame(frame);
}

if (SHOT) {
  setupShot();
} else {
  requestAnimationFrame(frame);
}
