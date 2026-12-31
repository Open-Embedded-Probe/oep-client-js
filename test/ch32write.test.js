// @ts-check
// Writing a CH32 through its bootloaders against fakes with the flash in memory: the factory USB ISP (src/wchisp.js)
// and the rv003usb HID bootloader (src/rv003boot.js), and the images a user picks (src/ch32image.js).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadCh32Image, imageFormat, Ch32ImageError } from '../src/ch32image.js';
import { WchIsp, ispWrite, ispXorKey, ispEraseCount, ispPad, IspError } from '../src/wchisp.js';
import { Rv003Boot, hidBootWrite, hidBootTarget, chunkMask, hidBootReport, HID_BOOT_STUBS, HidBootError } from '../src/rv003boot.js';

/** @param {number} n @param {number} [seed] */
const pattern = (n, seed = 1) => Uint8Array.from({ length: n }, (_, i) => (i * 7 + seed) & 0xff);

// -- images --

/** Intel HEX of `data` at `addr`, 16 bytes per line, with an extended linear address record. @param {number} addr @param {Uint8Array} data */
function toHex(addr, data) {
  const line = (/** @type {number[]} */ b) => `:${b.map((x) => x.toString(16).padStart(2, '0')).join('').toUpperCase()}${((0x100 - (b.reduce((a, x) => a + x, 0) & 0xff)) & 0xff).toString(16).padStart(2, '0').toUpperCase()}`;
  const out = [line([2, 0, 0, 4, addr >>> 24, addr >>> 16 & 0xff])];
  for (let i = 0; i < data.length; i += 16) {
    const a = (addr + i) & 0xffff, chunk = [...data.subarray(i, i + 16)];
    out.push(line([chunk.length, a >> 8, a & 0xff, 0, ...chunk]));
  }
  out.push(':00000001FF');
  return new TextEncoder().encode(out.join('\r\n') + '\r\n');
}

/** A minimal ELF32 LE with the given PT_LOAD segments [paddr, data]. @param {[number, Uint8Array][]} segs */
function toElf(segs) {
  const phoff = 52, data0 = phoff + 32 * segs.length;
  const size = data0 + segs.reduce((a, [, d]) => a + d.length, 0);
  const b = new Uint8Array(size), v = new DataView(b.buffer);
  b.set([0x7f, 0x45, 0x4c, 0x46, 1, 1, 1]);
  v.setUint16(16, 2, true); v.setUint16(18, 0xf3, true); v.setUint32(28, phoff, true); v.setUint16(42, 32, true); v.setUint16(44, segs.length, true);
  let off = data0;
  segs.forEach(([paddr, d], i) => {
    const at = phoff + 32 * i;
    v.setUint32(at, 1, true); v.setUint32(at + 4, off, true); v.setUint32(at + 8, paddr, true); v.setUint32(at + 12, paddr, true); v.setUint32(at + 16, d.length, true); v.setUint32(at + 20, d.length, true);
    b.set(d, off); off += d.length;
  });
  return b;
}

test('images: .bin as is, Intel HEX and ELF laid out from the start of code flash, gaps 0xFF', () => {
  const data = pattern(100);
  assert.deepEqual(loadCh32Image(data, 'app.bin'), { format: 'bin', data });
  const hex = loadCh32Image(toHex(0x08000000, data), 'app.hex');
  assert.equal(hex.format, 'hex'); assert.deepEqual(hex.data, data);
  assert.deepEqual(loadCh32Image(toHex(0x00000000, data), 'alias.hex').data, data, 'the low alias counts from the start of flash');
  const elf = loadCh32Image(toElf([[0x08000000, data.subarray(0, 40)], [0x08000050, data.subarray(40)]]), 'app.elf');
  assert.equal(elf.format, 'elf');
  assert.equal(elf.data.length, 0x50 + 60);
  assert.deepEqual(elf.data.subarray(0, 40), data.subarray(0, 40));
  assert.ok(elf.data.subarray(40, 0x50).every((b) => b === 0xff), 'the gap is 0xFF');
  assert.equal(imageFormat(toHex(0x08000000, data), 'noext'), 'hex', 'HEX known by its leading colon');
});

