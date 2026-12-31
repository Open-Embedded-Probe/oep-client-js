# OEP Probe Tool - screens

English | [日本語](page.ja.md)

What the screens of the browser page (`web/`) are. The tests are in [testing](testing.md).

- [Connection and install handoff](page-connection.md): when the page goes on from writing with the same device and
  port, the states it passes through, and recovery.
- The protocol is defined by [oep-spec](https://github.com/Open-Embedded-Probe/oep-spec). This document is the web
  product's requirements and adds nothing to the OEP common specification.

## 1. What the page is for

A tool that makes a board at hand an OEP probe, sets it up and keeps it, and hands it to the tools that do the work.
It does none of the work done with a probe (debugging, reading and writing logs, buses, signals, peers, capturing
waveforms, automated tests). That work is done by the IDEs, oep-client-python and WireSkein; this page gives what they
need. OEP is introduced only in a few lines on the start screen and the links to the documents; the OEP documents are
the full explanation.
Besides, without a probe, it writes an image to a CH32's code flash through the chip's own bootloader (§8).

### 1.1 Situations

| ID | Situation | What this page does |
| --- | --- | --- |
| U1 | Make a probe, update it | Choose the board, write it, confirm it starts and go straight on to using it. Update the connected probe's firmware |
| U2 | See whether it connects and what it can do | Connect and see the unit, the firmware, the path and the declared functions. Show the declarations and what is saved, to narrow a problem down |
| U3 | Set it up, back it up and restore it | Set the pins' idle states and the pins kept off, the log pass-through, Wi-Fi and the USB paths, and save. Export the settings and the memo, and import them |
| U4 | Register the wiring to a target and check it | Register and edit wiring. With a fixed target, keep its part number too; with a connector boards are swapped on, leave the part number empty and see the target with the connection check each time |
| U5 | Hand over to the tools that do the work | For each use, show the tool and what to give it (addresses, commands, configuration files), and end this page's connection to hand the probe over |
| U6 | Write a CH32 | Write an image the user picks to a CH32 at hand through the chip's own bootloader (the factory USB ISP, rv003usb's HID) |

Not handled: searching for a target whose wiring is unknown (scanning), managing many probes together, bench inventories
and power, raising the transport speed.

### 1.2 Principles

- **The probe is the centre**: once connected, everything is on one probe's screen, with the unit, its state, unsaved
  changes and disconnecting always in the same place.
- **One place to save**: a setting changed takes effect at once with its "Apply". While there are unsaved changes, the
  probe's band shows "Unsaved changes: they are lost on restart." and "Save". Save stores the probe's whole current
  values (core §13).
- **Nothing moves by itself**: opening a screen, moving between screens or saving never attaches, assigns pins or drives
  outputs. The page attaches only for a connection check the user asked for, and detaches at once.
- **The probe's declarations decide**: the methods, pins and settings offered come from the connected probe's
  declarations. What is not declared is not shown, and its absence is not a failure.
- **Text says only what this page really does**: it never makes the tools' work sound like something this page does.

## 2. Screens

| ID | Screen | URL | Contents |
| --- | --- | --- | --- |
| S1 | Start | `/` | §3 |
| S2 | Make | `/make`, `/make/prepare`, `/make/review`, `/make/writing`, `/make/continue` | §4 |
| S3 | Connect | `/connect` | §5 |
| P1 | Probe: overview | `/probe` | §6.2 |
| P2 | Probe: wiring | `/probe/wiring` | §6.3 |
| P3 | Editing wiring | `/probe/wiring/new`, `/probe/wiring/<connection name>` | §6.4 |
| P4 | Probe: probe settings | `/probe/settings` | §6.5 |
| P5 | Probe: use in other tools | `/probe/tools` | §6.6 |
| P6 | Probe: maintenance | `/probe/maintenance` | §6.7 |
| S4 | Write a CH32 | `/write` | §8 |

The header on every screen has the logo (to S1), the language selector and, while connected, "To the probe".
P1 to P6 opened without a connection lead to S3, with the promise to come back to that screen.
A browser without the device APIs, or a page not on HTTPS, gets the reason under the header (it can still be read).

```mermaid
flowchart LR
  S1[Start] --> S2[Make]
  S1 --> S3[Connect]
  S1 --> S4[Write a CH32]
  S2 --> S4
  S2 -->|write, confirm it starts| P1
  S3 --> P1[Probe: overview]
  P1 --- P2[Wiring] --- P4[Probe settings] --- P5[Use in other tools] --- P6[Maintenance]
  P2 --> P3[Editing wiring]
  P3 -->|save, cancel| P2
  P6 -->|update, restart for the USB paths| S3
```

