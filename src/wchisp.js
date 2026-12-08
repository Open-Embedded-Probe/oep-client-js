// @ts-check
// SPDX-License-Identifier: MIT
// Writing a CH32 through WCH's factory ISP bootloader (the one in the chip's BOOT area) over USB bulk, EP 0x02 OUT /
// 0x82 IN, on a WebUSB USBDevice (the browser's, or the `usb` package's WebUSB in Node). The same protocol and steps as
// ch32rv's crates/isp (its own implementation; references: minichlink's pgm-wch-isp.c, wch-protocols
// pc-to-device-isp): Identify, ReadConfig (the UID), IspKey with an all-zero seed, erase the image's 1 KiB sectors (8 at
// least), Program 56 bytes per request XORed with the key, Verify, and End (with a reset into the application).
//
// A request is `cmd len(2 LE) payload`; the reply is `cmd 00 len(2 LE) payload`. ISP devices carry no USB serial.
// WCH-Link's IAP mode shares 4348:55e0 but does not answer Identify the factory way, which is how it is told apart.

/** USB IDs the factory bootloader enumerates with. */
export const ISP_IDS = Object.freeze([[0x1a86, 0x55e0], [0x4348, 0x55e0]]);
export const ISP_USB_FILTERS = Object.freeze(ISP_IDS.map(([vendorId, productId]) => ({ vendorId, productId })));

const EP = 2;
const CMD = { identify: 0xa1, end: 0xa2, key: 0xa3, erase: 0xa4, program: 0xa5, verify: 0xa6, readConfig: 0xa7 };
/** Data bytes per Program / Verify request (64 bytes on the wire with `cmd len(2) addr(4) pad(1)`). */
export const ISP_CHUNK = 56;
/** The bootloader erases in 1 KiB sectors. */
export const ISP_SECTOR = 1024;
const PAD_TO = 256;
const MIN_ERASE_SECTORS = 8;
const IDENTIFY_MAGIC = new TextEncoder().encode('MCU ISP & WCH.CN');
const TIMEOUT_MS = 5000;

export class IspError extends Error {
  /** @param {string} message @param {string} [code] */
  constructor(message, code = 'isp') { super(message); this.code = code; }
}

/** The series name by Identify's device type, for display. @param {number} type @returns {string | null} */
export function ispSeriesName(type) {
  return { 0x14: 'CH32F10x', 0x15: 'CH32V10x', 0x17: 'CH32V30x', 0x18: 'CH32V20x', 0x19: 'CH32F20x', 0x20: 'CH32V00x', 0x21: 'CH32V00x', 0x23: 'CH32X03x', 0x24: 'CH32L10x', 0x25: 'CH32V00x' }[type] ?? null;
}

/** Code flash size by Identify, for the series it is known for (null otherwise: no size check).
 * CH32X03x: chip ids ending in 7 are the 48 KiB parts, the others have 62 KiB usable.
 * @param {{ chipId: number, deviceType: number }} id @returns {number | null} */
export function ispFlashSize(id) {
  if (id.deviceType === 0x23) return (id.chipId & 0x0f) === 7 ? 48 * 1024 : 62 * 1024;
  return null;
}

/** The 8-byte XOR key for an all-zero IspKey seed: every byte the UID's byte sum, the last one plus the chip id.
 * @param {Uint8Array} uid @param {number} chipId */
export function ispXorKey(uid, chipId) {
  const sum = uid.reduce((a, b) => (a + b) & 0xff, 0);
  const key = new Uint8Array(8).fill(sum);
  key[7] = (sum + chipId) & 0xff;
  return key;
}

/** The image padded with 0xFF to the bootloader's 256-byte boundary. @param {Uint8Array} image */
export function ispPad(image) {
  const out = new Uint8Array(Math.ceil(image.length / PAD_TO) * PAD_TO).fill(0xff);
  out.set(image);
  return out;
}

/** The sectors erased for an image of `len` bytes: its 1 KiB sectors, 8 at least. @param {number} len */
export function ispEraseCount(len) { return Math.max(Math.ceil(len / ISP_SECTOR), MIN_ERASE_SECTORS); }

/** A promise that rejects after `ms` (the WebUSB transfer itself has no timeout). @template T @param {Promise<T>} p @param {number} ms @param {string} what @returns {Promise<T>} */
function within(p, ms, what) {
  /** @type {any} */
  let timer;
  return Promise.race([p.finally(() => clearTimeout(timer)), new Promise((_, rej) => { timer = setTimeout(() => rej(new IspError(`${what}: no reply within ${ms} ms`, 'timeout')), ms); })]);
}

/** @typedef {{ chipId: number, deviceType: number }} IspIdentity */
/** @typedef {{ head: Uint8Array, config: Uint8Array, btver: Uint8Array, uid: Uint8Array }} IspConfig */

/** An opened factory ISP bootloader. */
export class WchIsp {
  /** @param {any} device a USBDevice, opened, interface 0 claimed */
  constructor(device) {
    this.device = device; this.timeoutMs = TIMEOUT_MS;
    /** @type {IspIdentity | null} */ this.identity = null;
    /** @type {Uint8Array | null} */ this.key = null;
  }