test('images: data outside code flash, a bad checksum and an empty image are refused', () => {
  assert.throws(() => loadCh32Image(toHex(0x1ffff800, pattern(16)), 'ob.hex'), Ch32ImageError);
  assert.throws(() => loadCh32Image(toElf([[0x20000000, pattern(16)]]), 'ram.elf'), /outside code flash/);
  const bad = new TextDecoder().decode(toHex(0x08000000, pattern(16))).replace(/..\r\n:00000001FF/, '00\r\n:00000001FF');
  assert.throws(() => loadCh32Image(new TextEncoder().encode(bad), 'bad.hex'), /checksum/);
  assert.throws(() => loadCh32Image(new Uint8Array(0), 'empty.bin'), /no data/);
});

// -- the factory USB ISP --

/** A factory ISP bootloader on a WebUSB-shaped device: Identify, ReadConfig, IspKey, Erase, Program, Verify, End.
 * @param {{ chipId?: number, deviceType?: number, rdpr?: number, flash?: number }} [o] */
function fakeIsp({ chipId = 0x5e, deviceType = 0x23, rdpr = 0xa5, flash = 62 * 1024 } = {}) {
  const uid = Uint8Array.of(0xcd, 0xab, 0x16, 0xc0, 0x5c, 0xbc, 0x3f, 0x28);
  const mem = new Uint8Array(flash).fill(0x00);   // not erased
  /** @type {Uint8Array[]} */
  const replies = [];
  const st = { opened: false, claimed: false, erased: 0, ended: /** @type {number | null} */ (null), keyed: false, programmedTo: 0, requests: /** @type {number[]} */ ([]) };
  const key = ispXorKey(uid, chipId);
  const reply = (/** @type {number} */ cmd, /** @type {number[]} */ payload) => replies.push(Uint8Array.of(cmd, 0, payload.length & 0xff, payload.length >> 8, ...payload));
  const device = {
    get opened() { return st.opened; }, configuration: { configurationValue: 1 },
    async open() { st.opened = true; }, async close() { st.opened = false; }, async selectConfiguration() {},
    async claimInterface(/** @type {number} */ n) { assert.equal(n, 0); st.claimed = true; }, async releaseInterface() { st.claimed = false; },
    async transferOut(/** @type {number} */ ep, /** @type {Uint8Array} */ tx) {
      assert.equal(ep, 2); assert.ok(st.claimed);
      const cmd = tx[0], len = tx[1] | tx[2] << 8, p = tx.subarray(3);
      assert.equal(p.length, len, 'the length field matches');
      assert.ok(tx.length <= 64, 'a request fits one 64-byte packet');
      st.requests.push(cmd);
      const dataCmd = (/** @type {(off: number, d: Uint8Array) => boolean} */ f) => {
        assert.ok(st.keyed, 'the key is set before data');
        const off = p[0] | p[1] << 8 | p[2] << 16 | p[3] << 24, d = Uint8Array.from(p.subarray(5), (b, i) => b ^ key[i % 8]);
        reply(cmd, [f(off, d) ? 0 : 0xfe, 0]);
      };
      if (cmd === 0xa1) { assert.equal(new TextDecoder().decode(p.subarray(2)), 'MCU ISP & WCH.CN'); reply(cmd, [chipId, deviceType]); }
      else if (cmd === 0xa7) reply(cmd, [0x1f, 0x00, rdpr, ~rdpr & 0xff, 0x1f, 0xe0, 0xff, 0, 0xff, 0, 0xff, 0xff, 0xff, 0xff, 0, 2, 6, 0, ...uid]);
      else if (cmd === 0xa3) { assert.deepEqual([...p], new Array(30).fill(0)); st.keyed = true; reply(cmd, [key.reduce((a, b) => (a + b) & 0xff, 0), 0]); }
      else if (cmd === 0xa4) { const n = p[0] | p[1] << 8; st.erased = n; mem.fill(0xff, 0, n * 1024); reply(cmd, [0, 0]); }
      else if (cmd === 0xa5) dataCmd((off, d) => { if (!d.length) { st.programmedTo = off; return true; } if (mem.subarray(off, off + d.length).some((b) => b !== 0xff)) return false; mem.set(d, off); return true; });
      else if (cmd === 0xa6) dataCmd((off, d) => mem.subarray(off, off + d.length).every((b, i) => b === d[i]));
      else if (cmd === 0xa2) { st.ended = p[0]; reply(cmd, [0, 0]); }
      else throw new Error(`unknown ISP command 0x${cmd.toString(16)}`);
      return { status: 'ok', bytesWritten: tx.length };
    },
    async transferIn(/** @type {number} */ ep) {
      assert.equal(ep, 2);
      const r = replies.shift();
      if (!r) return new Promise(() => {});     // nothing to read: the host's timeout decides
      return { status: 'ok', data: new DataView(r.buffer) };
    },
  };
  return { device, mem, st };
}

