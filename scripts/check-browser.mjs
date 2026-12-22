// Real Chromium UI tests against the Python virtual probe. The HTTP transport below is test-only;
// production pages still use WebUSB / WebSerial / WebHID. No runtime or npm dependency is added.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { connect as tcpConnect } from 'node:net';
import { readFile, writeFile, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, extname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import './build-site.js';
const root = fileURLToPath(new URL('../', import.meta.url));
const python = process.env.OEP_PYTHON ?? join(root, 'test/virtual-bench/.venv/bin/python');
const chromeCommand = process.env.OEP_CHROME ?? 'google-chrome';
const temp = await mkdtemp(join(tmpdir(), 'oep-browser-'));
const children = [];
let socket, waiting, chunks = [], server, browserSocket;
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
function start(command, args, pattern, stream = 'stdout') {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd: root, stdio: ['pipe', 'pipe', 'pipe'] }); children.push(child);
    let out = '';
    const timer = setTimeout(() => reject(new Error(`Timed out starting ${command}: ${out}`)), 20000);
    child[stream].on('data', (data) => { out += data; const m = out.match(pattern); if (m) { clearTimeout(timer); resolve(m[1]); } });
    child.on('error', (error) => { clearTimeout(timer); reject(error); });
    child.on('exit', (code) => { clearTimeout(timer); reject(new Error(`${command} exited ${code}: ${out}`)); });
  });
}
try {
  let benchPort = Number(await start(python, ['-m', 'oep_client.virtual_bench_serve', '--tcp', '0', '--profile', 'p4-x035', '--uart-rx', 'browser test'], /PORT (\d+)/));
  function flush() { if (waiting && chunks.length) { waiting.end(Buffer.concat(chunks)); chunks = []; waiting = null; } }
  const flashImage = Buffer.alloc(0x20000);
  flashImage[0x1000] = 0xe9; flashImage[0x8000] = 0xaa; flashImage[0x8001] = 0x50;
  const rpImage = Buffer.alloc(512);
  for(const [at,n] of [[0,0x0a324655],[4,0x9e5d5157],[8,0x2000],[12,0x10000000],[16,256],[24,1],[28,0xe48bff56],[508,0x0ab16f30]]) rpImage.writeUInt32LE(n,at);
  const flashManifest = { schema: 1, version: '0.0.47', firmware: [{ model: 'esp32', kind: 'merged', flash_offset: 0,
    file: 'test-esp32.merged.bin', example: 'Firmware/OepProbe', sha256: createHash('sha256').update(flashImage).digest('hex') }] };
  flashManifest.firmware.push({model:'rp2040',kind:'uf2',file:'test-pico.uf2',example:'Firmware/OepProbe',sha256:createHash('sha256').update(rpImage).digest('hex')});
  const p4Image = Buffer.alloc(4096, 0xe9);
  flashManifest.firmware.push({ model: 'esp32p4', kind: 'app', file: 'test-p4.bin', example: 'Firmware/OepProbe', sha256: createHash('sha256').update(p4Image).digest('hex') });
  server = createServer(async (req, res) => {
    try {
      const path = new URL(req.url, 'http://localhost').pathname;
      if (path === '/firmware/firmware.json') { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(flashManifest)); return; }
      if (path === '/firmware/test-esp32.merged.bin') { res.end(flashImage); return; }
      if (path === '/firmware/test-pico.uf2') {res.end(rpImage);return;}
      if (path === '/firmware/test-p4.bin') { res.end(p4Image); return; }
      if (path === '/esp-loader.js') {
        res.setHeader('Content-Type', 'text/javascript');
        res.end(`export class Transport { constructor(port){globalThis.__flashPort=port;} async setDTR(v){} async setRTS(v){(globalThis.__flashRts??=[]).push(v);} async disconnect(){globalThis.__flashClosed=true;} }
          export class ESPLoader { chip={CHIP_NAME:'ESP32'}; async main(){return 'ESP32 test ROM';}
            async writeFlash(o){globalThis.__flashCount=(globalThis.__flashCount??0)+1;globalThis.__flashWrite={address:o.fileArray[0].address,size:o.fileArray[0].data.length,eraseAll:o.eraseAll};o.reportProgress(0,o.fileArray[0].data.length,o.fileArray[0].data.length);}
            async after(mode){globalThis.__flashReset=mode;} }`); return;
      }
      if (path === '/_test/open') {
        chunks = [];
        socket = tcpConnect({ host: '127.0.0.1', port: benchPort });
        socket.on('data', (b) => { chunks.push(b); flush(); });
        socket.on('close', () => { if (waiting) { waiting.end(); waiting = null; } });
        socket.on('error', () => {});
        socket.once('connect', () => res.end('OK')); return;
      }
      if (path === '/_test/read') { waiting = res; flush(); return; }
      if (path === '/_test/write') { const data = []; for await (const b of req) data.push(b); socket.write(Buffer.concat(data), () => res.end('OK')); return; }
      if (path === '/_test/close') { socket?.destroy(); res.end('OK'); return; }
      if (path === '/oep-client.js') {
        res.setHeader('Content-Type', 'text/javascript');
        res.end(`export * from './src/index.js'; export * from './src/browser/index.js';
          import {connect} from './src/open.js';
          import * as lib from './src/index.js';
          export const core={...lib.core,async probeInfo(h){const info=await lib.core.probeInfo(h);const model=globalThis.__model??(globalThis.__flashWrite?'esp32':null);return model?{...info,model}:info;},async planApply(...args){if(globalThis.__forbidTargetIO)throw Error('Unexpected pin assignment while registering');return lib.core.planApply(...args);}};
          const memoKey=(n)=>typeof n==='string'?n:new TextDecoder().decode(n);
          const memoStore=()=>globalThis.__memoObjects??=new Map();
          const fakeMemo={
            async list(){return [...memoStore()].map(([k,v])=>({name:new TextEncoder().encode(k),size:v.length,crc:lib.memo.crc32(v)}));},
            async limits(){return {maxObject:512,maxObjects:64};},
            async read(n){const v=memoStore().get(memoKey(n));if(!v)throw new lib.NoResource(new lib.message.Result(1,0,lib.registry.REJECT_REASONS.no_resource));return v.slice();},
            async write(n,data){if(globalThis.__failMemoSave)throw Error('memo storage full');memoStore().set(memoKey(n),Uint8Array.from(data));},
            async delete(n){if(!memoStore().delete(memoKey(n)))throw new lib.NoResource(new lib.message.Result(1,0,lib.registry.REJECT_REASONS.no_resource));},
            async readPortRecord(name){const v=memoStore().get(lib.memo.portRecordName(name));return v?JSON.parse(new TextDecoder().decode(v)):null;},
            async updatePortRecord(name,fields){const record={...(await this.readPortRecord(name)??{})};for(const [k,v] of Object.entries(fields)){if(v===null||v==='')delete record[k];else record[k]=v;}await this.write(lib.memo.portRecordName(name),new TextEncoder().encode(JSON.stringify(record)));return record;},
          };
          export const memo={...lib.memo,Memo:class extends lib.memo.Memo{static async open(h){return globalThis.__withMemo?fakeMemo:lib.memo.Memo.open(h);}}};
          export const dump={...lib.dump,async collect(h){const caps=await lib.dump.collect(h);if(globalThis.__withMemo)caps.offers.push({...caps.offers[0],entry:{...caps.offers[0].entry,name:'oep.probe.memo',revision:1,fn:99}});return caps;}};
          {const original=lib.wire.Wire.prototype.attach;lib.wire.Wire.prototype.attach=function(...args){if(globalThis.__forbidTargetIO)throw Error('Unexpected attach while registering');return original.apply(this,args);};}

          export async function requestRp2Boot(){return {serialNumber:'boot-rom-only'};}
          export async function rp2Write(device,image,{onProgress}){globalThis.__rpWritten=true;globalThis.__rpWrittenTo=device.serialNumber;onProgress({done:image.length,total:image.length});}
          export async function getUsbProbes(){return [{productName:'OEP Probe',serialNumber:'fafe00000035'},{productName:'OEP Probe',serialNumber:'second-probe'},...(globalThis.__rpWritten?[{productName:'OEP Probe',serialNumber:'new-pico'}]:[])];}
          export async function requestUsbProbe(){return {productName:'OEP Probe',serialNumber:globalThis.__usbProbeSerial??'fafe00000035'};}
          export async function requestDfuDevice(){return {serialNumber:'FAFE00000035'};}
          export async function dfuUpdate(device,image,{onProgress}){globalThis.__dfuWritten=image.length;onProgress({phase:'download',written:image.length,total:image.length});}
          export async function rp2ResetToBoot(){globalThis.__resetToBoot=true;return true;}
          export async function openWebSerial(port){if(globalThis.__rejectSerial)throw Error('Device is still restarting');globalThis.__reusedSerialPort=port?.testPort===true;const h=await openWebUsb();globalThis.__connectionMethod='serial';return h;}
          export async function openWebUsb(device,opts){
            globalThis.__connectionMethod='usb';
            globalThis.__selectedProbe=device?.serialNumber??null;
            await fetch('/_test/open'); let active=true;
            return connect({kind:'usb',framing:'length',keepsBoundaries:true,
              start(onData,onClose){globalThis.__unplug=()=>{active=false;onClose(new Error('The device has been lost.'));};(async()=>{while(active){try{const r=await fetch('/_test/read');const b=new Uint8Array(await r.arrayBuffer());if(!active)return;if(!b.length){onClose();return;}onData(b);}catch(e){if(active)onClose(e);return;}}})();},
              async write(b){await fetch('/_test/write',{method:'POST',body:b});},
              async close(){active=false;await fetch('/_test/close');}
            },{keepSession:false});
          }`); return;
      }
      const file = resolve(root, 'site', path === '/' ? 'index.html' : path === '/esp-loader-real.js' ? 'esp-loader.js' : path.slice(1));
      if (!file.startsWith(resolve(root, 'site') + '/')) { res.writeHead(403).end(); return; }
      const data = await readFile(file);
      res.setHeader('Content-Type', ({ '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json' })[extname(file)] ?? 'application/octet-stream');
      res.end(data);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const debugUrl = await start(chromeCommand, ['--headless=new', '--no-sandbox', '--disable-dev-shm-usage', '--remote-debugging-port=0', `--user-data-dir=${temp}`, 'about:blank'], /DevTools listening on (ws:\/\/[^\s]+)/, 'stderr');
  const debugPort = new URL(debugUrl).port;
  const pages = await (await fetch(`http://127.0.0.1:${debugPort}/json`)).json();
  browserSocket = new WebSocket(pages.find((p) => p.type === 'page').webSocketDebuggerUrl);
  await new Promise((r) => browserSocket.addEventListener('open', r));
  let id = 0, acceptDialog = true; const pending = new Map(), exceptions = [];
  browserSocket.addEventListener('message', (event) => {
    const message = JSON.parse(event.data);
    if (message.id) { const p = pending.get(message.id); pending.delete(message.id); message.error ? p.reject(message.error) : p.resolve(message.result); }
    else if (message.method === 'Runtime.exceptionThrown') exceptions.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text);
    else if (message.method === 'Page.javascriptDialogOpening') send('Page.handleJavaScriptDialog', { accept: acceptDialog });
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => { const n = ++id; pending.set(n, { resolve, reject }); browserSocket.send(JSON.stringify({ id: n, method, params })); });
  const evaluate = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true, userGesture: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description);
    return r.result.value;
  };
  const until = async (expression, timeout = 10000) => {
    const end = Date.now() + timeout;
    do { if (await evaluate(expression)) return; await delay(40); } while (Date.now() < end);
    throw new Error(`Timed out: ${expression}\n${await evaluate('document.body.innerText')}`);
  };
  const route = async (hash) => { await evaluate(`location.hash=${JSON.stringify(hash)}`); await delay(80); };
  const set = (id, v) => evaluate(`{const e=document.getElementById(${JSON.stringify(id)}); if(!e)throw Error('missing field: '+${JSON.stringify(id)});e.value=${JSON.stringify(String(v))};e.dispatchEvent(new Event(e.tagName==='SELECT'?'change':'input',{bubbles:true}));}`);
  const click = async (text) => {
    await evaluate(`{const b=[...document.querySelectorAll('button')].find(b=>b.textContent===${JSON.stringify(text)});if(!b)throw Error('missing button: '+${JSON.stringify(text)});if(b.disabled)throw Error('disabled button: '+${JSON.stringify(text)});b.click();}`);
    await until('document.body.dataset.busy !== "true"');
  };
  const succeeded = async () => assert.notEqual(await evaluate('document.getElementById("feedback").className'), 'bad', await evaluate('document.getElementById("feedback").textContent'));
  const snapshot = async (name) => {
    if (!process.env.OEP_SCREENSHOTS) return;
    await mkdir(process.env.OEP_SCREENSHOTS, { recursive: true });
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    await writeFile(join(process.env.OEP_SCREENSHOTS, `${name}.png`), Buffer.from(shot.data, 'base64'));
  };
  const h1 = () => evaluate('document.querySelector("h1")?.textContent');
  const text = () => evaluate('document.getElementById("app").textContent');
  const ok = async (what) => { const f = await evaluate('[document.getElementById("feedback").className, document.getElementById("feedback").textContent]'); assert.ok(!f[0].includes('bad'), `${what}: ${f[1]}`); };
  const go = async (hash) => { await evaluate(`location.hash=${JSON.stringify('#' + hash)}`); await delay(120); };
  const press = async (label) => { await click(label); await ok(label); };
  const follow = async (label) => {
    await evaluate(`{const a=[...document.querySelectorAll('a')].find(a=>a.textContent===${JSON.stringify(label)});if(!a)throw Error('missing link: '+${JSON.stringify(label)});a.click();}`); await delay(120);
  };
  const choose = (selector, index = 1) => evaluate(`{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('missing '+${JSON.stringify(selector)});e.selectedIndex=${index};e.dispatchEvent(new Event('change',{bubbles:true}));e.value}`);
  const pick = (selector, value) => evaluate(`{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('missing '+${JSON.stringify(selector)});e.value=${JSON.stringify(String(value))};e.dispatchEvent(new Event(e.tagName==='SELECT'?'change':'input',{bubbles:true}));}`);
  const tap = async (selector) => { await evaluate(`{const e=document.querySelector(${JSON.stringify(selector)});if(!e)throw Error('missing '+${JSON.stringify(selector)});e.click();}`); await delay(80); await until('document.body.dataset.busy !== "true"'); };
  const noOverflow = async (what) => assert.equal(await evaluate('document.documentElement.scrollWidth > innerWidth'), false, `overflow: ${what}`);
  await send('Runtime.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1050, deviceScaleFactor: 1, mobile: false });
  // The page language follows the browser's languages until one is chosen: English here, then Japanese.
  const userAgent = (await send('Browser.getVersion')).userAgent;
  const browserLanguage = (acceptLanguage) => send('Emulation.setUserAgentOverride', { userAgent, acceptLanguage });
  await browserLanguage('en-US,en');
  await send('Page.navigate', { url: base });
  await until('document.querySelector("h1")');
  assert.match(await h1(), /common probe/); assert.equal(await evaluate('document.documentElement.lang'), 'en');
  await browserLanguage('fr-FR,ja,en'); await send('Page.reload'); await delay(300);
  await until('document.querySelector("h1")'); await snapshot('01-home');
  // The start needs no device permission; making a probe is the primary action, the uses table names the tools.
  assert.match(await h1(), /共通プローブ/); assert.equal(await evaluate('document.documentElement.lang'), 'ja');
  assert.equal(await evaluate('document.querySelector("[data-start=make]").hash'), '#/make', 'creating a probe is the primary action');
  assert.equal(await evaluate('document.querySelectorAll("[data-use]").length'), 6);
  // Old addresses land on the screen that does that now (page.md §9).
  for (const [from, to] of [['#help', '#/'], ['#/usecases', '#/'], ['#/install/select', '#/make'], ['#/connections', '#/probe/wiring'], ['#/handoff', '#/probe/tools']]) {
    await evaluate(`location.hash=${JSON.stringify(from)}`); await delay(120); assert.equal(await evaluate('location.hash'), to, from);
  }
  // I01: install a classic ESP32 over serial; detection, write, the same port reopened, then I02.
  await evaluate('Object.defineProperty(navigator.serial,"requestPort",{configurable:true,value:async()=>({testPort:true})})');
  await go('/make'); await tap('[data-board=esp32]'); assert.equal(await evaluate('location.hash'), '#/make/prepare', 'the whole card goes on');
  assert.match(await h1(), /ESP32を用意する/);
  await press('書き込み先を選ぶ'); assert.match(await text(), /ESP32 — 選択済み/);
  await follow('内容を確認する →'); assert.match(await text(), /test-esp32\.merged\.bin/); assert.match(await text(), /設定とメモは消えます/);
  await click('このボードにOEPを導入'); await until('location.hash==="#/probe"', 20000); await ok('install');
  assert.deepEqual(await evaluate('globalThis.__flashWrite'), { address: 0, size: flashImage.length, eraseAll: false });
  assert.equal(await evaluate('globalThis.__reusedSerialPort'), true, 'the programming port is reused');
  assert.deepEqual(await evaluate('globalThis.__flashRts.slice(-2)'), [true, false], 'the chip is reset into its firmware (RTS pulsed)');
  assert.match(await text(), /OEPを導入できました/); assert.equal(await evaluate('document.querySelectorAll("[data-step]").length'), 3); await snapshot('02-installed');
  await press('接続を終了');
  // A failed reconnection keeps the write and offers a retry without writing again.
  await evaluate('globalThis.__rejectSerial=true');
  await go('/make/prepare'); await press('書き込み先を選び直す'); await follow('内容を確認する →'); await click('このボードにOEPを導入');
  await until('location.hash==="#/make/continue"', 30000);
  assert.match(await text(), /書き込み完了/); assert.equal(await evaluate('globalThis.__flashCount'), 2);
  await evaluate('globalThis.__rejectSerial=false'); await press('同じ機器で再試行');
  assert.equal(await evaluate('location.hash'), '#/probe'); assert.equal(await evaluate('globalThis.__flashCount'), 2, 'no second write');
  await press('接続を終了');
  // I01 for a Pico: the BOOTSEL device chosen once, the UF2 written through the boot ROM, the one new OEP device this site
  // may open taken without another chooser.
  await evaluate(`{const boot={vendorId:0x2e8a,productId:0x0003,serialNumber:'boot'};Object.defineProperty(navigator.usb,'requestDevice',{configurable:true,value:async()=>boot});Object.defineProperty(navigator.usb,'getDevices',{configurable:true,value:async()=>[...(globalThis.__otherBoot?[globalThis.__otherBoot]:[]),...(globalThis.__resetToBoot&&!globalThis.__bootHidden?[boot]:[])]});}`);
  await evaluate('globalThis.__model="rp2040"');
  await go('/make'); await tap('[data-board=pico]');
  await press('書き込み先を選ぶ'); assert.match(await text(), /RP2040 — 選択済み/);
  await follow('内容を確認する →'); assert.match(await text(), /test-pico\.uf2/); assert.match(await text(), /設定とメモは残ります/);
  await click('このボードにOEPを導入'); await until('location.hash==="#/probe"', 20000); await ok('pico install');
  assert.equal(await evaluate('globalThis.__rpWritten'), true); assert.equal(await evaluate('globalThis.__selectedProbe'), 'new-pico', 'the new device, not one known before');
  // W06 update of the connected Pico: back to its boot ROM over USB, the UF2 written, then the same unit again.
  await evaluate('globalThis.__rpWritten=false; globalThis.__usbProbeSerial="fafe00000035"');
  // Another Pico already waiting in BOOTSEL is never written: refused when no new boot ROM appears, passed over when one does.
  await evaluate('globalThis.__otherBoot={vendorId:0x2e8a,productId:0x0003,serialNumber:"another"}; globalThis.__bootHidden=true');
  acceptDialog = true; await go('/probe/maintenance'); await click('このプローブを更新');
  await until('document.body.innerText.includes("BOOTSEL で待っている別のボード")', 20000);
  assert.equal(await evaluate('globalThis.__rpWritten'), false, 'the other board is not written');
  await evaluate('globalThis.__resetToBoot=false; globalThis.__bootHidden=false');
  await go('/connect'); await press('シリアルポートを選ぶ');
  await go('/probe/maintenance'); await press('このプローブを更新');
  assert.equal(await evaluate('globalThis.__resetToBoot && globalThis.__rpWritten'), true);
  assert.equal(await evaluate('globalThis.__rpWrittenTo'), 'boot', 'the board just restarted, not the one waiting');
  await evaluate('globalThis.__otherBoot=null');
  await evaluate('globalThis.__model=null'); if (await evaluate('!!document.querySelector("[data-action=disconnect]")')) await press('接続を終了');
  // W06 update of a P4 through its USB DFU: the DFU device must be the same unit (its serial is the unit id).
  await evaluate('globalThis.__model="esp32p4"'); await go('/connect'); await press('シリアルポートを選ぶ');
  await go('/probe/maintenance'); await press('このプローブを更新'); assert.equal(await evaluate('globalThis.__dfuWritten'), p4Image.length);
  await evaluate('globalThis.__model=null'); if (await evaluate('!!document.querySelector("[data-action=disconnect]")')) await press('接続を終了');
  // From here the probe has a memo area (oep.probe.memo, a stand-in kept in the page): records go there, not to the browser.
  await evaluate('globalThis.__withMemo=true; globalThis.__downloads=[]; {const o=URL.createObjectURL; URL.createObjectURL=(b)=>{globalThis.__downloads.push(b); return o(b);};}');
  // A probe tab opened before connecting comes back after connecting.
  await go('/probe/settings'); await tap('[data-connect=go]');
  assert.equal(await evaluate('location.hash'), '#/connect');
  await press('シリアルポートを選ぶ'); assert.equal(await evaluate('location.hash'), '#/probe/settings');
  // W03: debug + UART wiring saved with the target absent: no scan, attach or pin assignment.
  await evaluate('globalThis.__forbidTargetIO=true');
  // a new wiring starts empty; signals are added there and keep one order whatever order they come in (page.md §6.4)
  await go('/probe/wiring/new');
  assert.equal(await evaluate('document.querySelector("[data-kind]")'), null, 'no fixed / connector choice: the part number field guides it');
  assert.equal(await evaluate('document.querySelectorAll(".wire-group").length'), 0);
  await tap('[data-add-group=custom]'); await tap('[data-add-group=uart]');
  assert.deepEqual(await evaluate('[...document.querySelectorAll(".wire-group")].map((g) => g.dataset.group)'), ['uart', 'custom'], 'UART before other signals');
  await choose('[data-line="0-rx"]', 3); await choose('[data-line="1-signal1"]', 6);
  // the name is checked as it is typed: the message under the field, Save off until it is right (page.md §6.4)
  const nameCheck = () => evaluate('document.getElementById("conn-name-check").textContent');
  const saveOff = () => evaluate('document.getElementById("save-connection").disabled');
  await pick('#conn-name', '1dut'); assert.match(await nameCheck(), /英字で始め/); assert.equal(await saveOff(), true);
  await pick('#conn-name', 'du_t'); assert.match(await nameCheck(), /「_」は接続名に使えません/); assert.equal(await saveOff(), true);
  await pick('#conn-name', 'x035'); assert.match(await nameCheck(), /x035 という配線がすでにあります/); assert.equal(await saveOff(), true);
  await pick('#conn-name', 'dut'); assert.equal(await nameCheck(), ''); assert.equal(await saveOff(), false);
  await pick('#conn-note', 'swap connector');
  await snapshot('03-editor');
  await press('配線を保存'); assert.equal(await evaluate('location.hash'), '#/probe/wiring');
  await evaluate('globalThis.__forbidTargetIO=false');
  // the overview is the path through the screen; each tab ends with the next step (page.md §6.1, §6.2)
  await go('/probe'); assert.deepEqual(await evaluate('[...document.querySelectorAll("[data-step]")].map((a) => a.getAttribute("href"))'), ['#/probe/wiring', '#/probe/settings', '#/probe/tools']);
  assert.match(await text(), /dut/, 'the overview names the wiring registered');
  await go('/probe/wiring'); assert.equal(await evaluate('document.querySelector("[data-next]").getAttribute("href")'), '#/probe/settings');
  await go('/probe/settings'); assert.equal(await evaluate('document.querySelector("[data-next]").getAttribute("href")'), '#/probe/tools');
  for (const id of await evaluate('[...document.querySelectorAll("[data-section]")].map((a) => a.dataset.section)')) assert.ok(await evaluate(`!!document.getElementById("settings-${id}")`), `settings list → ${id}`);
  await go('/probe/wiring'); assert.match(await text(), /相手の型番なし（差し替えて使うコネクタ、または未記入）/); assert.match(await text(), /rx → GPIO/);
  // Editing a saved port keeps its debug lines and changes the record.
  // a space around a target pin name is dropped, not refused; one inside is named in the check above Save
  await go('/probe/wiring/x035'); await pick('[data-target-pin="0-swdio"]', 'PA 13');
  assert.match(await evaluate('document.getElementById("form-error").textContent'), /swdio の相手側のピン名「PA 13」: 空白は使えません/);
  await pick('[data-target-pin="0-swdio"]', 'PA13 '); assert.equal(await evaluate('document.getElementById("form-error").textContent'), '');
  await pick('#conn-part', 'CH32X035G8U6'); await press('変更を保存');
  assert.equal(await evaluate('location.hash'), '#/probe/wiring'); assert.match(await text(), /CH32X035G8U6/); assert.match(await text(), /swclk → GPIO54/);
  // One connection check from the editor, results not saved.
  await go('/probe/wiring/x035'); await press('指定したピンで接続確認'); assert.match(await evaluate('document.getElementById("debug-check-0").textContent'), /応答あり: dmstatus/);
  await click('キャンセル'); await delay(100);
  // A new debug wiring: choosing the pins enables the connection check at once (no other redraw needed).
  await go('/probe/wiring/new'); await tap('[data-add-group=debug]'); await tap('[data-wire=rvswd]');
  assert.equal(await evaluate('document.querySelector("[data-check=\'0\']").disabled'), true, 'no pins yet: the check waits');
  await choose('[data-line="0-swdio"]', 1);
  await choose('[data-line="0-swclk"]', await evaluate('document.querySelector(\'[data-line="0-swclk"]\').options.length - 1'));
  assert.ok(await evaluate('document.querySelector(\'[data-line="0-swdio"]\').value && document.querySelector(\'[data-line="0-swclk"]\').value'), 'both pins chosen');
  assert.equal(await evaluate('document.querySelector("[data-check=\'0\']").disabled'), false, 'the pins chosen: the check can run');
  await click('キャンセル'); await delay(100);
  // The cable pulled while a probe tab is open: the page says so at once, keeps no connected look, and connecting again
  // comes back to the same tab.
  await go('/probe/settings'); await evaluate('globalThis.__unplug()');
  await until('document.body.textContent.includes("接続が切れました")');
  assert.equal(await evaluate('!!document.querySelector("[data-action=disconnect]")'), false, 'no connected look left');
  assert.match(await text(), /fafe00000035 との接続が切れました/);
  await tap('[data-connect=go]'); await press('シリアルポートを選ぶ');
  assert.equal(await evaluate('location.hash'), '#/probe/settings'); assert.doesNotMatch(await text(), /接続が切れました/);
  // P4 pass-through: applied, the unsaved bar, saved there; the tools tab then names the port.
  await go('/probe/settings'); await pick('#pt-rx', 7); await press('素通し設定を適用');
  assert.equal(await evaluate('!!document.getElementById("unsaved")'), true, 'the unsaved bar shows');
  await press('保存'); assert.equal(await evaluate('!!document.getElementById("unsaved")'), false); assert.match(await text(), /今の素通し/);
  await go('/probe/tools'); assert.match(await evaluate('document.getElementById("tool-logs").textContent'), /UART RX/);
  // W05 idle and disable per pin: applied, then saved; the raw table shows them.
  await go('/probe/settings'); await pick('[data-idle="GPIO20"]', 'pull-up'); await press('ピンの設定を適用');
  assert.equal(await evaluate('!!document.getElementById("unsaved")'), true); await press('保存'); assert.match(await text(), /channel\.GPIO20\.idle/);
  // W06: the settings and memo backups, a restore shown as a difference before it is applied, diagnostics.
  const lastDownload = () => evaluate('globalThis.__downloads.at(-1).text()');
  const upload = (json) => evaluate(`{const i=document.querySelector('input[type=file]');const t=new DataTransfer();t.items.add(new File([${JSON.stringify(json)}],'backup.json',{type:'application/json'}));i.files=t.files;i.dispatchEvent(new Event('change',{bubbles:true}));}`);
  // one backup file holds the settings and the memo (settings file §2.4)
  await go('/probe/maintenance'); await press('設定をエクスポート');
  const backup = JSON.parse(await lastDownload());
  assert.equal(backup.oep_settings, 1);
  assert.ok(Object.keys(backup.memo).some((k) => k.endsWith('/port/dut')), 'the backup has the memo\'s port records');
  await go('/probe/settings'); await pick('[data-idle="GPIO20"]', 'pull-down'); await press('ピンの設定を適用'); await press('保存');
  await go('/probe/maintenance'); await upload(JSON.stringify(backup)); await until('document.body.textContent.includes("差分（backup.json）")');
  await press('この変更を適用'); await go('/probe/settings');
  assert.equal(await evaluate('document.querySelector(\'[data-idle="GPIO20"]\').value'), 'pull-up', 'the backup put back the idle state');
  await press('保存');
  await evaluate('globalThis.__memoObjects.delete([...globalThis.__memoObjects.keys()].find(k=>k.endsWith("/port/dut")))');
  await go('/probe/maintenance'); await upload(JSON.stringify(backup)); await until('document.body.textContent.includes("差分（backup.json）")');
  assert.match(await text(), /書くメモの記録oep\.probe\.memo\/port\/dut/); await press('この変更を適用');
  await go('/probe/wiring'); assert.match(await text(), /swap connector/, 'the restored record is read back');
  await go('/probe/maintenance'); await press('宣言を読み直す'); assert.match(await text(), /oep\.fixture\.i2c-controller/);
  // W07 hand over.
  await go('/probe/tools'); assert.match(await text(), /oep:\/\/fafe00000035\/x035/); await press('このページでの利用を終了して渡す');
  assert.equal(await evaluate('location.hash'), '#/'); assert.equal(await evaluate('!!document.querySelector("[data-action=disconnect]")'), false);
  // A classic ESP32 probe (another virtual bench): the Wi-Fi settings.
  const p4Port = benchPort;
  benchPort = Number(await start(python, ['-m', 'oep_client.virtual_bench_serve', '--tcp', '0', '--profile', 'esp32-v003'], /PORT (\d+)/));
  await evaluate('globalThis.__withMemo=false');
  await go('/connect'); await press('シリアルポートを選ぶ');
  await go('/probe/settings'); await set('wifi-ssid', 'bench'); await set('wifi-pass', 'bench-passphrase'); await press('ネットワーク設定を適用');
  assert.match(await text(), /wifi\.0\.ssid/); assert.doesNotMatch(await text(), /bench-passphrase/, 'a secret is never shown');
  await press('接続を終了');
  benchPort = p4Port;
  // W07: write a CH32 over USB through its own bootloader, no probe: an image picked, the factory ISP (WebUSB) and the
  // rv003usb HID bootloader (WebHID), each against an in-page fake with its flash in memory.
  {
    const image = Buffer.from(Array.from({ length: 3000 }, (_, i) => (i * 7 + 1) & 0xff));
    const imagePath = join(temp, 'app.bin'); await writeFile(imagePath, image);
    await evaluate(`{const uid=[1,2,3,4,5,6,7,8],chip=0x5e,type=0x23,sum=uid.reduce((a,b)=>(a+b)&255,0),key=[sum,sum,sum,sum,sum,sum,sum,(sum+chip)&255],q=[],mem=new Uint8Array(65536).fill(0);
      globalThis.__isp={mem,ended:null,erased:0};const rep=(c,p)=>q.push(Uint8Array.of(c,0,p.length,0,...p));
      const dev={vendorId:0x4348,productId:0x55e0,opened:false,configuration:{configurationValue:1},async open(){this.opened=true},async close(){this.opened=false},async selectConfiguration(){},async claimInterface(){},async releaseInterface(){},
        async transferOut(ep,tx){const c=tx[0],p=tx.subarray(3),o=p[0]|p[1]<<8|p[2]<<16;
          if(c===0xa1)rep(c,[chip,type]);else if(c===0xa7)rep(c,[0x1f,0,0xa5,0x5a,0x1f,0xe0,255,0,255,0,255,255,255,255,0,2,6,0,...uid]);else if(c===0xa3)rep(c,[key.reduce((a,b)=>(a+b)&255,0),0]);
          else if(c===0xa4){globalThis.__isp.erased=p[0];mem.fill(255,0,p[0]*1024);rep(c,[0,0])}else if(c===0xa5){for(let i=5;i<p.length;i++)mem[o+i-5]=p[i]^key[(i-5)%8];rep(c,[0,0])}
          else if(c===0xa6){let ok=true;for(let i=5;i<p.length;i++)if(mem[o+i-5]!==(p[i]^key[(i-5)%8]))ok=false;rep(c,[ok?0:1,0])}else if(c===0xa2){globalThis.__isp.ended=p[0];rep(c,[0,0])}
          return{status:'ok',bytesWritten:tx.length}},
        async transferIn(){const r=q.shift();return r?{status:'ok',data:new DataView(r.buffer)}:new Promise(()=>{})}};
      Object.defineProperty(navigator.usb,'requestDevice',{configurable:true,value:async()=>dev});}`);
    await evaluate(`{const mem=new Uint8Array(63488).fill(255),buf=new Uint8Array(256).fill(255);let ans=new Uint8Array(128);globalThis.__hid={mem,ran:false,addr:0};
      const W=(r,a)=>new DataView(r.buffer).getUint32(a,true);
      const rd=(a)=>a===0x1ffff704?0x00620620:a===0x1ffff7c4?0xffffffff:(a>=0x08000000&&a<0x08000000+mem.length)?new DataView(mem.buffer).getUint32(a-0x08000000,true):0;
      const dev={vendorId:0x1209,productId:0xb003,opened:false,collections:[{usagePage:1,usage:255,featureReports:[{reportId:0xaa}]}],async open(){this.opened=true},async close(){this.opened=false},
        async sendFeatureReport(id,d){const r=new Uint8Array(128);r[0]=id;r.set(d,1);ans=r.slice();ans[1]=255;const s=r[4];
          if(s===0x23&&r[20]===0x94){const a=W(r,52),n=W(r,56);for(let k=0;k<n;k+=4)new DataView(ans.buffer).setUint32(60+k,rd(a+k)>>>0,true)}
          else if(s===0x23){const a=W(r,52),v=W(r,60);if(a===0x40022014)globalThis.__hid.addr=v;if(a===0x40022010&&v===0x20040){const o=globalThis.__hid.addr-0x08000000;mem.fill(255,o,o+256)}if(a===0x40022010&&(v&0x80000))buf.fill(255)}
          else if(s===0x13&&r[7]===0x03){const a=W(r,48),m=r[56],o=(a-0x08000000)%256;for(let k=0;k<64;k++)buf[o+k]=r[60+k]^m}
          else if(s===0x13&&r[7]===0x02){const o=W(r,32)-0x08000000;for(let k=0;k<256;k++)mem[o+k]&=buf[k]}
          else if(s===0xb7)globalThis.__hid.ran=true},
        async receiveFeatureReport(){return new DataView(ans.slice().buffer)}};
      Object.defineProperty(navigator.hid,'requestDevice',{configurable:true,value:async()=>[dev]});}`);
    await go('/'); assert.equal(await evaluate('document.querySelector("[data-start=write]").hash'), '#/write', 'the start links the CH32 writer');
    await go('/make'); assert.equal(await evaluate('document.querySelector("[data-write=ch32]").hash'), '#/write', 'the CH32 card links it');
    await go('/write'); assert.match(await h1(), /CH32 に USB で書く/);
    assert.equal(await evaluate('document.getElementById("ch32-write").disabled'), true, 'nothing to write before an image and a device');
    const docNode = await send('DOM.getDocument'), input = await send('DOM.querySelector', { nodeId: docNode.root.nodeId, selector: '#ch32-file' });
    await send('DOM.setFileInputFiles', { nodeId: input.nodeId, files: [imagePath] });
    await until('document.getElementById("app").textContent.includes("選んだイメージ")');
    assert.match(await text(), /app\.bin（bin、0x08000000 から 3000 bytes）/);
    await press('ブートローダの機器を選ぶ'); assert.match(await text(), /CH32X03x — 選択済み/); assert.match(await text(), /工場出荷の ISP 2\.60/);
    await press('CH32 に書く'); await until('document.querySelector("[data-ch32-result]")');
    assert.deepEqual([...(await evaluate('Array.from(globalThis.__isp.mem.slice(0,3000))'))], [...image], 'ISP: the image is in flash');
    assert.equal(await evaluate('globalThis.__isp.ended'), 1, 'ISP: left into the application');
    assert.equal(await evaluate('globalThis.__isp.erased'), 8, 'ISP: 8 sectors at least');
    assert.match(await text(), /3000 bytes を書いて確かめました。アプリが起動します/);
    await tap('[data-route=hid] input'); assert.equal(await evaluate('document.querySelector("[data-chosen]")'), null, 'another route: choose its device');
    await press('ブートローダの機器を選ぶ'); assert.match(await text(), /CH32V006F8U6 \/ CH32V006F8U7 — 選択済み/);
    await press('CH32 に書く'); await until('document.querySelector("[data-ch32-result]")');
    assert.deepEqual([...(await evaluate('Array.from(globalThis.__hid.mem.slice(0,3000))'))], [...image], 'HID: the image is in flash');
    assert.equal(await evaluate('globalThis.__hid.ran'), true, 'HID: the application started');
    await snapshot('20-ch32-write');
  }
  // Narrow screens.
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  for (const r of ['/', '/make', '/connect', '/write']) { await go(r); await noOverflow(r); }
  await go('/connect'); await press('シリアルポートを選ぶ');
  for (const r of ['/probe', '/probe/wiring', '/probe/wiring/x035', '/probe/settings', '/probe/tools', '/probe/maintenance']) { await go(r); assert.ok(await h1(), r); await noOverflow(r); }
  await snapshot('04-mobile');
  // Changing the language keeps the inputs, the route and the probe, and is remembered over a reload.
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1050, deviceScaleFactor: 1, mobile: false });
  // Japanese text on a screen, the language selector's own name aside.
  const japanese = () => evaluate(`(()=>{const c=document.body.cloneNode(true);c.querySelectorAll('#language,script,noscript').forEach(e=>e.remove());
    const attrs=[...c.querySelectorAll('*')].flatMap(e=>['aria-label','title','placeholder'].map(a=>e.getAttribute(a)??''));
    return [c.textContent,...attrs].join(' ').match(/[\u3040-\u30ff\u4e00-\u9fff]+/g);})()`);
  await go('/probe/wiring/new'); await pick('#conn-name', 'keepme');
  assert.notEqual(await japanese(), null, 'the Japanese check finds Japanese');
  await pick('#language', 'en'); await delay(120);
  assert.equal(await evaluate('document.getElementById("conn-name").value'), 'keepme', 'the input survives the language change');
  assert.equal(await evaluate('location.hash'), '#/probe/wiring/new'); assert.equal(await evaluate('document.documentElement.lang'), 'en');
  assert.equal(await evaluate('!!document.querySelector("[data-action=disconnect]")'), true, 'still connected');
  await press('Disconnect');
  await send('Page.reload'); await delay(300); await until('document.querySelector("h1")');
  assert.equal(await evaluate('document.documentElement.lang'), 'en', 'the chosen language is remembered');
  // Every screen in English carries no Japanese.
  // ... and every link a screen shows leads to a screen that exists (not the "does not exist" page).
  const links = new Map();
  const english = async (r) => {
    await go(r); await until('document.querySelector("h1")'); assert.equal(await japanese(), null, `Japanese left on ${r}`);
    if (r !== '/nowhere') for (const href of await evaluate('[...document.querySelectorAll(\'#app a[href^="#/"]\')].map((a) => a.getAttribute("href").slice(1))')) if (!links.has(href)) links.set(href, r);
  };
  for (const r of ['/', '/make', '/make/prepare', '/make/review', '/connect', '/write', '/probe', '/nowhere']) await english(r);
  await go('/connect'); await press('Choose a serial port');
  for (const r of ['/probe', '/probe/wiring', '/probe/wiring/new',
    '/probe/wiring/x035', '/probe/wiring/dut', '/probe/settings', '/probe/tools', '/probe/maintenance']) await english(r);
  for (const [href, from] of links) {
    if (href.startsWith('/make/')) continue;              // the make steps need a board chosen; reached in the install flow above
    await go(href); await until('document.querySelector("h1")');
    assert.notEqual(await h1(), 'This screen does not exist.', `a link on ${from} leads nowhere: ${href}`);
  }
  await go('/probe/wiring/x035'); await press('Check the connection on these pins'); assert.equal(await japanese(), null, 'Japanese left on the connection check');
  await click('Cancel'); await delay(100);
  await go('/probe/settings'); await snapshot('05-english');
  await send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true });
  for (const r of ['/', '/make', '/probe', '/probe/settings', '/probe/maintenance']) { await go(r); await noOverflow(`${r} in English`); }
  await go('/probe'); await snapshot('06-english-mobile');
  await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 1050, deviceScaleFactor: 1, mobile: false });
  await pick('#language', 'ja'); await delay(120); assert.match(await h1(), /[\u3040-\u30ff\u4e00-\u9fff]/, 'back to Japanese');
  await press('接続を終了');
  assert.deepEqual(exceptions, []);
  console.log('Browser page: public pages, ESP install with the port reused and a retry without rewriting, Pico install by BOOTSEL and the new device taken, Pico and P4 (DFU) updates, a CH32 written over USB ISP and rv003usb HID, a tab opened before connecting kept through it, wiring saved without target I/O (memo records) with its name checked as it is typed, edit, connection check (enabled once the pins are chosen), the cable pulled and connected again to the same tab, passthrough applied and saved from the unsaved bar and named in the tools tab, idle pins, settings and memo backup and restore, declarations, Wi-Fi (classic ESP32), hand-over, narrow screens, the language from the browser and from the selector (inputs kept, remembered) and every screen in English passed.');
} finally {
  browserSocket?.close(); socket?.destroy(); if (waiting) waiting.end(); server?.closeAllConnections(); server?.close();
  for (const child of children) { child.stdin?.end(); child.kill(); }
  await delay(300); await rm(temp, { recursive: true, force: true }).catch(() => {});
}
