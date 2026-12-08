// Writing a CH32 over USB through the chip's own bootloader (S4, page.md §8): the factory USB ISP (WebUSB) or the
// rv003usb HID bootloader (WebHID). Any code-flash image the user picks (.bin, Intel HEX, ELF); no probe is involved.
import { el, p, actions, note, panel, heading, keyValues, field, checkbox, badge } from './ui.js';
import { state, render, action, button } from './core.js';
import * as D from './device.js';
import { t } from './i18n.js';

const fresh = () => ({ route: 'isp', file: null, image: null, imageError: '', chosen: null, run: true, phase: 'idle', progress: { done: 0, total: 1, text: '' }, log: [], result: null });

/** The routes: what each bootloader is, which chips, and how the chip enters it. */
function routes() {
  return [
    { id: 'isp', title: t('USB ISP (factory bootloader)', 'USB ISP（工場出荷のブートローダ）'), api: 'WebUSB', ok: D.browser.usb,
      chips: t('CH32 with USB in the chip: X035, V203, V208, V30x, L103 and others.', 'チップに USB があるCH32: X035、V203、V208、V30x、L103 など。'),
      enter: t('Start the chip in its bootloader: hold BOOT (BOOT0, or the pin the board names) while you reset it or plug it in. It shows in the list as a WCH device (4348:55e0 or 1a86:55e0).', 'チップをブートローダで起動します: BOOT（BOOT0、またはボードが示すピン）を押したまま、リセットするかUSBを挿します。一覧には WCH の機器（4348:55e0 か 1a86:55e0）として出ます。') },
    { id: 'hid', title: t('USB HID (rv003usb bootloader)', 'USB HID（rv003usb のブートローダ）'), api: 'WebHID', ok: D.browser.hid,
      chips: t('CH32V003 and the CH32V00x family (V002 / V004 / V005 / V006 / V007, M007) with an rv003usb bootloader, such as the UIAPduino.', 'rv003usb のブートローダを入れた CH32V003 と CH32V00x 系（V002 / V004 / V005 / V006 / V007、M007）。UIAPduino など。'),
      enter: t('Start the bootloader the way the board does: usually hold its key while you reset it or plug it in, or ask the running application. It shows in the list as rv003usb (1209:b003, the UIAPduino 1209:b803).', 'ボードの方法でブートローダを起動します: 多くはキーを押したままリセットするかUSBを挿す、または動いているアプリから入ります。一覧には rv003usb（1209:b003、UIAPduino は 1209:b803）として出ます。') },
  ];
}

