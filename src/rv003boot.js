// @ts-check
// SPDX-License-Identifier: MIT
// Writing a CH32V003 / CH32V00x through the rv003usb HID bootloader (1209:b003; the UIAPduino's 1209:b803; any HID
// interface whose top-level collection is Generic Desktop / 0xFF with feature report 0xAA). The bootloader takes a
// 128-byte feature report holding a small RISC-V stub and runs it; the stubs read and write words, load 64 bytes into
// the flash page buffer and start a page program. The steps, stubs and waits are ch32rv's crates/boot (their
// assembly in its stubs/): page by page, a page that differs is erased once, loaded 64 bytes per report (each chunk
// XORed with the mask byte that needs the fewest USB stuff bits, undone on the part; all-0xFF chunks left out),
// programmed with one STRT, and read back; a page that reads back wrong is done again, twice at most. After each
// erase / STRT the host keeps off the bus for 10 ms (the bootloader runs from flash).
//
// The transport is a WebHID-shaped device (the browser's HIDDevice, or a shim in Node): sendFeatureReport(id, data)
// with the 127 bytes after the report ID, receiveFeatureReport(id) -> DataView.

export const HID_BOOT_IDS = Object.freeze([[0x1209, 0xb803], [0x1209, 0xb003]]);
/** The bootloader's HID top-level collection: Usage Page Generic Desktop (0x01), Usage 0xFF. */
export const HID_BOOT_USAGE = Object.freeze({ usagePage: 0x0001, usage: 0x00ff });
export const HID_BOOT_FILTERS = Object.freeze([...HID_BOOT_IDS.map(([vendorId, productId]) => ({ vendorId, productId })), { ...HID_BOOT_USAGE }]);

const FLASH_BASE = 0x08000000;
const CHUNK = 64;
const REPORT_SIZE = 128;
export const HID_BOOT_REPORT_ID = 0xaa;

const FLASH = { KEYR: 0x40022004, OBKEYR: 0x40022008, STATR: 0x4002200c, CTLR: 0x40022010, ADDR: 0x40022014, OBR: 0x4002201c, MODEKEYR: 0x40022024 };
const CTLR = { PAGE_PG: 0x00010000, PAGE_ER: 0x00020000, BUF_RST: 0x00080000, START: 0x00000040 };
const FLASH_BUSY_QUIET_MS = 10;

