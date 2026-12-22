# Isolated JavaScript test environment

English | [日本語](testing.ja.md)

Use Node 22 or newer, npm and uv. The virtual OEP backend is pinned by commit in `test/virtual-bench/pyproject.toml` and by `uv.lock`, installed into this repository's own environment. Tests do not search sibling checkouts or equipment inventories.

```sh
npm ci
uv sync --project test/virtual-bench --locked
OEP_PYTHON="$PWD/test/virtual-bench/.venv/bin/python" OEP_REQUIRE_VIRTUAL_BENCH=1 npm run check
```

`OEP_PYTHON` is an explicitly selected Python executable; to compare another candidate client's virtual environment, name its executable too. An explicitly selected Python missing the virtual module is a preparation error, and so is a missing dependency under `OEP_REQUIRE_VIRTUAL_BENCH=1`. With neither setting, a plain `npm test` uses `python3` only and may skip optional virtual integration cases if the backend is absent; this does not complete the checks before publishing.

CI and Pages use the same setup action and require the pinned backend. Update its commit and lock together, then verify integration and types. The pinned backend is the version the tests use; it does not impose a minimum physical probe firmware version.

Responsibility for assurance and the steps of a consuming project follow the [OEP common policy](https://github.com/Open-Embedded-Probe/oep-client-python/blob/main/docs/testing-policy.md) and the [general guide](https://github.com/Open-Embedded-Probe/oep-client-python/blob/main/docs/testing-consumers.md). Virtual success does not certify physical USB operation or firmware transfers.

## Browser workspace

```sh
npm run test:browser
# An alternative browser / prepared virtual backend:
OEP_CHROME=chromium OEP_PYTHON=/path/to/python npm run test:browser
```

The test starts its own headless Chromium, static HTTP server and Python virtual probe. The Chromium command is `OEP_CHROME`
(default `google-chrome`), the Python `OEP_PYTHON` (default the environment above). A test-only HTTP byte transport
connects the real browser host library to the virtual probe; it is never included in the published page.
It checks the public pages and old addresses; the ESP32 install (a simulated ROM: offset zero, the same serial port reused, a
retry that does not write again); the Pico install by BOOTSEL (the one new device opened without another chooser); the
Pico and P4 (DFU) updates; connecting with the purpose kept; wiring registered with the target absent (no attach or pin
assignment; the part and note go to the memo area), editing and the connection check; a probe tab opened before connecting and
come back to after it; the unsaved bar's Save; the tools tab naming the pass-through; passthrough, idle pins and Wi-Fi; settings and memo backups restored after their difference is shown;
declarations; hand-over; writing a CH32 (fakes of the USB ISP and of rv003usb's HID); a 390 px wide screen; the language from the browser and from the header's selector (inputs, route and
connection kept, remembered over a reload), and every screen in English without Japanese left. Wi-Fi runs on a second virtual probe (the classic ESP32 profile). CI
runs it after `npm run check`. Flashing, DFU, the boot ROM, USB permission dialogs and electrical signals are stand-ins
or out of scope here and are checked on hardware.

## HID on a real probe

```sh
node scripts/check-hid.mjs /dev/hidrawN
```

On Linux, the page's own WebHID transport (`src/browser/webhid.js`, count and first in every report) is driven through a
probe's hidraw node: confirm, describe, list and every interface's describe, the settings, then a session with 160
pipelined describes; it prints the link's counters and the reports found missing or broken (0 expected). The report ID
and size come from the node's report descriptor. It needs read and write access to the node (the plugdev group).

## Writing a real CH32

```sh
NODE_PATH=<dir>/node_modules node scripts/check-ch32-write.mjs isp|hid <image (.bin/.hex/.elf)>
```

Writes a real CH32 through the page's own bootloader code (`src/wchisp.js`, `src/rv003boot.js`, `src/ch32image.js`):
`isp` is the factory USB ISP, `hid` the rv003usb bootloader. The npm packages `usb` (isp) and `node-hid` (hid) are not
dependencies of this repository; install them in another directory and name it with `NODE_PATH`. The CH32's contents
are replaced by the image.