## 3. Start (S1)

1. One line, "Turn the board at hand into a common probe for embedded development.", and in two or three lines what this
   page does (make, set up, hand over to tools).
2. The two main ways in: "Make a board a probe" (S2) and "Connect a probe" (S3).
3. The probes used recently in this browser (unit ID, board). The list is kept in this browser only.
4. The way in to "Write a CH32 over USB" (S4).
5. The table of what OEP is used for: for each use (debugging, logs, waveforms, sensors and peripheral ICs, signals,
   peers), what this page prepares and the tool that does the work.
6. Links to the documents (what OEP is for, boards and pins, the specification, the firmware, this page's source,
   Python, adding your own commands).

## 4. Make (S2)

Installing is one run of steps, with the stages shown above it (choose the board → choose the device and check →
write and start → done).

1. **Choose the board** (`/make`): the boards' cards (the recommended ESP32-P4 first, Pico / Pico 2, classic ESP32,
   S3 / C3 / C6 with a firmware image brought along, CH32 already installed). A card shows the uses it suits, its main
   features, how it is installed, the port it needs and its limits. Clicking anywhere on a card goes on with that board
   (choosing the device); there is no separate "Next" button. The card for an installed probe goes to Connect (S3); the
   CH32 card also links Write a CH32 (S4). The table comparing the boards' features is folded.
2. **Choose the device** (`/make/prepare`): what to do first (BOOTSEL and the like), and the device to write chosen
   once. An ESP has its chip and revision read from its ROM, which decides the release image. No transport is asked
   for.
3. **Review** (`/make/review`): the chip found, the firmware version, what is written and what happens to the settings
   (a release image over serial erases the saved settings and memos, a UF2 over BOOTSEL does not write their area), then
   run.
4. **Write and start** (`/make/writing`): one progress display from writing to confirming the start. No moving away
   while writing.
5. **Continue** (`/make/continue`): when the write succeeded but OEP has not yet been confirmed. Nothing is written
   again; the page offers a retry on the same device, allowing the booted device, and replugging
   ([connection handoff](page-connection.md)).