  /** Open the device and claim interface 0. @param {any} device @returns {Promise<WchIsp>} */
  static async open(device) {
    if (!device.opened) await device.open();
    if (!device.configuration) await device.selectConfiguration(1);
    await device.claimInterface(0);
    return new WchIsp(device);
  }

  async close() { try { await this.device.releaseInterface(0); } catch { /* gone */ } try { await this.device.close(); } catch { /* gone */ } }

  /** @param {Uint8Array} frame */
  async send(frame) {
    const r = await within(this.device.transferOut(EP, frame), this.timeoutMs, 'USB write');
    if (r.status !== 'ok' || r.bytesWritten !== frame.length) throw new IspError(`short write: ${r.bytesWritten ?? 0} of ${frame.length} byte(s)`);
  }

  /** @param {number} [ms] @returns {Promise<Uint8Array>} */
  async recv(ms = this.timeoutMs) {
    const r = await within(this.device.transferIn(EP, 64), ms, 'USB read');
    if (r.status !== 'ok' || !r.data) throw new IspError(`USB read: ${r.status}`);
    return new Uint8Array(r.data.buffer, r.data.byteOffset, r.data.byteLength).slice();
  }

  /** One request, the reply's payload (its `cmd 00 len` header checked). @param {number} cmd @param {Uint8Array | number[]} payload */
  async transact(cmd, payload) {
    const tx = new Uint8Array(3 + payload.length);
    tx[0] = cmd; tx[1] = payload.length & 0xff; tx[2] = payload.length >> 8; tx.set(payload, 3);
    await this.send(tx);
    const rx = await this.recv();
    const len = rx.length >= 4 ? rx[2] | rx[3] << 8 : -1;
    if (rx[0] !== cmd || rx.length !== 4 + len) throw new IspError(`unexpected reply to 0x${cmd.toString(16)}: ${hexOf(rx)}`, 'reply');
    return rx.slice(4);
  }

  /** A request answered `status 00`; a non-zero status is an error. @param {number} cmd @param {Uint8Array | number[]} payload */
  async status(cmd, payload) {
    const r = await this.transact(cmd, payload);
    if (!r.length) throw new IspError(`unexpected reply to 0x${cmd.toString(16)}`, 'reply');
    if (r[0] !== 0) throw new IspError(`0x${cmd.toString(16)} failed with status 0x${r[0].toString(16)}`, 'status');
  }

  /** Identify: the chip id and device type (what is sent is ignored; the reply names the real ones). @returns {Promise<IspIdentity>} */
  async identify() {
    let r;
    try { r = await this.transact(CMD.identify, [0, 0, ...IDENTIFY_MAGIC]); }
    catch (e) { if (e instanceof IspError && e.code === 'reply') throw new IspError('not a factory ISP bootloader (WCH-Link\'s IAP mode answers otherwise)', 'not-isp'); throw e; }
    if (r.length !== 2) throw new IspError('not a factory ISP bootloader', 'not-isp');
    this.identity = { chipId: r[0], deviceType: r[1] };
    return this.identity;
  }

  /** ReadConfig, every field. @returns {Promise<IspConfig>} */
  async readConfig() {
    const r = await this.transact(CMD.readConfig, [0x1f, 0x00]);
    if (r.length < 26) throw new IspError('unexpected reply to ReadConfig', 'reply');
    return { head: r.slice(0, 2), config: r.slice(2, 14), btver: r.slice(14, 18), uid: r.slice(18, 26) };
  }

  /** IspKey with an all-zero seed; the bootloader's key sum is checked against ours. @param {IspConfig} cfg */
  async setKey(cfg) {
    if (!this.identity) throw new IspError('identify first');
    const key = ispXorKey(cfg.uid, this.identity.chipId);
    const r = await this.transact(CMD.key, new Uint8Array(30));
    const ours = key.reduce((a, b) => (a + b) & 0xff, 0);
    if (r[0] !== ours) throw new IspError(`the bootloader's key check does not match ours (sent 0x${ours.toString(16)}, got 0x${(r[0] ?? 0).toString(16)})`, 'key');
    this.key = key;
  }

  /** Erase exactly `sectors` 1 KiB sectors from the start of code flash. @param {number} sectors */
  async erase(sectors) { await this.status(CMD.erase, [sectors & 0xff, sectors >> 8 & 0xff, sectors >> 16 & 0xff, sectors >>> 24]); }

  /** @param {number} cmd @param {number} offset @param {Uint8Array} chunk */
  async dataCmd(cmd, offset, chunk) {
    if (!this.key) throw new IspError('no key yet');
    const p = new Uint8Array(5 + chunk.length);
    p[0] = offset & 0xff; p[1] = offset >> 8 & 0xff; p[2] = offset >> 16 & 0xff; p[3] = offset >>> 24;
    for (let i = 0; i < chunk.length; i++) p[5 + i] = chunk[i] ^ this.key[i % 8];
    await this.status(cmd, p);
  }

