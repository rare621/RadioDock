// Only used to capture README screenshots without touching a real radio.
const { contextBridge } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
contextBridge.exposeInMainWorld('api', {
  invoke: async (name) => {
    if (name === 'engine:ready') return { drivers: 500 };
    if (name === 'radio:ports' || name === 'radio:models' || name === 'radio:getSettings') return [];
    if (name === 'repeaters:list') return JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'src', 'data', 'repeaters.json'), 'utf8'));
    if (name === 'repeaters:geocode') return [{ name: 'Philadelphia, Pennsylvania', lat: 39.95, lon: -75.16 }];
    return null;
  },
  onProgress: () => {},
  onCloseRequest: () => {},
});
