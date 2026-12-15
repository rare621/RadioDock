// RadioDock - SPDX-License-Identifier: GPL-3.0-or-later
/* global Channels, Listen, RepeaterFinder */
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const S = {
  ports: [], port: localStorage.getItem('port') || '',
  models: [], model: null,
  radio: null,      // info from the engine: model, features, memories
  rows: [],         // channel rows being edited
  dirty: false,
  busy: false,
};

// ---------- helpers ----------
function toast(text, kind = '') {
  const t = $('#toast');
  t.textContent = text; t.className = `toast ${kind}`;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => t.classList.add('hidden'), 4200);
}

async function busy(title, fn, cancellable = false) {
  S.busy = true;
  $('#busyCancel').classList.toggle('hidden', !cancellable);
  $('#busyCancel').disabled = false;
  $('#busyCancel').textContent = 'Cancel';
  $('#busyTitle').textContent = title;
  $('#busyMsg').textContent = '';
  $('#busyBar').style.width = '0%';
  $('#busySheet').classList.remove('hidden');
  try { return await fn(); } finally {
    S.busy = false;
    $('#busySheet').classList.add('hidden');
    updateButtons();
  }
}

$('#busyCancel').addEventListener('click', () => {
  $('#busyCancel').disabled = true;
  $('#busyCancel').textContent = 'Stopping…';
  window.api.invoke('radio:cancel').catch(() => {});
});

window.api.onProgress((p) => {
  if (typeof p.pct === 'number') $('#busyBar').style.width = `${Math.max(2, p.pct)}%`;
  if (p.msg) $('#busyMsg').textContent = p.msg;
});

function modelLabel(m) { return m ? `${m.vendor} ${m.model}${m.variant ? ' ' + m.variant : ''}` : ''; }

// ---------- tabs ----------
function show(view) {
  document.body.dataset.view = view;
  for (const b of document.querySelectorAll('.tab')) b.classList.toggle('active', b.dataset.view === view);
  for (const v of document.querySelectorAll('.view')) v.classList.toggle('hidden', v.id !== `view-${view}`);
  const active = document.querySelector('.tab.active');
  const ind = $('#tabIndicator');
  ind.style.width = `${active.offsetWidth}px`;
  ind.style.transform = `translateX(${active.offsetLeft - 4}px)`;
  if (view === 'backups') loadBackups();
  if (view === 'repeaters') RepeaterFinder.show();
  if (view === 'listen') Listen.show();
}
for (const b of document.querySelectorAll('.tab')) b.addEventListener('click', () => show(b.dataset.view));

// ---------- step by step ----------
S.step = 1;
function goStep(n) {
  S.step = n;
  for (const el of document.querySelectorAll('.wiz-step')) el.classList.toggle('hidden', Number(el.dataset.step) !== n);
  for (const li of document.querySelectorAll('#stepper li')) {
    const k = Number(li.dataset.step);
    li.classList.toggle('on', k === n);
    li.classList.toggle('done', k < n);
  }
  if (n === 3 && S.model) $('#readSub').textContent = `We'll read your ${modelLabel(S.model)} and save a backup first, so you can always go back.`;
  updateButtons();
}
document.addEventListener('click', (e) => {
  const g = e.target.closest('[data-goto]');
  if (g) { e.preventDefault(); goStep(Number(g.dataset.goto)); }
  const li = e.target.closest('#stepper li.done');
  if (li) goStep(Number(li.dataset.step));
});
$('#cableNext').addEventListener('click', () => goStep(2));
$('#radioNext').addEventListener('click', () => goStep(3));
$('#goChannels').addEventListener('click', () => show('channels'));
$('#goSettings').addEventListener('click', () => show('settings'));

