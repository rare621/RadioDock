// RadioDock - SPDX-License-Identifier: GPL-3.0-or-later
// Turns CHIRP memories into simple channel rows and back. No DOM here, so it
// is shared by the window and the tests.
(function (root) {
  const MHZ = 1e6;

  function fmtMHz(hz) {
    if (!hz) return '';
    let s = (hz / MHZ).toFixed(6).replace(/0+$/, '');
    if (s.endsWith('.')) s += '0';
    const [a, b] = s.split('.');
    return `${a}.${(b || '').padEnd(3, '0')}`;
  }

  function parseMHz(text) {
    const t = String(text || '').trim().replace(',', '.');
    if (!/^\d{1,4}(\.\d{0,6})?$/.test(t)) return null;
    return Math.round(parseFloat(t) * MHZ);
  }

  // kind: talk (radio to radio), repeater (talks through a repeater), listen
  function toRow(mem) {
    let kind = 'talk', tx = mem.freq;
    if (mem.duplex === 'off') { kind = 'listen'; tx = 0; }
    else if (mem.duplex === '+') { kind = 'repeater'; tx = mem.freq + mem.offset; }
    else if (mem.duplex === '-') { kind = 'repeater'; tx = mem.freq - mem.offset; }
    else if (mem.duplex === 'split') { kind = mem.offset === mem.freq ? 'talk' : 'repeater'; tx = mem.offset; }
    // Simple tone: same tone both ways (TSQL) or a transmit tone only.
    let tone = '', advanced = false;
    if (mem.tmode === 'TSQL') tone = String(mem.ctone);
    else if (mem.tmode === 'Tone') tone = String(mem.rtone);
    else if (mem.tmode) advanced = true; // DTCS / Cross: kept as it is
    return {
      number: mem.number,
      name: mem.name || '',
      rx: fmtMHz(mem.freq),
      kind,
      tx: kind === 'repeater' ? fmtMHz(tx) : '',
      tone,
      toneMode: mem.tmode === 'Tone' ? 'Tone' : 'TSQL',
      advanced,
      power: mem.power,
      mode: mem.mode,
      locked: mem.immutable || [],
      original: mem,
    };
  }

  function fromRow(row, features) {
    const freq = parseMHz(row.rx);
    const mem = { number: row.number, empty: false, name: row.name, freq };
    const duplexes = (features && features.duplexes) || ['', '+', '-', 'split', 'off'];
    if (row.kind === 'listen') {
      mem.duplex = 'off'; mem.offset = 0;
    } else if (row.kind === 'repeater') {
      const tx = parseMHz(row.tx);
      const diff = tx - freq;
      if (diff > 0 && duplexes.includes('+')) { mem.duplex = '+'; mem.offset = diff; }
      else if (diff < 0 && duplexes.includes('-')) { mem.duplex = '-'; mem.offset = -diff; }
      else { mem.duplex = 'split'; mem.offset = tx; }
    } else {
      mem.duplex = ''; mem.offset = 0;
    }
    if (!row.advanced) {
      if (row.tone) {
        const t = parseFloat(row.tone);
        mem.tmode = row.toneMode === 'Tone' ? 'Tone' : 'TSQL';
        mem.rtone = t; mem.ctone = t;
      } else {
        mem.tmode = '';
      }
    }
    if (row.power) mem.power = row.power;
    if (row.mode) mem.mode = row.mode;
    return mem;
  }

  // Problems we can spot right away, before asking the radio's driver.
  function checkRow(row, features) {
    const out = [];
    const freq = parseMHz(row.rx);
    if (freq == null) return [{ level: 'error', message: 'Type the frequency in MHz, like 462.5625' }];
    const inBand = (hz) => !features || !features.bands.length || features.bands.some(([lo, hi]) => hz >= lo && hz < hi);
    if (!inBand(freq)) out.push({ level: 'error', message: `This radio can't tune ${fmtMHz(freq)} MHz` });
    if (row.kind === 'repeater') {
      const tx = parseMHz(row.tx);
      if (tx == null) out.push({ level: 'error', message: 'Type the repeater\'s input (transmit) frequency' });
      else if (!inBand(tx)) out.push({ level: 'error', message: `This radio can't transmit on ${fmtMHz(tx)} MHz` });
    }
    if (features && features.nameLength && row.name.length > features.nameLength) {
      out.push({ level: 'warning', message: `Names on this radio are cut to ${features.nameLength} letters: "${row.name.slice(0, features.nameLength)}"` });
    }
    if (!row.name.trim()) out.push({ level: 'warning', message: 'No name: the radio will show the frequency' });
    return out;
  }

  // The channel numbers stay the same set; dragging changes which row gets
  // which number. Channels the user never moved keep their slot.
  function renumber(rows, numbers) {
    const slots = (numbers || rows.map((r) => r.number)).slice().sort((a, b) => a - b);
    return rows.map((r, i) => ({ ...r, number: slots[i] }));
  }

  function freeNumber(rows, features) {
    const used = new Set(rows.map((r) => r.number));
    const [lo, hi] = (features && features.memoryBounds) || [0, 999];
    for (let n = lo; n <= hi; n++) if (!used.has(n)) return n;
    return null;
  }

  const api = { fmtMHz, parseMHz, toRow, fromRow, checkRow, renumber, freeNumber };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Channels = api;
})(typeof window !== 'undefined' ? window : globalThis);
