const { spawnSync } = require('node:child_process');
const path = require('node:path');
const python = path.join(__dirname, '..', '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
const result = spawnSync(python, [path.join(__dirname, '..', 'test', 'bridge_smoke.py')], { stdio: 'inherit' });
if (result.error) throw result.error;
process.exitCode = result.status || 0;