test('ISP: identify, key, erase the image\'s sectors (8 at least), program, verify, end into the application', async () => {
  const f = fakeIsp();
  const image = pattern(10000, 3);
  const isp = await WchIsp.open(f.device);
  /** @type {string[]} */ const phases = [];
  const r = await ispWrite(isp, image, { onProgress: (_d, _t, ph) => { if (phases.at(-1) !== ph) phases.push(ph); } });
  assert.deepEqual(phases, ['erase', 'program', 'verify']);
  assert.equal(f.st.erased, 10, '10000 bytes: 10 sectors');
  assert.deepEqual(f.mem.subarray(0, image.length), image);
  assert.ok(f.mem.subarray(image.length, ispPad(image).length).every((b) => b === 0xff), 'padded with 0xFF to 256');
  assert.equal(f.st.programmedTo, ispPad(image).length, 'the empty request commits the last page');
  assert.equal(f.st.ended, 1, 'left into the application');
  assert.deepEqual({ series: r.series, chipId: r.chipId, btver: r.btver, erased: r.erasedSectors }, { series: 'CH32X03x', chipId: 0x5e, btver: '2.60', erased: 10 });
  assert.equal(ispEraseCount(100), 8);
});

test('ISP: left in the bootloader when asked; a read-protected chip, an image too large and WCH-Link IAP refused', async () => {
  const f = fakeIsp();
  await ispWrite(await WchIsp.open(f.device), pattern(300), { run: false });
  assert.equal(f.st.ended, 0);

  const locked = fakeIsp({ rdpr: 0x00 });
  await assert.rejects(ispWrite(await WchIsp.open(locked.device), pattern(300)), (e) => e instanceof IspError && e.code === 'protected');
  assert.ok(!locked.st.requests.includes(0xa4), 'nothing erased');

  const small = fakeIsp({ chipId: 0x57 });       // a chip id ending in 7: a 48 KiB CH32X03x
  await assert.rejects(ispWrite(await WchIsp.open(small.device), pattern(49 * 1024)), (e) => e instanceof IspError && e.code === 'too-large');

  const iap = fakeIsp();
  iap.device.transferOut = async (_ep, tx) => { iap.device.transferIn = async () => ({ status: 'ok', data: new DataView(Uint8Array.of(tx[0], 0, 1, 0, 0x55).buffer) }); return { status: 'ok', bytesWritten: tx.length }; };
  await assert.rejects(ispWrite(await WchIsp.open(iap.device), pattern(16)), (e) => e instanceof IspError && e.code === 'not-isp');
});

test('ISP: a verify difference names the chunk', async () => {
  const f = fakeIsp();
  const isp = await WchIsp.open(f.device);
  const origVerify = isp.verify.bind(isp);
  isp.verify = async (image, progress) => { f.mem[200] ^= 0xff; return origVerify(image, progress); };
  await assert.rejects(ispWrite(isp, pattern(1000)), /verify mismatch in the chunk at offset 0xa8/);
});

