# Joy-Con 2 API リファレンス

[ボタンと再接続のサンプル](../examples/buttons.html) は配布版を読み込みます。開発サーバーでは [サンプルを直接開けます](http://127.0.0.1:8000/examples/buttons.html)。

## 接続と切断

```js
import JoyCon2 from './joycon2-webble.js';

const pad = await JoyCon2.connect({ side: 'R', deadzone: 0.15 });
```

`JoyCon2.isSupported()` はブラウザに Web Bluetooth API があるかを返します。最初の `connect()` はボタンのクリックなど、ユーザーの操作から呼び出します。機器の選択をキャンセルした場合や、初期化できなかった場合は Promise が失敗します。

| connect のオプション | 初期値 | 意味 |
| --- | --- | --- |
| side | 'L' | 左 'L'、右 'R'、両方を候補にする 'auto'。接続するのは1台 |
| useNameFilter | false | true で名前による検索。Bluefy では自動的に有効 |
| enableImu / enableMouse | true / true | 加速度・ジャイロとマウスの初期設定 |
| enableMagnetometer | false | 磁気センサーの初期設定 |
| playerLed | 左 1、右 3 | LED のビットマスク。0〜15 の整数 |
| deadzone | 0.1 | スティック中央の遊び。0 以上 1 未満 |
| rumbleTickMs | 15 | 振動の送信間隔。正の整数、単位はミリ秒 |

- `pad.connected` は初期化完了後に true になります。`pad.side` は接続した側です。
- `await pad.disconnect()` で振動と入力通知を停止して切断します。切断済みなら何もしません。
- `await pad.reconnect()` は同じインスタンスで前回選択した機器に接続します。新しい選択画面は開きません。初回接続時のセンサー・LED 設定を再適用し、購読は維持します。ボタンの押下状態と振動は引き継ぎません。
- 自動再試行は行いません。切断直後に接続できない場合は時間を置いてから再試行してください。ページ再読み込み後や別の機器を使う場合は改めて `JoyCon2.connect()` を呼びます。

## 入力とイベント

```js
const off = pad.onButton('a', ({ state }) => console.log(state.stick));
const offUp = pad.on('buttonup', ({ button }) => console.log(button));
// 監視が不要になった時点で解除
off();
offUp();
```

`onButton` は対象のボタンが押された瞬間に呼び出されます。`on` はイベントの detail を直接渡します。従来の `pad.addEventListener('input', event => console.log(event.detail))` も利用できます。

| イベント | on のコールバック引数 |
| --- | --- |
| input | 最新の入力状態 |
| buttondown / buttonup | `{ button, state }` |
| rawreport | 解析前の DataView |
| disconnect | `{ side }`。1回の接続につき最大1回 |
| error | `{ operation, error }`。定期送信や振動停止時の失敗 |

`pad.lastState` は最新の入力状態です。入力前と切断後は null です。入力状態には `buttons`、`stick`、`leftStick`、`rightStick`、`mouse`、`imu`、`magnetometer`、`battery`、`side`、`counter`、`rawLength` が入ります。詳細は[型定義](../dist/joycon2-webble.d.ts)を参照してください。

| 簡略 API | 取得する値 | 入力前・切断後 |
| --- | --- | --- |
| pad.isPressed('a') | 押されているか | false |
| pad.stick.x / y | 選択した側の座標（−1〜1） | 0 |
| pad.battery.percent | 電圧からの推定残量（0〜100） | null |

ボタン名は大文字と小文字を区別します。

- `a`, `b`, `x`, `y`, `up`, `down`, `left`, `right`
- `l`, `zl`, `lSl`, `lSr`, `lStick`, `gl`, `r`, `zr`, `rSl`, `rSr`, `rStick`, `gr`
- `minus`, `plus`, `home`, `capture`, `c`

## 振動

```js
pad.on('error', ({ operation, error }) => console.error(operation, error));
pad.onButton('a', () => pad.vibrate(200).catch(console.error));
pad.onButton('b', () => pad.playRumblePattern('heartbeat').catch(console.error));
```

- `vibrate(200)` は 200 ミリ秒の振動を開始します。省略時は 300 ミリ秒、0 は連続です。`await` は開始処理までで、終了を待ちません。
- `rumble({ lowFreq: 160, lowAmp: 0.5, highFreq: 320, highAmp: 0.3, durationMs: 300 })` で各帯域を調整します。周波数は 0〜16000 Hz、振幅は 0〜1 です。
- `playRumblePattern(name)` はプリセット名、パターンオブジェクト、ステップ配列を受け取ります。[サンプル](../examples/rumble-patterns.json) のキーのほか、click、doubleTap、ringtone、impact、sweepUp を使用できます。
- `playRumbleJson(input, { onStep })` は JSON 文字列、パターンオブジェクト、ステップ配列を受け取ります。任意の onStep には `{ loop, stepIndex, step }` が渡ります。番号は 0 始まりです。
- `await pad.stopRumble()` は進行中のパターンや連続振動を止めます。パターン再生の Promise は再生終了または中断時に完了します。新しい再生は前の再生を中断します。
- `playBuiltInVibration(sampleId)` は内蔵振動を指定します。既定値は 3 です。

```js
await pad.playRumbleJson({
  repeat: 2, gapMs: 100,
  steps: [{ lowAmp: 0.4, durationMs: 50 }, { pauseMs: 60 }, { highAmp: 0.3, durationMs: 40 }]
});
```

## LED・センサーと低レベル API

- `await pad.setPlayerLed(mask)` は LED を設定します。定数 `JOYCON2_PLAYER_LEDS` の P1〜P4、OFF も使えます。
- `await pad.enableFeatures({ imu: true, mouse: true, magnetometer: false })` はセンサー設定を送信し、設定マスクを返します。
- `sendCommand(cmd, subcmd, data)` と `sendRumblePacket(samples)` はパケットを返します。後者は未接続時にパケットの生成のみ行います。コマンドとデータの各値は 0〜255 の整数、データは最大 255 バイトで、コマンド 0x15 は禁止です。
- 接続を必要としない関数は `parseInputReport05`、`buildCommandPacket`、`parseRumbleJson`、`buildHdRumble2Packet`、`encodeHdRumble2Sample`、`hzToRumbleCode`、`rumbleCodeToHz`、`ampToRumbleCode` です。定数として `JOYCON2_COMPANY_ID`、`JOYCON2_UUIDS`、`JOYCON2_FEATURE_FLAGS`、`RUMBLE_JSON_EXAMPLES`、`RUMBLE_PRESETS` も公開しています。

## エラーの扱い

直接呼び出した非同期操作の失敗は `try/catch` または `.catch()` で処理します。振動の定期送信、停止パケット、接続維持の失敗は `error` イベントで受け取ります。operation はそれぞれ `rumble`、`stopRumble`、`keepalive` です。定期振動の送信に失敗すると、そのループを停止します。パターンの完了だけでは全パケットの送信成功は判定できないため、必要に応じて両方を監視してください。