// ---------- cable ----------
async function loadPorts(quiet) {
  try { S.ports = await window.api.invoke('radio:ports'); } catch (e) { if (!quiet) toast(e.message, 'bad'); return; }
  const sel = $('#portSelect');
  const cables = S.ports.filter((p) => p.likelyCable);
  if (!S.ports.some((p) => p.device === S.port)) S.port = (cables[0] || S.ports.find((p) => p.usb) || S.ports[0] || {}).device || '';
  sel.innerHTML = S.ports.length
    ? S.ports.map((p) => `<option value="${esc(p.device)}" ${p.device === S.port ? 'selected' : ''}>${esc(p.description)}${p.likelyCable ? ' - radio cable' : ''}</option>`).join('')
    : '<option value="">No cable found</option>';
  const cur = S.ports.find((p) => p.device === S.port);
  const found = cur && cur.likelyCable;
  $('#portHint').className = `wiz-status ${found ? 'good' : S.ports.length ? '' : 'waiting'}`;
  $('#portHint').innerHTML = !S.ports.length
    ? '<b>Waiting for the cable…</b><br>Plug it into a USB port. If nothing shows up, the cable\'s driver may need installing.'
    : found ? `<b>Found your cable</b><br>${esc(cur.chip)} programming cable on ${esc(cur.device)}`
      : '<b>Pick your cable below</b><br>We couldn\'t tell which port is the radio cable.';
  updateButtons();
}
$('#portSelect').addEventListener('change', (e) => { S.port = e.target.value; localStorage.setItem('port', S.port); loadPorts(true); });
$('#portRefresh').addEventListener('click', () => loadPorts());
setInterval(() => { if (!S.busy) loadPorts(true); }, 4000);

// ---------- radio model ----------
function setModel(m) {
  S.model = m;
  if (m) localStorage.setItem('model', m.id);
  $('#modelPicked').innerHTML = m ? `<b>${esc(modelLabel(m))}</b>` : 'No radio chosen yet';
  updateButtons();
}

// Brand list on the left, that brand's radios on the right. Typing searches
// every brand.
S.brand = '';
const TOP_BRANDS = ['Baofeng', 'Radioddity', 'BTECH', 'Quansheng', 'TIDRADIO', 'Retevis', 'Yaesu', 'Icom', 'Kenwood', 'Wouxun', 'AnyTone', 'Midland'];
function renderBrands() {
  const counts = {};
  for (const m of S.models) counts[m.vendor] = (counts[m.vendor] || 0) + 1;
  const all = Object.keys(counts).sort((x, y) => x.toLowerCase().localeCompare(y.toLowerCase()));
  const top = TOP_BRANDS.filter((b) => counts[b]);
  const item = (b, label, n) => `<button class="brand-item ${S.brand === b ? 'on' : ''}" data-brand="${esc(b)}">${esc(label)}<span>${n}</span></button>`;
  $('#brandList').innerHTML = item('', 'Popular', S.models.filter((m) => m.popular).length)
    + '<div class="brand-head">Common brands</div>' + top.map((b) => item(b, b, counts[b])).join('')
    + '<div class="brand-head">All brands</div>' + all.map((b) => item(b, b, counts[b])).join('');
}
function renderModelList(filter = '') {
  const words = filter.toLowerCase().split(/s+/).filter(Boolean);
  let list;
  if (words.length) {
    list = S.models.filter((m) => {
      const hay = `${m.vendor} ${m.model} ${m.variant}`.toLowerCase().replace(/[-_]/g, '');
      return words.every((w) => hay.includes(w.replace(/[-_]/g, '')));
    });
  } else if (S.brand) {
    list = S.models.filter((m) => m.vendor === S.brand)
      .sort((x, y) => x.model.localeCompare(y.model, undefined, { numeric: true }));
  } else {
    list = S.models.filter((m) => m.popular);
  }
  for (const b of document.querySelectorAll('.brand-item')) b.classList.toggle('on', !words.length && b.dataset.brand === S.brand);
  $('#modelList').innerHTML = list.slice(0, 300).map((m) => `<button class="model-item" data-id="${esc(m.id)}">
      <span class="vendor">${esc(m.vendor)}</span><span class="name">${esc(m.model)} ${esc(m.variant)}</span>${m.popular ? '<span class="pill">Popular</span>' : ''}
    </button>`).join('') || '<p class="hint">No radio matches that. Try just the model number.</p>';
}
$('#brandList').addEventListener('click', (e) => {
  const b = e.target.closest('[data-brand]');
  if (!b) return;
  S.brand = b.dataset.brand;
  $('#modelSearch').value = '';
  renderModelList();
  $('#modelList').scrollTop = 0;
});
async function ensureModels() {
  if (!S.models.length) S.models = await window.api.invoke('radio:models');
}
$('#pickBtn').addEventListener('click', async () => {
  try { await ensureModels(); } catch (e) { return toast(e.message, 'bad'); }
  $('#pickerSheet').classList.remove('hidden');
  $('#modelSearch').value = '';
  renderBrands();
  renderModelList();
  $('#modelSearch').focus();
});
$('#modelSearch').addEventListener('input', (e) => renderModelList(e.target.value));
$('#pickerClose').addEventListener('click', () => $('#pickerSheet').classList.add('hidden'));
$('#modelList').addEventListener('click', (e) => {
  const b = e.target.closest('.model-item');
  if (!b) return;
  setModel(S.models.find((m) => m.id === b.dataset.id));
  $('#pickerSheet').classList.add('hidden');
});

