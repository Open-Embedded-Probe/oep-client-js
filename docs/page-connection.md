# OEP Web - connection and install handoff

English | [日本語](page-connection.ja.md)

Status: a supplementary specification to the [screens](page.md); not a guarantee of how the current implementation
behaves.
Scope: the [screens](page.md)' Make (S2), Connect (S3) and the firmware update in Maintenance (P6); situations U1 and
U2.

## 1. What the user is promised

**Once a device is chosen, writing, restarting, connecting over OEP and reaching the probe's screen go on as one
task.**

- "The same connection" means carrying over the same physical device and purpose, and keeping the endpoints and
  permissions that can be reused. It does not mean using the same baud for the ROM and OEP, the same communication
  session, or the same USB identity or browser handle throughout.
- Even when releasing the reader / writer, closing and opening, waiting for re-enumeration or changing the baud is
  needed inside, the usual path never makes the user press disconnect or reconnect.
- After writing, the user is never asked "USB / Serial / HID?" or "which kind of probe?".
- Where the serial endpoint used for writing is still there after installing, connecting over OEP on it is part of the
  contract with the standard release firmware. When the firmware changes its USB identity or functions as it starts,
  the page carries over to the same physical device's booted endpoint. CDC kinds and an external UART are never
  classified or offered as a choice on the screen.
- Moving to a faster port is never a condition for starting to use the probe. If the current port can set it up, the
  page goes on with it.
- When the browser's permissions or telling the device apart need the user, the reason and the target are narrowed,
  and only the actions needed are guided in order on the same install screen. A new permission and a physical replug
  are separate steps.
- Another connected device is never taken for the same unit by part number or VID:PID alone.

## 2. Ways in

### 2.1 Going on from writing

The device / port the write used and the install's context are carried over directly. The general device chooser is
not opened again. The page shows "Starting as OEP → reading the probe's state". On success it goes to the probe's
overview (P1); on failure the recovery actions are shown in the same place.

### 2.2 Using an installed device

Connect (S3) carries the promise to return to the screen that asked for it, and is not a separate setup wizard.

| Context | Main action | Other actions |
| --- | --- | --- |
| A unit connected in this tab | "Reconnect" on the port kept | Use another device |
| An allowed device can be matched to an earlier OEP unit | Connect from a card with its name and unit ID | Choose a new device |
| No history, but the page that led here says the path | Open that path's browser chooser | Guidance when it is not found |
| Neither history nor a path | The serial chooser, which covers the most boards, as the main way in | From "not listed", the OEP USB device / HID choosers with explanations |

The last row is the product's default, not a requirement that WebUSB / Serial / HID can be merged into one chooser.
When the default does not fit, the same chooser is not repeated; how to tell the ports apart and the next step are
shown. USB-only probes and the like go straight to their path from the board documents' "use an installed one".
No board list is shown while connecting; after connecting, the model, unit_id and functions come from OEP.

Showing the list of allowed devices never opens serial ports that cannot be identified one after another to look.
A UART bridge's VID:PID does not identify OEP, and unrelated devices use the same bridge chip.
A "recently used" record alone never makes the page act on a different device present now.

## 3. The handoff and what the firmware is assumed to do

### 3.1 Serial is one flow

The basis is **going on to set up the physical device that was written, as it is**. A serial endpoint still usable
after writing is reused for the OEP connection.
Setups are handled too where, as on a Pico or ESP32-S3, the CDC / boot USB configuration before installing changes to
OEP's VID:PID and its own USB functions, and the same SerialPort does not remain.
On a P4 the CDC-kind USB serial is expected to be the usual one, but an external UART gets the same screens and
actions. How often each is used never turns into asking the user for a transport or a port change.

The browser keeps the SerialPort the user chose and passes it from writing to the OEP connection.
USB identification that can be read is a help, and is never assumed to always tell the internal path or the board's
wiring. **Reusing the same port that remains, even without telling CDC from an external UART,** is the requirement.
The page never switches to another port by part number or bridge chip classification alone. When the USB identity or
configuration changes, it takes the booted endpoint as §3.4 says and does not keep the old port open.