const STUB = {
  haltWait: Uint8Array.of(0x81, 0x46, 0x94, 0xc1, 0xfd, 0x56, 0x14, 0xc1, 0x82, 0x80),
  wordRead: Uint8Array.of(
    0x23, 0xa0, 0x05, 0x00, 0x13, 0x07, 0x45, 0x03, 0x0c, 0x43, 0x50, 0x43, 0x2e, 0x96, 0x21, 0x07,
    0x94, 0x41, 0x14, 0xc3, 0x91, 0x05, 0x11, 0x07, 0xe3, 0xcc, 0xc5, 0xfe, 0x93, 0x06, 0xf0, 0xff,
    0x14, 0xc1, 0x82, 0x80, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0),
  wordWrite: Uint8Array.of(
    0x23, 0xa0, 0x05, 0x00, 0x13, 0x07, 0x45, 0x03, 0x0c, 0x43, 0x50, 0x43, 0x2e, 0x96, 0x21, 0x07,
    0x14, 0x43, 0x94, 0xc1, 0x91, 0x05, 0x11, 0x07, 0xe3, 0xcc, 0xc5, 0xfe, 0x93, 0x06, 0xf0, 0xff,
    0x14, 0xc1, 0x82, 0x80, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0),
  /** stubs/load64.S: 64 bytes (XORed with the mask) into the page buffer, each word's BUF_LOAD waited out by a read */
  load64: Uint8Array.of(
    0x13, 0x07, 0x05, 0x03, 0x0c, 0x43, 0x5c, 0x43, 0x10, 0x47, 0x54, 0x47, 0xb1, 0x8e, 0x94, 0xc1,
    0xb7, 0x06, 0x05, 0x00, 0xd4, 0xc3, 0x94, 0x41, 0x91, 0x05, 0x11, 0x07, 0x13, 0xf3, 0xf5, 0x03,
    0xe3, 0x15, 0x03, 0xfe, 0xfd, 0x56, 0x14, 0xc1, 0x82, 0x80, 0x01, 0x00),
  /** stubs/start.S: FLASH_ADDR = the page, CTLR = PAGE_PG | STRT, back at once (the host waits for BSY) */
  start: Uint8Array.of(
    0x13, 0x07, 0x05, 0x02, 0x0c, 0x43, 0x5c, 0x43, 0x8c, 0xc7, 0xb7, 0x06, 0x01, 0x00, 0x93, 0x86,
    0x06, 0x04, 0xd4, 0xc3, 0xfd, 0x56, 0x14, 0xc1, 0x82, 0x80, 0x01, 0x00),
  runApp: Uint8Array.of(
    0xb7, 0xf5, 0xff, 0x1f, 0x93, 0x87, 0xc5, 0x77, 0x03, 0xa7, 0x07, 0x00, 0x13, 0x57, 0x07, 0x01,
    0x83, 0x96, 0x07, 0x00, 0x93, 0xc7, 0xc6, 0x77, 0x63, 0x16, 0xf7, 0x00, 0x33, 0x87, 0xb6, 0x00,
    0x67, 0x00, 0x07, 0x00, 0xb7, 0x27, 0x02, 0x40, 0x93, 0x87, 0x87, 0x02, 0x37, 0x07, 0x67, 0x45,
    0x13, 0x07, 0x37, 0x12, 0x23, 0xa0, 0xe7, 0x00, 0xb7, 0x27, 0x02, 0x40, 0x93, 0x87, 0x87, 0x02,
    0x37, 0x97, 0xef, 0xcd, 0x13, 0x07, 0xb7, 0x9a, 0x23, 0xa0, 0xe7, 0x00, 0xb7, 0x27, 0x02, 0x40,
    0x93, 0x87, 0xc7, 0x00, 0x23, 0xa0, 0x07, 0x00, 0xb7, 0x27, 0x02, 0x40, 0x93, 0x87, 0x07, 0x01,
    0x13, 0x07, 0x00, 0x08, 0x23, 0xa0, 0xe7, 0x00, 0xb7, 0xf7, 0x00, 0xe0, 0x93, 0x87, 0x07, 0xd1,
    0x37, 0x07, 0x00, 0x80, 0x23, 0xa0, 0xe7, 0x00),
};
export const HID_BOOT_STUBS = STUB;

/** The parts behind an rv003usb bootloader by chip id (masked 0xFFFFFF0F): [id, part, code flash bytes, erase page
 * bytes]. Ids and sizes from ch32-device-data@f0cf9d4 (index/device_ids.csv, index/parts.csv): the CH32V003 family
 * (64-byte fast erase) and the CH32V00x family (256-byte fast erase). */
const PARTS = [
  [0x00730800, 'CH32M007E8R6', 63488, 256], [0x00740800, 'CH32M007E8U7', 63488, 256], [0x00700800, 'CH32M007G8R6', 63488, 256], [0x00700800, 'CH32M007G8R7', 63488, 256],
  [0x00220600, 'CH32V002A4M6', 16384, 256], [0x00230600, 'CH32V002D4U6', 16384, 256], [0x00200600, 'CH32V002F4P6', 16384, 256],
  [0x00210600, 'CH32V002F4U6', 16384, 256], [0x00240600, 'CH32V002J4M6', 16384, 256],
  [0x00320500, 'CH32V003A4M6', 16384, 64], [0x00300500, 'CH32V003F4P6', 16384, 64], [0x00310500, 'CH32V003F4U6', 16384, 64], [0x00330500, 'CH32V003J4M6', 16384, 64],
  [0x00400600, 'CH32V004F6P1', 32768, 256], [0x00410600, 'CH32V004F6U1', 32768, 256],
  [0x00530600, 'CH32V005D6U6', 32768, 256], [0x00500600, 'CH32V005E6R6', 32768, 256], [0x00520600, 'CH32V005F6P6', 32768, 256], [0x00510600, 'CH32V005F6U6', 32768, 256],
  [0x00670600, 'CH32V006D8U7', 63488, 256], [0x00610600, 'CH32V006E8R6', 63488, 256], [0x00610600, 'CH32V006E8R7', 63488, 256], [0x00640600, 'CH32V006F4U6', 16384, 256],
  [0x00630600, 'CH32V006F8P7', 63488, 256], [0x00620600, 'CH32V006F8U6', 63488, 256], [0x00620600, 'CH32V006F8U7', 63488, 256],
  [0x00600600, 'CH32V006K8U6', 63488, 256], [0x00600600, 'CH32V006K8U7', 63488, 256],
  [0x00710600, 'CH32V007E8R6', 63488, 256], [0x00710600, 'CH32V007E8R7', 63488, 256], [0x00720600, 'CH32V007K8U6', 63488, 256], [0x00720600, 'CH32V007K8U7', 63488, 256],
];

