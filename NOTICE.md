# Notices

## RadioDock

Copyright (C) 2026 RadioDock contributors.

This program is free software: you can redistribute it and/or modify it under the terms of the GNU General Public License as published by the Free Software Foundation, either version 3 of the License, or (at your option) any later version. It is distributed WITHOUT ANY WARRANTY. See [LICENSE](LICENSE).

## CHIRP

RadioDock uses the radio drivers of CHIRP (https://chirpmyradio.com, source: https://github.com/kk7ds/chirp), copyright Dan Smith and the CHIRP contributors, licensed under the GNU General Public License version 3 (see `vendor/chirp/COPYING`).

- CHIRP is included in `vendor/chirp` as an unmodified git submodule; its copyright notices are kept as they are.
- RadioDock changes how one driver behaves at runtime, without editing CHIRP's files: `backend/fixes/uv5gplus_retry.py` retries short block replies in the `baofeng_uv17Pro` driver (UV-5G Plus, GM-5RH and related radios). Modified by RadioDock contributors, 2026.
- RadioDock is not made by, endorsed by, or affiliated with the CHIRP project. "CHIRP" is used only to say where the drivers come from.

## Python packages used by the radio engine

pyserial (BSD-3-Clause), requests (Apache-2.0), yattag (LGPL-2.1), suds (LGPL-3.0), lark (MIT). All are compatible with distribution under GPLv3.

## Electron

Electron is MIT licensed (https://github.com/electron/electron).