This does not mean that every USB CDC port of running firmware can also be used for ROM writing.
Before installing, the page says which port of the board can be written over, but going on from the port that was
written to setup never asks what kind of port it is.

### 3.2 How the handoff is done

The table is how implementation and checks are divided, not a list of transports for the user to choose.
Being publishable needs the hardware checks in the [acceptance criteria](page-acceptance.md).

| Device, install | Connection after writing | Done automatically | When the user is needed |
| --- | --- | --- | --- |
| classic ESP32 / serial | OEP on the same SerialPort | End the ROM handling, boot normally, open the same port at OEP's initial baud | Manual BOOT / RESET needed, the port lost or its permission revoked, another application using it |
| ESP32-P4 / P4X / the serial port it was written over | OEP on the same port, over USB-Serial/JTAG or the external UART | Wait for the restart and open the port kept. On re-enumeration, confirm the unit and the permission and go on | A permission needed after re-enumeration, the same endpoint cannot be found, the port lost or held |
| RP2040 / RP2350 / BOOTSEL (including moving from earlier firmware with CDC) | The booted OEP USB endpoint. BOOTSEL itself is not CDC | Wait for re-enumeration from the boot / pre-install identity to OEP, confirm the unit and the permission | Permission for the booted device, confirming it is the unit. A cable replug when it is not recognised again |
| P4 / P4X / DFU update over an existing OEP HS port | The same unit's HS OEP endpoint | Match the known unit_id, reconnect after the restart | Permission revoked, the port lost, the unit cannot be confirmed |
| S3 / C3 / C6 / a firmware image brought along | Reuse the same serial endpoint if it remains; the booted OEP endpoint when the USB configuration changes (S3 and others) | Confirm the image's known configuration and re-enumeration. When the endpoint changes, the §3.4 handoff | Permission for the new OEP device, confirming it is the unit, a replug when it is not recognised again. Never assume every chip / image has the same USB functions |

The P4's HS port is an optional choice for uses needing bandwidth; it is never asked for to set the probe up right
after installing.
A board's port names and positions are not decided by the chip name alone. Example photos / drawings of the boards and
the makers' documents help with plugging the cable in the first time.

### 3.3 Where the firmware stands

Checked 2026-11-07: with `oep-probe-arduino 7339c3a` the P4's UART bridge is enabled by default (GPIO37 / 38).
The screens assume that configuration and have no branch "for an external UART, change to another port".
Its arrival in the release and going on on hardware are checks before publishing.

### 3.4 When the USB identity or configuration changes

Even with the same board and cable, the VID:PID, USB interfaces, the OS's endpoint and what the browser permission is
for can change between before installing and after starting.
A firmware image using the project's OEP USB identity is `1209:4F45` after starting; a custom implementation follows
its image's information. Some composite USB configurations keep a serial function, so changing to OEP does not always
mean the CDC goes away.

1. **Wait for the start and re-enumeration**: keep the successful write and show "Starting as OEP". The old endpoint
   going away is an expected change. The API to use comes from the image's known configuration; the user is never
   asked for USB / Serial / HID.
2. **Connect to the booted OEP**: an allowed endpoint confirmed as the same unit is opened by itself. When a permission
   for the new identity / API is needed, or the unit is not known, "Allow the booted OEP and connect" lets the user
   choose it.
3. **Suggest a replug only when the device does not appear**: "Writing is done. Unplug the USB cable once and plug it
   into the same board again." Also the button states needed to boot normally. Never shown while writing.
4. **Back to setting up**: after it is recognised again, the permission and OEP check needed, then the probe's
   overview (P1). A replug is not taken to make a new permission unnecessary. The purpose, entries and the write's
   result are kept, and nothing is written again.

A changed VID/PID alone never makes a replug required. Automatic re-enumeration, getting permission and a physical
reconnect are different events.
Not being in the allowed list alone does not prove that "the OS does not see it", so the OEP device permission action
comes first. A replug is suggested when the device does not show in the chooser either, or under checked environment
specific conditions. OS-specific recovery steps are limited to what was checked on hardware.
A matching VID:PID or the order of appearing after reconnecting alone never decides the unit; §5 does.

