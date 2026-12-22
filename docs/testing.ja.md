# JavaScript client の独立したテスト環境

[English](testing.md) | 日本語

Node 22以降、npm、uv を使います。仮想 OEP は `test/virtual-bench/pyproject.toml` の commit と `uv.lock` で固定し、この repository 専用の `.venv` へ取得します。兄弟 checkout や設備台帳は参照しません。

```sh
npm ci
uv sync --project test/virtual-bench --locked
OEP_PYTHON="$PWD/test/virtual-bench/.venv/bin/python" OEP_REQUIRE_VIRTUAL_BENCH=1 npm run check
```

`OEP_PYTHON` は明示した Python executable です。別の候補 client の仮想環境を比較する場合も、利用する executable を明示します。明示 executable で仮想 module が使えない場合、または `OEP_REQUIRE_VIRTUAL_BENCH=1` で依存がない場合は準備エラーです。両方を指定しない通常の `npm test` は `python3` だけを使い、仮想依存がなければ任意の仮想結合試験を skip します。その結果は公開前の確認の完了ではありません。

CI と Pages は共通の action でこの環境を用意し、仮想依存を必須にします。依存更新時は commit と lock を一緒に更新し、仮想結合と型検査を行います。固定した backend は試験に使う版であり、通常利用する実機 probe の最低 firmware 版を定めるものではありません。

保証の責任と利用プロジェクトの手順は [OEP共通方針](https://github.com/Open-Embedded-Probe/oep-client-python/blob/main/docs/testing-policy.ja.md)と[汎用ガイド](https://github.com/Open-Embedded-Probe/oep-client-python/blob/main/docs/testing-consumers.ja.md)に従います。仮想結合試験の成功で実USBや実機転送の品質を保証しません。

## ブラウザの作業画面

```sh
npm run test:browser
# 別のブラウザや用意した仮想 backend を使うとき:
OEP_CHROME=chromium OEP_PYTHON=/path/to/python npm run test:browser
```

試験は専用のheadless Chromium、HTTPサーバー、Python仮想プローブを起動します。
Chromiumのコマンドは `OEP_CHROME`（既定 `google-chrome`）、Pythonは `OEP_PYTHON`（既定は上記の専用環境）で指定できます。
試験専用のHTTP byte経路でブラウザの実際のhostライブラリと仮想プローブを接続します。この経路を公開ページには含めません。

公開ページと旧URL、ESP32の作成（疑似ROMでoffset 0の書き込み、同じシリアルポートの再利用、書き直さない再試行）、PicoのBOOTSEL作成
（新しく現れた機器を選び直さずに開く）、PicoとP4（DFU）の更新、用途を保つ接続、相手の無いままの配線の登録（ATTACH・PLAN_APPLYを
呼ばない、型番・メモはメモ領域へ）、編集、接続確認、接続前に開いたタブへ接続後に戻る、帯の「保存」、道具へ渡すに出る素通し、素通し・待機ピン・Wi-Fiの設定、設定とメモの控えと差分を
見ての復元、宣言の表示、引継ぎ、CH32 への書き込み（USB ISP と rv003usb の HID の偽物）、390px幅、ブラウザの言語とヘッダの選択による日英の切り替え（入力・画面・接続を保ち、再読み込み後も残る）、英語の全画面に日本語が残らないことを確かめます。Wi-Fiは2台目の仮想プローブ（classic ESP32の profile）で確かめます。CIは `npm run check` の後にこの試験を回します。
書き込み・DFU・boot ROM・USB権限のダイアログ・電気的な信号は試験では偽物か対象外で、実機で確かめます。

## 実機の HID

```sh
node scripts/check-hid.mjs /dev/hidrawN
```

Linux で、ページ自身の WebHID の経路（`src/browser/webhid.js`、report ごとの count と first）を、プローブの hidraw のノード越しに動かします。
confirm、describe、list と各インターフェースの describe、設定、続いてセッションの中で 160 個のパイプラインの describe を送り、link の
数と、欠けた・壊れた report の数（0 のはず）を出します。report ID と大きさはノードの report descriptor から読みます。ノードの読み書き
（plugdev のグループ）が要ります。

## 実機の CH32 の書き込み

```sh
NODE_PATH=<dir>/node_modules node scripts/check-ch32-write.mjs isp|hid <イメージ（.bin/.hex/.elf）>
```

ページ自身のブートローダのコード（`src/wchisp.js`、`src/rv003boot.js`、`src/ch32image.js`）で、実機の CH32 に書きます。`isp` は工場出荷の
USB ISP、`hid` は rv003usb のブートローダです。npm の `usb`（isp）と `node-hid`（hid）はこのリポジトリの依存ではないので、別の
ディレクトリに入れて `NODE_PATH` で示します。書いた CH32 の中身は、そのイメージに置き換わります。