export function writeScreen() {
  const w = state.ch32 ?? (state.ch32 = fresh());
  const r = routes().find((x) => x.id === w.route);
  const writing = w.phase === 'writing';
  const size = (n) => t(`${n} bytes`, `${n} bytes`);
  const fits = w.image && w.chosen?.flash != null ? w.image.length <= w.chosen.flash : true;
  const pickRoute = async (id) => { if (id === w.route) return; await D.releaseCh32(w.chosen); w.route = id; w.chosen = null; w.result = null; render(); };
  return el('div', { class: 'page' },
    heading(t('Write a CH32 over USB.', 'CH32 に USB で書く。'), t('Writes the code flash of a CH32 through the chip\'s own bootloader: an image you build or get (.bin, .hex or .elf). No probe is needed.', 'チップ自身のブートローダで、CH32 のコード flash に書きます。自分でビルドした・入手したイメージ（.bin、.hex、.elf）を書けます。プローブは使いません。'), 'WRITE A CH32'),
    panel(el('h2', {}, t('1. The image', '1. 書くイメージ')),
      field(t('Image file (.bin from the start of code flash, Intel HEX, ELF)', 'イメージのファイル（コード flash の先頭からの .bin、Intel HEX、ELF）'), '', () => {}, t('Addresses 0x08000000 and the low alias 0x00000000 both count from the start of code flash. Data outside code flash (option bytes, RAM) is refused.', '0x08000000 と、低い番地の別名 0x00000000 はどちらもコード flash の先頭からです。コード flash の外（option bytes、RAM）のデータは受け付けません。'), null, 'file',
        { accept: '.bin,.hex,.ihex,.elf', id: 'ch32-file', disabled: writing, onchange: async (e) => {
          const f = e.target.files[0] ?? null; w.file = f; w.image = null; w.imageError = ''; w.result = null;
          if (f) { try { const img = await D.readCh32Image(f); w.image = img.data; w.format = img.format; } catch (error) { w.imageError = D.errorText(error); } }
          render();
        } }),
      w.image ? p(t(`Chosen: ${w.file.name} (${w.format}, ${size(w.image.length)} from 0x08000000)`, `選んだイメージ: ${w.file.name}（${w.format}、0x08000000 から ${size(w.image.length)}）`), 'mb0') : null,
      w.imageError ? note(t(`This file cannot be written: ${w.imageError}`, `このファイルは書けません: ${w.imageError}`), 'amber') : null),
    panel(el('h2', {}, t('2. The bootloader', '2. ブートローダ')),
      el('div', { class: 'two-grid', role: 'radiogroup', 'aria-label': t('Bootloader', 'ブートローダ') }, ...routes().map((x) => el('label', { class: `setup-choice${x.id === w.route ? ' selected' : ''}`, 'data-route': x.id },
        el('input', { type: 'radio', name: 'ch32-route', value: x.id, checked: x.id === w.route, disabled: writing || state.busy, onchange: () => pickRoute(x.id) }),
        el('div', {}, el('h3', {}, x.title), p(x.chips, 'muted mb0'), x.ok ? null : p(t(`This browser has no ${x.api} (desktop Chrome or Edge, over HTTPS or localhost).`, `このブラウザには ${x.api} がありません（デスクトップの Chrome・Edge で、HTTPS か localhost から）。`), 'muted mb0'))))),
      p(r.enter, 'mt'),
      w.chosen ? el('div', { class: 'demo-device', 'data-chosen': w.route }, el('span', { class: 'chip-mark' }, 'CH32'), el('div', {}, el('strong', {}, t(`${w.chosen.chip} — chosen`, `${w.chosen.chip} — 選択済み`)),
        keyValues([[t('Bootloader', 'ブートローダ'), w.chosen.bootloader], w.chosen.chipId != null ? [t('Chip id', 'chip id'), `0x${w.chosen.chipId.toString(16)}`] : null,
          [t('Code flash', 'コード flash'), w.chosen.flash != null ? size(w.chosen.flash) : t('not known for this series (not checked)', 'この系列では分からない（確かめない）')],
          w.chosen.readProtected != null ? [t('Read protection', '読み出し保護'), w.chosen.readProtected ? t('on', 'あり') : t('off', 'なし')] : null]))) : null,
      w.chosen?.readProtected ? note(t('The chip is read-protected, so this page does not write it. Lifting the protection erases the whole flash; use ch32rv (isp unprotect) for that.', 'チップは読み出し保護されているので、このページでは書きません。保護を外すと flash 全体が消えます。外すには ch32rv（isp unprotect）を使ってください。'), 'amber') : null,
      w.image && !fits ? note(t(`The image (${size(w.image.length)}) is larger than the chip's code flash (${size(w.chosen.flash)}).`, `イメージ（${size(w.image.length)}）は、チップのコード flash（${size(w.chosen.flash)}）より大きいです。`), 'amber') : null,
      actions(action(w.chosen ? t('Choose the device again', '機器を選び直す') : t('Choose the bootloader device', 'ブートローダの機器を選ぶ'), async () => { await D.releaseCh32(w.chosen); w.chosen = null; w.result = null; w.chosen = await D.chooseCh32(w.route); }, w.chosen ? '' : 'primary', { id: 'ch32-choose', disabled: writing || !r.ok }))),
    panel(el('h2', {}, t('3. Write', '3. 書く')),
      keyValues([[t('Erased and written', '消して書く範囲'), w.route === 'isp' ? t('The image\'s 1 KiB sectors from the start of code flash (8 KiB at least); then every chunk is verified by the bootloader.', 'コード flash の先頭から、イメージの 1 KiB の sector（最低 8 KiB）。そのあとブートローダが全体を照合します。') : t('Only the pages that differ from the image, each read back after writing.', 'イメージと違うページだけ。書いたページは読み戻して確かめます。')],
        [t('Outside the image', 'イメージの外'), w.route === 'isp' ? t('Left as it is past the erased sectors.', '消した sector より後ろはそのまま。') : t('Left as it is.', 'そのまま。')]]),
      checkbox(t('Start the application after writing', '書いたあとアプリを起動する'), w.run, (v) => { w.run = v; }, { id: 'ch32-run', disabled: writing }),
      note(t('While writing, do not unplug the cable or close this tab.', '書き込み中はケーブルを抜かず、このタブを閉じないでください。')),
      actions(action(t('Write to the CH32', 'CH32 に書く'), () => startWrite(w), 'primary', { id: 'ch32-write', disabled: !w.image || !w.chosen || w.chosen.readProtected || !fits || writing })),
      w.phase !== 'idle' || w.log.length ? [
        el('progress', { id: 'ch32-progress', max: w.progress.total || 1, value: w.progress.done, 'aria-label': t('Write progress', '書き込みの進行') }),
        el('p', { id: 'ch32-status', role: 'status' }, w.progress.text),
        w.result ? el('div', { 'data-ch32-result': 'ok' }, badge(t('Written', '書き込み完了')), p(w.result, 'mt')) : null,
        el('details', { open: w.phase === 'failed' }, el('summary', {}, t('Write log', '書き込みの記録')), el('pre', { id: 'ch32-log', class: 'terminal' }, w.log.join('\n')))] : null),
    actions(button(t('Start over', '最初からやり直す'), async () => { await D.releaseCh32(w.chosen); state.ch32 = fresh(); render(); }, '', { disabled: writing })));
}

