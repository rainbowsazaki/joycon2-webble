# joycon2-webble

Web Bluetooth で Joy-Con 2 に接続し、ボタンやセンサーの入力を受け取ったり、LED と振動を制御したりするブラウザ用ライブラリです。

[日本語 API リファレンス](docs/api.md) · [ボタン入力・振動・再接続のサンプル](examples/buttons.html)

左右を同時に使う場合は [左右の入力確認サンプル](examples/pair.html) を参照してください。開発サーバーの起動後は [左右の入力確認を開く](http://127.0.0.1:8000/examples/pair.html) から接続できます。

## 使い方

[dist/joycon2-webble.js](dist/joycon2-webble.js) を HTML と同じ場所にコピーします。実行時に追加のライブラリは不要です。Web Bluetooth 対応ブラウザで HTTPS または localhost から開き、接続ボタンを押して Joy-Con 2 を選択します。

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

## 開発

Node.js 22 以上、npm、デモ用に Python 3 を用意します。

```sh
npm ci
npm run dev
```

[デモを開く](http://127.0.0.1:8000/demo/)。デモは開発用ソースを直接読み込むため、編集後はページの再読み込みで反映されます。実機がない場合はシミュレーションで入力表示や振動パターンの再生を確認できます。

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
