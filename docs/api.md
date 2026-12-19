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

## 左右の同時接続

[左右の確認ページ](../examples/pair.html) では左右に1つずつ接続ボタンを用意しています。各ボタンのクリックから個別に機器を選びます。

```js
import { JoyCon2Pair } from './joycon2-webble.js';

const pair = new JoyCon2Pair();
document.querySelector('#left').onclick = () => pair.connect('L').catch(console.error);
document.querySelector('#right').onclick = () => pair.connect('R').catch(console.error);

pair.on('input', state => console.log(state.side, state.stick.direction));
pair.on('buttondown', ({ side, button }) => console.log(side, button));
pair.on('disconnect', ({ side }) => console.log(side, '切断'));
```

- `pair.connect('L', options)` の第2引数は単体の connect と同じ設定です。side は第1引数で指定します。接続済みならその側のインスタンスを返します。
- `pair.left` と `pair.right` は初回接続前は null、接続後は JoyCon2 です。切断後も保持するため、例えば `await pair.left?.reconnect()` で再接続できます。別の機器を選ぶときは切断後に connect を呼びます。
- `pair.connected` は両方が接続されている場合に true です。片側だけの状態は `pair.left?.connected` などで確認します。
- `pair.isPressed('a')` はどちらかの入力、`pair.vibrate(120, 0.5)` は接続中の全台が対象です。`pair.disconnect('R')` は右のみ、`pair.disconnect()` は両方を切断します。
- pair.on は input、buttondown、buttonup、disconnect、error を扱い、どれも side を含みます。各センサーの専用イベントは個々の JoyCon2 に登録します。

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
| mousemove | 接地中に移動したときのマウス状態 |
| shake | シェイク検出時の motion |
| batterychange | 初回の取得時と、残量または充電状態が変わったときの battery |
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

## スティック補正

入力受信後にスティックから手を離し、`pad.calibrateStick()` を呼ぶと、その時点の生の座標を中心として次の入力から補正します。返り値は補正パラメーターです。手動でも指定できます。

```js
pad.calibrateStick({ centerX: 2048, centerY: 2048, rangeX: 1400, rangeY: 1400 });
pad.on('input', ({ stick }) => console.log(stick.direction, stick.angle, stick.magnitude));
```

中心は 0〜4095、中心から最大入力までの幅は 1〜4095 の整数です。省略した項目は上記の初期値になります。`resetStickCalibration()` で初期値に戻ります。補正はインスタンス内だけで行い、機器には書き込みません。

magnitude は 0〜1、angle は +X を 0°、+Y を 90° とする角度です。direction は right、upRight、up、upLeft、left、downLeft、down、downRight の8方向です。中央は angle が null、direction が center です。

## マウスとモーション

```js
pad.configureMouse({ sensitivity: 1.5, surfaceThreshold: 1000 });
pad.on('mousemove', ({ dx, dy }) => console.log(dx, dy));
pad.configureMotion({ shakeThreshold: 2 });
pad.on('shake', ({ strength }) => console.log(strength));
pad.on('input', () => console.log(pad.motion?.tilt, pad.motion?.rotation));
```

- `pad.mouse` の x、y は生の座標です。dx、dy は連続して接地した2回の入力の差に感度（初期値 1）を掛けた値です。初回、持ち上げ中、再接地時は 0 です。`0 < surfaceRaw < surfaceThreshold` で接地と推定します。しきい値は 1〜65536 の整数です。単発の parseInputReport05 では履歴がないため dx、dy は常に 0 です。
- `pad.motion.tilt` は加速度から推定する roll、pitch（度）です。加速度がゼロなら null です。移動中は重力以外の加速度にも影響されます。
- `pad.motion.rotation` は機器の X、Y、Z 各軸の角速度を時間積分した相対角（度）です。絶対方位や3次元の姿勢を表す値ではありません。受信間隔が 100 ms を超える区間は積算しません。機器時刻の差が 0 または 100 ms 超なら受信間隔を使います。ドリフトが気になる場合は `pad.resetMotion()` で基準を取り直してください。
- `pad.motion.strength` は重力を含む加速度の大きさ（g）です。shakeThreshold は 1 より大きい値で初期値は 2 です。しきい値以上で shake を通知し、加速度が 1g としきい値の中間未満まで下がり、前回から 300 ms 以上たつと再検出できます。入力前、切断後、リセット直後は motion 自体が null です。

入力形式は [Switch 2 Controller Research の HID レポート資料](https://github.com/ndeadly/switch2_controller_research/blob/master/hid_reports.md) を参考にしています。接地判定やセンサーの精度は実機で確認し、用途に応じて調整してください。

## 振動

```js
pad.on('error', ({ operation, error }) => console.error(operation, error));
pad.onButton('a', () => pad.vibrate(200).catch(console.error));
pad.onButton('b', () => pad.playRumblePattern('heartbeat').catch(console.error));
```

- `vibrate(200)` は 200 ミリ秒の振動を開始します。省略時は 300 ミリ秒、0 は連続です。`await` は開始処理までで、終了を待ちません。
- `vibrate(200, 0.5)` の第2引数は振幅の倍率（0〜1、初期値 1）です。0 で停止します。プリセットに success（決定）、countdown（3回）、softPulse（脈動）も使えます。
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

## 実機での確認手順

1. `npm run dev` を実行し、[左右の入力確認](http://127.0.0.1:8000/examples/pair.html) を開きます。左を接続して方向ボタンを押し、次に右を接続して A を押します。表示が左右で混ざらないことを確認します。
2. 左右のスティックを離して中心を補正し、上下左右に倒して角度と方向を確認します。
3. マウスを机の上で動かし、移動量が出ることを確認します。一度持ち上げ、再接地した瞬間に大きな移動が出ないかを見ます。
4. 静止した状態で回転をリセットし、1軸ずつ回して角度の符号と誤差を確認します。シェイク回数が動作に応じて変化するかも確認します。
5. 左右別の振動と全台振動を試します。片側を切断して他方の入力が続くことを確かめ、再接続後に両方を切断します。
