// RadioDock - SPDX-License-Identifier: GPL-3.0-or-later
// Listen tab: plays a radio's speaker audio (wired to the PC's mic port) and
// keeps static quiet. A voice gate opens only for sounds that look like speech,
// then stays open for a hold time so calls don't chop between words. While
// Record is on, each call is saved as its own clip; nothing is recorded otherwise.
/* exported Listen */
const Listen = (() => {
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const store = (k, v) => localStorage.setItem(`listen.${k}`, String(v));
  const load = (k, d) => { const v = localStorage.getItem(`listen.${k}`); return v == null ? d : v; };

  let opts = {};
  const A = {
    ctx: null, stream: null, nodes: null, timer: null,
    open: false, voiceRun: 0, quietMs: 0, flat: 1, level: -100,
    recording: false, rec: null, recChunks: [], recStart: 0, recTimer: null, recFrom: 0,
  };
  const cfg = {
    device: load('device', ''),
    gate: load('gate', '1') === '1',
    clean: load('clean', '1') === '1',
    even: load('even', '1') === '1',
    sens: Number(load('sens', 5)),
    hold: Number(load('hold', 20)) / 10,
    volume: Number(load('volume', 100)) / 100,
    label: load('label', ''),
  };

  const FRAME_MS = 20;          // how often the voice check runs
  const LOOKAHEAD = 0.25;       // audio is delayed this much so the first word isn't cut
  const OPEN_FRAMES = 3;        // voice-like frames in a row before opening (60 ms)
  const FLOOR_DB = -62;         // quieter than this counts as silence

  // Higher "picky" means a voice must look cleaner (less noise-like) to open.
  const flatLimit = () => 0.62 - cfg.sens * 0.045; // 1 → 0.575 (lenient), 10 → 0.17 (strict)

  // ---------- devices ----------
  async function listInputs() {
    let devs = await navigator.mediaDevices.enumerateDevices();
    if (devs.some((d) => d.kind === 'audioinput' && !d.label)) {
      try { (await navigator.mediaDevices.getUserMedia({ audio: true })).getTracks().forEach((t) => t.stop()); } catch {}
      devs = await navigator.mediaDevices.enumerateDevices();
    }
    const ins = devs.filter((d) => d.kind === 'audioinput' && d.deviceId !== 'communications');
    const sel = $('#inputSelect');
    if (!ins.length) {
      sel.innerHTML = '<option value="">No audio inputs found</option>';
      return;
    }
    if (!ins.some((d) => d.deviceId === cfg.device)) {
      // Prefer the motherboard's mic jack over webcams and headsets.
      const guess = ins.find((d) => /mic(rophone)? ?(in|jack)|line in|realtek/i.test(d.label) && d.deviceId !== 'default');
      cfg.device = (guess || ins[0]).deviceId;
    }
    sel.innerHTML = ins.map((d) => `<option value="${esc(d.deviceId)}"${d.deviceId === cfg.device ? ' selected' : ''}>${esc(d.label || 'Audio input')}</option>`).join('');
  }

  // ---------- audio graph ----------
  async function start() {
    stop();
    // Two copies of the same input: the raw one is what the voice check and meter
    // look at (Windows-style noise removal would hide the static from them), and
    // the cleaned one is what you hear when "Clean up hiss" is on.
    const base = { deviceId: cfg.device ? { exact: cfg.device } : undefined, echoCancellation: false, autoGainControl: false, channelCount: 1 };
    const raw = await navigator.mediaDevices.getUserMedia({ audio: { ...base, noiseSuppression: false } });
    let clean = null;
    if (cfg.clean) {
      try { clean = await navigator.mediaDevices.getUserMedia({ audio: { ...base, noiseSuppression: true } }); } catch { clean = null; }
    }
    const ctx = new AudioContext({ latencyHint: 'interactive' });
    const rawSrc = ctx.createMediaStreamSource(raw);
    const playSrc = clean ? ctx.createMediaStreamSource(clean) : rawSrc;

    const band = (node, lo, hi) => {
      const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = lo; hp.Q.value = 0.7;
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = hi; lp.Q.value = 0.7;
      node.connect(hp); hp.connect(lp); return lp;
    };
    const wave = ctx.createAnalyser(); wave.fftSize = 1024;
    const analyser = ctx.createAnalyser(); analyser.fftSize = 1024; analyser.smoothingTimeConstant = 0.3;
    rawSrc.connect(wave);
    band(rawSrc, 280, 3300).connect(analyser);

    const voiced = cfg.clean ? band(playSrc, 280, 3300) : band(playSrc, 60, 12000);
    const delay = ctx.createDelay(1); delay.delayTime.value = LOOKAHEAD;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = cfg.even ? -34 : 0; comp.ratio.value = cfg.even ? 6 : 1;
    comp.knee.value = 8; comp.attack.value = 0.004; comp.release.value = 0.25;
    const makeup = ctx.createGain(); makeup.gain.value = cfg.even ? 2.2 : 1;
    const gate = ctx.createGain(); gate.gain.value = cfg.gate ? 0 : 1;
    const vol = ctx.createGain(); vol.gain.value = cfg.volume;
    const recDest = ctx.createMediaStreamDestination();
    voiced.connect(delay); delay.connect(comp); comp.connect(makeup); makeup.connect(gate);
    gate.connect(vol); vol.connect(ctx.destination);
    gate.connect(recDest);

    const streams = clean ? [raw, clean] : [raw];
    Object.assign(A, { ctx, stream: streams, nodes: { analyser, wave, gate, vol, recDest }, open: !cfg.gate, voiceRun: 0, quietMs: 0 });
    raw.getAudioTracks()[0].addEventListener('ended', () => { stop(); opts.toast('The audio input was unplugged or turned off.', 'bad'); });
    A.timer = setInterval(tick, FRAME_MS);
    render();
  }

  function stop() {
    if (A.recording) stopClip();
    clearInterval(A.timer); A.timer = null;
    for (const st of A.stream || []) st.getTracks().forEach((t) => t.stop());
    if (A.ctx) A.ctx.close().catch(() => {});
    Object.assign(A, { ctx: null, stream: null, nodes: null, open: false });
    render();
  }

  // ---------- voice check ----------
  const freq = new Float32Array(512);
  const samples = new Float32Array(1024);
  function features() {
    const { analyser, wave } = A.nodes;
    wave.getFloatTimeDomainData(samples);
    let sum = 0, peak = 0;
    for (const x of samples) { sum += x * x; const a = Math.abs(x); if (a > peak) peak = a; }
    const level = 10 * Math.log10(sum / samples.length + 1e-12);

    // Spectral flatness in the voice band: steady hiss is flat (~0.5+),
    // speech has strong peaks (~0.05–0.25).
    analyser.getFloatFrequencyData(freq);
    const binHz = A.ctx.sampleRate / analyser.fftSize;
    const lo = Math.ceil(300 / binHz), hi = Math.floor(3200 / binHz);
    let logSum = 0, linSum = 0, n = 0;
    for (let i = lo; i <= hi; i++) {
      const p = Math.pow(10, Math.max(freq[i], -140) / 10);
      logSum += Math.log(p + 1e-20); linSum += p; n++;
    }
    const flat = n ? Math.exp(logSum / n) / (linSum / n + 1e-20) : 1;
    return { level, peak, flat };
  }

  function setGate(open) {
    if (open === A.open) return;
    A.open = open;
    const g = A.nodes.gate.gain, t = A.ctx.currentTime;
    g.cancelScheduledValues(t);
    g.setTargetAtTime(open ? 1 : 0, t + (open ? LOOKAHEAD * 0.6 : 0), open ? 0.01 : 0.06);
    if (A.recording) { if (open) startClip(); else stopClip(); }
  }

  function tick() {
    if (!A.nodes) return;
    const f = features();
    A.level = f.level;
    A.flat = A.flat * 0.6 + f.flat * 0.4;
    A.peak = f.peak;
    if (cfg.gate) {
      const loud = f.level > FLOOR_DB;
      const voice = loud && A.flat < flatLimit();
      A.voiceRun = voice ? A.voiceRun + 1 : 0;
      if (voice) A.quietMs = 0; else A.quietMs += FRAME_MS;
      if (!A.open && A.voiceRun >= OPEN_FRAMES) setGate(true);
      else if (A.open && A.quietMs >= cfg.hold * 1000) setGate(false);
    } else if (!A.open) {
      setGate(true);
    }
    renderMeters();
  }

  // ---------- recording ----------
  function startClip() {
    if (A.rec || !A.nodes) return;
    const type = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : 'audio/webm';
    const rec = new MediaRecorder(A.nodes.recDest.stream, { mimeType: type, audioBitsPerSecond: 48000 });
    const chunks = [];
    const started = Date.now();
    rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
    rec.onstop = async () => {
      const ms = Date.now() - started;
      if (ms < 700 || !chunks.length) return; // too short to be a real call
      try {
        const buf = await new Blob(chunks, { type }).arrayBuffer();
        await window.api.invoke('recordings:save', new Uint8Array(buf), cfg.label || 'Radio', started);
        loadRecordings();
      } catch (e) { opts.toast(`Could not save the recording: ${e.message}`, 'bad'); }
    };
    rec.start(1000);
    A.rec = rec;
  }
  function stopClip() {
    if (!A.rec) return;
    try { A.rec.stop(); } catch {}
    A.rec = null;
  }
  function setRecording(on) {
    A.recording = on && !!A.nodes;
    if (A.recording) {
      A.recFrom = Date.now();
      A.recTimer = setInterval(renderRec, 500);
      if (A.open) startClip();
    } else {
      clearInterval(A.recTimer);
      stopClip();
    }
    renderRec();
  }

  // ---------- recordings list ----------
  let playing = null;
  async function loadRecordings() {
    let list = [];
    try { list = await window.api.invoke('recordings:list'); } catch (e) { opts.toast(e.message, 'bad'); }
    $('#recList').innerHTML = list.length ? list.map((r) => `<div class="list-item rec-item">
        <div><b>${esc(r.label)}</b><div class="hint">${new Date(r.time).toLocaleString()} · ${Math.max(1, Math.round(r.size / 1024))} KB</div></div>
        <div class="actions"><button class="ghost" data-play="${esc(r.path)}">Play</button>
        <button class="ghost danger" data-del="${esc(r.path)}" data-name="${esc(r.label)} ${esc(new Date(r.time).toLocaleString())}">Delete</button></div>
      </div>`).join('') : '<p class="hint">No recordings. Turn on Record while listening to save each call.</p>';
  }

  async function play(btn) {
    if (playing) {
      playing.audio.pause(); URL.revokeObjectURL(playing.url);
      const was = playing.btn; playing.btn.textContent = 'Play'; playing = null;
      if (was === btn) return;
    }
    try {
      const bytes = await window.api.invoke('recordings:read', btn.dataset.play);
      const url = URL.createObjectURL(new Blob([bytes], { type: 'audio/webm' }));
      const audio = new Audio(url);
      playing = { audio, url, btn };
      btn.textContent = 'Stop';
      audio.onended = () => { if (playing && playing.audio === audio) { btn.textContent = 'Play'; URL.revokeObjectURL(url); playing = null; } };
      await audio.play();
    } catch (e) { opts.toast(`Could not play it: ${e.message}`, 'bad'); }
  }

  // ---------- drawing ----------
  function renderMeters() {
    const pct = Math.max(0, Math.min(100, (A.level + 70) / 70 * 100));
    $('#levelBar').style.width = `${pct}%`;
    $('#clipMark').classList.toggle('on', A.peak > 0.97);
    const v = Math.max(0, Math.min(100, (1 - A.flat / 0.7) * 100));
    $('#voiceBar').style.width = A.level > FLOOR_DB ? `${v}%` : '0%';
    $('#voiceMark').style.left = `${Math.max(0, Math.min(100, (1 - flatLimit() / 0.7) * 100))}%`;
    const hint = A.peak > 0.97 ? 'Too loud: turn the radio volume down a little.'
      : A.level < -58 ? 'Very quiet: turn the radio volume up, or check the cable is in the radio\'s big jack.' : 'Level looks good.';
    $('#levelHint').textContent = hint;
    const st = $('#liveStatus');
    st.classList.toggle('voice', A.open && cfg.gate);
    $('#liveText').textContent = !cfg.gate ? 'Playing everything' : A.open ? 'Voice coming through' : 'Listening — static is muted';
  }

  function render() {
    const on = !!A.nodes;
    $('#listenBtn').textContent = on ? 'Stop listening' : 'Start listening';
    $('#recBtn').disabled = !on;
    $('#liveDot').classList.toggle('hidden', !on);
    $('#liveStatus').classList.toggle('on', on);
    if (!on) {
      $('#liveText').textContent = 'Not listening';
      $('#liveSub').textContent = 'Press Start listening.';
      $('#levelBar').style.width = '0%'; $('#voiceBar').style.width = '0%';
      $('#levelHint').innerHTML = '&nbsp;';
      $('#liveStatus').classList.remove('voice');
    } else {
      const label = $('#inputSelect').selectedOptions[0];
      $('#liveSub').textContent = `From ${label ? label.textContent : 'your audio input'}`;
    }
    if (!on && A.recording) setRecording(false);
    renderRec();
  }

  function renderRec() {
    const b = $('#recBtn');
    b.classList.toggle('on', A.recording);
    if (!A.recording) { $('#recLabel').textContent = 'Record'; return; }
    const s = Math.floor((Date.now() - A.recFrom) / 1000);
    $('#recLabel').textContent = `Recording ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }

  // ---------- controls ----------
  function toggleBtn(id, key, after) {
    const b = $(id);
    b.classList.toggle('on', cfg[key]);
    b.addEventListener('click', () => {
      cfg[key] = !cfg[key];
      store(key, cfg[key] ? 1 : 0);
      b.classList.toggle('on', cfg[key]);
      after();
    });
  }
  const restart = () => { if (A.nodes) start().catch((e) => { opts.toast(e.message, 'bad'); stop(); }); };

  function init(o) {
    opts = o;
    toggleBtn('#gateToggle', 'gate', () => {
      if (!A.nodes) return;
      A.voiceRun = 0; A.quietMs = 0;
      setGate(!cfg.gate);
    });
    toggleBtn('#cleanToggle', 'clean', restart);
    toggleBtn('#evenToggle', 'even', restart);

    $('#sensitivity').value = cfg.sens; $('#sensVal').textContent = cfg.sens;
    $('#sensitivity').addEventListener('input', (e) => { cfg.sens = Number(e.target.value); $('#sensVal').textContent = cfg.sens; store('sens', cfg.sens); });
    $('#hold').value = Math.round(cfg.hold * 10); $('#holdVal').textContent = `${cfg.hold.toFixed(1)} s`;
    $('#hold').addEventListener('input', (e) => { cfg.hold = Number(e.target.value) / 10; $('#holdVal').textContent = `${cfg.hold.toFixed(1)} s`; store('hold', e.target.value); });
    $('#volume').value = Math.round(cfg.volume * 100);
    $('#volume').addEventListener('input', (e) => {
      cfg.volume = Number(e.target.value) / 100; store('volume', e.target.value);
      if (A.nodes) A.nodes.vol.gain.setTargetAtTime(cfg.volume, A.ctx.currentTime, 0.02);
    });
    $('#chanLabel').value = cfg.label;
    $('#chanLabel').addEventListener('input', (e) => { cfg.label = e.target.value.trim(); store('label', cfg.label); });
    $('#inputSelect').addEventListener('change', (e) => { cfg.device = e.target.value; store('device', cfg.device); restart(); });

    $('#listenBtn').addEventListener('click', async () => {
      if (A.nodes) return stop();
      $('#listenBtn').disabled = true;
      try { await start(); } catch (e) {
        opts.toast(/Permission|NotAllowed/i.test(e.name + e.message) ? 'Windows blocked the microphone. Allow apps to use the microphone in Windows Settings → Privacy → Microphone.'
          : `Could not start listening: ${e.message}`, 'bad');
        stop();
      } finally { $('#listenBtn').disabled = false; }
    });
    $('#recBtn').addEventListener('click', () => setRecording(!A.recording));
    $('#revealRec').addEventListener('click', () => window.api.invoke('recordings:reveal'));
    $('#recList').addEventListener('click', (e) => {
      const p = e.target.closest('[data-play]');
      if (p) play(p);
      const d = e.target.closest('[data-del]');
      if (d && confirm(`Move this recording to the Recycle Bin?\n\n${d.dataset.name}`)) {
        window.api.invoke('recordings:delete', d.dataset.del).then(() => { opts.toast('Recording moved to the Recycle Bin.'); loadRecordings(); }, (err) => opts.toast(err.message, 'bad'));
      }
    });
    navigator.mediaDevices.addEventListener('devicechange', () => listInputs().catch(() => {}));
  }

  function show() {
    listInputs().catch((e) => opts.toast(e.message, 'bad'));
    loadRecordings();
    const names = (opts.getChannelNames() || []).filter(Boolean);
    $('#chanNames').innerHTML = [...new Set(names)].map((n) => `<option value="${esc(n)}">`).join('');
  }

  return { init, show, isListening: () => !!A.nodes };
})();