// ---------- "get your radio ready" check ----------
function radioReady(title, note) {
  // The radio's own instructions (some need buttons pressed) always show.
  const driver = typeof note === 'object' && note !== null ? note : { text: note || '', hasSteps: false };
  if (!driver.text && localStorage.getItem('skipPrep') === '1') return Promise.resolve(true);
  $('#prepTitle').textContent = driver.hasSteps ? 'Before using your radio' : title;
  $('#prepChecklist').classList.toggle('hidden', driver.hasSteps);
  $('#prepNote').textContent = driver.text;
  $('#prepNote').classList.toggle('hidden', !driver.text);
  $('#prepSkipLabel').classList.toggle('hidden', !!driver.text);
  $('#prepSkip').checked = false;
  $('#prepSheet').classList.remove('hidden');
  return new Promise((resolve) => {
    const done = (ok) => {
      $('#prepSheet').classList.add('hidden');
      if (ok && $('#prepSkip').checked) localStorage.setItem('skipPrep', '1');
      $('#prepGo').onclick = $('#prepCancel').onclick = null;
      resolve(ok);
    };
    $('#prepGo').onclick = () => done(true);
    $('#prepCancel').onclick = () => done(false);
    $('#prepGo').focus();
  });
}

$('#detectBtn').addEventListener('click', async () => {
  if (!S.port) return toast('Plug in the programming cable first.', 'bad');
  if (!await radioReady('Before we look for your radio')) return;
  try {
    const r = await busy('Finding your radio…', () => window.api.invoke('radio:detect', S.port), true);
    if (r.cancelled) return toast('Stopped looking for the radio.');
    if (!r.found) {
      toast('No answer from the radio. Check it is on and the cable is pushed in all the way, or choose it from the list.', 'bad');
      return;
    }
    setModel(r.candidates[0]);
    if (r.candidates.length > 1) {
      $('#modelPicked').innerHTML = `<b>${esc(modelLabel(r.candidates[0]))}</b>
        <div class="hint">Radios that answer the same way: ${r.candidates.slice(1, 6).map((c) => `<a href="#" data-pick="${esc(c.id)}">${esc(modelLabel(c))}</a>`).join(', ')}</div>`;
      S.candidates = r.candidates;
    }
    if (r.unsure) toast(`Something answered that might be a ${modelLabel(r.candidates[0])}. If that's wrong, choose your radio from the list.`);
    else toast(`Found it: ${modelLabel(r.candidates[0])}`, 'good');
  } catch (e) { toast(e.message, 'bad'); }
});
$('#modelPicked').addEventListener('click', (e) => {
  const a = e.target.closest('[data-pick]');
  if (!a) return;
  e.preventDefault();
  const m = (S.candidates || []).find((c) => c.id === a.dataset.pick);
  if (m) setModel(m);
});

