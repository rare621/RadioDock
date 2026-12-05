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

## Repeater finder

The bundled US amateur repeater snapshot is derived from [ARD-RepeaterList](https://github.com/nathanbreitsch/ARD-RepeaterList), which is released under CC0-1.0. It includes only entries marked open and operational at the time of the snapshot; listings can still be incomplete or outdated. Coverage circles are illustrative, not reported service areas.

The map uses [Leaflet](https://leafletjs.com) 1.9.4 (BSD-2-Clause; see `src/vendor/leaflet/LICENSE`) and on-demand map tiles from [OpenStreetMap](https://www.openstreetmap.org/copyright). Location search uses [Open-Meteo's geocoding service](https://open-meteo.com/en/docs/geocoding-api). The optional approximate location button uses ipwho.is and sends the user's IP address only after they agree in the app.