// -- the rv003usb HID bootloader --

/** The stub a report runs, by its leading bytes. @param {Uint8Array} r */
function stubOf(r) {
  for (const [name, s] of Object.entries(HID_BOOT_STUBS)) if (r.subarray(4, 4 + s.length).every((b, i) => b === s[i])) return { name, args: 4 + s.length };
  throw new Error('unknown stub');
}

/** An rv003usb bootloader on a WebHID-shaped device, with the flash controller's registers as the stubs use them.
 * @param {{ chipId?: number, idAt?: number, flash?: number, page?: number, flakyPages?: number[], obr?: number, idInAnswer?: boolean, also?: Record<number, number> }} [o] */
function fakeHidBoot({ chipId = 0x00620620, idAt = 0x1ffff704, flash = 63488, page = 256, flakyPages = [], obr = 0, idInAnswer = true, also = {} } = {}) {
  const mem = new Uint8Array(flash).fill(0x00);
  const buf = new Uint8Array(page).fill(0xff);
  const regs = { ctlr: 0x8080, addr: 0, keys: 0 };
  const st = { opened: false, ran: false, reports: /** @type {string[]} */ ([]), loads: 0, erases: 0, programs: 0, programmedPages: /** @type {number[]} */ ([]) };
  const flaky = new Set(flakyPages);
  let answer = new Uint8Array(128);
  const word = (/** @type {Uint8Array} */ r, /** @type {number} */ at) => new DataView(r.buffer, r.byteOffset).getUint32(at, true);
  const read32 = (/** @type {number} */ a) => {
    if (a === idAt) return chipId;
    if (a in also) return also[a];
    if (a === 0x1ffff7c4 || a === 0x1ffff704) return 0xffffffff;
    if (a === 0x40022010) return regs.ctlr;
    if (a === 0x4002200c) return 0;
    if (a === 0x4002201c) return obr;
    if (a >= 0x08000000 && a < 0x08000000 + flash) return new DataView(mem.buffer).getUint32(a - 0x08000000, true);
    return 0;
  };
  const write32 = (/** @type {number} */ a, /** @type {number} */ v) => {
    if (a === 0x40022004 && regs.keys < 2) { regs.keys++; if (regs.keys === 2) regs.ctlr &= ~0x80; }
    else if (a === 0x40022024) regs.ctlr &= ~0x8000;
    else if (a === 0x40022014) regs.addr = v;
    else if (a === 0x40022010) {
      assert.equal(regs.ctlr & 0x8080, 0, 'the flash is unlocked before CTLR is written');
      if (v === (0x20000 | 0x40)) { const off = regs.addr - 0x08000000; assert.equal(off % page, 0, 'an erase starts at a page'); mem.fill(0xff, off, off + page); st.erases++; }
      if (v & 0x80000) buf.fill(0xff);
      regs.ctlr = v & ~0x40;
    }
  };
  const device = {
    get opened() { return st.opened; },
    async open() { st.opened = true; }, async close() { st.opened = false; },
    async sendFeatureReport(/** @type {number} */ id, /** @type {Uint8Array} */ data) {
      assert.equal(id, 0xaa); assert.equal(data.length, 127);
      const r = new Uint8Array(128); r[0] = id; r.set(data, 1);
      assert.equal(word(r, 124), 0x1234abcd, 'the trailer');
      const { name, args } = stubOf(r);
      st.reports.push(name);
      answer = r.slice(); answer[1] = 0xff;
      if (name === 'wordRead') {
        const a = word(r, args), n = word(r, args + 4);
        for (let k = 0; k < n; k += 4) new DataView(answer.buffer).setUint32(60 + k, read32(a + k) >>> 0, true);
      } else if (name === 'wordWrite') write32(word(r, args), word(r, 60));
      else if (name === 'load64') {
        const a = word(r, args), mask = word(r, args + 8) & 0xff, off = (a - 0x08000000) % page;
        assert.ok(regs.ctlr & 0x10000, 'loaded in page-program mode');
        const chunk = r.subarray(60, 124);
        assert.ok(!chunk.every((x) => (x ^ mask) === 0xff), 'an all-0xFF chunk is never sent');
        for (let k = 0; k < 64; k++) buf[off + k] = chunk[k] ^ mask;
        st.loads++;
      } else if (name === 'start') {
        const a = word(r, args), off = a - 0x08000000;
        assert.equal(off % page, 0);
        const p = off / page;
        mem.set(buf.map((b, k) => b & mem[off + k]), off);
        if (flaky.has(p)) { flaky.delete(p); mem[off + 3] ^= 0x01; }
        st.programs++; st.programmedPages.push(p);
      } else if (name === 'runApp') st.ran = true;
    },
    async receiveFeatureReport(/** @type {number} */ id) {
      assert.equal(id, 0xaa);
      const out = idInAnswer ? Uint8Array.of(0xff, ...answer.subarray(1)) : answer.subarray(1);   // the real bootloader: 0xFF where the ID goes
      return new DataView(out.slice().buffer);
    },
  };
  return { device, mem, st };
}

