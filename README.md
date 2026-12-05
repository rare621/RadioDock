# RadioDock

An easy Windows app for programming two-way radios: plug in the cable, press **Find my radio**, edit your channels in a simple list, and press **Send to radio**.

RadioDock talks to radios using the drivers from [CHIRP](https://chirpmyradio.com), so it covers the 500+ radios CHIRP supports (Baofeng, Radioddity, BTECH, Quansheng, TIDRADIO, Retevis, Icom, Kenwood, Yaesu and more).

> RadioDock is an independent project. It is **not** made by or affiliated with the CHIRP project.

## What it does

- **Find my radio**: asks the radio on the cable who it is, using each driver's own hello message (nothing is read or written). Works for most Baofeng-style radios and others that answer; for the rest, pick it from a searchable list.
- **Read from radio**: downloads the channels and saves a backup first, every time.
- **Channels**: one row per channel with Talk / Repeater / Listen buttons instead of offset codes, tone, power and width. Drag rows to reorder. Mistakes (a frequency the radio can't use, a name that's too long) show up right on the row.
- **Send to radio** with a progress bar, or **Save file** (CHIRP-compatible `.img`).
- **Backups**: every radio you read, by date, one click to open.
- Built-in fix for the Baofeng UV-17Pro family (UV-5G Plus, GM-5RH...) dropping bytes over the cable, which makes regular CHIRP fail with "not the amount of data we want".

Coming next: plain-language radio settings (voice, display, squelch) and a repeater map.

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
