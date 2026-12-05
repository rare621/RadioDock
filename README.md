# RadioDock — simple two-way radio programming

An easy Windows app for programming two-way radios. Plug in the cable, press **Find my radio**, edit your channels in a simple list, and press **Send to radio**. It combines beginner-friendly channel editing with CHIRP radio drivers, backups, settings, and a repeater finder.

RadioDock talks to radios using the drivers from [CHIRP](https://chirpmyradio.com), so it covers the 500+ radios CHIRP supports (Baofeng, Radioddity, BTECH, Quansheng, TIDRADIO, Retevis, Icom, Kenwood, Yaesu and more).

> RadioDock is an independent project. It is **not** made by or affiliated with the CHIRP project.

## What it does

- **Find my radio**: asks the radio on the cable who it is, using each driver's own hello message (nothing is read or written). Works for most Baofeng-style radios and others that answer; for the rest, pick it from a searchable list.
- **Read from radio**: downloads the channels and saves a backup first, every time.
- **Channels**: one row per channel with Talk / Repeater / Listen buttons instead of offset codes, tone, power and width. Drag rows to reorder. Mistakes (a frequency the radio can't use, a name that's too long) show up right on the row.
- **Send to radio** with a progress bar, or **Save file** (CHIRP-compatible `.img`).
- **Backups**: every radio you read, by date, one click to open.
- **Find Repeaters**: search US amateur repeaters by city, ZIP code, or approximate network location; view them on a map; check their frequencies and tones; then add or replace a channel and choose its position. Point to a repeater to see an illustrative 25-mile range circle, not a promise of coverage.
- **Radio settings**: search and edit supported settings such as voice prompts, display and squelch.
- Built-in fix for the Baofeng UV-17Pro family (UV-5G Plus, GM-5RH...) dropping bytes over the cable, which makes regular CHIRP fail with "not the amount of data we want".

The repeater list is a dated, offline snapshot of open US amateur repeaters from [ARD-RepeaterList](https://github.com/nathanbreitsch/ARD-RepeaterList) (CC0-1.0). It does not include a reliable GMRS directory; the app links to [myGMRS](https://mygmrs.com/map) so you can sign in there for GMRS lookups. Listings may be incomplete or outdated; verify the frequency and tone with the repeater owner before transmitting. Map tiles and location lookup need an internet connection. **Use my location** asks first and uses an approximate network location, not GPS.

## Screenshots

![RadioDock's radio setup screen](docs/screenshots/radio-setup.png)

![Find Repeaters with a map and estimated range circles](docs/screenshots/repeater-finder.png)

![Repeater details and channel placement](docs/screenshots/repeater-details-example.png)

![Example channel editor](docs/screenshots/channel-editor-example.png)

The channel editor screenshot uses example channels.

## Run it from source

You need [Node.js](https://nodejs.org) and [Python 3.10+](https://www.python.org).

```powershell
git clone --recurse-submodules https://github.com/rare621/RadioDock.git
cd RadioDock
npm install
npm run setup
npm start
```

## How it is put together

| Part | What it is |
|---|---|
| `src/` | The window (Electron, plain HTML/CSS/JS) |
| `main.js` | Starts the radio engine and passes messages to it |
| `backend/bridge.py` | The radio engine: runs CHIRP's drivers and answers the window over JSON lines |
| `backend/fixes/` | RadioDock's own runtime fixes for specific drivers |
| `vendor/chirp` | CHIRP, as an unmodified git submodule |

## License

RadioDock is free software under the **GNU General Public License v3.0 or later**. See [LICENSE](LICENSE) and [NOTICE.md](NOTICE.md).

## Use radios legally

RadioDock does not unlock radios to transmit outside the bands they are certified for, and never will. Only transmit on frequencies you are licensed for: GMRS needs an FCC GMRS license, and ham repeaters need an amateur radio license. Listen-only channels never transmit.
