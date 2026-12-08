(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const TAU = Math.PI * 2;
  // Ring Escape (game.html) defines window.GAME_MODE before this file loads.
  const MODE = window.GAME_MODE || null;
  const SIZES = { '9:16': [720, 1280], '1:1': [1080, 1080], '16:9': [1280, 720] };

  // Sound effects. Each visual picks one of these through its `sound` field.
  const SOUNDS = {
    original: { label: 'Original sound' },
    slowed: { label: 'Slowed + Reverb', rate: 0.85, reverb: 0.5, lowpass: 9000 },
    nightcore: { label: 'Sped Up (Nightcore)', rate: 1.25, treble: 4 },
    bass: { label: 'Bass Boosted', bass: 12, comp: true },
    eightd: { label: '8D Audio', pan: 1, reverb: 0.2 },
    lofi: { label: 'Lo-fi', rate: 0.97, lowpass: 3200, highpass: 250, crackle: 0.15, reverb: 0.15 },
  };

  const stage = $('stage'), sg = stage.getContext('2d');
  const wave = $('wave'), wg = wave.getContext('2d');
  const spec = new Uint8Array(512);

  const state = {
    source: null, // { kind: 'file' | 'spotify', duration, title, artist, uri? }
    buffer: null,
    peaks: null,
    selStart: 0,
    drops: [],
    visual: window.VISUALS ? VISUALS[0] : null,
    playing: false,
    playMode: null,
    clockKind: 'audio',
    playOffset: 0,
    playStart: 0,
    playRate: 1,
    playEnd: 0,
    lastPos: 0,
    burst: 0,
    hit: false,
    vt: 0,
    lastTs: 0,
    bass: 0,
    level: 0,
    bg: null,
    recorder: null,
    chunks: [],
    recStart: 0,
  };

  let ctx = null, nodes = null, srcNode = null;

  // ---------- helpers ----------
  function fmt(sec) {
    sec = Math.max(0, Math.floor(sec));
    return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
  }
  function selLen() {
    const len = MODE ? MODE.duration() : 60;
    return state.source ? Math.min(len, state.source.duration) : len;
  }
  function soundKey() {
    return $('soundSelect').value;
  }
  // The effect to use right now. In Ring Escape the game decides (trapped, normal, after the escape).
  function currentSound() {
    return MODE ? MODE.sound(SOUNDS, soundKey()) : SOUNDS[soundKey()] || SOUNDS.original;
  }
  function isRecording() {
    return !!(state.recorder && state.recorder.state === 'recording');
  }
  function setText(el, text) {
    if (el.textContent !== text) el.textContent = text;
  }
  function slug(s) {
    return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
  }

  // ---------- audio engine ----------
  function ensureAudio() {
    if (ctx) return;
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    const n = {};
    n.input = ctx.createGain();
    n.hp = ctx.createBiquadFilter(); n.hp.type = 'highpass'; n.hp.frequency.value = 10;
    n.lp = ctx.createBiquadFilter(); n.lp.type = 'lowpass'; n.lp.frequency.value = 20000;
    n.low = ctx.createBiquadFilter(); n.low.type = 'lowshelf'; n.low.frequency.value = 120;
    n.high = ctx.createBiquadFilter(); n.high.type = 'highshelf'; n.high.frequency.value = 6000;
    n.dry = ctx.createGain();
    n.wet = ctx.createGain(); n.wet.gain.value = 0;
    n.conv = ctx.createConvolver(); n.conv.buffer = makeImpulse(3.2, 2.5);
    n.mix = ctx.createGain();
    n.pan = ctx.createStereoPanner();
    n.lfo = ctx.createOscillator(); n.lfo.frequency.value = 0.15;
    n.lfoDepth = ctx.createGain(); n.lfoDepth.gain.value = 0;
    n.lfo.connect(n.lfoDepth).connect(n.pan.pan);
    n.lfo.start();
    n.comp = ctx.createDynamicsCompressor();
    n.master = ctx.createGain(); n.master.gain.value = 0.9;
    n.analyser = ctx.createAnalyser(); n.analyser.fftSize = 1024; n.analyser.smoothingTimeConstant = 0.8;
    n.rec = ctx.createMediaStreamDestination();

    n.input.connect(n.hp).connect(n.lp).connect(n.low).connect(n.high);
    n.high.connect(n.dry).connect(n.mix);
    n.high.connect(n.conv).connect(n.wet).connect(n.mix);

    n.crackle = ctx.createBufferSource(); n.crackle.buffer = makeCrackle(); n.crackle.loop = true;
    n.crackleGain = ctx.createGain(); n.crackleGain.gain.value = 0;
    n.crackle.connect(n.crackleGain).connect(n.mix);
    n.crackle.start();

    // Game tones get their own reverb so they can ring out while the song is dry.
    n.toneBus = ctx.createGain();
    n.toneDry = ctx.createGain();
    n.toneWet = ctx.createGain(); n.toneWet.gain.value = 0.5;
    n.toneVerb = ctx.createConvolver(); n.toneVerb.buffer = n.conv.buffer;

    n.mix.connect(n.pan).connect(n.comp).connect(n.master);
    n.toneBus.connect(n.toneDry).connect(n.master);
    n.toneBus.connect(n.toneVerb).connect(n.toneWet).connect(n.master);
    n.master.connect(n.analyser);
    n.master.connect(ctx.destination);
    n.master.connect(n.rec);
    nodes = n;
    applySound();
  }

  function makeImpulse(seconds, decay) {
    const len = Math.floor(ctx.sampleRate * seconds);
    const b = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = b.getChannelData(c);
      for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
    }
    return b;
  }

  function makeCrackle() {
    const len = ctx.sampleRate * 2;
    const b = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = b.getChannelData(0);
    for (let i = 0; i < len; i++) {
      d[i] = (Math.random() * 2 - 1) * 0.02;
      if (Math.random() < 0.0004) d[i] = (Math.random() * 2 - 1) * 0.9;
    }
    return b;
  }

  // Set the effect chain to the chosen sound. Speed changes keep the playhead in place.
  function applySound(smooth = 0.05) {
    updateClipInfo();
    if (!nodes) return;
    const s = currentSound();
    const n = nodes, now = ctx.currentTime;
    const set = (p, v) => p.setTargetAtTime(v, now, smooth);
    set(n.hp.frequency, s.highpass || 10);
    set(n.lp.frequency, s.lowpass || 20000);
    set(n.low.gain, s.bass || 0);
    set(n.high.gain, s.treble || 0);
    set(n.wet.gain, s.reverb || 0);
    set(n.dry.gain, 1 - (s.reverb || 0) * 0.4);
    set(n.lfoDepth.gain, s.pan || 0);
    n.comp.threshold.value = s.comp ? -20 : -3;
    n.comp.ratio.value = s.comp ? 4 : 1.5;
    set(n.master.gain, s.comp ? 0.8 : 0.9);
    const fileIsPlaying = state.playing && state.clockKind === 'audio';
    set(n.crackleGain.gain, fileIsPlaying ? s.crackle || 0 : 0);
    if (fileIsPlaying && srcNode) {
      const rate = s.rate || 1;
      state.playOffset = currentPos();
      state.playStart = now;
      state.playRate = rate;
      srcNode.playbackRate.setValueAtTime(rate, now);
    }
  }

  // ---------- playback ----------
  function clockNow() {
    return state.clockKind === 'audio' ? ctx.currentTime : performance.now() / 1000;
  }
  function currentPos() {
    if (!state.playing) return state.playOffset;
    if (state.clockKind === 'yt') {
      // Right after starting, YouTube may still report the old position, so count from the start point.
      const elapsed = performance.now() / 1000 - state.playStart;
      return elapsed < 0.7 ? state.playOffset + elapsed : YTS.time();
    }
    return state.playOffset + (clockNow() - state.playStart) * state.playRate;
  }

  function stopSource() {
    if (srcNode) {
      srcNode.onended = null;
      try { srcNode.stop(); } catch (e) { /* already stopped */ }
      srcNode.disconnect();
      srcNode = null;
    }
    if (state.playing && state.clockKind === 'perf') SP.pause().catch(() => {});
    if (state.playing && state.clockKind === 'yt') YTS.pause();
  }

  async function play(from, to, mode) {
    const src = state.source;
    if (!src) return;
    stopSource();
    state.playing = false;
    state.playOffset = from;
    state.playEnd = to;
    state.lastPos = from;
    state.playMode = mode;
    if (MODE) {
      // The game's tones use the audio engine for every kind of song.
      ensureAudio();
      ctx.resume();
      MODE.start();
    }
    if (src.kind === 'file') {
      ensureAudio();
      await ctx.resume();
      const rate = currentSound().rate || 1;
      const node = ctx.createBufferSource();
      node.buffer = state.buffer;
      node.playbackRate.value = rate;
      node.connect(nodes.input);
      node.onended = () => { if (srcNode === node && state.playing) stopPlayback(); };
      srcNode = node;
      node.start(0, from);
      state.clockKind = 'audio';
      state.playStart = ctx.currentTime;
      state.playRate = rate;
      state.playing = true;
      applySound();
    } else if (src.kind === 'youtube') {
      try {
        await YTS.play(src.videoId, from);
      } catch (e) {
        setYtStatus(e.message);
        updateButtons();
        return;
      }
      state.clockKind = 'yt';
      state.playStart = performance.now() / 1000;
      state.playRate = 1;
      state.playing = true;
    } else {
      setSpStatus('Starting Spotify…');
      try {
        await SP.play(src.uri, from * 1000);
      } catch (e) {
        setSpStatus(e.message);
        updateButtons();
        return;
      }
      setSpStatus('Playing on Spotify');
      state.clockKind = 'perf';
      state.playStart = performance.now() / 1000;
      state.playRate = 1;
      state.playing = true;
    }
    updateButtons();
  }

  function stopPlayback() {
    if (state.playing) state.playOffset = Math.min(currentPos(), state.source ? state.source.duration : 0);
    stopSource();
    state.playing = false;
    if (MODE) MODE.stop();
    if (nodes) nodes.crackleGain.gain.setTargetAtTime(0, ctx.currentTime, 0.05);
    if (isRecording()) state.recorder.stop();
    updateButtons();
  }

  function playClip() {
    // In Ring Escape the rest of the song keeps playing after the escape.
    const end = MODE ? state.source.duration : state.selStart + selLen();
    play(state.selStart, end, 'clip');
  }
  function playFull() {
    play(0, state.source.duration, 'full');
  }

  // ---------- loading songs ----------
  async function loadFile(file) {
    ensureAudio();
    setText($('songInfo'), `Loading ${file.name}…`);
    const ab = await file.arrayBuffer();
    await loadArrayBuffer(ab, file.name.replace(/\.[^.]+$/, ''));
  }

  async function loadArrayBuffer(ab, name) {
    ensureAudio();
    stopPlayback();
    let buf;
    try {
      buf = await ctx.decodeAudioData(ab);
    } catch (e) {
      setText($('songInfo'), "Couldn't read that file. Try an MP3 or WAV.");
      return;
    }
    let title = name, artist = '';
    const dash = name.indexOf(' - ');
    if (dash > 0) { artist = name.slice(0, dash).trim(); title = name.slice(dash + 3).trim(); }
    state.buffer = buf;
    setSource({ kind: 'file', duration: buf.duration, title, artist });
    setText($('songInfo'), `${name} · ${fmt(buf.duration)}`);
  }

  function setSource(src) {
    state.source = src;
    state.selStart = 0;
    state.drops = [];
    state.playOffset = 0;
    if (src.kind !== 'file') state.buffer = null;
    $('ytBox').classList.toggle('hidden', src.kind !== 'youtube');
    $('titleText').value = src.title;
    $('artistText').value = src.artist;
    computePeaks();
    updateButtons();
    updateClipInfo();
  }

  // ---------- waveform + 1-minute window ----------
  function resizeWave() {
    const dpr = window.devicePixelRatio || 1;
    wave.width = Math.max(100, Math.round(wave.clientWidth * dpr));
    wave.height = Math.round(90 * dpr);
    computePeaks();
  }

  function computePeaks() {
    if (!state.buffer) { state.peaks = null; return; }
    const data = state.buffer.getChannelData(0), cols = wave.width;
    const step = Math.max(1, Math.floor(data.length / cols));
    const peaks = new Float32Array(cols);
    let max = 0;
    for (let c = 0; c < cols; c++) {
      let m = 0;
      const start = c * step, end = Math.min(data.length, start + step);
      for (let i = start; i < end; i += 8) { const v = Math.abs(data[i]); if (v > m) m = v; }
      peaks[c] = m;
      if (m > max) max = m;
    }
    if (max > 0) for (let c = 0; c < cols; c++) peaks[c] /= max;
    state.peaks = peaks;
  }

  function drawWave() {
    const W = wave.width, H = wave.height, dpr = window.devicePixelRatio || 1;
    wg.fillStyle = '#101019';
    wg.fillRect(0, 0, W, H);
    if (!state.source) {
      wg.fillStyle = '#5b5b75';
      wg.font = `${13 * dpr}px system-ui, sans-serif`;
      wg.textAlign = 'center';
      wg.fillText('Load a song to see it here', W / 2, H / 2 + 4 * dpr);
      return;
    }
    const d = state.source.duration;
    const x0 = (state.selStart / d) * W, x1 = ((state.selStart + selLen()) / d) * W;
    wg.fillStyle = 'rgba(139,92,246,0.22)';
    wg.fillRect(x0, 0, x1 - x0, H);
    const step = Math.max(1, Math.round(3 * dpr)), bw = Math.max(1, step - dpr);
    for (let c = 0; c < W; c += step) {
      const v = state.peaks ? state.peaks[c] : 0.12 + 0.05 * Math.sin(c * 0.05);
      const bh = Math.max(dpr, v * H * 0.85);
      wg.fillStyle = c >= x0 && c <= x1 ? '#c4b5fd' : '#4b4b63';
      wg.fillRect(c, (H - bh) / 2, bw, bh);
    }
    wg.strokeStyle = '#a78bfa';
    wg.lineWidth = 2 * dpr;
    wg.strokeRect(x0 + dpr, dpr, Math.max(0, x1 - x0 - 2 * dpr), H - 2 * dpr);
    wg.fillStyle = '#fbbf24';
    for (const t of state.drops) wg.fillRect((t / d) * W - dpr, 0, 2 * dpr, H);
    const px = (currentPos() / d) * W;
    wg.fillStyle = '#fff';
    wg.fillRect(px - dpr, 0, 2 * dpr, H);
  }

  let dragging = false;
  function moveSelection(e) {
    const r = wave.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width;
    const d = state.source.duration;
    state.selStart = clamp(x * d - selLen() / 2, 0, d - selLen());
    updateClipInfo();
  }
  wave.addEventListener('pointerdown', (e) => {
    if (!state.source || isRecording()) return;
    dragging = true;
    wave.setPointerCapture(e.pointerId);
    moveSelection(e);
  });
  wave.addEventListener('pointermove', (e) => { if (dragging) moveSelection(e); });
  wave.addEventListener('pointerup', () => {
    if (!dragging) return;
    dragging = false;
    if (state.playing && state.playMode === 'clip') playClip();
    else if (!state.playing) state.playOffset = state.selStart;
  });

  function updateClipInfo() {
    if (!state.source) return;
    const len = selLen();
    if (MODE) {
      setText($('clipInfo'), `The escape runs ${fmt(state.selStart)} – ${fmt(state.selStart + len)}, then the rest of the song plays.`);
      return;
    }
    let text = `Clip: ${fmt(state.selStart)} – ${fmt(state.selStart + len)}`;
    if (state.source.kind === 'file') {
      const s = SOUNDS[soundKey()];
      if (s.rate && s.rate !== 1) text += ` · with ${s.label} it lasts ${fmt(len / s.rate)}`;
    }
    setText($('clipInfo'), text);
  }

  // ---------- drawing the video frame ----------
  function frame(ts) {
    const t = ts / 1000;
    const dt = Math.min(0.05, state.lastTs ? t - state.lastTs : 0.016);
    state.lastTs = t;

    let bass = 0, level = 0.08;
    if (state.playing && state.clockKind === 'audio') {
      nodes.analyser.getByteFrequencyData(spec);
      let b = 0, l = 0;
      for (let i = 1; i <= 10; i++) b += spec[i];
      for (let i = 0; i < 256; i++) l += spec[i];
      bass = b / 10 / 255;
      level = l / 256 / 255;
    } else if (state.playing) {
      // Spotify and YouTube audio can't be analysed, so the visual follows a steady pulse instead.
      const pulse = Math.pow(0.5 + 0.5 * Math.cos(t * TAU * 2), 4);
      bass = 0.3 + 0.5 * pulse;
      level = 0.35 + 0.2 * pulse;
      for (let i = 0; i < spec.length; i++) {
        spec[i] = 255 * clamp(level * (1 - i / 600) + 0.25 * Math.sin(i * 0.15 + t * 3) * pulse, 0, 1);
      }
    } else {
      spec.fill(0);
    }
    state.bass += (bass - state.bass) * 0.35;
    state.level += (level - state.level) * 0.2;

    state.hit = false;
    if (state.playing) {
      const pos = currentPos();
      for (const d of state.drops) {
        if (state.lastPos < d && pos >= d) { state.burst = 1; state.hit = true; }
      }
      state.lastPos = pos;
      if (pos >= state.playEnd) stopPlayback();
    }
    state.burst *= Math.pow(0.04, dt);
    state.vt += dt * (0.5 + state.level * 1.5);

    render(dt);
    drawWave();
    const pos = currentPos();
    setText($('timeLabel'), state.source ? `${fmt(pos)} / ${fmt(state.source.duration)}` : '0:00');
    if (isRecording()) {
      setText($('recStatus'), `● Recording… ${fmt((performance.now() - state.recStart) / 1000)}. Keep this tab open.`);
    }
    requestAnimationFrame(frame);
  }

  function render(dt) {
    const W = stage.width, H = stage.height;
    sg.save();
    sg.globalCompositeOperation = 'source-over';
    sg.globalAlpha = 1;
    sg.fillStyle = '#000';
    sg.fillRect(0, 0, W, H);
    if (state.bg) {
      drawCover(state.bg, W, H);
      sg.fillStyle = 'rgba(0,0,0,0.45)';
      sg.fillRect(0, 0, W, H);
    }
    const z = 1 + state.burst * 0.07 + state.bass * 0.02;
    sg.translate(W / 2, H / 2);
    sg.scale(z, z);
    sg.translate(-W / 2, -H / 2);
    const f = {
      t: state.vt, dt, level: state.level, bass: state.bass, spec,
      burst: state.burst, hit: state.hit, hasBg: !!state.bg, playing: state.playing,
    };
    sg.save();
    (MODE || state.visual).draw(sg, W, H, f);
    sg.restore();
    sg.restore();
    if (state.burst > 0.02) {
      sg.fillStyle = `rgba(255,255,255,${state.burst * 0.35})`;
      sg.fillRect(0, 0, W, H);
    }
    if ($('showText').checked) drawTitle(W, H);
  }

  function drawCover(img, W, H) {
    const s = Math.max(W / img.width, H / img.height);
    const w = img.width * s, h = img.height * s;
    sg.drawImage(img, (W - w) / 2, (H - h) / 2, w, h);
  }

  function drawTitle(W, H) {
    const title = $('titleText').value.trim(), artist = $('artistText').value.trim();
    if (!title && !artist) return;
    const base = Math.min(W, H);
    const y = H * (H > W ? 0.84 : 0.85);
    sg.save();
    sg.textAlign = 'center';
    sg.shadowColor = 'rgba(0,0,0,0.85)';
    sg.shadowBlur = base * 0.03;
    sg.fillStyle = '#fff';
    let size = Math.round(base * 0.075);
    sg.font = `800 ${size}px system-ui, sans-serif`;
    while (size > 12 && sg.measureText(title).width > W * 0.9) {
      size -= 2;
      sg.font = `800 ${size}px system-ui, sans-serif`;
    }
    sg.fillText(title, W / 2, y);
    sg.font = `500 ${Math.round(base * 0.045)}px system-ui, sans-serif`;
    sg.fillStyle = 'rgba(255,255,255,0.85)';
    sg.fillText(artist, W / 2, y + base * 0.07);
    sg.restore();
  }

  // ---------- recording ----------
  function pickMime() {
    const types = [
      'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
      'video/mp4',
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
    ];
    return types.find((t) => MediaRecorder.isTypeSupported(t)) || '';
  }

  function record() {
    if (!state.source || state.source.kind !== 'file' || isRecording()) return;
    if (!window.MediaRecorder || !stage.captureStream) {
      setText($('recStatus'), "This browser can't record video. Try Chrome or Edge.");
      return;
    }
    ensureAudio();
    const full = document.querySelector('input[name=recWhat]:checked').value === 'full';
    const d = state.source.duration;
    let from, to;
    if (MODE) {
      from = state.selStart;
      to = full ? d : Math.min(d, state.selStart + selLen() + MODE.tail);
    } else {
      from = full ? 0 : state.selStart;
      to = full ? d : state.selStart + selLen();
    }
    stopPlayback();

    const mime = pickMime();
    const video = stage.captureStream(30);
    const stream = new MediaStream([...video.getVideoTracks(), ...nodes.rec.stream.getAudioTracks()]);
    let rec;
    try {
      rec = new MediaRecorder(stream, mime ? { mimeType: mime, videoBitsPerSecond: 5000000 } : undefined);
    } catch (e) {
      setText($('recStatus'), `Couldn't start recording: ${e.message}`);
      return;
    }
    state.chunks = [];
    rec.ondataavailable = (e) => { if (e.data && e.data.size) state.chunks.push(e.data); };
    rec.onstop = () => {
      video.getVideoTracks().forEach((tr) => tr.stop());
      saveRecording(rec.mimeType || mime || 'video/webm');
      state.recorder = null;
      updateButtons();
    };
    state.recorder = rec;
    state.recStart = performance.now();
    rec.start(500);
    play(from, to, 'clip');
    updateButtons();
  }

  function saveRecording(mime) {
    const type = mime.split(';')[0];
    const blob = new Blob(state.chunks, { type });
    if (!blob.size) {
      setText($('recStatus'), 'Nothing was recorded. Try again and keep the tab visible.');
      return;
    }
    const ext = type.includes('mp4') ? 'mp4' : 'webm';
    const name = `${slug($('titleText').value) || 'clipwave'}-${MODE ? 'ring-escape' : state.visual.id}.${ext}`;
    const link = $('dlLink');
    if (link.href) URL.revokeObjectURL(link.href);
    link.href = URL.createObjectURL(blob);
    link.download = name;
    link.textContent = `Download again: ${name} (${(blob.size / 1e6).toFixed(1)} MB)`;
    link.classList.remove('hidden');
    link.click();
    let msg = `Saved ${name}.`;
    if (ext === 'webm') msg += ' This browser saves WebM. TikTok and YouTube accept it; for Instagram, convert it to MP4 first.';
    setText($('recStatus'), msg);
  }

  // ---------- UI ----------
  function updateButtons() {
    const has = !!state.source;
    const isFile = has && state.source.kind === 'file';
    const recording = isRecording();
    $('playClip').disabled = !has || recording;
    $('playFull').disabled = !has || recording;
    $('stopBtn').disabled = !state.playing;
    $('markDrop').disabled = !state.playing;
    const locked = has && !isFile;
    $('soundSelect').disabled = locked;
    setText($('soundNote'), locked
      ? "Sound effects only work with your own audio files. Spotify and YouTube don't let apps change their audio."
      : $('soundNote').dataset.hint || '');
    const rb = $('recordBtn');
    rb.disabled = !isFile || recording;
    rb.classList.toggle('on', recording);
    rb.textContent = recording ? '● Recording…' : '● Record & download';
    if (has && !isFile) {
      setText($('recStatus'), "Recording needs your own audio file. Spotify and YouTube songs can't be recorded.");
    } else if (!recording && $('recStatus').textContent.startsWith('Recording needs')) {
      setText($('recStatus'), 'It records in real time, so keep this tab open and visible until it finishes.');
    }
  }

  function buildVisualGrid() {
    const grid = $('visualGrid');
    if (!grid || !window.VISUALS) return;
    for (const v of VISUALS) {
      const b = document.createElement('button');
      b.className = 'vis';
      const sw = document.createElement('div');
      sw.className = 'sw';
      sw.style.background = v.swatch;
      const name = document.createElement('strong');
      name.textContent = v.name;
      const sound = document.createElement('span');
      sound.textContent = `🔊 ${SOUNDS[v.sound].label}`;
      b.append(sw, name, sound);
      b.addEventListener('click', () => selectVisual(v));
      v.el = b;
      grid.appendChild(b);
    }
  }

  function buildSoundSelect() {
    const sel = $('soundSelect');
    for (const [key, s] of Object.entries(SOUNDS)) {
      const o = document.createElement('option');
      o.value = key;
      o.textContent = s.label;
      sel.appendChild(o);
    }
    // Changing the effect applies right away, even mid-song.
    sel.addEventListener('change', () => applySound());
  }

  function selectVisual(v) {
    state.visual = v;
    for (const x of VISUALS) x.el.classList.toggle('active', x === v);
    // Each visual brings its matching effect; the dropdown can still change it afterwards.
    if (!$('soundSelect').disabled) $('soundSelect').value = v.sound;
    applySound();
  }

  function setAspect() {
    const [w, h] = SIZES[$('aspect').value];
    stage.width = w;
    stage.height = h;
  }

  function setSpStatus(msg) {
    setText($('spStatus'), msg);
  }

  function showTab(name) {
    document.querySelectorAll('.tab').forEach((t) => t.classList.toggle('active', t.dataset.tab === name));
    document.querySelectorAll('.tabpane').forEach((p) => p.classList.toggle('hidden', p.id !== `tab-${name}`));
  }

  // Shared list of search results for Spotify and YouTube.
  function renderResults(list, items) {
    list.replaceChildren();
    for (const it of items) {
      const li = document.createElement('li');
      if (it.thumb) {
        const img = document.createElement('img');
        img.src = it.thumb;
        img.alt = '';
        li.appendChild(img);
      }
      const info = document.createElement('div');
      const b = document.createElement('b');
      b.textContent = it.title;
      const span = document.createElement('span');
      span.textContent = it.sub;
      info.append(b, span);
      li.appendChild(info);
      li.addEventListener('click', () => {
        list.querySelectorAll('li').forEach((x) => x.classList.remove('picked'));
        li.classList.add('picked');
        it.pick();
      });
      list.appendChild(li);
    }
  }

  // ---------- YouTube ----------
  function setYtStatus(msg) {
    setText($('ytStatus'), msg);
  }

  function initYouTubeUI() {
    $('ytKey').value = YTS.key;
    $('ytKey').addEventListener('change', () => YTS.setKey($('ytKey').value.trim()));
    $('ytSearch').addEventListener('click', youtubeSearch);
    $('ytQuery').addEventListener('keydown', (e) => { if (e.key === 'Enter') youtubeSearch(); });
    $('ytLoad').addEventListener('click', youtubeLink);
    $('ytLink').addEventListener('keydown', (e) => { if (e.key === 'Enter') youtubeLink(); });
    YTS.onStateChange = (st) => {
      if (!state.playing || state.clockKind !== 'yt') return;
      const sinceStart = performance.now() / 1000 - state.playStart;
      // 0 = ended, 2 = paused (for example with the player's own pause button).
      if (st === 0 || (st === 2 && sinceStart > 1)) stopPlayback();
    };
    YTS.onError = (code) => {
      setYtStatus(YTS.errorText(code));
      if (state.clockKind === 'yt') stopPlayback();
    };
  }

  function useYouTube(info, cue) {
    stopPlayback();
    setSource({ kind: 'youtube', videoId: info.id, duration: info.duration, title: info.title, artist: info.artist });
    setText($('songInfo'), `${info.title} · ${fmt(info.duration)} (YouTube)`);
    if (cue) YTS.cue(info.id).catch((e) => setYtStatus(e.message));
  }

  async function youtubeSearch() {
    const q = $('ytQuery').value.trim();
    if (!q) return;
    YTS.setKey($('ytKey').value.trim());
    setYtStatus('Searching…');
    try {
      const items = await YTS.search(q);
      renderResults($('ytResults'), items.map((it) => ({
        thumb: it.thumb,
        title: it.title,
        sub: `${it.artist} · ${fmt(it.duration)}`,
        pick: () => useYouTube(it, true),
      })));
      setYtStatus(items.length ? '' : 'No songs found.');
    } catch (e) {
      setYtStatus(e.message);
    }
  }

  async function youtubeLink() {
    const id = YTS.parseId($('ytLink').value);
    if (!id) { setYtStatus("That doesn't look like a YouTube link."); return; }
    stopPlayback();
    $('ytBox').classList.remove('hidden');
    setYtStatus('Loading video…');
    try {
      const info = await YTS.probe(id);
      useYouTube(info, false);
      setYtStatus('');
    } catch (e) {
      setYtStatus(e.message);
    }
  }

  // ---------- Spotify ----------
  function initSpotifyUI() {
    $('spRedirect').textContent = SP.redirectUri();
    $('spClient').value = SP.clientId;
    if (location.protocol === 'file:') {
      $('spConnect').disabled = true;
      setSpStatus('Spotify only works when the app runs from http://127.0.0.1:5173 (see the README).');
      return;
    }
    $('spConnect').addEventListener('click', () => {
      const id = $('spClient').value.trim();
      if (!id) { setSpStatus('Paste your Client ID first.'); return; }
      SP.setClientId(id);
      SP.login().catch((e) => setSpStatus(e.message));
    });
    $('spSearch').addEventListener('click', spotifySearch);
    $('spQuery').addEventListener('keydown', (e) => { if (e.key === 'Enter') spotifySearch(); });
    SP.handleRedirect()
      .then((ok) => {
        if (!ok) return;
        showTab('spotify');
        $('spLogin').classList.add('hidden');
        $('spSearchBox').classList.remove('hidden');
        setSpStatus('Connected. Getting the player ready…');
        return SP.initPlayer().then(() => setSpStatus('Spotify is ready. Search for a song.'));
      })
      .catch((e) => setSpStatus(e.message));
  }

  async function spotifySearch() {
    const q = $('spQuery').value.trim();
    if (!q) return;
    setSpStatus('Searching…');
    try {
      const data = await SP.search(q);
      const items = (data && data.tracks && data.tracks.items) || [];
      renderResults($('spResults'), items.map((tr) => {
        const imgs = (tr.album && tr.album.images) || [];
        const artist = tr.artists.map((a) => a.name).join(', ');
        return {
          thumb: imgs.length ? imgs[imgs.length - 1].url : null,
          title: tr.name,
          sub: `${artist} · ${fmt(tr.duration_ms / 1000)}`,
          pick: () => {
            stopPlayback();
            setSource({ kind: 'spotify', uri: tr.uri, duration: tr.duration_ms / 1000, title: tr.name, artist });
            setText($('songInfo'), `${tr.name} · ${fmt(tr.duration_ms / 1000)} (Spotify)`);
          },
        };
      }));
      setSpStatus(items.length ? '' : 'No songs found.');
    } catch (e) {
      setSpStatus(e.message);
    }
  }

  // ---------- wiring ----------
  $('fileInput').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (file) { showTab('file'); loadFile(file); }
    e.target.value = '';
  });
  $('playClip').addEventListener('click', playClip);
  $('playFull').addEventListener('click', playFull);
  $('stopBtn').addEventListener('click', stopPlayback);
  $('markDrop').addEventListener('click', () => {
    if (!state.playing) return;
    const t = currentPos();
    state.drops.push(t);
    state.drops.sort((a, b) => a - b);
    state.lastPos = t;
    state.burst = 1;
    state.hit = true;
  });
  $('clearDrops').addEventListener('click', () => { state.drops = []; });
  $('recordBtn').addEventListener('click', record);
  $('aspect').addEventListener('change', setAspect);
  $('bgInput').addEventListener('change', (e) => {
    const file = e.target.files[0];
    e.target.value = '';
    if (!file) return;
    const img = new Image();
    img.onload = () => { state.bg = img; $('bgClear').classList.remove('hidden'); };
    img.src = URL.createObjectURL(file);
  });
  $('bgClear').addEventListener('click', () => { state.bg = null; $('bgClear').classList.add('hidden'); });
  document.querySelectorAll('.tab').forEach((t) => t.addEventListener('click', () => showTab(t.dataset.tab)));
  document.addEventListener('keydown', (e) => {
    if (e.code !== 'Space' || /INPUT|SELECT|TEXTAREA|BUTTON/.test(document.activeElement.tagName)) return;
    e.preventDefault();
    if (state.playing) stopPlayback(); else if (state.source && !isRecording()) playClip();
  });
  window.addEventListener('resize', resizeWave);

  buildVisualGrid();
  buildSoundSelect();
  if (MODE) $('soundSelect').value = 'original';
  else selectVisual(VISUALS[0]);
  setAspect();
  resizeWave();
  updateButtons();
  initSpotifyUI();
  initYouTubeUI();
  requestAnimationFrame(frame);

  window.Clipwave = {
    loadArrayBuffer,
    state,
    applySound,
    updateClipInfo,
    audio() { ensureAudio(); return { ctx, nodes }; },
  };
})();