## 4. The install's states

```mermaid
stateDiagram-v2
  [*] --> Prepared: target and port explained
  Prepared --> Selected: user chooses and allows the device
  Selected --> Verified: chip, image, version, effects confirmed
  Verified --> Writing: install run
  Writing --> Starting: write succeeded
  Writing --> WriteFailed: write failed
  WriteFailed --> Verified: cause fixed, retry
  Starting --> Probing: the original endpoint still usable
  Starting --> Enumerating: USB identity or configuration changes
  Enumerating --> Probing: the same allowed OEP endpoint taken
  Enumerating --> Permission: the booted device needs permission or a choice
  Permission --> Probing: user allows the OEP device
  Permission --> Replug: the device is not listed
  Replug --> Enumerating: the same board replugged
  Probing --> Configuring: unit, functions, settings read
  Probing --> Attention: permission / port / recovery needed
  Attention --> Probing: allowed, or retried on the same port
  Configuring --> Ready: state read
  Ready --> [*]
```

Starting / Enumerating / Permission / Replug / Probing / Attention / Configuring are display states within the same
install. When the URL changes, the device, the successful write, the entries, the progress and where to return are not
lost.

| State | Example of what the user is told | Main action |
| --- | --- | --- |
| Selected | "Checking the device chosen" | Cancel. Cancelling the choice is not a failure |
| Verified | "Installing OEP … on ESP32 …" | Run the install / change the target |
| Writing | "Writing …%" | Moving on is held back while a step cannot be stopped safely |
| Starting / Probing | "Writing is done. Getting the same device ready to set up" | Wait. If it takes long, retry / check the port |
| Enumerating | "Starting as OEP. Waiting for the USB device to change" | Wait. If needed, to permission for the booted device |
| Permission | "Writing is done. Allow the connection to the booted OEP" | Allow the OEP device. If it does not show, the replug guidance |
| Replug | "Writing is done. Unplug the USB and plug it into the same board again" | Wait for it to be recognised, then the permission needed, and go on |
| Attention | "Writing is done. Check the communication with the device", and the like, by cause | Targeted recovery / retry |
| Configuring | "Reading the probe's state" | Wait |
| Ready | "OEP is installed" | To the probe's overview (P1) |

Automatic retries have a limit and never wait forever. The initial design waits up to about 30 s, updating the state
while waiting, then switches to actions by cause. Waiting times are tuned by measuring on hardware. A timeout is never
read as a failed firmware write.

## 5. What is carried over, and the unit

Installing passes explicit handoff information to connecting.

| Information | Use, how long it is kept |
| --- | --- |
| Where it was called from, how far the install got | Returning to the same task. Kept within the tab |
| The SerialPort / USBDevice chosen | Access to the original device. JavaScript handles are never stored as JSON |
| The original path, the path expected after writing | A SerialPort that remains is reused. On a USB change, the expected identity / interface / API and whether the new endpoint has been taken are kept. No CDC / UART classification needed |
| Chip ID / revision, the firmware version / image installed | Refusing a mismatch and checking the result. Keeps an image off a different part |
| The unit_id before installing, ROM-specific information read, the grounds for matching | Confirming the unit. Turning ROM information into an OEP ID only where the implementation guarantees it |
| The write's result, the OEP check's result, the settings read | Partial success kept; steps that succeeded are not repeated |
| Settings being entered and whether they are saved | Kept through recovering the connection, but never applied to another unit by itself |

The order is: the endpoint kept → an allowed endpoint that can be confirmed as the same unit → an endpoint the user
allowed, naming the target. After the OEP check, unit_id, model and the available functions are checked.
With several candidates whose unit cannot be told, the first is never opened by itself. Seeing only one of a kind is
not proof that it is the unit.

After the tab is reloaded, neither the handles nor the evidence of the whole run are sure to remain. The history can
keep "install run", "start confirmed" and the like apart, but the hardware's state after reconnecting is what counts.
A reload never makes the page flash again by itself.

