// @ts-nocheck
// A real CH32 written through the page's own bootloader code (src/wchisp.js, src/rv003boot.js, src/ch32image.js) on
// Node: the `usb` package's WebUSB for the factory ISP, `node-hid` in a WebHID shape for the rv003usb bootloader.
// Neither package is a dependency of this repository; install them anywhere and point NODE_PATH at its node_modules.
//
// Usage: NODE_PATH=<dir>/node_modules node scripts/check-ch32-write.mjs isp|hid <image (.bin/.hex/.elf)> [--no-run]
//        [--path <hidraw path>]   (hid: which bootloader when several are present)
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { basename } from 'node:path';
const root = new URL('../src/', import.meta.url).href;
const { loadCh32Image } = await import(root + 'ch32image.js');
const isp = await import(root + 'wchisp.js');
const hid = await import(root + 'rv003boot.js');

const [route, file, ...rest] = process.argv.slice(2);
if (!['isp', 'hid'].includes(route) || !file) { console.error('usage: node scripts/check-ch32-write.mjs isp|hid <image> [--no-run] [--path <hidraw>]'); process.exit(2); }
const run = !rest.includes('--no-run');
const pathAt = rest.indexOf('--path'), wantPath = pathAt >= 0 ? rest[pathAt + 1] : null;
const require = createRequire(process.env.NODE_PATH ? process.env.NODE_PATH.split(':')[0] + '/' : import.meta.url);
const image = loadCh32Image(new Uint8Array(await readFile(file)), basename(file));
console.log(`image: ${basename(file)} (${image.format}, ${image.data.length} bytes)`);
const log = (line) => console.log(line);
let last = -1;
const t0 = Date.now();

if (route === 'isp') {
  const { WebUSB } = require('usb');
  const usb = new WebUSB({ allowAllDevices: true });
  const found = (await usb.getDevices()).filter((d) => isp.ISP_IDS.some(([v, p]) => d.vendorId === v && d.productId === p));
  if (found.length !== 1) { console.error(`${found.length} factory ISP devices present (one is needed)`); process.exit(1); }
  const dev = await isp.WchIsp.open(found[0]);
  const r = await isp.ispWrite(dev, image.data, { run, log, onProgress: (d, n, ph) => { const pct = Math.floor(d * 10 / n); if (pct !== last) { last = pct; process.stdout.write(`\r${ph} ${d}/${n}   `); } } });
  process.stdout.write('\n');
  await dev.close();
  console.log(JSON.stringify(r), `${Date.now() - t0} ms`);
} else {
  const HID = require('node-hid');
  const isBoot = (d) => hid.HID_BOOT_IDS.some(([v, p]) => d.vendorId === v && d.productId === p) || (d.usagePage === hid.HID_BOOT_USAGE.usagePage && d.usage === hid.HID_BOOT_USAGE.usage);
  const found = HID.devices().filter((d) => isBoot(d) && (!wantPath || d.path === wantPath));
  if (found.length !== 1) { console.error(`${found.length} rv003usb bootloaders present (one is needed; --path picks one): ${found.map((d) => d.path).join(' ')}`); process.exit(1); }
  const info = found[0];
  let h = null;
  // a WebHID-shaped device on node-hid (feature reports with the report ID first, as hidapi takes and gives them)
  const device = {
    vendorId: info.vendorId, productId: info.productId, get opened() { return !!h; },
    collections: [{ usagePage: info.usagePage, usage: info.usage, featureReports: [{ reportId: hid.HID_BOOT_REPORT_ID }] }],
    async open() { h = new HID.HID(info.path); }, async close() { h?.close(); h = null; },
    async sendFeatureReport(id, data) { h.sendFeatureReport([id, ...data]); },
    async receiveFeatureReport(id) { const b = Uint8Array.from(h.getFeatureReport(id, 128)); return new DataView(b.buffer); },
  };
  console.log(`bootloader: ${info.vendorId.toString(16)}:${info.productId.toString(16)} ${info.path}`);
  const boot = await hid.Rv003Boot.open(device);
  const r = await hid.hidBootWrite(boot, image.data, { run, log, onProgress: (d, n) => { if (d !== last) { last = d; process.stdout.write(`\rpages ${d}/${n}   `); } } });
  process.stdout.write('\n');
  await boot.close();
  console.log(JSON.stringify(r), `${Date.now() - t0} ms`);
}