// What the radio's driver says to do before reading or sending.
async function driverNote(model, which) {
  try {
    const p = await window.api.invoke('radio:prompts', model.id);
    const steps = which === 'read' ? p.preDownload : p.preUpload;
    return {
      text: [p.experimental && `Note: ${p.experimental}`, p.info, steps].filter(Boolean).join('\n\n'),
      hasSteps: !!steps,
    };
  } catch { return { text: '', hasSteps: false }; }
}

// ---------- read / open ----------
function loaded(info, how) {
  S.radio = info;
  S.rows = info.memories.filter((m) => !m.empty && !m.error).map(Channels.toRow);
  S.dirty = false;
  const n = S.rows.length;
  $('#loadedCard').innerHTML = `<h1>${esc(modelLabel(info.model))} is ready</h1>
    <p class="sub">${n} channel${n === 1 ? '' : 's'} ${how}.</p>
    ${info.backup ? `<p class="hint">Backup saved: ${esc(info.backup.split(/[\\/]/).pop())}</p>` : ''}`;
  goStep(4);
  if (!S.model || S.model.id !== info.model.id) setModel(info.model);
  renderChannels();
  loadSettings();
}

$('#readBtn').addEventListener('click', async () => {
  if (!await radioReady('Before reading your radio', await driverNote(S.model, 'read'))) return;
  try {
    const info = await busy(`Reading ${modelLabel(S.model)}…`, () => window.api.invoke('radio:download', S.port, S.model.id));
    loaded(info, 'read from the radio');
    toast('Got the channels from your radio.', 'good');
  } catch (e) { toast(e.message, 'bad'); }
});
async function openFile(file) {
  try {
    const info = await window.api.invoke('file:open', file);
    if (!info) return;
    loaded(info, 'from a file');
    show('channels');
  } catch (e) { toast(e.message, 'bad'); }
}
$('#openBtn').addEventListener('click', () => openFile());

// ---------- channels ----------
const TONES = [67.0, 69.3, 71.9, 74.4, 77.0, 79.7, 82.5, 85.4, 88.5, 91.5, 94.8, 97.4, 100.0, 103.5, 107.2, 110.9, 114.8, 118.8, 123.0, 127.3, 131.8, 136.5, 141.3, 146.2, 151.4, 156.7, 159.8, 162.2, 165.5, 167.9, 171.3, 173.8, 177.3, 179.9, 183.5, 186.2, 189.9, 192.8, 196.6, 199.5, 203.5, 206.5, 210.7, 218.1, 225.7, 229.1, 233.6, 241.8, 250.3, 254.1];

function rowProblems(r) { return Channels.checkRow(r, S.radio && S.radio.features); }

