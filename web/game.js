// Ring Escape: a ball bounces inside rings that each have an opening.
// While trapped, the song plays with heavy reverb and every wall hit plays a tone.
// Escaping a ring makes the song sound normal for a moment, then the next ring traps it again.
// After the last ring (at the chosen length) the rest of the song plays with the chosen effect.
// app.js drives this through window.GAME_MODE.
(() => {
  const TAU = Math.PI * 2;
  const $ = (id) => document.getElementById(id);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const angDiff = (a, b) => {
    let d = (a - b) % TAU;
    if (d > Math.PI) d -= TAU;
    if (d < -Math.PI) d += TAU;
    return d;
  };

  // Each mood sets the colours, the tone sound and scale, how fast things move,
  // and how the song sounds while trapped.
  const MOODS = {
    dreamy: {
      bg: ['#1e1240', '#06030d'], hues: [260, 330], ball: '#ffffff',
      scale: [0, 2, 4, 7, 9], base: 523.25, wave: 'sine',
      speed: 1, gravity: 1.0, vmin: 0.9, vmax: 2.2,
      trapped: { reverb: 0.75, lowpass: 2400 },
    },
    dark: {
      bg: ['#220606', '#000000'], hues: [350, 375], ball: '#ffd6d6',
      scale: [0, 3, 5, 7, 10], base: 220, wave: 'triangle',
      speed: 0.85, gravity: 1.2, vmin: 0.8, vmax: 2.0,
      trapped: { reverb: 0.85, lowpass: 900 },
    },
    neon: {
      bg: ['#041427', '#000000'], hues: [175, 310], ball: '#ffffff',
      scale: [0, 2, 4, 7, 9, 11], base: 440, wave: 'square',
      speed: 1.3, gravity: 1.0, vmin: 1.2, vmax: 2.6,
      trapped: { reverb: 0.55, lowpass: 3200 },
    },
    chill: {
      bg: ['#062520', '#020a09'], hues: [140, 200], ball: '#eafff6',
      scale: [0, 2, 5, 7, 9], base: 392, wave: 'triangle',
      speed: 0.75, gravity: 0.8, vmin: 0.7, vmax: 1.7,
      trapped: { reverb: 0.65, lowpass: 1600 },
    },
    hype: {
      bg: ['#2a0c00', '#000000'], hues: [0, 50], ball: '#fff4cc',
      scale: [0, 3, 5, 6, 7, 10], base: 330, wave: 'sawtooth',
      speed: 1.5, gravity: 1.4, vmin: 1.3, vmax: 2.9,
      trapped: { reverb: 0.45, lowpass: 3800 },
    },
  };

  const CLEAN_SECONDS = 1.3; // how long the song sounds normal after each escape

  // Positions are in "ring units": the outer ring has radius 1.
  const G = {
    rings: [], k: 0, phase: 'idle', running: false, t: 0,
    ball: { x: 0, y: 0, vx: 0, vy: 0 }, br: 0.03, th: 0.02,
    trail: [], parts: [], waves: [], lastWave: 0, noteIdx: 0, lastHit: -1, cleanUntil: 0, slotStart: 0,
    shake: 0, flash: 0, bounds: { l: -1.2, r: 1.2, t: -1.2, b: 1.2 },
    duration: 60, mood: MOODS.dreamy,
  };

  function mood() { return MOODS[$('mood').value] || MOODS.dreamy; }
  function duration() { return +$('gameLength').value || 60; }

  function build() {
    const m = mood();
    const N = clamp(Math.round(duration() / 4.5), 4, 14);
    const r0 = 0.2, sp = (1 - r0) / (N - 1);
    G.mood = m;
    G.duration = duration();
    G.th = Math.min(0.025, sp * 0.3);
    G.br = Math.min(0.035, sp * 0.33);
    G.rings = Array.from({ length: N }, (_, i) => {
      const r = r0 + i * sp;
      return {
        r, rot: Math.random() * TAU,
        spin: (0.5 + Math.random() * 0.6) * (i % 2 ? 1 : -1) * m.speed,
        gapHalf: Math.asin(Math.min(1, G.br / r)) + 0.25,
        alive: true, flash: 0, deadline: 0, passing: false,
      };
    });
    const a = Math.random() * TAU;
    G.ball = { x: 0, y: 0, vx: Math.cos(a) * m.vmin, vy: Math.sin(a) * m.vmin };
    G.k = 0; G.t = 0; G.phase = 'idle'; G.running = false;
    G.trail = []; G.parts = []; G.waves = []; G.lastWave = 0; G.noteIdx = 0; G.lastHit = -1;
    G.shake = 0; G.flash = 0; G.slotStart = 0;
    G.rings[0].deadline = G.duration / N;
  }

  // ---------- sound ----------
  function audio() { return window.Clipwave ? Clipwave.audio() : null; }

  function setPhase(p) {
    G.phase = p;
    const a = audio();
    if (a) {
      const now = a.ctx.currentTime;
      const trapped = p === 'trapped';
      a.nodes.toneWet.gain.setTargetAtTime(trapped ? 0.8 : 0.15, now, 0.1);
      a.nodes.toneDry.gain.setTargetAtTime(trapped ? 0.45 : 1, now, 0.1);
    }
    if (window.Clipwave) Clipwave.applySound(0.15);
  }

  function tone(freq, when = 0, vol = 1, len = 0.5) {
    const a = audio();
    if (!a) return;
    const { ctx, nodes } = a;
    const t = ctx.currentTime + when;
    const m = G.mood;
    const o = ctx.createOscillator();
    o.type = m.wave;
    o.frequency.value = freq;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 3500;
    const env = ctx.createGain();
    const peak = (m.wave === 'sine' ? 0.22 : m.wave === 'triangle' ? 0.2 : 0.07) * vol;
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(peak, t + 0.008);
    env.gain.exponentialRampToValueAtTime(0.0001, t + len);
    o.connect(lp).connect(env).connect(nodes.toneBus);
    o.start(t);
    o.stop(t + len + 0.05);
  }

  function noteFreq(i) {
    const s = G.mood.scale, L = s.length;
    const semis = s[((i % L) + L) % L] + 12 * (Math.floor(i / L) % 2);
    return G.mood.base * Math.pow(2, semis / 12);
  }

  function hitTone() { tone(noteFreq(G.noteIdx++)); }

  function chime(final) {
    const notes = final ? [0, 2, 4, 5, 7, 10] : [0, 2, 5];
    notes.forEach((n, j) => tone(noteFreq(n) * (final ? 1 : 2), j * (final ? 0.07 : 0.05), 0.8, final ? 0.9 : 0.4));
  }

  // ---------- physics ----------
  function update(dt, f) {
    G.t += dt;
    if (G.phase === 'free') {
      // Afterglow: rings ripple out from the middle with the music.
      if (G.t - G.lastWave > (f.bass > 0.55 ? 0.3 : 0.8)) {
        G.lastWave = G.t;
        G.waves.push({ r: 0.05, life: 1, hue: G.mood.hues[0] + Math.random() * (G.mood.hues[1] - G.mood.hues[0]) });
      }
      for (let i = G.waves.length - 1; i >= 0; i--) {
        const w = G.waves[i];
        w.r += (0.5 + f.level) * dt;
        w.life -= 0.45 * dt;
        if (w.life <= 0) G.waves.splice(i, 1);
      }
    }
    for (const r of G.rings) if (r.alive) r.rot += r.spin * dt;
    if (G.phase === 'clean' && G.t >= G.cleanUntil) setPhase('trapped');

    const ring = G.rings[G.k];
    if (ring && G.phase !== 'free') {
      // The opening widens as this ring's time runs out, so the escape lands near on schedule.
      const p = clamp((G.t - G.slotStart) / Math.max(0.5, ring.deadline - G.slotStart), 0, 1);
      const bAng = Math.asin(Math.min(1, G.br / ring.r));
      // For the first third of its turn the opening is just narrower than the ball, so rings
      // don't all break at once at the start.
      ring.gapHalf = p < 0.35 ? bAng + 0.03 : bAng + 0.1 + 0.65 * p * p;
      if (G.t >= ring.deadline) {
        // Running late: turn the opening toward the ball.
        const target = Math.atan2(G.ball.y, G.ball.x);
        ring.rot += clamp(angDiff(target, ring.rot), -5 * dt, 5 * dt);
        ring.gapHalf = Math.min(1.3, ring.gapHalf + (G.t - ring.deadline) * 0.8);
      }
    }

    const steps = 4;
    for (let s = 0; s < steps; s++) step(dt / steps);

    G.trail.push({ x: G.ball.x, y: G.ball.y });
    if (G.trail.length > (G.phase === 'free' ? 40 : 14)) G.trail.shift();
    for (let i = G.parts.length - 1; i >= 0; i--) {
      const q = G.parts[i];
      q.x += q.vx * dt;
      q.y += q.vy * dt;
      q.vy += 0.6 * dt;
      q.life -= dt * q.decay;
      if (q.life <= 0) G.parts.splice(i, 1);
    }
    G.shake *= Math.pow(0.02, dt);
    G.flash *= Math.pow(0.05, dt);
    for (const r of G.rings) r.flash *= Math.pow(0.01, dt);
  }

  function keepSpeed(b) {
    const sp = Math.hypot(b.vx, b.vy) || 1e-6;
    const target = clamp(sp, G.mood.vmin, G.mood.vmax);
    b.vx *= target / sp;
    b.vy *= target / sp;
  }

  function step(h) {
    const b = G.ball;
    b.vy += G.mood.gravity * h;
    b.x += b.vx * h;
    b.y += b.vy * h;

    if (G.phase === 'free') {
      const B = G.bounds;
      let bounced = false;
      if (b.x - G.br < B.l) { b.x = B.l + G.br; b.vx = Math.abs(b.vx); bounced = true; }
      if (b.x + G.br > B.r) { b.x = B.r - G.br; b.vx = -Math.abs(b.vx); bounced = true; }
      if (b.y - G.br < B.t) { b.y = B.t + G.br; b.vy = Math.abs(b.vy); bounced = true; }
      if (b.y + G.br > B.b) { b.y = B.b - G.br; b.vy = -Math.abs(b.vy); bounced = true; }
      if (bounced) { keepSpeed(b); if (G.t - G.lastHit > 0.08) { G.lastHit = G.t; hitTone(); } }
      return;
    }

    const ring = G.rings[G.k];
    if (!ring) return;
    const d = Math.hypot(b.x, b.y) || 1e-6;
    const rin = ring.r - G.th / 2, rout = ring.r + G.th / 2;

    if (ring.passing) {
      if (d - G.br > rout) escape();
      else if (d + G.br < rin) ring.passing = false;
      return;
    }
    if (d + G.br < rin) return;

    const rel = angDiff(Math.atan2(b.y, b.x), ring.rot);
    const bAng = Math.asin(Math.min(1, G.br / ring.r));
    if (Math.abs(rel) < ring.gapHalf - bAng) { ring.passing = true; return; }

    const nx = b.x / d, ny = b.y / d;
    const vn = b.vx * nx + b.vy * ny;
    if (vn > 0) {
      b.vx -= 2 * vn * nx;
      b.vy -= 2 * vn * ny;
      const tw = (Math.random() - 0.5) * 0.3, c = Math.cos(tw), s = Math.sin(tw);
      const vx = b.vx * c - b.vy * s, vy = b.vx * s + b.vy * c;
      b.vx = vx;
      b.vy = vy;
      keepSpeed(b);
      if (G.t - G.lastHit > 0.05) {
        G.lastHit = G.t;
        ring.flash = 1;
        hitTone();
      }
    }
    b.x = nx * (rin - G.br);
    b.y = ny * (rin - G.br);
  }

  function burst(x, y, count, hueA, hueB, spread, speed) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * TAU;
      const r = spread * Math.random();
      const v = speed * (0.3 + Math.random());
      G.parts.push({
        x: x + Math.cos(a) * r, y: y + Math.sin(a) * r,
        vx: Math.cos(a) * v, vy: Math.sin(a) * v,
        hue: hueA + Math.random() * (hueB - hueA),
        life: 1, decay: 0.7 + Math.random() * 0.8,
      });
    }
  }

  function escape() {
    const ring = G.rings[G.k];
    ring.alive = false;
    ring.passing = false;
    const N = G.rings.length;
    const hue = ringHue(G.k);
    for (let i = 0; i < 70; i++) {
      const a = Math.random() * TAU;
      G.parts.push({
        x: Math.cos(a) * ring.r, y: Math.sin(a) * ring.r,
        vx: Math.cos(a) * (0.2 + Math.random() * 0.6), vy: Math.sin(a) * (0.2 + Math.random() * 0.6),
        hue, life: 1, decay: 0.8 + Math.random() * 0.8,
      });
    }
    G.shake = 0.02;
    G.flash = 0.5;
    G.k++;
    if (G.k >= N) {
      burst(G.ball.x, G.ball.y, 160, 0, 360, 0.05, 1.2);
      G.flash = 1;
      setPhase('free');
      chime(true);
      return;
    }
    const remaining = N - G.k;
    G.slotStart = G.t;
    G.rings[G.k].deadline = G.t < G.duration ? G.t + (G.duration - G.t) / remaining : G.t + 1;
    G.cleanUntil = G.t + CLEAN_SECONDS;
    setPhase('clean');
    chime(false);
  }

  // ---------- drawing ----------
  function ringHue(i) {
    const m = G.mood, N = G.rings.length;
    return m.hues[0] + (m.hues[1] - m.hues[0]) * (i / Math.max(1, N - 1));
  }

  function draw(g, W, H, f) {
    if (!G.rings.length) build();
    if (f.playing && G.running) update(f.dt, f);
    const m = G.mood;
    const R = Math.min(W, H * 0.8) * 0.44;
    const cx = W / 2, cy = H / 2 - (H <= W * 1.05 ? H * 0.07 : 0);
    G.bounds = { l: -cx / R, r: (W - cx) / R, t: -cy / R, b: (H - cy) / R };

    if (!f.hasBg) {
      const bg = g.createRadialGradient(cx, cy, 0, cx, cy, Math.max(W, H) * 0.75);
      bg.addColorStop(0, m.bg[0]);
      bg.addColorStop(1, m.bg[1]);
      g.fillStyle = bg;
      g.fillRect(0, 0, W, H);
    }

    g.save();
    const sh = G.shake * R;
    g.translate(cx + (Math.random() - 0.5) * sh, cy + (Math.random() - 0.5) * sh);
    g.lineCap = 'round';

    for (const w of G.waves) {
      g.strokeStyle = `hsla(${w.hue},95%,${60 + f.bass * 20}%,${w.life * 0.7})`;
      g.lineWidth = Math.max(2, R * 0.012) * (0.6 + f.bass);
      g.beginPath(); g.arc(0, 0, w.r * R, 0, TAU); g.stroke();
    }

    for (let i = G.rings.length - 1; i >= 0; i--) {
      const r = G.rings[i];
      if (!r.alive) continue;
      const cur = i === G.k;
      const hue = ringHue(i);
      const light = 55 + r.flash * 30 + f.level * 10;
      const a0 = r.rot + r.gapHalf, a1 = r.rot - r.gapHalf + TAU;
      const lw = G.th * R * (cur ? 1.5 : 1);
      g.strokeStyle = `hsla(${hue},95%,${light}%,${cur ? 0.35 : 0.12})`;
      g.lineWidth = lw * 3.5;
      g.beginPath(); g.arc(0, 0, r.r * R, a0, a1); g.stroke();
      g.strokeStyle = `hsla(${hue},95%,${light}%,${cur ? 1 : 0.6})`;
      g.lineWidth = lw;
      g.beginPath(); g.arc(0, 0, r.r * R, a0, a1); g.stroke();
    }

    g.globalCompositeOperation = 'lighter';
    for (const q of G.parts) {
      g.fillStyle = `hsla(${q.hue},95%,65%,${Math.max(0, q.life)})`;
      const s = Math.max(1.5, R * 0.008);
      g.fillRect(q.x * R - s / 2, q.y * R - s / 2, s, s);
    }
    const br = G.br * R;
    G.trail.forEach((p, i) => {
      const k = (i + 1) / G.trail.length;
      g.fillStyle = `hsla(${ringHue(Math.min(G.k, G.rings.length - 1))},90%,75%,${k * 0.35})`;
      g.beginPath(); g.arc(p.x * R, p.y * R, br * k, 0, TAU); g.fill();
    });
    const bx = G.ball.x * R, by = G.ball.y * R;
    const glow = g.createRadialGradient(bx, by, 0, bx, by, br * 3.5);
    glow.addColorStop(0, 'rgba(255,255,255,0.55)');
    glow.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = glow;
    g.beginPath(); g.arc(bx, by, br * 3.5, 0, TAU); g.fill();
    g.globalCompositeOperation = 'source-over';
    g.fillStyle = m.ball;
    g.beginPath(); g.arc(bx, by, br, 0, TAU); g.fill();
    g.restore();

    // Short line of text at the top.
    const base = Math.min(W, H);
    let hud;
    if (G.phase === 'free') hud = 'ESCAPED!';
    else if (G.running || G.t > 0) hud = `${G.rings.length - G.k} rings left`;
    else hud = 'Press "Start escape"';
    g.save();
    g.textAlign = 'center';
    g.fillStyle = 'rgba(255,255,255,0.9)';
    g.shadowColor = 'rgba(0,0,0,0.7)';
    g.shadowBlur = base * 0.02;
    g.font = `${G.phase === 'free' ? 800 : 600} ${Math.round(base * (G.phase === 'free' ? 0.07 : 0.04))}px system-ui, sans-serif`;
    g.fillText(hud, W / 2, H * 0.08);
    g.restore();

    if (G.flash > 0.02) {
      g.fillStyle = `rgba(255,255,255,${G.flash * 0.25})`;
      g.fillRect(0, 0, W, H);
    }
  }

  // Rebuild the preview when the mood or length changes (a running game finishes first).
  function onSettingsChange() {
    if (!G.running) build();
    if (window.Clipwave) Clipwave.updateClipInfo();
  }
  $('mood').addEventListener('change', onSettingsChange);
  $('gameLength').addEventListener('change', onSettingsChange);

  window.GAME_MODE = {
    tail: 4, // seconds recorded after the escape when recording only the escape
    duration,
    sound(SOUNDS, afterKey) {
      if (G.phase === 'trapped') return { label: 'Trapped', ...G.mood.trapped };
      if (G.phase === 'free') return SOUNDS[afterKey] || SOUNDS.original;
      return SOUNDS.original;
    },
    start() {
      build();
      G.running = true;
      setPhase('trapped');
    },
    stop() {
      G.running = false;
    },
    status() {
      return { phase: G.phase, ringsLeft: G.rings.length - G.k, rings: G.rings.length, time: G.t };
    },
    draw,
  };
})();