async function startWrite(w) {
  w.phase = 'writing'; w.log = []; w.result = null; w.progress = { done: 0, total: 1, text: t('Starting', '開始しています') };
  render();
  const onProgress = (done, total, text) => {
    w.progress = { done, total, text };
    const bar = /** @type {HTMLProgressElement} */ (document.getElementById('ch32-progress')); if (bar) { bar.max = total || 1; bar.value = done; }
    const s = document.getElementById('ch32-status'); if (s) s.textContent = text;
  };
  const log = (line) => { w.log.push(String(line)); const l = document.getElementById('ch32-log'); if (l) l.textContent = w.log.join('\n'); };
  const chosen = w.chosen;
  w.chosen = null;                      // the device is closed after the write either way: choose it again for another
  try {
    const r = await D.writeCh32(chosen, w.image, { run: w.run, onProgress, log });
    w.phase = 'done';
    w.result = r.running ? t(`${r.bytes} bytes written and checked. The application is starting.`, `${r.bytes} bytes を書いて確かめました。アプリが起動します。`) : t(`${r.bytes} bytes written and checked. The chip stays in its bootloader.`, `${r.bytes} bytes を書いて確かめました。チップはブートローダのままです。`);
    w.progress = { done: w.progress.total, total: w.progress.total, text: w.result };
  } catch (error) {
    w.phase = 'failed';
    log(D.errorText(error));
    throw new Error(t(`Could not write. The chip may be unchanged or partly written; it is still in its bootloader, so you can choose it and write again. (${D.errorText(error)})`, `書き込めませんでした。チップの中身は変わっていないか、途中までの可能性があります。ブートローダのままなので、選び直してもう一度書けます。（${D.errorText(error)}）`));
  }
}
