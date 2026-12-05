// RadioDock installer build. SPDX-License-Identifier: GPL-3.0-or-later
// `npm run build:python` first fills build/python (official embeddable Python
// plus CHIRP's packages); this then ships it with CHIRP's drivers.
module.exports = {
  appId: 'io.github.rare621.radiodock',
  productName: 'RadioDock',
  copyright: 'Copyright (C) 2026 RadioDock contributors. GPL-3.0-or-later.',
  directories: { output: 'dist', buildResources: 'build/res' },
  files: ['main.js', 'preload.js', 'src/**/*', 'package.json', 'LICENSE', 'NOTICE.md'],
  extraResources: [
    { from: 'build/python', to: 'python', filter: ['**/*', '!**/__pycache__/**'] },
    { from: 'backend', to: 'backend', filter: ['**/*.py', 'requirements.txt', '!**/__pycache__/**'] },
    { from: 'vendor/chirp/chirp', to: 'chirp/chirp', filter: ['**/*', '!**/__pycache__/**'] },
    { from: 'vendor/chirp/COPYING', to: 'chirp/COPYING' },
    { from: 'LICENSE', to: 'LICENSE' },
    { from: 'NOTICE.md', to: 'NOTICE.md' },
  ],
  win: {
    target: [{ target: 'nsis', arch: ['x64'] }],
    icon: 'build/res/icon.ico',
  },
  nsis: {
    oneClick: false,
    perMachine: false,
    allowToChangeInstallationDirectory: true,
    license: 'LICENSE',
    shortcutName: 'RadioDock',
    artifactName: 'RadioDock-Setup-${version}.exe',
    installerIcon: 'build/res/icon.ico',
    uninstallerIcon: 'build/res/icon.ico',
  },
};