function renderChannels() {
  const f = S.radio && S.radio.features;
  $('#chTitle').textContent = S.radio ? modelLabel(S.radio.model) : 'Channels';
  $('#chSub').textContent = S.radio
    ? `${S.rows.length} channels${f && f.nameLength ? ` · names up to ${f.nameLength} letters` : ''}${S.dirty ? ' · changes not sent yet' : ''}`
    : 'Read a radio or open a file first.';
  const tones = (f && f.tones && f.tones.length ? f.tones : TONES);
  const power = (f && f.power) || [];
  const modes = ((f && f.modes) || []).filter((m) => m === 'FM' || m === 'NFM');
  $('#chBody').innerHTML = S.rows.map((r, i) => {
    const probs = rowProblems(r);
    const bad = probs.find((p) => p.level === 'error');
    const L = (f) => ((r.locked || []).includes(f) ? 'disabled title="This radio fixes this for this channel"' : '');
    return `<tr data-i="${i}" draggable="true" class="${bad ? 'has-error' : ''}">
      <td class="grip" title="Drag to move">⋮⋮</td>
      <td class="num">${r.number}</td>
      <td><input class="name" data-k="name" ${L('name')} value="${esc(r.name)}" maxlength="${f && f.nameLength ? Math.max(f.nameLength, 1) : 16}" spellcheck="false"></td>
      <td><input class="freq" data-k="rx" ${L('freq')} value="${esc(r.rx)}" spellcheck="false"></td>
      <td><div class="seg" data-k="kind">
        ${['talk', 'repeater', 'listen'].map((k) => `<button data-v="${k}" ${L('duplex')} class="${r.kind === k ? 'on' : ''}">${{ talk: 'Talk', repeater: 'Repeater', listen: 'Listen' }[k]}</button>`).join('')}
      </div></td>
      <td>${r.kind === 'repeater' ? `<input class="freq" data-k="tx" ${L('offset')} value="${esc(r.tx)}" spellcheck="false">` : '<span class="muted">-</span>'}</td>
      <td>${r.advanced ? '<span class="muted" title="Set in another program; kept as it is">Advanced</span>'
        : `<select data-k="tone" ${L('tmode')}><option value="">None</option>${tones.map((t) => `<option ${Number(r.tone) === t ? 'selected' : ''}>${t.toFixed(1)}</option>`).join('')}</select>`}</td>
      <td>${power.length ? `<select data-k="power" ${L('power')}>${power.map((p) => `<option ${p === r.power ? 'selected' : ''}>${esc(p)}</option>`).join('')}</select>` : '<span class="muted">-</span>'}</td>
      <td>${modes.length > 1 ? `<select data-k="mode" ${L('mode')}>${modes.map((m) => `<option value="${m}" ${m === r.mode ? 'selected' : ''}>${m === 'NFM' ? 'Narrow' : 'Wide'}</option>`).join('')}</select>` : `<span class="muted">${esc(r.mode || '')}</span>`}</td>
      <td><button class="icon-btn" data-del ${L('empty')} title="Remove channel">✕</button></td>
    </tr>${probs.length ? `<tr class="probs"><td></td><td colspan="9">${probs.map((p) => `<span class="${p.level}">${esc(p.message)}</span>`).join('')}</td></tr>` : ''}`;
  }).join('');
  updateButtons();
}

function changed() { S.dirty = true; renderChannels(); }

$('#chBody').addEventListener('change', (e) => {
  const tr = e.target.closest('tr[data-i]');
  if (!tr) return;
  const r = S.rows[Number(tr.dataset.i)];
  const k = e.target.dataset.k;
  if (!k) return;
  r[k] = e.target.value;
  changed();
});
$('#chBody').addEventListener('click', (e) => {
  const tr = e.target.closest('tr[data-i]');
  if (!tr) return;
  const i = Number(tr.dataset.i);
  const segBtn = e.target.closest('.seg button');
  if (segBtn && !segBtn.disabled) {
    const r = S.rows[i];
    r.kind = segBtn.dataset.v;
    if (r.kind === 'repeater' && !r.tx) {
      const rx = Channels.parseMHz(r.rx);
      // GMRS repeaters listen 5 MHz up; ham 2 m is +/-0.6, 70 cm is +5.
      if (rx) r.tx = Channels.fmtMHz(rx >= 400e6 ? rx + 5e6 : rx + 0.6e6);
    }
    return changed();
  }
  if (e.target.closest('[data-del]:not([disabled])')) {
    S.rows.splice(i, 1);
    changed();
  }
});