/** `part`: the part, or every part with that id ("A / B"); null when only the family is known. `family`: null when the
 * chip gave no id at all and is taken as a CH32V003.
 * @typedef {{ page: number, flash: number, part: string | null, family: string | null }} HidBootTarget */

/** A chip whose id cannot be read is taken as a CH32V003 (64-byte pages, 16 KiB). */
const V003_TARGET = Object.freeze({ page: 64, flash: 16 * 1024, part: null, family: null });

/** Where the id is: the CH32V003's own address, and the CH32V00x family's. */
const ID_AT_V003 = 0x1ffff7c4, ID_AT_V00X = 0x1ffff704;

/** The target for a chip id. The revision (bits 7:4) never counts. An id in the table gives its part or parts; one that
 * differs from the table only in the package digit (bits 19:16) gives the family. Either way the code flash is the
 * smallest of the parts it can be. Null: no family has this id.
 * @param {number} id @returns {HidBootTarget | null} */
export function hidBootTarget(id) {
  const like = (/** @type {number} */ mask) => PARTS.filter((p) => ((/** @type {number} */ (p[0]) ^ id) & mask) === 0);
  const exact = like(0xffffff0f), hits = exact.length ? exact : like(0xfff0ff0f);
  if (!hits.length) return null;
  return { page: /** @type {number} */ (hits[0][3]), flash: Math.min(...hits.map((p) => /** @type {number} */ (p[2]))),
    part: exact.length ? exact.map((p) => p[1]).join(' / ') : null, family: /** @type {string} */ (hits[0][1]).slice(0, 8) };
}

/** The mask byte to XOR a chunk with on the wire: the one whose encoding needs the fewest USB stuff bits (a bit stuffed
 * after every six 1s in a row, bytes sent LSB first). rv003usb's software USB refuses a report full of 1-runs.
 * @param {Uint8Array} chunk */
export function chunkMask(chunk) {
  let best = 0, bestBits = Infinity;
  for (let m = 0; m < 256; m++) {
    let run = 0, stuffed = 0;
    for (const b of chunk) {
      const x = b ^ m;
      for (let bit = 0; bit < 8; bit++) {
        if (x >> bit & 1) { if (++run === 6) { stuffed++; run = 0; } } else run = 0;
      }
    }
    if (stuffed < bestBits) { best = m; bestBits = stuffed; }
  }
  return best;
}

/** The report (with its ID first): stub, argument words, data, and the 0x1234ABCD trailer.
 * @param {Uint8Array} stub @param {number[]} words @param {Uint8Array} [data] */
export function hidBootReport(stub, words, data = new Uint8Array(0)) {
  if (4 + stub.length + words.length * 4 + data.length > REPORT_SIZE - 4) throw new HidBootError('invalid HID scratchpad payload');
  const r = new Uint8Array(REPORT_SIZE);
  r[0] = HID_BOOT_REPORT_ID;
  r.set(stub, 4);
  const v = new DataView(r.buffer);
  let at = 4 + stub.length;
  for (const w of words) { v.setUint32(at, w >>> 0, true); at += 4; }
  r.set(data, at);
  v.setUint32(REPORT_SIZE - 4, 0x1234abcd, true);
  return r;
}

export class HidBootError extends Error {
  /** @param {string} message @param {string} [code] @param {string} [detail] what was read, for a message in the page's words */
  constructor(message, code = 'hid-boot', detail = '') { super(message); this.code = code; this.detail = detail; }
}

/** @param {number} ms */
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** @param {any} e */
const why = (e) => (e instanceof Error ? e.message : String(e));

/** An opened rv003usb bootloader. */
export class Rv003Boot {
  /** @param {any} device a HIDDevice, opened */
  constructor(device) { this.device = device; }

  /** Open the device and halt-wait (the bootloader stays in its loop). @param {any} device @returns {Promise<Rv003Boot>} */
  static async open(device) {
    if (!device.opened) await device.open();
    const boot = new Rv003Boot(device);
    await boot.commit(hidBootReport(STUB.haltWait, []), false);
    return boot;
  }

  async close() { try { await this.device.close(); } catch { /* gone */ } }

