// RadioDock - an easy radio programmer built on CHIRP's drivers
// Copyright (C) 2026 RadioDock contributors
// SPDX-License-Identifier: GPL-3.0-or-later
const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const readline = require('readline');

let win = null;
let bridge = null;
let nextId = 1;
const pending = new Map();
let bridgeReady = null;

// The Python that runs CHIRP's drivers: the one shipped with the app, then a
// development virtualenv, then whatever Python the PC has.
function pythonCommand() {
  if (process.env.RADIODOCK_PYTHON) return [process.env.RADIODOCK_PYTHON, []];
  const shipped = process.resourcesPath && path.join(process.resourcesPath, 'python', 'python.exe');
  if (shipped && fs.existsSync(shipped)) return [shipped, []];
  const venv = path.join(__dirname, '.venv', 'Scripts', 'python.exe');
  if (fs.existsSync(venv)) return [venv, []];
  return ['py', ['-3']];
}

function bridgeScript() {
  const shipped = process.resourcesPath && path.join(process.resourcesPath, 'backend', 'bridge.py');
  if (app.isPackaged && shipped && fs.existsSync(shipped)) return shipped;
  return path.join(__dirname, 'backend', 'bridge.py');
}

function chirpDir() {
  const shipped = process.resourcesPath && path.join(process.resourcesPath, 'chirp');
  if (app.isPackaged && shipped && fs.existsSync(shipped)) return shipped;
  return path.join(__dirname, 'vendor', 'chirp');
}

function startBridge() {
  const [cmd, pre] = pythonCommand();
  bridge = spawn(cmd, [...pre, bridgeScript()], {
    windowsHide: true,
    env: { ...process.env, RADIODOCK_CHIRP: chirpDir(), PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1' },
  });
  bridgeReady = new Promise((resolve, reject) => {
    const rl = readline.createInterface({ input: bridge.stdout });
    rl.on('line', (line) => {
      let msg;
      try { msg = JSON.parse(line); } catch { return; }
      if (msg.event === 'ready') return resolve(msg);
      if (msg.event === 'progress') {
        if (win) win.webContents.send('progress', msg);
        return;
      }
      const p = pending.get(msg.id);
      if (!p) return;
      pending.delete(msg.id);
      if (msg.ok) p.resolve(msg.result); else p.reject(new Error(msg.error));
    });
    bridge.on('error', (e) => reject(new Error(`Could not start the radio engine (Python): ${e.message}`)));
    bridge.on('exit', (code) => {
      for (const p of pending.values()) p.reject(new Error('The radio engine stopped unexpectedly.'));
      pending.clear();
      bridge = null;
      reject(new Error(`The radio engine exited (${code}).`));
    });
  });
  // Engine messages go to a log file too, so a failure can be looked at later.
  const logFile = path.join(app.getPath('userData'), 'engine.log');
  try { if (fs.statSync(logFile).size > 2e6) fs.unlinkSync(logFile); } catch {}
  bridge.stderr.on('data', (d) => { process.stderr.write(d); try { fs.appendFileSync(logFile, d); } catch {} });
}

async function call(cmd, args = {}) {
  if (!bridge) startBridge();
  await bridgeReady;
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    bridge.stdin.write(JSON.stringify({ id, cmd, args }) + '\n');
  });
}

const backupDir = () => path.join(app.getPath('documents'), 'RadioDock', 'Backups');
const profileDir = () => path.join(app.getPath('documents'), 'RadioDock', 'Radios');
const recordingDir = () => path.join(app.getPath('documents'), 'RadioDock', 'Recordings');

function handle(name, fn) {
  ipcMain.handle(name, async (_e, ...args) => {
    try { return { ok: true, value: await fn(...args) }; } catch (e) { return { ok: false, error: e.message }; }
  });
}