// Drag to reorder: the set of channel numbers stays, the order changes.
let dragFrom = null;
$('#chBody').addEventListener('dragstart', (e) => {
  const tr = e.target.closest('tr[data-i]');
  if (!tr || e.target.tagName === 'INPUT') return;
  dragFrom = Number(tr.dataset.i);
  tr.classList.add('dragging');
});
$('#chBody').addEventListener('dragover', (e) => { if (dragFrom != null) e.preventDefault(); });
$('#chBody').addEventListener('drop', (e) => {
  e.preventDefault();
  const tr = e.target.closest('tr[data-i]');
  if (dragFrom == null || !tr) return;
  const to = Number(tr.dataset.i);
  const numbers = S.rows.map((r) => r.number);
  const [moved] = S.rows.splice(dragFrom, 1);
  S.rows.splice(to, 0, moved);
  S.rows = Channels.renumber(S.rows, numbers);
  dragFrom = null;
  changed();
});
$('#chBody').addEventListener('dragend', () => { dragFrom = null; });

$('#addBtn').addEventListener('click', () => {
  const f = S.radio.features;
  const n = Channels.freeNumber(S.rows, f);
  if (n == null) return toast('This radio has no free channel slots left.', 'bad');
  S.rows.push({ number: n, name: '', rx: '', kind: 'talk', tx: '', tone: '', toneMode: 'TSQL', advanced: false,
    power: f.power[0] || null, mode: f.modes.includes('FM') ? 'FM' : f.modes[0] });
  S.rows.sort((a, b) => a.number - b.number);
  changed();
  const inputs = document.querySelectorAll('#chBody tr[data-i] input.name');
  const idx = S.rows.findIndex((r) => r.number === n);
  if (inputs[idx]) inputs[idx].focus();
});

$('#allHighBtn').addEventListener('click', () => {
  const p = S.radio.features.power;
  if (!p.length) return;
  const high = p.find((x) => /high/i.test(x)) || p[0];
  for (const r of S.rows) r.power = high;
  changed();
  toast(`All channels set to ${high} power.`);
});

async function pushChannels() {
  const errors = S.rows.filter((r) => rowProblems(r).some((p) => p.level === 'error'));
  if (errors.length) throw new Error(`Fix the ${errors.length} channel${errors.length === 1 ? '' : 's'} marked in red first.`);
  const mems = S.rows.map((r) => Channels.fromRow(r, S.radio.features));
  const info = await window.api.invoke('radio:setMemories', mems);
  const bad = (info.problems || []).filter((p) => p.level === 'error');
  if (bad.length) {
    S.radio = info;
    throw new Error(`The radio refused channel ${bad.map((b) => b.number).join(', ')}: ${bad[0].messages[0]}`);
  }
  S.radio = info;
  return info;
}

$('#sendBtn').addEventListener('click', async () => {
  if (!S.port) return toast('Plug in the programming cable first.', 'bad');
  if (!await radioReady('Before sending to your radio', await driverNote(S.radio.model, 'send'))) return;
  try {
    await busy(`Sending to ${modelLabel(S.radio.model)}…`, async () => {
      await pushChannels();
      await window.api.invoke('radio:upload', S.port);
    });
    S.dirty = false;
    S.settingsChanged.clear();
    renderChannels();
    renderSettings();
    toast('Done! Your radio has the new channels.', 'good');
  } catch (e) { toast(e.message, 'bad'); }
});

$('#saveBtn').addEventListener('click', async () => {
  try {
    await pushChannels();
    const r = await window.api.invoke('file:save', modelLabel(S.radio.model));
    if (r) toast(`Saved ${r.path.split(/[\\/]/).pop()}`, 'good');
  } catch (e) { toast(e.message, 'bad'); }
});