  /** Send a report (retried 10 times), then (unless `noReply`) poll the answer until it says done (byte 1 = 0xFF).
   * @param {Uint8Array} report @param {boolean} noReply @returns {Promise<Uint8Array>} the answer with its ID first */
  async commit(report, noReply) {
    let last = null;
    for (let i = 0; i <= 10; i++) {
      try { await this.device.sendFeatureReport(HID_BOOT_REPORT_ID, report.subarray(1)); last = null; break; }
      catch (e) { last = e; await sleep(2); }
    }
    if (last) throw new HidBootError(`HID transfer failed: ${why(last)}`, 'transfer');
    if (noReply) return new Uint8Array(REPORT_SIZE);
    for (let i = 0; i <= 200; i++) {
      let r;
      try { r = withId(await this.device.receiveFeatureReport(HID_BOOT_REPORT_ID)); }
      catch { await sleep(5); continue; }
      if (r.length > 1 && r[1] === 0xff) return r;
      await sleep(1);
    }
    throw new HidBootError('HID stub did not complete', 'timeout');
  }

  /** @param {number} addr */
  async readWord(addr) {
    const r = await this.commit(hidBootReport(STUB.wordRead, [addr, 4]), false);
    return new DataView(r.buffer, r.byteOffset).getUint32(60, true);
  }
  /** @param {number} addr @param {number} value @param {boolean} [long] */
  async writeWord(addr, value, long = false) {
    const d = new Uint8Array(4); new DataView(d.buffer).setUint32(0, value >>> 0, true);
    await this.commit(hidBootReport(STUB.wordWrite, [addr, 4], d), long);
  }
  /** @param {number} addr */
  async read64(addr) { return (await this.commit(hidBootReport(STUB.wordRead, [addr, 64]), false)).slice(60, 124); }
  /** @param {number} addr @param {number} len a multiple of 64 */
  async readPage(addr, len) {
    const out = new Uint8Array(len);
    for (let k = 0; k < len; k += CHUNK) out.set(await this.read64(addr + k), k);
    return out;
  }

  async waitFlash() {
    for (let i = 0; i < 1000; i++) {
      const s = await this.readWord(FLASH.STATR);
      if ((s & 3) === 0) { if (s & 0x10) throw new HidBootError(`flash operation failed (STATR=0x${s.toString(16)})`, 'flash'); return; }
    }
    throw new HidBootError('HID stub did not complete', 'timeout');
  }

  async unlockFlash() {
    let ctlr = await this.readWord(FLASH.CTLR);
    if (ctlr & 0x8080) {
      for (const [a, v] of [[FLASH.KEYR, 0x45670123], [FLASH.KEYR, 0xcdef89ab], [FLASH.OBKEYR, 0x45670123], [FLASH.OBKEYR, 0xcdef89ab], [FLASH.MODEKEYR, 0x45670123], [FLASH.MODEKEYR, 0xcdef89ab]]) await this.writeWord(a, v);
      ctlr = await this.readWord(FLASH.CTLR);
      if (ctlr & 0x8080) throw new HidBootError(`flash is locked after the unlock sequence (CTLR=0x${(ctlr >>> 0).toString(16)})`, 'locked');
    }
    const obr = await this.readWord(FLASH.OBR);
    if (obr & 2) throw new HidBootError(`the chip is read-protected (OBR=0x${(obr >>> 0).toString(16)})`, 'protected');
  }

  /** The chip the bootloader runs on, from its id. Each address is believed only for the family that has its id there:
   * the other's word can be anything. An id that is there but of no known family is refused (the page size would be a
   * guess); no id at either address is taken as a CH32V003. @returns {Promise<HidBootTarget>} */
  async target() {
    /** @type {string[]} */ const unknown = [];
    for (const at of [ID_AT_V003, ID_AT_V00X]) {
      let id;
      try { id = (await this.readWord(at)) >>> 0; } catch { continue; }
      if (id === 0 || id === 0xffffffff || id === 0xe339e339) continue;
      const t = hidBootTarget(id);
      if (t && (t.family === 'CH32V003') === (at === ID_AT_V003)) return t;
      unknown.push(`0x${id.toString(16).padStart(8, '0')} at 0x${at.toString(16)}`);
    }
    if (unknown.length) throw new HidBootError(`not a known CH32V003 / CH32V00x chip id: ${unknown.join(', ')}`, 'unknown-chip', unknown.join(', '));
    return { ...V003_TARGET };
  }

