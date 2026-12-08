// @ts-check
// SPDX-License-Identifier: MIT
// A CH32 code-flash image from the file a user picks: a raw .bin (from the start of code flash), an Intel HEX or an ELF
// (its loadable segments by physical address). Both the low alias (0x0000_0000) and the physical address
// (0x0800_0000) count from the start of code flash; a segment outside code flash (option bytes, RAM) is refused, since
// the bootloaders write code flash only. Gaps are filled with 0xFF. The same rules as ch32rv's `isp flash` / `boot
// flash` images.

export const CODE_FLASH_START = 0x08000000;
/** Code flash offsets at or past this are not code flash on any CH32. */
const CODE_FLASH_SPAN = 0x00100000;

export class Ch32ImageError extends Error {}

/** @typedef {{ addr: number, data: Uint8Array }} Segment */

/** The flash offset of `addr` (alias or physical), or throws when it is not code flash. @param {number} addr @param {number} len */
function flashOffset(addr, len) {
  const base = addr >= CODE_FLASH_START ? addr - CODE_FLASH_START : addr;
  if (base < 0 || base + len > CODE_FLASH_SPAN) {
    throw new Ch32ImageError(`the data at 0x${addr.toString(16).padStart(8, '0')} is outside code flash; the bootloader writes code flash only`);
  }
  return base;
}

/** Segments laid out from the start of code flash, gaps 0xFF. @param {Segment[]} segments @returns {Uint8Array} */
function flatten(segments) {
  let end = 0;
  const placed = segments.filter((s) => s.data.length).map((s) => { const at = flashOffset(s.addr, s.data.length); end = Math.max(end, at + s.data.length); return { at, data: s.data }; });
  if (!end) throw new Ch32ImageError('the image holds no data');
  const out = new Uint8Array(end).fill(0xff);
  for (const s of placed) out.set(s.data, s.at);
  return out;
}

/** Intel HEX records 00 (data), 01 (end), 02 (extended segment), 04 (extended linear); 03 / 05 (start) are ignored.
 * @param {string} text @returns {Segment[]} */
export function parseIntelHex(text) {
  /** @type {Segment[]} */
  const segments = [];
  let upper = 0, ended = false, lineNo = 0;
  /** @type {{ addr: number, bytes: number[] } | null} */
  let run = null;
  const close = () => { if (run) segments.push({ addr: run.addr, data: Uint8Array.from(run.bytes) }); run = null; };
  for (const raw of text.split(/\r?\n/)) {
    lineNo++;
    const line = raw.trim();
    if (!line) continue;
    if (ended) break;
    if (line[0] !== ':' || line.length < 11 || line.length % 2 === 0 || /[^0-9a-fA-F]/.test(line.slice(1))) throw new Ch32ImageError(`Intel HEX line ${lineNo}: not a record`);
    const b = [];
    for (let i = 1; i < line.length; i += 2) b.push(parseInt(line.slice(i, i + 2), 16));
    const [n, hi, lo, type] = b;
    if (b.length !== n + 5) throw new Ch32ImageError(`Intel HEX line ${lineNo}: length does not match`);
    if ((b.reduce((a, x) => a + x, 0) & 0xff) !== 0) throw new Ch32ImageError(`Intel HEX line ${lineNo}: checksum error`);
    const data = b.slice(4, 4 + n);
    if (type === 0x00) {
      const addr = (upper + (hi << 8 | lo)) >>> 0;
      if (!run || run.addr + run.bytes.length !== addr) { close(); run = { addr, bytes: [] }; }
      run.bytes.push(...data);
    } else if (type === 0x01) ended = true;
    else if (type === 0x02) upper = ((data[0] << 8 | data[1]) << 4) >>> 0;
    else if (type === 0x04) upper = ((data[0] << 8 | data[1]) << 16) >>> 0;
    else if (type !== 0x03 && type !== 0x05) throw new Ch32ImageError(`Intel HEX line ${lineNo}: unknown record type ${type}`);
  }
  close();
  return segments;
}

/** An ELF32 little-endian RISC-V file's PT_LOAD segments with file data, by physical address. @param {Uint8Array} b @returns {Segment[]} */
export function parseElf(b) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b.length < 52 || b[4] !== 1 || b[5] !== 1) throw new Ch32ImageError('ELF: only 32-bit little-endian files');
  const phoff = v.getUint32(28, true), phentsize = v.getUint16(42, true), phnum = v.getUint16(44, true);
  /** @type {Segment[]} */
  const segments = [];
  for (let i = 0; i < phnum; i++) {
    const at = phoff + i * phentsize;
    if (at + 32 > b.length) throw new Ch32ImageError('ELF: program header past the end of the file');
    const type = v.getUint32(at, true), offset = v.getUint32(at + 4, true), paddr = v.getUint32(at + 12, true), filesz = v.getUint32(at + 16, true);
    if (type !== 1 || !filesz) continue;
    if (offset + filesz > b.length) throw new Ch32ImageError('ELF: segment past the end of the file');
    segments.push({ addr: paddr, data: b.slice(offset, offset + filesz) });
  }
  return segments;
}

/** The format of a file by its content (ELF magic, Intel HEX's leading ':') and else its name; a raw .bin otherwise.
 * @param {Uint8Array} bytes @param {string} [name] @returns {'elf' | 'hex' | 'bin'} */
export function imageFormat(bytes, name = '') {
  if (bytes[0] === 0x7f && bytes[1] === 0x45 && bytes[2] === 0x4c && bytes[3] === 0x46) return 'elf';
  const lower = name.toLowerCase();
  if (lower.endsWith('.hex') || lower.endsWith('.ihex')) return 'hex';
  let i = 0;
  while (i < bytes.length && (bytes[i] === 0x20 || bytes[i] === 0x0a || bytes[i] === 0x0d || bytes[i] === 0x09)) i++;
  if (bytes[i] === 0x3a && !lower.endsWith('.bin')) return 'hex';
  return 'bin';
}

/** The code-flash image a file holds, from offset 0 (= 0x0800_0000).
 * @param {Uint8Array} bytes @param {string} [name] @returns {{ format: 'elf' | 'hex' | 'bin', data: Uint8Array }} */
export function loadCh32Image(bytes, name = '') {
  const format = imageFormat(bytes, name);
  if (format === 'bin') {
    if (!bytes.length) throw new Ch32ImageError('the image holds no data');
    if (bytes.length > CODE_FLASH_SPAN) throw new Ch32ImageError('the image is larger than any CH32 code flash');
    return { format, data: bytes.slice() };
  }
  const segments = format === 'elf' ? parseElf(bytes) : parseIntelHex(new TextDecoder().decode(bytes));
  return { format, data: flatten(segments) };
}
