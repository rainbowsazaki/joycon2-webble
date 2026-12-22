# joycon2-webble

Joy-Con 2（L / R）を Web Bluetooth でブラウザから操作する、非公式の JavaScript ライブラリです。配布用の ES モジュールは **JS ファイル1つ**で動きます。TypeScript 用の型定義も同梱しています。

**[デモを開く](https://rainbowsazaki.github.io/joycon2-webble/demo/)** · [ボタン入力](https://rainbowsazaki.github.io/joycon2-webble/examples/buttons.html) · [左右同時接続](https://rainbowsazaki.github.io/joycon2-webble/examples/pair.html) · [API リファレンス](docs/api.md)

> このプロジェクトは任天堂株式会社と関係がなく、同社の承認やサポートを受けていません。製品名は対応機器を示すために使用しています。

## できること

- 左右の個別接続・同時接続、切断、同じ機器への再接続
- ボタンの押下・解放、スティックの中心補正と8方向判定
- マウスの移動量、加速度、ジャイロ、傾き、シェイク、磁気センサーの値の取得
- バッテリー残量の推定、充電状態の変化通知、プレイヤー LED の制御
- HD振動2 の周波数・振幅指定、[JSON パターン10種](examples/rumble-patterns.json)の再生

## 動作環境と確認状況

[Web Bluetooth API](https://developer.mozilla.org/ja/docs/Web/API/Web_Bluetooth_API) 対応ブラウザで、HTTPS または localhost から開いてください。最初の機器選択はボタンのクリックなど、ユーザーの操作から呼び出します。ブラウザで API が利用できるかは `JoyCon2.isSupported()` で確認できます。

実機がなくても、[デモ](https://rainbowsazaki.github.io/joycon2-webble/demo/)のシミュレーションで入力表示と振動パターンの編集を試せます。Bluetooth 通信の自動テストにはモックを使用しています。実機での接続安定性、振動、センサー精度は未確認です。

## 使い方

[dist/joycon2-webble.js](dist/joycon2-webble.js) のファイル本体をダウンロードし、HTML と同じディレクトリに置きます。以下の例では右の Joy-Con 2 に接続し、A ボタンを押すと 200 ミリ秒振動します。

```html
<button id="connect">右の Joy-Con 2 に接続</button>
<button id="disconnect" disabled>切断</button>
<script type="module">
  import JoyCon2 from './joycon2-webble.js';

  const connect = document.querySelector('#connect');
  const disconnect = document.querySelector('#disconnect');
  connect.onclick = async () => {
    connect.disabled = true;
    try {
      const pad = await JoyCon2.connect({ side: 'R' }); // 左は 'L'
      pad.on('buttondown', ({ button }) => console.log(button));
      pad.onButton('a', () => pad.vibrate(200).catch(console.error));
      pad.on('error', ({ operation, error }) => console.error(operation, error));
      pad.addEventListener('disconnect', () => {
        connect.disabled = false;
        disconnect.disabled = true;
      }, { once: true });
      disconnect.disabled = false;
      disconnect.onclick = () => pad.disconnect().catch(console.error);
    } catch (error) {
      connect.disabled = false;
      console.error(error);
    }
  };
</script>
```

TypeScript を使う場合は [joycon2-webble.d.ts](dist/joycon2-webble.d.ts) を同名の JS と同じディレクトリに置いてください。

### 振動パターンを作る

接続済みの `pad` にステップの配列を渡します。次の例では短い振動を2回、間を空けて再生します。

```js
await pad.playRumbleJson([
  { lowFreq: 160, lowAmp: 0.3, durationMs: 60 },
  { pauseMs: 100 },
  { highFreq: 320, highAmp: 0.3, durationMs: 60 }
]);
```

連続振動を指定した場合は `await pad.stopRumble()` で停止します。低レベルのコマンド送信では、ペアリング情報の永続化に使われる `0x15` を拒否します。センサーの補正や再接続については [API リファレンス](docs/api.md) を参照してください。

## 開発

Node.js 22 以上、npm、デモ用に Python 3 を用意します。

```sh
npm ci
npm run dev
```

サーバー起動後に [振動エディタ](http://127.0.0.1:8000/demo/)、[ボタン入力](http://127.0.0.1:8000/examples/buttons.html)、[左右の入力確認](http://127.0.0.1:8000/examples/pair.html) を開けます。デモは開発用ソースを直接読み込むため、編集後はページの再読み込みで反映されます。サンプルは配布版を読み込みます。

| 場所 | 内容 |
| --- | --- |
| src/index.js | 公開 API の入口 |
| src/pair.js | 左右の同時接続とイベント管理 |
| src/motion.js | 傾き、相対回転角、シェイク検出 |
| src/controller.js | 接続、イベント、LED、振動の再生制御 |
| src/constants.js、src/command.js | BLE の定数とコマンド生成 |
| src/input.js | ボタン、スティック、センサーなどの入力解析 |
| src/rumble.js、src/patterns.js | 振動データの変換、JSON の検証、プリセット |
| demo/ | デモの HTML、CSS、JavaScript |
| scripts/build.js | esbuild による単一 ES モジュールの生成とサンプルの書き出し |
| src/index.d.ts、type-tests/ | 型定義の編集元と利用例の型検証 |
| test/ | Node.js 標準テストランナーによる実機不要のテスト |

ライブラリの変更後は以下を順に実行します。

```sh
npm run build
npm test
```

`npm test` はモックを含む自動テストと TypeScript の型チェックを実行します。生成される `dist/joycon2-webble.js`、`dist/joycon2-webble.d.ts` と [examples/rumble-patterns.json](examples/rumble-patterns.json) はソースと一緒にコミットします。振動サンプルの編集先は `src/patterns.js` です。

## 謝辞・参考資料

Joy-Con 2 の通信と入力形式を調査し、資料や動作例を公開してくださった皆さんに感謝します。

| 公開プロジェクト | 参考資料 | 公開元のライセンス |
| --- | --- | --- |
| [ndeadly/switch2_controller_research](https://github.com/ndeadly/switch2_controller_research) | [Bluetooth インターフェース](https://github.com/ndeadly/switch2_controller_research/blob/master/bluetooth_interface.md)、[HID レポート](https://github.com/ndeadly/switch2_controller_research/blob/master/hid_reports.md) | 明示を確認できず |
| [matiaspalmac/everything-imu](https://github.com/matiaspalmac/everything-imu) | [デバイス別のセンサー情報](https://github.com/matiaspalmac/everything-imu/blob/main/DEVICES.md) | [MIT](https://github.com/matiaspalmac/everything-imu/blob/main/LICENSE) |
| [seedds/nxnative](https://github.com/seedds/nxnative) | [振動関連のサービスと SDK 呼び出し](https://github.com/seedds/nxnative/blob/main/docs/reference/services.md) | [MIT](https://github.com/seedds/nxnative/blob/main/LICENSE) |
| [mascii/joy-con-2-web-bluetooth-api-demo](https://github.com/mascii/joy-con-2-web-bluetooth-api-demo) | Web Bluetooth で Joy-Con 2 を操作するデモ | [MIT](https://github.com/mascii/joy-con-2-web-bluetooth-api-demo/blob/main/LICENSE) |

リンク先の資料とコードには、それぞれの公開元が定める利用条件が適用されます。

## ライセンス

[MIT License](LICENSE) · Copyright (c) 2026 rainbowsazaki

配布用の JavaScript と型定義にはライセンス全文を収録しています。再配布時は、著作権表示と許諾文を残してください。
