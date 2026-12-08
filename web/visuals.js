// Visual templates. Each one is paired with a sound effect (see SOUNDS in app.js).
// draw(g, w, h, f) gets f = { t, dt, level, bass, spec, burst, hit, hasBg }:
//   t     visual clock in seconds (runs faster when the music is louder)
//   dt    seconds since the last frame
//   level overall loudness 0..1, bass low-end loudness 0..1
//   spec  frequency data (Uint8Array, 0..255)
//   burst 0..1 flash strength after a marked drop, hit true on the frame a drop fires
//   hasBg true when the user added a background photo (skip opaque backgrounds)
(() => {
  const TAU = Math.PI * 2;
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  function glowBg(g, w, h, inner, outer, f) {
    if (f.hasBg) return;
    const grd = g.createRadialGradient(w / 2, h / 2, 0, w / 2, h / 2, Math.max(w, h) * 0.75);
    grd.addColorStop(0, inner);
    grd.addColorStop(1, outer);
    g.fillStyle = grd;
    g.fillRect(0, 0, w, h);
  }

  function vignette(g, w, h, strength) {
    const grd = g.createRadialGradient(w / 2, h / 2, Math.min(w, h) * 0.3, w / 2, h / 2, Math.max(w, h) * 0.75);
    grd.addColorStop(0, 'rgba(0,0,0,0)');
    grd.addColorStop(1, `rgba(0,0,0,${strength})`);
    g.fillStyle = grd;
    g.fillRect(0, 0, w, h);
  }

  // Dreamy spiral of soft dots that slowly twists and breathes.
  const spiral = {
    id: 'spiral', name: 'Dream Spiral', sound: 'slowed',
    swatch: 'radial-gradient(circle at 50% 50%, #fbcfe8, #818cf8 45%, #1e1b4b)',
    draw(g, w, h, f) {
      glowBg(g, w, h, '#2a1846', '#05030a', f);
      const cx = w / 2, cy = h / 2, R = Math.hypot(w, h) * 0.55;
      const arms = 7, steps = 140;
      const twist = 0.075 * (1 + 0.35 * Math.sin(f.t * 0.25));
      g.globalCompositeOperation = 'lighter';
      for (let a = 0; a < arms; a++) {
        const hue = 290 + a * 12 + f.t * 8;
        for (let j = 1; j < steps; j++) {
          const k = j / steps;
          const r = R * k * k;
          const ang = j * twist + (a * TAU) / arms + f.t * 0.3;
          const x = cx + Math.cos(ang) * r, y = cy + Math.sin(ang) * r;
          if (x < -60 || x > w + 60 || y < -60 || y > h + 60) continue;
          const size = 1 + k * 18 * (0.6 + f.level * 0.8);
          g.fillStyle = `hsla(${(hue + k * 40) % 360},80%,${70 + f.bass * 15}%,${0.12 + 0.25 * (1 - k)})`;
          g.beginPath();
          g.arc(x, y, size, 0, TAU);
          g.fill();
        }
      }
    },
  };

  // Neon squares rushing toward you.
  const tunnelShapes = Array.from({ length: 30 }, (_, i) => ({ z: (i + 1) / 30, i }));
  const tunnel = {
    id: 'tunnel', name: 'Neon Tunnel', sound: 'nightcore',
    swatch: 'repeating-radial-gradient(circle, #f0abfc 0 3px, #0b0218 3px 9px, #22d3ee 9px 12px, #0b0218 12px 18px)',
    draw(g, w, h, f) {
      if (!f.hasBg) { g.fillStyle = '#07010f'; g.fillRect(0, 0, w, h); }
      const cx = w / 2, cy = h / 2, base = Math.min(w, h) * 0.09;
      const speed = (0.25 + f.level * 0.9 + f.burst * 1.2) * f.dt;
      for (const s of tunnelShapes) { s.z -= speed; if (s.z <= 0.03) s.z += 1; }
      const sorted = [...tunnelShapes].sort((a, b) => b.z - a.z);
      g.globalCompositeOperation = 'lighter';
      for (const s of sorted) {
        const size = base / s.z;
        const alpha = clamp((1 - s.z) * 1.4, 0, 1);
        const hue = s.i % 2 ? 305 : 185;
        const lw = 1.5 + 4 * (1 - s.z) + f.bass * 3;
        g.save();
        g.translate(cx + Math.sin(f.t * 0.7) * w * 0.03 * (1 - s.z), cy + Math.cos(f.t * 0.5) * h * 0.02 * (1 - s.z));
        g.rotate(f.t * 0.4 + s.z * 2.5);
        g.strokeStyle = `hsla(${hue},100%,60%,${alpha * 0.22})`;
        g.lineWidth = lw * 4;
        g.strokeRect(-size, -size, size * 2, size * 2);
        g.strokeStyle = `hsla(${hue},100%,${55 + f.bass * 25}%,${alpha})`;
        g.lineWidth = lw;
        g.strokeRect(-size, -size, size * 2, size * 2);
        g.restore();
      }
    },
  };

  // Glowing core with spectrum bars and shockwaves on heavy bass.
  const shockwaves = [];
  let lastShock = 0;
  const pulse = {
    id: 'pulse', name: 'Pulse Core', sound: 'bass',
    swatch: 'radial-gradient(circle, #fff3e0 0 8%, #ff5a1f 20%, #7f1d1d 45%, #000 70%)',
    draw(g, w, h, f) {
      glowBg(g, w, h, '#2a0505', '#000', f);
      const cx = w / 2, cy = h / 2, m = Math.min(w, h);
      const baseR = m * 0.16 * (1 + f.bass * 0.45);
      if (f.hit || (f.bass > 0.62 && f.t - lastShock > 0.35) || f.t < lastShock) {
        shockwaves.push({ r: baseR, a: 1 });
        lastShock = f.t;
      }
      g.globalCompositeOperation = 'lighter';
      for (let i = shockwaves.length - 1; i >= 0; i--) {
        const sw = shockwaves[i];
        sw.r += m * 0.6 * f.dt;
        sw.a -= 0.9 * f.dt;
        if (sw.a <= 0) { shockwaves.splice(i, 1); continue; }
        g.strokeStyle = `rgba(255,90,40,${sw.a * 0.6})`;
        g.lineWidth = 3;
        g.beginPath();
        g.arc(cx, cy, sw.r, 0, TAU);
        g.stroke();
      }
      const bars = 120;
      g.lineWidth = Math.max(2, m * 0.008);
      for (let i = 0; i < bars; i++) {
        const half = i < bars / 2 ? i : bars - 1 - i;
        // Spread bars over frequencies log-style so bass and mids both get bars.
        const v = f.spec[1 + Math.floor(Math.pow(half / (bars / 2), 1.8) * 180)] / 255;
        const len = m * 0.03 + v * m * 0.3;
        const ang = (i / bars) * TAU - Math.PI / 2 + f.t * 0.05;
        const c = Math.cos(ang), s = Math.sin(ang);
        const r0 = baseR + m * 0.01;
        g.strokeStyle = `hsla(${10 + v * 35},100%,${45 + v * 25}%,0.9)`;
        g.beginPath();
        g.moveTo(cx + c * r0, cy + s * r0);
        g.lineTo(cx + c * (baseR + len), cy + s * (baseR + len));
        g.stroke();
      }
      g.globalCompositeOperation = 'source-over';
      const core = g.createRadialGradient(cx, cy, 0, cx, cy, baseR);
      core.addColorStop(0, '#fff3e0');
      core.addColorStop(0.35, '#ff5a1f');
      core.addColorStop(1, 'rgba(120,0,0,0.2)');
      g.fillStyle = core;
      g.beginPath();
      g.arc(cx, cy, baseR, 0, TAU);
      g.fill();
    },
  };

  // Rings orbiting on tilted paths, like sound circling your head.
  const orbit = {
    id: 'orbit', name: 'Orbit Rings', sound: 'eightd',
    swatch: 'repeating-radial-gradient(ellipse 60% 30%, #38bdf8 0 2px, #0b1230 2px 7px, #a855f7 7px 9px, #0b1230 9px 14px)',
    draw(g, w, h, f) {
      glowBg(g, w, h, '#0b1230', '#000', f);
      const cx = w / 2, cy = h / 2, R = Math.min(w, h) * 0.46;
      g.globalCompositeOperation = 'lighter';
      const N = 54;
      for (let i = 0; i < N; i++) {
        const k = i / N;
        const r = R * (0.12 + 0.88 * k) * (1 + f.bass * 0.1 * (1 - k));
        const squash = Math.abs(Math.cos(f.t * 0.45 + k * TAU * 0.75));
        const rot = f.t * 0.2 + k * Math.PI * 1.5;
        const hue = (190 + k * 150 + f.t * 15) % 360;
        g.strokeStyle = `hsla(${hue},90%,${50 + f.level * 30}%,${0.4 + 0.5 * f.level})`;
        g.lineWidth = 1 + (1 - k) * 2 + f.bass * 2;
        g.beginPath();
        g.ellipse(cx, cy, r, Math.max(0.5, r * squash), rot, 0, TAU);
        g.stroke();
      }
      const core = g.createRadialGradient(cx, cy, 0, cx, cy, R * (0.18 + f.bass * 0.12));
      core.addColorStop(0, 'rgba(255,255,255,0.9)');
      core.addColorStop(0.4, 'rgba(120,180,255,0.5)');
      core.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = core;
      g.beginPath();
      g.arc(cx, cy, R * 0.35, 0, TAU);
      g.fill();
    },
  };

  // Striped sunset over a scrolling grid, with film grain and scanlines.
  const retro = {
    id: 'retro', name: 'Retro Sunset', sound: 'lofi',
    swatch: 'linear-gradient(180deg, #120b2e, #c026d3 35%, #fb923c 55%, #0d0221 56%)',
    draw(g, w, h, f) {
      const hz = h * 0.58, m = Math.min(w, h);
      if (!f.hasBg) {
        const sky = g.createLinearGradient(0, 0, 0, hz);
        sky.addColorStop(0, '#120b2e');
        sky.addColorStop(1, '#5b1d5e');
        g.fillStyle = sky;
        g.fillRect(0, 0, w, hz);
      }
      const sr = m * 0.26 * (1 + f.bass * 0.06), sx = w / 2, sy = hz - sr * 0.35;
      const sun = g.createLinearGradient(0, sy - sr, 0, sy + sr);
      sun.addColorStop(0, '#fde047');
      sun.addColorStop(0.6, '#fb7185');
      sun.addColorStop(1, '#c026d3');
      g.fillStyle = sun;
      const step = Math.max(2, sr / 60);
      for (let y = -sr; y < sr; y += step) {
        const yy = sy + y;
        if (yy > hz) break;
        const rel = (y + sr) / (2 * sr);
        if (rel > 0.5) {
          const phase = ((((rel - 0.5) * 10 - f.t * 0.3) % 1) + 1) % 1;
          if (phase < 0.15 + (rel - 0.5) * 0.9) continue;
        }
        const half = Math.sqrt(Math.max(0, sr * sr - y * y));
        g.fillRect(sx - half, yy, half * 2, step + 0.5);
      }
      g.fillStyle = f.hasBg ? 'rgba(13,2,33,0.7)' : '#0d0221';
      g.fillRect(0, hz, w, h - hz);
      g.strokeStyle = `rgba(236,72,153,${0.55 + f.level * 0.4})`;
      g.lineWidth = 2;
      const rows = 14, off = (f.t * 0.5) % 1;
      for (let i = 0; i < rows; i++) {
        const p = (i + off) / rows;
        const y = hz + (h - hz) * p * p;
        g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke();
      }
      for (let i = -12; i <= 12; i++) {
        g.beginPath(); g.moveTo(w / 2 + i * w * 0.02, hz); g.lineTo(w / 2 + i * w * 0.25, h); g.stroke();
      }
      g.fillStyle = 'rgba(251,113,133,0.85)';
      g.fillRect(0, hz - 1, w, 2);
      g.fillStyle = 'rgba(0,0,0,0.18)';
      for (let y = 0; y < h; y += 4) g.fillRect(0, y, w, 1);
      g.fillStyle = 'rgba(255,255,255,0.09)';
      for (let i = 0; i < 600; i++) g.fillRect(Math.random() * w, Math.random() * h, 2, 2);
      vignette(g, w, h, 0.6);
    },
  };

  // Mirrored kaleidoscope of drifting colored petals.
  const kaleido = {
    id: 'kaleido', name: 'Kaleido Bloom', sound: 'original',
    swatch: 'conic-gradient(#f43f5e, #eab308, #22c55e, #3b82f6, #a855f7, #f43f5e)',
    draw(g, w, h, f) {
      glowBg(g, w, h, '#101020', '#000', f);
      const cx = w / 2, cy = h / 2, R = Math.hypot(w, h) * 0.5, segs = 12;
      g.globalCompositeOperation = 'lighter';
      for (let s = 0; s < segs; s++) {
        g.save();
        g.translate(cx, cy);
        g.rotate((s * TAU) / segs + f.t * 0.08);
        if (s % 2) g.scale(1, -1);
        for (let k = 0; k < 9; k++) {
          const d = R * (0.06 + k * 0.1) * (1 + 0.12 * Math.sin(f.t * 0.9 + k));
          const y = d * 0.22 * Math.sin(f.t * 0.6 + k * 1.3);
          const rad = (10 + k * 9) * (0.7 + f.bass * 0.9);
          const hue = (f.t * 25 + k * 38) % 360;
          g.fillStyle = `hsla(${hue},85%,60%,0.4)`;
          g.beginPath(); g.arc(d, y, rad, 0, TAU); g.fill();
          if (k % 3 === 0) {
            g.strokeStyle = `hsla(${(hue + 60) % 360},90%,70%,0.25)`;
            g.lineWidth = 1.5;
            g.beginPath(); g.moveTo(0, 0); g.lineTo(d, y); g.stroke();
          }
        }
        g.restore();
      }
    },
  };

  window.VISUALS = [spiral, tunnel, pulse, orbit, retro, kaleido];
})();