test('HID: a CH32V006 (256-byte pages) written page by page, only differing pages, read back, then run', async () => {
  const f = fakeHidBoot();
  const image = pattern(1000, 5);
  image.fill(0xff, 300, 600);                    // whole 64-byte chunks of 0xFF in page 1
  const boot = await Rv003Boot.open(f.device);
  /** @type {number[]} */ const progress = [];
  const r = await hidBootWrite(boot, image, { onProgress: (d) => progress.push(d) });
  assert.deepEqual(f.mem.subarray(0, image.length), image);
  assert.ok(f.mem.subarray(image.length, 1024).every((b) => b === 0xff), 'the last page padded with 0xFF');
  assert.deepEqual({ pages: r.pages, written: r.pagesWritten, page: r.pageSize, part: r.part, ran: f.st.ran }, { pages: 4, written: 4, page: 256, part: 'CH32V006F8U6 / CH32V006F8U7', ran: true });
  assert.deepEqual(progress, [1, 2, 3, 4]);
  assert.equal(f.st.programs, 4, 'one STRT per page');

  const again = await hidBootWrite(boot, image, { run: false });
  assert.equal(again.pagesWritten, 0, 'pages already there are not written');
});

test('HID: a CH32V003 (64-byte pages, id at 0x1FFFF7C4), a page read back wrong written again', async () => {
  const f = fakeHidBoot({ chipId: 0x00310510, idAt: 0x1ffff7c4, flash: 16384, page: 64, flakyPages: [2], idInAnswer: false });
  const image = pattern(300, 9);
  const r = await hidBootWrite(await Rv003Boot.open(f.device), image);
  assert.deepEqual(f.mem.subarray(0, image.length), image);
  assert.equal(r.pageSize, 64); assert.equal(r.part, 'CH32V003F4U6'); assert.equal(r.rewritten, 1);
});

test('HID: a read-protected chip and an image too large are refused before anything is erased', async () => {
  const p = fakeHidBoot({ obr: 2 });
  await assert.rejects(hidBootWrite(await Rv003Boot.open(p.device), pattern(100)), (e) => e instanceof HidBootError && e.code === 'protected');
  assert.equal(p.st.erases, 0);
  const big = fakeHidBoot({ chipId: 0x00310510, idAt: 0x1ffff7c4, flash: 16384, page: 64 });
  await assert.rejects(hidBootWrite(await Rv003Boot.open(big.device), pattern(17000)), (e) => e instanceof HidBootError && e.code === 'too-large');
});