6. When done, P1 opens with "installed" and what to do first (P1's next steps).

## 5. Connect (S3)

- The OEP USB devices this browser already allows are listed; choosing one connects at once (its unit ID checked
  against describe's unit_id).
- Choose by the way to connect: "USB serial" (Web Serial; a USB-UART bridge or CDC; classic ESP32, the port a P4 was
  written over), "USB (OEP device)" (WebUSB, vendor bulk; Pico, the P4's native USB, CH32 and others) and "USB HID"
  (WebHID; when the USB device above cannot be opened). Each says which boards connect that way. The kind of board is not
  asked for.
- What to check when nothing is listed (a data cable, the board started, another application), and the way to S2 when
  nothing is installed yet.
- Once connected, the screen that asked for it (P1 to P6 opened without a connection) or P1.

## 6. The probe (P1 to P6)

### 6.1 The probe's band and tabs

The band: the board's name, unit ID, firmware version and path; whether this page holds the lock; unsaved changes and
"Save" (§1.2); "Disconnect".
A path that closes by itself (the cable pulled, the probe reset, a read error) makes the page forget the probe at once
and show "The connection ended." on the current screen, with the reason and the way to connect again. Connecting again
returns to the same screen and reads everything afresh. Nothing that changes the probe is sent again by itself.
Settings not saved are shown as lost if the power went.
The tabs: Overview / 1 Wiring / 2 Probe settings / 3 Use in other tools / Maintenance. The numbers are the order to go
in. Overview, wiring and probe settings end with a button to the next step ("Next").

### 6.2 Overview (P1)

- The unit: the board, the unit ID, the firmware version compared with the release (to P6 when there is a newer one),
  the path.
- The three steps (1 Wiring, 2 Probe settings, 3 Use in other tools), each with what it is for, where it stands (the
  wiring registered; the pass-through, idle pins, Wi-Fi, unsaved changes) and a button to open it. Right after
  installing, "installed" is shown here.
- This probe's functions: the names of the declared interfaces.

### 6.3 Wiring (P2)

- The list of connections: the connection name, the target's part number (without one, "a connector you swap boards
  on, or not written"), one line per signal group (its kind, its pins), the memo, the address
  `oep://<unit>/<connection name>`, and where it is kept (the probe's memo area, or this browser only).
- "Edit" and "Delete" on each. Deleting says what happens to the names, the pin labels and the records, and asks first.
- "Register new wiring". With none yet, an example of how to make one. A probe whose settings cannot be changed is
  shown as read only.

### 6.4 Editing wiring (P3)

New and existing wiring use the same form: "name and target" first, then "signals and the probe's pins". New wiring
starts with no signals; signals (debug, UART, I2C, SPI, other signals) are added on this screen. There is no separate
screen choosing a kind first.
Signal groups are always in the order debug, UART, I2C, SPI, other signals, whatever order they were added in.
Entries are checked as they are typed: the connection name's problem under its field, the others above Save, saying
which signal and what is wrong. Save waits until there are none. Spaces around names are dropped when saving.
A signal just added is brought into view.

| Field | Explanation and help | Checks |
| --- | --- | --- |
| Signals and pins | Several groups of each kind. The pins offered come from the probe's declarations. UART: RX ← target TX, TX → target RX | Offered pins, fixed groups, a pin twice in the same wiring, a pin another connection uses |
| Debug method | SWD / 2-wire RVSWD / 1-wire DIO (SWIO). A method the probe does not declare cannot be chosen | - |
| Connection check (debug) | Optional. Attaches once on those pins, shows the ID that answered (DMSTATUS for RVSWD / SWIO, DPIDR for SWD; with no answer on SWD, the RP2040's multidrop core 0 is tried too) and detaches | Its result is not a condition for saving. Changing the method or pins clears it |
| Target pin names | Optional (`@target pin`). Always shown, never folded | Characters as host guide §5.3 |
| Connection name | The name used in addresses. Changing it says the address changes | Up to 16 letters, digits and hyphens, starting with a letter; a name another connection has, in any case, is refused |
| Target part number, memo | Optional. The field says: the part number for a target that stays, empty for a connector boards are swapped on. The part number is not the connection check's result | The whole label is at most 32 bytes |

- Saving applies the pins' labels, saves the probe, and writes the part number and memo to
  `oep.probe.memo/port/<connection name in lower case>`. The debug method (whether swdio / swclk are RVSWD or SWD) is
  written to `io.github.open-embedded-probe.web/port/<connection name in lower case>` (oep-if-memo §4.1). On a probe
  without a memo area, they are kept in this browser and shown as "this browser only".
- On a probe that cannot store settings, "Apply for now" is shown.
- Speeds, addresses and the like are not saved in the wiring (the tool doing the work sets them).
- Before saving, the current values are read again; a change made since editing began is reported, with the entries
  kept.
- Leaving with entries not saved asks "Keep editing / Discard and leave".

### 6.5 Probe settings (P4)

It opens with a list of the sections on this screen, each with what it is for and where it stands; clicking one moves
to it. Each section shows its current values and "Apply"; saving is in the band (§1.2).

| Section | Contents |
| --- | --- |
| Pins | Each pin's idle state (Hi-Z, pull-up, pull-down, Low, High) and whether it is kept off. Says that a free pin takes it at once, a pin in use when it is released |
| Log pass-through | While no session holds the probe, the target's UART or debug wire (WCH) log goes to the probe's serial port: the source, from a registered wiring, the pins it takes, the speed and format (for a debug wire, the method and sdi / dmdata / dmseq) and the output port. The pass-throughs set now, and removing them. One way, target to PC |
| Network | Only on a probe declaring Wi-Fi. SSID and passphrase (a secret value is neither shown nor exported; empty keeps the current value). Its state. Never says this page can connect over TCP |
| USB paths | Only on a probe declaring `usb.transports`. Chosen from the declared combinations, then "Save and restart". After the restart the device is chosen again on S3 |
| All settings | In the details, the list of categories, keys and values, and applying or clearing any key |

### 6.6 Use in other tools (P5)

It opens by saying "this page only prepares the probe; the work is done in the tools listed here". In the order of the
uses, the tool to use and what to give it. Registered wiring is shown by its address. A debug wiring whose method is
not known (swdio / swclk can be SWD or RVSWD, and nothing is recorded) is offered for both CH32 and the broker.

1. **Debugging and programming**: for CH32, `oep://<unit>/<connection name>` as ArduinoCore-CH32RV's port. For RP2040
   (SWD), the broker's command line and `debug_custom.json`. Otherwise Python. ESP32 and JTAG are shown as not
   available.
2. **Logs**: the port the pass-through is set to, and opening it in a serial monitor. Without a pass-through, to P4.
   Python when sending too.
3. **Waveforms**: capturing with WireSkein (Python), and the public viewer for captured files.
4. **Sensors, signals, peers, automated tests**: the addresses for oep-client-python (`oep://<unit>`,
   `oep://<unit>/<connection name>`) and `oep dump`.
5. **Finish using this page**: releases the lock and the connection to hand the probe over. Reading the documents does
   not need it.

### 6.7 Maintenance (P6)

- **Updating the firmware**: compared with the release, the method (DFU for P4 / P4X, the boot ROM for RP2), the advice
  to export first, the progress. After an update the same unit is chosen again on S3. classic ESP32 and CH32 are shown
  as not updatable from this page. For an RP2
  only the boot ROM that appears after this restart is written; with another board waiting in BOOTSEL and none
  appearing, nothing is written.
- **Exporting and importing the settings**: exported to one OEP settings file (oep-spec docs/oep-settings-file.md, the
  memo area in §2.4's `memo`), without secret values; torn records and records whose names are not text are left out
  and shown. Before importing, the differences are shown (a file from another unit; the values applied or cleared; the
  memo records written or deleted; what this unit does not have; secret values missing). A file with the memo area makes
  the memo area as the file says (records not in it are deleted).
- **Diagnostics**: the path, the unit ID, the number of functions, what is saved, the full declarations (saved as text
  and JSON), the memo area's records. A torn record never removes the wiring's labels.

## 7. Common rules

- **Language**: English and Japanese. The browser's language by default, changed by the header's selector and
  remembered in this browser. Changing it keeps the entries, the screen and the connection.
- **URLs**: back / forward and direct URLs work. Earlier URLs go to the new screens
  (§9).
- **Narrow screens**: nothing overflows sideways at 390 px. Tabs wrap.
- **Failures**: near the action, what was done, what could not be, and what to press next.
- **Strings from the device**: never inserted as HTML. Secret values never go to logs or exports.
- **The lock**: its state is shown, and it is taken inside the action that changes something. It is never taken by
  force.

## 8. Write a CH32 (S4)

Without a probe, writes an image to a CH32's code flash through the chip's own bootloader (`/write`). What is written is
the file the user picks, not only the released firmware. The probe connection is not touched. From the top:

1. **The image**: a .bin (from the start of code flash), an Intel HEX or an ELF (its loadable segments by physical
   address). 0x08000000 and the alias 0x00000000 both count from the start of code flash; gaps are filled with 0xFF. A
   file with data outside code flash (option bytes, RAM) is refused with the reason.
2. **The bootloader**: one of the two below, each with the chips it is for and how the chip is started in it. The device
   is chosen once from the browser's list; once chosen, the chip, the chip id, the code flash size (when known), the
   bootloader's version and whether read protection is on are shown. Nothing is written yet.
   - **USB ISP** (WebUSB): WCH's factory bootloader in the chip's BOOT area (`4348:55e0`, `1a86:55e0`). The X035, V203,
     V208, V30x, L103 and others with USB in the chip. A device that does not answer Identify the factory way (WCH-Link's
     IAP) is refused.
   - **USB HID** (WebHID): rv003usb's bootloader (`1209:b003`, the UIAPduino's `1209:b803`, or a HID whose top-level
     collection is Generic Desktop / 0xFF with feature report 0xAA). The CH32V003 and the CH32V00x family. The part, the
     page size and the code flash size come from the chip id. A part not in the table is settled by its family (CH32M007
     and so on): the code flash is the family's smallest, and the part is shown as not known. An id of no known family is
     shown and nothing is written. A chip whose id cannot be read is taken as a CH32V003.
3. **Write**: what is erased and written, and what happens outside the image, are shown; the write runs and the
   application is started after it. There is no choice to stay in the bootloader (the factory ISP left without a start
   refuses the next session and starts the application by itself about 10 s later). The progress and the write log are
   shown. No moving away while writing.
   - USB ISP: the image's 1 KiB sectors (8 at least) are erased, the image padded with 0xFF to 256 bytes is written, the
     bootloader verifies the whole of it, and the bootloader is left with a reset into the application. Past the
     erased sectors, flash is left as it is.
   - USB HID: page by page, the pages that differ from the image are erased and written, then read back; a page that
     differs is written again, twice at most. Outside the image, flash is left as it is. Then the application is started.
   - After the write (or a failure) the device is closed; for another write it is chosen again. A failure says that the
     chip is still in its bootloader and can be chosen and written again.

Not written, with the reason: a read-protected chip (lifting the protection erases the whole flash, so this page does not
lift it), an image larger than the chip's code flash.
Not done on this page: lifting read protection, rewriting the option bytes, ISP over UART, reading out the chip.

## 9. Earlier URLs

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