  /** @param {number} addr */
  async erasePage(addr) {
    await this.writeWord(FLASH.CTLR, CTLR.PAGE_ER);
    await this.writeWord(FLASH.ADDR, addr);
    await this.writeWord(FLASH.CTLR, CTLR.PAGE_ER | CTLR.START, true);
    await sleep(FLASH_BUSY_QUIET_MS);
    await this.waitFlash();
  }

  /** Program an erased page as the EVT's FLASH_ROM_WRITE: buffer reset, 64 bytes per report, one STRT.
   * @param {number} addr @param {Uint8Array} data one page */
  async programPage(addr, data) {
    await this.writeWord(FLASH.CTLR, CTLR.PAGE_PG);
    await this.writeWord(FLASH.CTLR, CTLR.PAGE_PG | CTLR.BUF_RST);
    await this.waitFlash();
    for (let k = 0; k < data.length; k += CHUNK) {
      const chunk = data.subarray(k, k + CHUNK);
      if (chunk.every((b) => b === 0xff)) continue;          // the reset buffer holds 0xFF already
      const m = chunkMask(chunk);
      await this.commit(hidBootReport(STUB.load64, [addr + k, FLASH.STATR, (m * 0x01010101) >>> 0], chunk.map((b) => b ^ m)), false);
    }
    await this.commit(hidBootReport(STUB.start, [addr, FLASH.STATR]), true);
    await sleep(FLASH_BUSY_QUIET_MS);
    await this.waitFlash();
    await this.writeWord(FLASH.CTLR, 0);
  }

  /** Start the application. */
  async runApp() { await this.commit(hidBootReport(STUB.runApp, []), true); }
}

/** A receiveFeatureReport answer laid out as 128 bytes with the report ID's place first, as hidapi gives it: 128 bytes
 * are taken as they are (the bootloader puts its scratchpad's first byte there, not 0xAA), 127 as the bytes after the ID.
 * @param {DataView} v */
function withId(v) {
  const b = new Uint8Array(v.buffer, v.byteOffset, v.byteLength);
  if (b.length >= REPORT_SIZE) return b.slice(0, REPORT_SIZE);
  const out = new Uint8Array(REPORT_SIZE);
  out[0] = HID_BOOT_REPORT_ID; out.set(b.subarray(0, REPORT_SIZE - 1), 1);
  return out;
}

/**
 * Write `image` (from the start of code flash) through an opened bootloader, page by page, only the pages that differ.
 * @param {Rv003Boot} boot @param {Uint8Array} image
 * @param {{ run?: boolean, onProgress?: (done: number, total: number) => void, log?: (line: string) => void }} [opts]
 */
export async function hidBootWrite(boot, image, { run = true, onProgress, log } = {}) {
  const target = await boot.target();
  log?.(`HID: ${target.part ?? (target.family ? `${target.family} (part not known)` : 'CH32V003 (no chip id read)')}, ${target.page}-byte pages, ${target.flash} bytes of code flash`);
  if (image.length > target.flash) throw new HidBootError(`the image is ${image.length} bytes; the chip's code flash is ${target.flash} bytes`, 'too-large');
  const page = target.page, total = Math.ceil(image.length / page);
  const padded = new Uint8Array(total * page).fill(0xff);
  padded.set(image);
  await boot.unlockFlash();
  let written = 0, rewritten = 0;
  for (let p = 0; p < total; p++) {
    const expected = padded.subarray(p * page, (p + 1) * page), addr = FLASH_BASE + p * page;
    if (!same(await boot.readPage(addr, page), expected)) {
      let ok = false;
      for (let attempt = 0; attempt < 3 && !ok; attempt++) {
        if (attempt) rewritten++;
        await boot.erasePage(addr);
        if (expected.some((b) => b !== 0xff)) await boot.programPage(addr, expected);
        ok = same(await boot.readPage(addr, page), expected);
      }
      if (!ok) throw new HidBootError(`read-back mismatch at 0x${addr.toString(16)}`, 'verify');
      written++;
    }
    onProgress?.(p + 1, total);
  }
  log?.(`HID: ${written} of ${total} page(s) written${rewritten ? `, ${rewritten} written again after a read-back that differed` : ''}, all read back`);
  if (run) { await boot.runApp(); log?.('HID: the application starts'); }
  return { bytes: image.length, pages: total, pagesWritten: written, rewritten, pageSize: page, part: target.part, running: run };
}

/** @param {Uint8Array} a @param {Uint8Array} b */
function same(a, b) { return a.length === b.length && a.every((x, i) => x === b[i]); }