// ---------- backups ----------
async function loadBackups() {
  let list = [];
  try { list = await window.api.invoke('backups:list'); } catch (e) { toast(e.message, 'bad'); }
  $('#backupList').innerHTML = list.length ? list.map((b) => `<div class="list-item">
      <div><b>${esc(b.name.replace(/_\d{8}-\d{6}\.img$/, '').replace(/[_-]+/g, ' '))}</b>
      <div class="hint">${new Date(b.time).toLocaleString()}</div></div>
      <div class="actions"><button class="ghost" data-open="${esc(b.path)}">Open</button>
      <button class="ghost danger" data-delete="${esc(b.path)}" data-name="${esc(b.name)}">Delete</button></div>
    </div>`).join('') : '<p class="hint">No backups yet. They appear here after you read a radio.</p>';
}
$('#backupList').addEventListener('click', (e) => {
  const b = e.target.closest('[data-open]');
  if (b) openFile(b.dataset.open);
  const d = e.target.closest('[data-delete]');
  if (d && confirm(`Move this backup to the Recycle Bin?\n\n${d.dataset.name}\n\nYou can get it back from the Recycle Bin.`)) {
    window.api.invoke('backups:delete', d.dataset.delete).then(() => { toast('Backup moved to the Recycle Bin.'); loadBackups(); }, (err) => toast(err.message, 'bad'));
  }
});
$('#revealBackups').addEventListener('click', () => window.api.invoke('backups:reveal'));

// ---------- settings ----------
S.settings = [];
S.settingsChanged = new Set();
async function loadSettings() {
  S.settings = [];
  S.settingsChanged = new Set();
  if (S.radio && S.radio.features.hasSettings) {
    try { S.settings = await window.api.invoke('radio:getSettings'); } catch (e) { toast(`Could not load settings: ${e.message}`, 'bad'); }
  }
  renderSettings();
}

