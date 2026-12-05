// Normalize an openly licensed ARD-RepeaterList snapshot for the offline finder.
// Usage: node build/update-repeaters.js path/to/MasterRepeater.json
// Source: https://github.com/nathanbreitsch/ARD-RepeaterList (CC0-1.0)
const fs = require('node:fs');
const path = require('node:path');

const input = process.argv[2];
if (!input) throw new Error('Pass the downloaded MasterRepeater.json path.');
const source = JSON.parse(fs.readFileSync(input, 'utf8'));
if (!Array.isArray(source) || source.length < 1000) throw new Error('Unexpected repeater list.');
const entries = source.filter((r) => r.isOperational && r.isOpen && !r.hasLatLongError &&
  Number.isFinite(r.latitude) && Number.isFinite(r.longitude) &&
  r.latitude >= 18 && r.latitude <= 72 && r.longitude >= -170 && r.longitude <= -60 &&
  r.outputFrequency > 0 && r.inputFrequency > 0)
  .map((r) => ({
    id: r.repeaterId,
    call: String(r.callsign || '').trim(),
    city: String(r.nearestCity || '').trim(),
    state: String(r.state || '').trim(),
    band: String(r.band || '').trim(),
    rx: r.outputFrequency,
    tx: r.inputFrequency,
    tone: Number.isFinite(r.ctcssTx) ? r.ctcssTx : null,
    lat: r.latitude,
    lon: r.longitude,
    precise: !!r.isLatLongPrecise,
  }));
if (entries.length < 1000) throw new Error('Too few valid repeaters.');
const output = path.join(__dirname, '..', 'src', 'data', 'repeaters.json');
const now = new Date();
const updated = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
fs.writeFileSync(output, JSON.stringify({ source: 'ARD-RepeaterList', license: 'CC0-1.0',
  updated, entries }));
console.log(`Saved ${entries.length} open, operational repeaters to ${output}`);