  /** Program from the start of code flash, padded to 256 bytes, then the empty request that commits the last page.
   * @param {Uint8Array} image @param {(done: number) => void} [progress] */
  async program(image, progress) {
    const padded = ispPad(image);
    let off = 0;
    for (; off < padded.length; off += ISP_CHUNK) {
      await this.dataCmd(CMD.program, off, padded.subarray(off, off + ISP_CHUNK));
      progress?.(Math.min(off + ISP_CHUNK, image.length));
    }
    await this.dataCmd(CMD.program, padded.length, new Uint8Array(0));
  }

  /** Verify: the bootloader compares each chunk and answers a non-zero status on a difference.
   * @param {Uint8Array} image @param {(done: number) => void} [progress] */
  async verify(image, progress) {
    const padded = ispPad(image);
    for (let off = 0; off < padded.length; off += ISP_CHUNK) {
      try { await this.dataCmd(CMD.verify, off, padded.subarray(off, off + ISP_CHUNK)); }
      catch (e) { if (e instanceof IspError && e.code === 'status') throw new IspError(`verify mismatch in the chunk at offset 0x${off.toString(16)}`, 'verify'); throw e; }
      progress?.(Math.min(off + ISP_CHUNK, image.length));
    }
  }

  /** Leave the bootloader; with `run`, reset into the application. The bootloader resets only once its answer has been
   * read (about 200 ms later on a CH32X035), so the answer is read, best effort (it can race the reset). Without `run`, a
   * CH32X035 (bootloader 2.60) stalls the next session and starts the application by itself about 10 s later; a
   * bootloader never sent End stays (a failed write can be done again). @param {boolean} run */
  async end(run) {
    await this.send(Uint8Array.of(CMD.end, 0x01, 0x00, run ? 1 : 0));
    try { await this.recv(500); } catch { /* the reset won the race */ }
  }
}

/** @param {Uint8Array} b */
function hexOf(b) { return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join(' '); }

/**
 * @typedef {object} IspInfo
 * @property {IspIdentity} identity
 * @property {string | null} series
 * @property {number | null} flashBytes   null: not known for this series (no size check)
 * @property {string} btver               as WCH's tools print it (2.60)
 * @property {string} uid                 hex
 * @property {boolean} readProtected
 */

/** What the bootloader says about the chip (Identify, ReadConfig). @param {WchIsp} isp @returns {Promise<IspInfo & { cfg: IspConfig }>} */
export async function ispInfo(isp) {
  const identity = await isp.identify();
  const cfg = await isp.readConfig();
  return { identity, cfg, series: ispSeriesName(identity.deviceType), flashBytes: ispFlashSize(identity), btver: `${cfg.btver[1]}.${cfg.btver[2]}${cfg.btver[3]}`,
    uid: hexOf(cfg.uid).replace(/ /g, ''), readProtected: cfg.config[0] !== 0xa5 };
}

/**
 * Write `image` (from the start of code flash) through an opened bootloader: check the chip, set the key, erase the
 * image's sectors (8 at least), program, verify, and leave (into the application when `run`). A read-protected chip
 * is refused (lifting the protection erases the whole flash; ch32rv's `isp unprotect` does that).
 * @param {WchIsp} isp @param {Uint8Array} image
 * @param {{ run?: boolean, onProgress?: (done: number, total: number, phase: 'erase' | 'program' | 'verify') => void, log?: (line: string) => void }} [opts]
 */
export async function ispWrite(isp, image, { run = true, onProgress, log } = {}) {
  const info = await ispInfo(isp);
  log?.(`ISP: ${info.series ?? `device type 0x${info.identity.deviceType.toString(16)}`} chip id 0x${info.identity.chipId.toString(16)}, bootloader ${info.btver}, UID ${info.uid}`);
  if (info.readProtected) throw new IspError('the chip is read-protected; lifting the protection erases the whole flash (ch32rv isp unprotect)', 'protected');
  if (info.flashBytes != null && image.length > info.flashBytes) throw new IspError(`the image is ${image.length} bytes; the chip's code flash is ${info.flashBytes} bytes`, 'too-large');
  await isp.setKey(info.cfg);
  const sectors = ispEraseCount(image.length);
  onProgress?.(0, image.length, 'erase');
  log?.(`ISP: erase ${sectors} sector(s) of 1 KiB`);
  await isp.erase(sectors);
  await isp.program(image, (d) => onProgress?.(d, image.length, 'program'));
  log?.(`ISP: programmed ${image.length} byte(s)`);
  await isp.verify(image, (d) => onProgress?.(d, image.length, 'verify'));
  log?.('ISP: verified');
  await isp.end(run);
  log?.(run ? 'ISP: left the bootloader, the application starts' : 'ISP: left in the bootloader');
  return { bytes: image.length, erasedSectors: sectors, series: info.series, chipId: info.identity.chipId, deviceType: info.identity.deviceType, btver: info.btver, running: run };
}