handle('engine:ready', async () => { if (!bridge) startBridge(); return bridgeReady; });
handle('radio:models', () => call('models'));
handle('radio:ports', () => call('ports'));
handle('radio:detect', (port) => call('detect', { port }));
handle('radio:download', (port, model) => call('download', { port, model, backupDir: backupDir() }));
handle('radio:upload', (port) => call('upload', { port }));
handle('radio:setMemories', (memories) => call('setMemories', { memories }));
handle('radio:check', (mem) => call('check', mem));
handle('radio:info', () => call('info'));
handle('file:open', async (file) => {
  if (!file) {
    const r = await dialog.showOpenDialog(win, {
      title: 'Open a radio file', defaultPath: profileDir(),
      filters: [{ name: 'Radio files', extensions: ['img'] }, { name: 'All files', extensions: ['*'] }],
      properties: ['openFile'],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    file = r.filePaths[0];
  }
  return call('open', { path: file });
});
handle('file:save', async (suggested) => {
  fs.mkdirSync(profileDir(), { recursive: true });
  const r = await dialog.showSaveDialog(win, {
    title: 'Save radio file',
    defaultPath: path.join(profileDir(), (suggested || 'My radio').replace(/[\\/:*?"<>|]/g, '-') + '.img'),
    filters: [{ name: 'Radio files', extensions: ['img'] }],
  });
  if (r.canceled || !r.filePath) return null;
  return call('save', { path: r.filePath });
});
handle('backups:list', () => {
  const dir = backupDir();
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => /\.img$/i.test(n)); } catch {}
  return names.map((n) => {
    const st = fs.statSync(path.join(dir, n));
    return { name: n, path: path.join(dir, n), time: st.mtimeMs, size: st.size };
  }).sort((a, b) => b.time - a.time);
});
handle('backups:delete', async (file) => {
  // Only files in the backups folder, and only to the Recycle Bin (undoable).
  const full = path.resolve(file);
  if (path.dirname(full) !== path.resolve(backupDir())) throw new Error('That file is not a backup.');
  await shell.trashItem(full);
  return true;
});
// ---------- recordings from the Listen tab (only made while Record is on) ----------
function inRecordings(file) {
  const full = path.resolve(String(file || ''));
  if (path.dirname(full) !== path.resolve(recordingDir()) || !/\.webm$/i.test(full)) throw new Error('That file is not a recording.');
  return full;
}
handle('recordings:save', (bytes, label, startedAt) => {
  const data = Buffer.from(bytes);
  if (!data.length || data.length > 64e6) throw new Error('That recording is empty or too large.');
  const d = new Date(Number(startedAt) || Date.now());
  const pad = (n) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
  const safe = String(label || '').replace(/[^A-Za-z0-9 ._-]/g, '').trim().slice(0, 40) || 'Radio';
  fs.mkdirSync(recordingDir(), { recursive: true });
  let file = path.join(recordingDir(), `${stamp}_${safe}.webm`);
  for (let i = 2; fs.existsSync(file); i++) file = path.join(recordingDir(), `${stamp}_${safe} (${i}).webm`);
  fs.writeFileSync(file, data);
  return { path: file };
});
handle('recordings:list', () => {
  const dir = recordingDir();
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => /\.webm$/i.test(n)); } catch {}
  return names.map((n) => {
    const st = fs.statSync(path.join(dir, n));
    const m = /^(\d{4}-\d\d-\d\d)_(\d\d)-(\d\d)-(\d\d)_(.*?)(?: \(\d+\))?\.webm$/i.exec(n);
    const time = m ? new Date(`${m[1]}T${m[2]}:${m[3]}:${m[4]}`).getTime() : st.mtimeMs;
    return { name: n, path: path.join(dir, n), label: m ? m[5] : n.replace(/\.webm$/i, ''), time, size: st.size };
  }).sort((a, b) => b.time - a.time);
});
handle('recordings:read', (file) => fs.readFileSync(inRecordings(file)));
handle('recordings:delete', async (file) => { await shell.trashItem(inRecordings(file)); return true; });
handle('recordings:reveal', () => {
  fs.mkdirSync(recordingDir(), { recursive: true });
  return shell.openPath(recordingDir());
});
handle('radio:cancel', () => call('cancel'));
handle('radio:prompts', (model) => call('prompts', { model }));
handle('radio:getSettings', () => call('getSettings'));
handle('radio:setSettings', (changes) => call('setSettings', { changes }));
handle('backups:reveal', (file) => shell.showItemInFolder(file || backupDir()));
handle('link:open', (url) => {
  if (/^https:\/\//.test(url)) shell.openExternal(url);
});

handle('repeaters:geocode', async (query) => {
  const q = String(query || '').trim().slice(0, 100);
  if (q.length < 2) throw new Error('Enter a city or ZIP code.');
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}&count=8&language=en&format=json`;
  const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error('Location search is unavailable.');
  const data = await response.json();
  return (data.results || []).filter((x) => x.country_code === 'US')
    .map((x) => ({ name: [x.name, x.admin1].filter(Boolean).join(', '), lat: x.latitude, lon: x.longitude }));
});
handle('repeaters:list', () => JSON.parse(fs.readFileSync(path.join(__dirname, 'src', 'data', 'repeaters.json'), 'utf8')));
handle('repeaters:whereami', async () => {
  const response = await fetch('https://ipwho.is/', { signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error('Could not find your approximate location.');
  const x = await response.json();
  if (!x.success || !Number.isFinite(x.latitude) || !Number.isFinite(x.longitude))
    throw new Error('Could not find your approximate location.');
  return { name: [x.city, x.region].filter(Boolean).join(', ') || 'Approximate location',
    lat: x.latitude, lon: x.longitude };
});
handle('window:close', () => { if (win) win.destroy(); });

function createWindow() {
  win = new BrowserWindow({
    width: 1240, height: 820, minWidth: 980, minHeight: 640,
    backgroundColor: '#08090b',
    title: 'RadioDock',
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#00000000', symbolColor: '#f4f5f7', height: 46 },
    // backgroundThrottling off: the Listen tab keeps filtering static while the window is minimized.
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
  });
  win.webContents.setUserAgent(`${win.webContents.getUserAgent()} RadioDock/${app.getVersion()} (+https://github.com/rare621/RadioDock)`);
  win.on('close', (event) => {
    if (win.webContents.isLoading()) return;
    event.preventDefault();
    win.webContents.send('window:request-close');
  });
  win.loadFile(path.join(__dirname, 'src', 'index.html'));
}

app.whenReady().then(() => {
  startBridge();
  createWindow();
});
app.on('window-all-closed', () => {
  if (bridge) try { bridge.kill(); } catch {}
  app.quit();
});