## 6. Sessions and communication

- ROM writing and OEP are different protocols. The reader / writer the writing library holds is released before OEP
  is opened; the same port is never opened twice.
- The writing baud is not used for OEP. OEP over serial starts at the specification's initial speed. The page never
  raises it.
- Connecting alone never resets a probe that is running normally. Moving to the ROM and the reset after writing are
  part of the explicit install / update action.
- After writing, no earlier session or temporary resource is taken as restored; the new boot's declarations and state
  are read.
- Reading the functions and showing the settings forms never connect to, search for or drive the target.
- Once the probe's state is read, the lock is taken when a settings or save action needs it. Another holder is never
  released by force.
- When the firmware version after connecting is not the one expected, "written" is told apart from "the expected
  version is confirmed running". With an image brought along, an unknown expected version is shown too.
- A new merged image write and an update of an existing application affect the storage differently. Where the image's
  range and format cannot guarantee settings are kept, the page never says they are.

## 7. Failures and where they lead

| Problem | Result kept | Next step shown | Never |
| --- | --- | --- | --- |
| Device choice cancelled | Entries before choosing | Reopen the same device choice | Back to the start with an error |
| Chip / image mismatch | What was detected, nothing written | Check the matching image or the target | Go on ignoring the part number |
| Write stopped, verification failed | The steps done and where it failed | Guidance back to ROM waiting → retry | Show it as usable |
| Write succeeded, no OEP answer | The successful write, the port expected | Retry on the same port, release BOOT / RESET, check the supported port | Writing again as the first choice |
| Permission needed after re-enumeration | The successful write, the unit candidates, the entries | "Allow the booted OEP" | Back to a general transport choice |
| OEP not listed after the USB configuration changes | The successful write, the expected booted configuration, the entries | Replug the same board's USB → recognised / allowed → OEP check | Force a replug for a VID/PID change alone, write again, choose another unit by itself |
| Another device chosen | The original target and task | Explain the mismatch and choose again | Apply settings to another unit by itself |
| Another application uses the port / lock | Settings entered | Close the application / tab using it and retry | Force by itself |
| Only reading the settings failed | OEP connected, what was read | Read the settings again / diagnostics | Start the install over |
| Unplugged or restarted during a task | The entries, the last result, the uncertainty of what ran | Reconnect to the same device, read the state again | Send outputs, transfers or writes again by itself |
| Unsupported browser / permission policy | What is being read, the board chosen | The APIs needed and where they are available | Make the whole explanation page unusable |

## 8. Browser limits and grounds

Web Serial gets endpoints from `requestPort()` on a user action, or from `getPorts()` for those already allowed.
Closing a port needs the locks of the streams held to be released. Following these, the page reopens within itself the
same port whose permission remains.
Grounds: [Chrome's Web Serial guide](https://developer.chrome.com/docs/capabilities/serial) (checked 2026-11-06).

WebUSB and Serial are different APIs, each with its own device permissions. Getting and allowing USB devices follows
the [WebUSB specification](https://wicg.github.io/webusb/). A ROM's permission is never assumed to move by itself to a
running device with another identity. For getting allowed USB devices and new permissions on a user action, see also
[Chrome's WebUSB guide](https://developer.chrome.com/docs/capabilities/usb) (checked 2026-11-06).
Device re-enumeration, permissions being kept and whether a replug is needed are checked per combination of OS,
browser, board and firmware image. Hardware conditions that require a replug have not been confirmed yet.

OEP grounds:
[transports](https://github.com/Open-Embedded-Probe/oep-spec/blob/main/docs/oep-transports.md),
[host guide §1-5](https://github.com/Open-Embedded-Probe/oep-spec/blob/main/docs/host-development-guide.md),
[USB identity](https://github.com/Open-Embedded-Probe/oep-spec/blob/main/docs/usb-identity.md).
The public page detects API support at run time, and the guidance on supported OS / browsers is updated to the
combinations checked on hardware.
