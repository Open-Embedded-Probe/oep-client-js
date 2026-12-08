# OEP Probe Tool - acceptance criteria

English | [日本語](page-acceptance.ja.md)

Status: the criteria for the [screens](page.md) and the [connection handoff](page-connection.md).
A test passing against the virtual probe is not taken as done on hardware.

## 1. Criteria for each situation

The screen and situation numbers are the [screens](page.md)' ones.

| ID / situation | Action, condition | Passes when |
| --- | --- | --- |
| A01 / - | Open Start (S1) without a connection | What this page does, the ways in to make and to connect, what is prepared for each use and its tool, and the documents can be read. No device permission is asked for |
| A02 / U2 | Open a probe tab (P1 to P6) without a connection | It leads to connecting (S3) and returns to the same tab once connected |
| A03 / U1 | Compare the boards (S2) | The recommended board, how each is installed, and released firmware / installed by this page / checked on hardware can be told apart. Not a bare list of part numbers to choose from |
| A04 / U1 | Make a probe of a classic ESP32 with nothing installed, over serial | One device choice, then write → start confirmed → the probe's overview. Zero transport choices, extra device choices or disconnects |
| A05 / U1 | Make a probe of a P4 / P4X over USB-Serial/JTAG | The image for its revision is written, and it goes on on the same port. No change to HS asked for |
| A06 / U1 | Make a probe of a P4 over its external UART bridge | It goes on with the same screens and actions as CDC. Zero extra transport or device choices |
| A07 / U1 | Make a probe of a Pico / Pico 2 with nothing installed | From BOOTSEL through re-enumeration and permission to the probe's overview. When the device does not appear, replugging is suggested and the write's result is kept |
| A08 / U1 | Another probe of the same kind connected, re-enumerated after the write | The other unit is never opened by itself |
| A09 / U1 | The write succeeded, but OEP answers late or not at all | A successful write is told apart from waiting and from failure, and the same port can be retried without writing again |
| A10 / U2 | Connect to an installed device | The kind of board is not asked for. The screen is built from the unit_id, model and declarations read |
| A11 / U2 | Choose the way to connect | The difference between USB serial, USB (OEP device) and USB HID is clear from which boards use which. The screen uses no unclear terms |
| A12 / U2 | Open the overview (P1) | The unit, its firmware compared with the release, the path, what to do next and the declared functions are clear |
| A13 / U4 | Make debug + UART wiring with no target connected | The name, part number, memo and several signals can be saved. No ATTACH, PLAN_APPLY or output |
| A33 / U4 | Type a connection name or signal names | A problem shows at once, with which field and what is wrong, and Save waits while there is one. Spaces around a name are not a problem |
| A14 / U4 | Correct an existing wiring's name, part number or pins | The other signals and unknown memo items are kept. The old name and wiring do not remain |
| A15 / U4 | Cancel, move away, change the language, a conflict on saving | Cancel discards explicitly. The others keep the entries, and a conflict shows the differences |
| A16 / U3, U4 | No memo area, no persistent storage, saving failing half way | Where it is kept, applied for now only, and what succeeded before the failure are told apart |
| A17 / U3 | Apply probe settings | It takes effect at once, and the band shows unsaved changes and "Save". Saving clears it |
| A18 / U3 | A probe without Wi-Fi | No SSID asked for, and no failure shown |
| A19 / U3 | Set a pass-through | It can be applied and saved, and shows in the logs of Use in other tools (P5). One way, target to PC; nothing is sent to the target |
| A20 / U3 | Change the USB paths | Only declared combinations can be chosen; it saves and restarts, and the device is chosen again in Connect (S3) |
| A21 / U4 | Connection check on chosen pins | Saving works unchecked or with no answer. Changing the method or pins clears the result. The result is not saved. The check's connection ends at once |
| A22 / U4 | Register a debug wiring | rest is told apart from SWCLK, hold from SWDIO's probe settings |
| A23 / U5 | Open Use in other tools (P5) | In the order of the uses, the tools, the addresses of this unit and of its registered wiring, and the commands. Never says the work can be done on this page |
| A24 / U5 | Finish using this page and hand over | An explicit action releases the lock and the connection. Reading the documents does not disconnect |
| A25 / U1 | Update the firmware | The target and method are confirmed, and the same unit is chosen again afterwards |
| A26 / U3 | Export the settings and memo, and import them | They go in one OEP settings file, without secret values. Before restoring, the differences are shown (another unit, values, memo records written or deleted, keys missing, secret values missing) |
| A27 / U2 | Pull the cable, or the probe restarts, while connected | "The connection ended." with the reason at once, and nothing left showing as connected. Connecting again returns to the same screen and reads it afresh. Nothing that changes the probe is sent again by itself |
| A28 / - | Another application holds the lock | Its holder and retrying are shown. Never forced |
| A29 / - | Narrow screens, keyboard, English and Japanese, direct URLs | The main actions work and no entries are lost |
| A30 / - | Secret values and diagnostics output | No secret value in outputs or exports, and no device string run as HTML |
| A31 / U1 | From a CDC / boot USB configuration (S3 and others) to the OEP USB configuration | It moves to the booted endpoint, and when automatic re-enumeration carries on, no replug is asked for. A new permission is taken on the same screen |
| A32 / U1 | After the configuration changes, OEP is not listed, and is recognised after a replug | Guidance keeps the successful write, with no rewrite or transport choice in between, and no other unit opened by itself |
| A34 / U6 | Pick an image and write a CH32 over USB ISP or rv003usb's HID (S4) | The device chosen once. The chip and its code flash size shown before writing. ISP erases the image's sectors, writes and has the bootloader verify; HID writes only the pages that differ and reads them back. A read-protected chip, an image larger than code flash and data outside code flash are not written, with the reason. No moving away while writing. The probe connection is not touched |