function settingControl(s, v) {
  const attrs = `data-id="${esc(s.id)}" data-index="${v.index}" ${v.mutable ? '' : 'disabled'}`;
  if (v.type === 'bool') return `<button class="toggle ${v.value ? 'on' : ''}" ${attrs} data-type="bool" title="${v.value ? 'On' : 'Off'}"></button>`;
  if (v.type === 'list') return `<select ${attrs}>${v.options.map((o) => `<option ${o === v.value ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`;
  if (v.type === 'int' || v.type === 'float') return `<input type="number" ${attrs} value="${v.value ?? ''}" min="${v.min}" max="${v.max}" step="${v.type === 'int' ? (v.step || 1) : 'any'}">`;
  return `<input ${attrs} value="${esc(v.value)}" ${v.maxlength ? `maxlength="${v.maxlength}"` : ''} spellcheck="false">`;
}

function renderSettings() {
  const q = ($('#setSearch').value || '').trim().toLowerCase();
  const match = (s) => !q || `${s.name} ${s.doc || ''} ${s.id}`.toLowerCase().includes(q);
  let shown = 0;
  const rows = (items) => items.map((it) => {
    if (it.kind === 'group') {
      const inner = rows(it.items);
      return inner ? `<h4>${esc(it.name)}</h4>${inner}` : '';
    }
    if (!match(it)) return '';
    shown++;
    const locked = it.values.every((v) => !v.mutable);
    return `<div class="set-row ${locked ? 'locked' : ''} ${S.settingsChanged.has(it.id) ? 'changed' : ''}">
      <div class="label"><b>${esc(it.name)}</b>${it.doc ? `<div class="doc">${esc(it.doc)}</div>` : ''}</div>
      <div class="ctrls">${it.values.map((v) => settingControl(it, v)).join('')}</div>
    </div>`;
  }).join('');
  // One tab per settings group; a search looks through all of them.
  if (!S.settings.some((g) => g.id === S.setTab)) S.setTab = S.settings[0] && S.settings[0].id;
  $('#setTabs').innerHTML = S.settings.length > 1 ? S.settings.map((g) => `<button class="set-tab ${g.id === S.setTab && !q ? 'on' : ''}" data-tab="${esc(g.id)}">${esc(g.name.replace(/ Settings$/i, ''))}</button>`).join('') : '';
  const html = S.settings.filter((g) => q || g.id === S.setTab).map((g) => {
    const inner = rows(g.items);
    return inner ? `<div class="set-group"><h3>${esc(g.name)}</h3>${inner}</div>` : '';
  }).join('');
  $('#setBody').innerHTML = html || `<p class="hint">${!S.radio ? 'Read a radio or open a file first.' : !S.radio.features.hasSettings ? "This radio has no extra settings CHIRP can change." : 'No setting matches that.'}</p>`;
  $('#setSub').textContent = S.radio
    ? `${modelLabel(S.radio.model)} · ${shown} settings${S.settingsChanged.size ? ` · ${S.settingsChanged.size} changed, not sent yet` : ''}`
    : 'Read a radio or open a file first.';
}
$('#setSearch').addEventListener('input', renderSettings);
$('#setTabs').addEventListener('click', (e) => {
  const b = e.target.closest('[data-tab]');
  if (!b) return;
  S.setTab = b.dataset.tab;
  $('#setSearch').value = '';
  renderSettings();
  $('#view-settings').scrollIntoView ? $('.content').scrollTo({ top: 0 }) : null;
});

function findSetting(id, items = S.settings) {
  for (const it of items) {
    if (it.id === id && it.kind === 'setting') return it;
    if (it.kind === 'group') { const f = findSetting(id, it.items); if (f) return f; }
  }
  return null;
}

async function changeSetting(el, value) {
  const s = findSetting(el.dataset.id);
  if (s && s.warning && String(value) !== String(s.safeValue) && !confirm(s.warning)) { renderSettings(); return; }
  try {
    S.settings = await window.api.invoke('radio:setSettings', [{ id: el.dataset.id, index: Number(el.dataset.index), value }]);
    S.settingsChanged.add(el.dataset.id);
    S.dirty = true;
    renderChannels();
  } catch (e) { toast(e.message, 'bad'); }
  renderSettings();
}
$('#setBody').addEventListener('click', (e) => {
  const t = e.target.closest('.toggle');
  if (t && !t.disabled) changeSetting(t, !t.classList.contains('on'));
});
$('#setBody').addEventListener('change', (e) => {
  const el = e.target;
  if (!el.dataset.id) return;
  changeSetting(el, el.type === 'number' ? Number(el.value) : el.value);
});
$('#sendBtn2').addEventListener('click', () => $('#sendBtn').click());

// ---------- misc ----------
document.addEventListener('click', (e) => {
  const a = e.target.closest('[data-link]');
  if (a) { e.preventDefault(); window.api.invoke('link:open', a.dataset.link); }
});
window.api.onCloseRequest(() => {
  if (!S.dirty || confirm('You have channel changes that have not been saved or sent to your radio. Close RadioDock anyway?'))
    window.api.invoke('window:close').catch(() => {});
});

Listen.init({ toast, getChannelNames: () => S.rows.map((r) => r.name) });

RepeaterFinder.init({
  getRadio: () => S.radio,
  getRows: () => S.rows,
  setRows: (rows) => { S.rows = rows; changed(); },
  showChannels: () => show('channels'),
  toast,
  channels: Channels,
});

function updateButtons() {
  const has = !!S.radio;
  $('#readBtn').disabled = !S.port || !S.model || S.busy;
  $('#cableNext').disabled = !S.port;
  $('#radioNext').disabled = !S.model;
  $('#detectBtn').disabled = !S.port || S.busy;
  $('#sendBtn').disabled = !has || !S.port || S.busy;
  $('#sendBtn2').disabled = $('#sendBtn').disabled;
  $('#saveBtn').disabled = !has || S.busy;
  $('#addBtn').disabled = !has;
  $('#allHighBtn').disabled = !has || !(S.radio.features.power || []).length;
}

(async function init() {
  show('radio');
  goStep(1);
  loadPorts(true);
  try {
    const ready = await window.api.invoke('engine:ready');
    $('#engineInfo').textContent = `Radio engine ready: ${ready.drivers} radio drivers loaded.`;
    await ensureModels();
    const last = localStorage.getItem('model');
    if (last) setModel(S.models.find((m) => m.id === last) || null);
  } catch (e) {
    toast(e.message, 'bad');
    $('#engineInfo').textContent = e.message;
  }
})();