test('HID: a package digit not in the table gives the family, its page and its smallest flash', async () => {
  const families = [
    { id: 0x003f0510, family: 'CH32V003', page: 64, flash: 16384 },
    { id: 0x002f0610, family: 'CH32V002', page: 256, flash: 16384 }, { id: 0x004f0610, family: 'CH32V004', page: 256, flash: 32768 },
    { id: 0x005f0610, family: 'CH32V005', page: 256, flash: 32768 }, { id: 0x006f0610, family: 'CH32V006', page: 256, flash: 16384 },
    { id: 0x007f0610, family: 'CH32V007', page: 256, flash: 63488 }, { id: 0x007f0810, family: 'CH32M007', page: 256, flash: 63488 },
  ];
  for (const { id, ...want } of families) {
    const f = fakeHidBoot({ chipId: id, idAt: want.family === 'CH32V003' ? 0x1ffff7c4 : 0x1ffff704, flash: want.flash, page: want.page });
    assert.deepEqual(await (await Rv003Boot.open(f.device)).target(), { ...want, part: null });
  }
});

test('HID: an id of no known family, or at the other family\'s address, is refused before anything is erased; no id is a CH32V003', async () => {
  for (const [chipId, idAt] of [[0x12345678, 0x1ffff704], [0x12345678, 0x1ffff7c4], [0x00310510, 0x1ffff704], [0x00620610, 0x1ffff7c4], [0x00310610, 0x1ffff7c4]]) {
    const f = fakeHidBoot({ chipId, idAt });
    await assert.rejects(hidBootWrite(await Rv003Boot.open(f.device), pattern(100)), (e) => e instanceof HidBootError && e.code === 'unknown-chip' && e.message.includes(chipId.toString(16)));
    assert.equal(f.st.erases, 0);
  }
  for (const chipId of [0, 0xffffffff, 0xe339e339]) {
    const f = fakeHidBoot({ chipId, idAt: 0x1ffff7c4, flash: 16384, page: 64 });
    assert.deepEqual(await (await Rv003Boot.open(f.device)).target(), { page: 64, flash: 16384, part: null, family: null });
  }
  // a CH32V00x whose word at the CH32V003's address looks like a CH32V003's id, but for the low half
  const f = fakeHidBoot({ also: { 0x1ffff7c4: 0x00312345 } });
  assert.equal((await (await Rv003Boot.open(f.device)).target()).family, 'CH32V006');
});

test('HID: the chip table, the chunk mask and the report layout', () => {
  assert.deepEqual(hidBootTarget(0x00300500), { page: 64, flash: 16384, part: 'CH32V003F4P6', family: 'CH32V003' });
  assert.deepEqual(hidBootTarget(0x00630600), { page: 256, flash: 63488, part: 'CH32V006F8P7', family: 'CH32V006' });
  assert.deepEqual(hidBootTarget(0x00700800), { page: 256, flash: 63488, part: 'CH32M007G8R6 / CH32M007G8R7', family: 'CH32M007' });
  assert.equal(hidBootTarget(0x12345678), null);
  for (const b of [0xff, 0x7f]) {
    const m = chunkMask(new Uint8Array(64).fill(b));
    let run = 0;
    for (let i = 0; i < 64; i++) for (let bit = 0; bit < 8; bit++) { run = (b ^ m) >> bit & 1 ? run + 1 : 0; assert.ok(run < 6); }
  }
  assert.equal(chunkMask(new Uint8Array(64)), 0);
  const r = hidBootReport(HID_BOOT_STUBS.load64, [0x08000000, 0x4002200c, 0x01010101], new Uint8Array(64).fill(0x5a));
  assert.equal(r[0], 0xaa);
  assert.deepEqual([...r.subarray(48, 52)], [0, 0, 0, 8]);
  assert.deepEqual([...r.subarray(60, 124)], new Array(64).fill(0x5a));
  assert.deepEqual([...r.subarray(124)], [0xcd, 0xab, 0x34, 0x12]);
  assert.throws(() => hidBootReport(new Uint8Array(121), []), HidBootError);
});