A "device choice" is a time the browser's chooser is opened. A "transport choice" is a time the user is made to decide
between USB / Serial / HID.

## 2. Tests

`npm run typecheck` and `npm run test:browser` (the Python virtual probe and Chromium) check the types, the site build
and the flows in §3.1. They check whether APIs are called, connecting to the wrong unit, partial success and entries
kept, and are never only tests that the text matches. Writing, USB re-enumeration and electrical states are reported
separately for the browser test and the hardware checks.

## 3. Where it stands

### 3.1 Checked with the virtual probe and Chromium

| Area | Checked |
| --- | --- |
| Start (S1) | Readable without device permission. Make is the main way in. The table of uses (A01). Earlier URLs go to the new screens (§4) |
| Make (S2) | The chip read from an ESP32's ROM, written, OEP opened on the same port, and on to the overview (A04). When it cannot reconnect, a retry without writing again (A09). A Pico: the BOOTSEL device chosen once, the UF2 written, the OEP device that appears opened (A07) |
| Connect (S3) | Back to the tab opened without a connection, once connected (A02) |
| Overview (P1) | Right after installing, "installed" and what to do next (A12) |
| Wiring (P2, P3) | Choosing the debug pins enables the connection check. A problem with the connection name (not a letter first, a character it cannot take, a duplicate) shows at once and stops Save. Spaces around a target pin name are dropped; one inside stops Save, saying which signal (A33). There is no kind to choose; wiring without a part number shows "a connector you swap boards on, or not written". UART and custom signals saved with no target, without attaching or assigning pins (A13). The part number, memo and kind go to the memo area. Correcting the part number keeps the debug wires (A14). The connection check's result is not saved (A21) |
| Probe settings (P4) | A pass-through applied, saved with the band's "Save", and shown in Use in other tools (A17, A19). Pins' idle states applied and saved. Wi-Fi applied, with the secret value not shown (classic ESP32) |
| Use in other tools (P5) | The registered wiring's addresses. Finishing and handing over ends the connection and goes to Start (A24) |
| Maintenance (P6) | The settings and memo exported to one file, and imported after the differences are shown; a memo record deleted comes back too (A26). The declarations read again. A Pico switched from USB to the boot ROM and updated, a P4 updated by DFU as the same unit (A25) |
| Connection lost | A path closing by itself shows the reason and the way to connect again on the current screen, and connecting again returns to the same screen (A27) |
| Write a CH32 (S4) | Reached from the start and from the make screen's CH32 card. A .bin picked, written through a fake USB ISP (8 sectors erased, verified, left into the application) and a fake rv003usb HID bootloader (a CH32V006, the application started). Nothing can be written before an image and a device are chosen (A34) |
| Common | Nothing overflows sideways at 390 px. Changing between English and Japanese keeps the entries, the screen and the connection, and is remembered. No Japanese is left on any screen in English. No link on a screen leads nowhere (A29) |

On the screens but not yet run in the virtual probe tests: USB re-enumeration and permission for P4 and S3 (A31, A32),
the SWD connection check (including the RP2040's multidrop; the virtual probe has no SWD profile), and the USB paths
with save and restart (the profile does not declare usb.transports). The browser's writing, DFU, boot ROM and CH32 bootloader
handling themselves are fakes in the tests and are checked separately on hardware.
The connection check identifies the target only as far as showing the value that answered (RISC-V's DMSTATUS or SWD's
DPIDR).

### 3.2 To check before deciding to publish

| Check | Evidence needed | When it falls short |
| --- | --- | --- |
| ESP32 going on on the same port | For each release firmware image, board and OS / browser, the number of choosers after writing and the OEP check's result | Show that combination as not checked; never as supported |
| P4 / P4X paths | The UART bridge enabled by default in the release firmware image, a hardware test going on with the same UI over both USB-Serial/JTAG and the external UART, the revision check | Finish the release and the per-path checks. Never work around it by adding a CDC / UART choice or a port change to the page's usual flow |
| USB configuration changes (RP2, S3 and others) | How identity, functions and permission map from boot / CDC to OEP, several probes of one kind, telling automatic re-enumeration from setups that need a replug | When the unit cannot be told, narrow the target before asking permission. Record when a replug recovers it, keep the write's result and go on to setup |
| Re-enumeration, permissions, reset signals | Timing on the supported OS / browsers, permission revoked, cable pulled, DTR / RTS behaviour | Narrow what is promised to go on by itself, and give recovery on the same screen |
| Settings kept by a new install and by an update | What the release firmware image writes and where settings are stored, settings compared before and after an update | Do not assert they are kept; explain exporting and importing, or erasing |
| Understood at first sight | Whether someone who does not know OEP can go from Start through making a probe, registering wiring and handing over, from the screens alone | Fix the wording or order. Passing tests alone does not make it clear |

The direction of the specification is kept apart from the results of these checks. Nothing not checked on hardware is
called solved in text alone.

## 4. Earlier URLs

URLs of earlier versions go to the screen that does that now.

| Earlier URL | Goes to |
| --- | --- |
| `#/home`, `#/usecases`, `#/usecase/…`, `#/learn`, `#home`, `#help` | S1 |
| `#/boards`, `#/install/…`, `#firmware` | S2 (`/make/…`) |
| `#/setup`, `#/setup/…`, `#/work`, `#setup`, `#probe` | P1 |
| `#/connections`, `#/connection/…`, `#targets`, `#target/…`, `#debug` | P2, P3 |
| `#/settings`, `#/passthrough`, `#/fixture`, `#settings` | P4 |
| `#/handoff`, `#tools`, `#signals`, `#signals/…` | P5 |
| `#/maintenance`, `#storage`, `#diagnostics` | P6 |
