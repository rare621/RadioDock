// Capture actual RadioDock UI for the GitHub README. Example data is synthetic.
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.join(__dirname, '..');
const output = path.join(root, 'docs', 'screenshots');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

app.whenReady().then(async () => {
  const win = new BrowserWindow({
    width: 1320, height: 850, backgroundColor: '#08090b', show: true,
    title: 'RadioDock', titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#00000000', symbolColor: '#f4f5f7', height: 46 },
    webPreferences: { preload: path.join(__dirname, 'screenshot-preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: false, backgroundThrottling: false },
  });
  fs.mkdirSync(output, { recursive: true });
  const capture = async (name) => {
    win.show(); win.focus(); win.moveTop();
    await sleep(350);
    fs.writeFileSync(path.join(output, name), (await win.webContents.capturePage()).toPNG());
  };
  try {
    await win.loadFile(path.join(root, 'src', 'index.html'));
    await sleep(900);
    await capture('radio-setup.png');
    const oneChecklist = await win.webContents.executeJavaScript(`radioReady('Before reading', {text:'1. Turn radio off. 2. Connect the cable.', hasSteps:true});
      document.querySelector('#prepChecklist').classList.contains('hidden') && document.querySelector('#prepSkipLabel').classList.contains('hidden');`);
    assert.equal(oneChecklist, true, 'Model-specific instructions should replace the generic checklist');
    await win.webContents.executeJavaScript("document.querySelector('#prepCancel').click()");
    await win.webContents.executeJavaScript("show('repeaters')");
    await sleep(700);
    await win.webContents.executeJavaScript("document.querySelector('#repLocation').value = 'Philadelphia'; document.querySelector('#repSearch').click();");
    await sleep(4000);
    const hasRepeater = await win.webContents.executeJavaScript(`document.querySelectorAll('#repResults .repeater-card').length > 0`);
    assert.equal(hasRepeater, true, 'Repeater search should list real entries');
    const detailOpened = await win.webContents.executeJavaScript(`document.querySelector('#repResults .repeater-card').click(); !document.querySelector('#repSheet').classList.contains('hidden')`);
    assert.equal(detailOpened, true, 'A repeater should open its details');
    await capture('repeater-details-example.png');
    await win.webContents.executeJavaScript("document.querySelector('#repCancel').click()");
    await win.webContents.executeJavaScript("document.querySelector('#repResults .repeater-card').dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))");
    await capture('repeater-finder.png');
    await win.webContents.executeJavaScript(`loaded({
      model: { id: 'example', vendor: 'Baofeng', model: 'UV-5R' },
      features: { bands: [[136000000,174000000],[400000000,520000000]], duplexes: ['', '+', '-', 'split', 'off'],
        nameLength: 7, memoryBounds: [0,127], tones: [88.5,100,103.5,141.3], power: ['High','Low'], modes: ['FM','NFM'], hasSettings: false },
      memories: [
        { number: 0, name: 'LOCAL', freq: 146940000, duplex: '-', offset: 600000, tmode: 'Tone', rtone: 100, ctone: 100, mode: 'FM', power: 'High' },
        { number: 1, name: 'SKYWRN', freq: 147060000, duplex: '+', offset: 600000, tmode: 'Tone', rtone: 103.5, ctone: 103.5, mode: 'NFM', power: 'High' },
        { number: 2, name: 'SIMPLEX', freq: 146520000, duplex: '', offset: 0, tmode: '', mode: 'FM', power: 'Low' },
        { number: 3, name: 'WEATHER', freq: 162550000, duplex: 'off', offset: 0, tmode: '', mode: 'NFM', power: 'Low' }
      ]
    }, 'from an example file'); show('channels');`);
    await sleep(700);
    await capture('channel-editor-example.png');
    console.log(`Saved screenshots in ${output}`);
  } catch (error) { console.error(error); process.exitCode = 1; }
  finally { win.destroy(); app.quit(); }
}).catch((error) => { console.error(error); process.exitCode = 1; app.quit(); });
