// RadioDock - SPDX-License-Identifier: GPL-3.0-or-later
const { test } = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/channels');

const features = { bands: [[136e6, 174e6], [400e6, 520e6]], duplexes: ['', '+', '-', 'split', 'off'], nameLength: 7, memoryBounds: [0, 127] };
const mem = (o) => ({ number: 0, empty: false, name: 'X', freq: 462600000, duplex: '', offset: 0, tmode: '', rtone: 88.5, ctone: 88.5, mode: 'FM', power: 'High', ...o });

test('repeater with +5 MHz offset becomes a Repeater row and back', () => {
  const row = C.toRow(mem({ name: 'JACKSON', duplex: '+', offset: 5000000, tmode: 'TSQL', rtone: 141.3, ctone: 141.3 }));
  assert.equal(row.kind, 'repeater');
  assert.equal(row.rx, '462.600');
  assert.equal(row.tx, '467.600');
  assert.equal(row.tone, '141.3');
  const back = C.fromRow(row, features);
  assert.equal(back.duplex, '+');
  assert.equal(back.offset, 5000000);
  assert.equal(back.tmode, 'TSQL');
  assert.equal(back.ctone, 141.3);
});

test('listen-only channels never transmit', () => {
  const row = C.toRow(mem({ duplex: 'off', freq: 508187500 }));
  assert.equal(row.kind, 'listen');
  assert.equal(row.rx, '508.1875');
  const back = C.fromRow(row, features);
  assert.equal(back.duplex, 'off');
});

test('talk channel and odd split', () => {
  assert.equal(C.fromRow({ number: 1, name: 'A', rx: '462.5625', kind: 'talk', tone: '' }, features).duplex, '');
  const split = C.fromRow({ number: 1, name: 'A', rx: '146.520', kind: 'repeater', tx: '446.000', tone: '' }, { ...features, duplexes: ['', 'split', 'off'] });
  assert.equal(split.duplex, 'split');
  assert.equal(split.offset, 446000000);
});

test('DCS or cross tones are left alone', () => {
  const row = C.toRow(mem({ tmode: 'DTCS' }));
  assert.equal(row.advanced, true);
  assert.equal('tmode' in C.fromRow(row, features), false);
});

test('checks: out of band, bad text, long names', () => {
  const p = (r) => C.checkRow({ name: 'OK', kind: 'talk', ...r }, features);
  assert.equal(p({ rx: '900' })[0].level, 'error');
  assert.equal(p({ rx: 'abc' })[0].level, 'error');
  assert.equal(p({ rx: '462.5625', name: 'TOOLONGNAME' })[0].level, 'warning');
  assert.deepEqual(p({ rx: '462.5625' }), []);
  assert.equal(p({ rx: '462.600', kind: 'repeater', tx: '900' })[0].level, 'error');
});

test('dragging keeps the same channel numbers', () => {
  const rows = [{ number: 0, name: 'A' }, { number: 1, name: 'B' }, { number: 116, name: 'NOAA' }];
  const moved = C.renumber([rows[1], rows[0], rows[2]], rows.map((r) => r.number));
  assert.deepEqual(moved.map((r) => `${r.number}${r.name}`), ['0B', '1A', '116NOAA']);
  assert.equal(C.freeNumber(rows, features), 2);
});
