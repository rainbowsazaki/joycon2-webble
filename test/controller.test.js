import test from 'node:test';
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import JoyCon2, { JoyCon2Pair, JOYCON2_UUIDS as UUID, buildCommandPacket, parseInputReport05 } from '../dist/joycon2-webble.js';

const options = { side: 'R', enableMouse: false, enableImu: false };
function mockBluetooth(t) {
  const device = new EventTarget();
  const input = new EventTarget();
  const mock = { device, input, requests: 0, writes: [], pending: 0, peak: 0 };
  input.startNotifications = async () => {
    if (mock.failInit) throw new Error('notification failed');
  };
  input.stopNotifications = async () => {};
  mock.report = (buttons, setup) => {
    input.value = new DataView(new ArrayBuffer(62));
    input.value.setUint8(4, buttons);
    input.value.setUint16(31, 3980, true);
    setup?.(input.value);
    input.dispatchEvent(new Event('characteristicvaluechanged'));
  };
  const service = {
    async getCharacteristic(uuid) {
      if (uuid === UUID.COMMON_INPUT) return input;
      return {
        async writeValueWithoutResponse(packet) {
          mock.writes.push(packet);
          mock.peak = Math.max(mock.peak, ++mock.pending);
          await delay(2);
          mock.pending--;
          if (mock.failWrite) throw new Error('write failed');
        },
      };
    },
  };
  device.id = t.name;
  device.gatt = {
    connected: false,
    async connect() { this.connected = true; return this; },
    async getPrimaryService() { return service; },
    disconnect() {
      this.connected = false;
      device.dispatchEvent(new Event('gattserverdisconnected'));
    },
  };
  const previous = Object.getOwnPropertyDescriptor(navigator, 'bluetooth');
  Object.defineProperty(navigator, 'bluetooth', { configurable: true, value: {
    async requestDevice() { mock.requests++; return mock.selection ?? device; },
  } });
  t.after(() => {
    device.gatt.disconnect();
    if (previous) Object.defineProperty(navigator, 'bluetooth', previous);
    else delete navigator.bluetooth;
  });
  return mock;
}

test('設定とコマンドを検証し、中央・デッドゾーン0でも有限値を返す', async t => {
  const mock = mockBluetooth(t);
  for (const cmd of [277, '21', -1, NaN, 2.5]) assert.throws(() => buildCommandPacket(cmd, 0));
  assert.throws(() => buildCommandPacket(1, 256));
  assert.throws(() => buildCommandPacket(1, 0, [256]));
  assert.throws(() => buildCommandPacket(1, 0, new Uint8Array(256)));
  for (const invalid of [{side:'X'}, {deadzone:1}, {rumbleTickMs:0}, {playerLed:16}, {enableImu:'false'}]) {
    await assert.rejects(JoyCon2.connect({ ...options, ...invalid }));
  }
  assert.equal(mock.requests, 0);
  const view = new DataView(new ArrayBuffer(16));
  new Uint8Array(view.buffer, 10).set([0, 8, 128]);
  assert.equal(parseInputReport05(view, 'L', 0).stick.x, 0);
});

test('初期化に失敗したらGATTを切断し、同じ機器で再試行できる', async t => {
  const mock = mockBluetooth(t);
  mock.failInit = true;
  await assert.rejects(JoyCon2.connect(options), /notification failed/);
  assert.equal(mock.device.gatt.connected, false);
  mock.failInit = false;
  const pad = await JoyCon2.connect(options);
  assert.equal(pad.connected, true);
});

test('切断は一度だけ通知し、再接続ではデバイス選択とリスナー登録を繰り返さない', async t => {
  const mock = mockBluetooth(t);
  const pad = await JoyCon2.connect(options);
  let count = 0, inputs = 0;
  pad.addEventListener('disconnect', () => count++);
  pad.addEventListener('input', () => inputs++);
  await Promise.all([pad.disconnect(), pad.disconnect()]);
  await pad.disconnect();
  assert.equal(count, 1);
  mock.report(8);
  assert.equal(inputs, 0);
  await Promise.all([pad.reconnect(), pad.reconnect()]);
  assert.equal(mock.requests, 1);
  mock.report(8);
  assert.equal(inputs, 1);
  mock.device.gatt.disconnect();
  assert.equal(count, 2);
  assert.equal(pad.lastState, null);
});

test('LEDと振動を直列送信し、書き込み失敗後も次の送信ができる', async t => {
  const mock = mockBluetooth(t);
  const pad = await JoyCon2.connect(options);
  await Promise.all([pad.setPlayerLed(1), pad.sendRumblePacket({}), pad.playBuiltInVibration()]);
  assert.equal(mock.peak, 1);
  mock.failWrite = true;
  await assert.rejects(pad.setPlayerLed(2), /write failed/);
  mock.failWrite = false;
  await pad.setPlayerLed(3);
});

test('振動の非同期エラーを通知し、失敗したループを停止する', async t => {
  const mock = mockBluetooth(t);
  const pad = await JoyCon2.connect(options);
  mock.failWrite = true;
  const failed = new Promise(resolve => pad.addEventListener('error', event => resolve(event.detail)));
  await pad.rumble({ durationMs: 200 });
  const { operation, error } = await failed;
  assert.equal(operation, 'rumble');
  assert.match(error.message, /write failed/);
  const count = mock.writes.length;
  await delay(40);
  assert.equal(mock.writes.length, count);
});

test('切断した接続の送信待ちコマンドは再接続後に実行しない', async t => {
  const mock = mockBluetooth(t);
  const pad = await JoyCon2.connect(options);
  const write = pad.playBuiltInVibration();
  mock.device.gatt.disconnect();
  await assert.rejects(write, /切断/);
  await pad.reconnect();
  assert.ok(mock.writes.every(packet => packet[0] !== 0x0a));
});

test('パターン再生を停止すると長い待機も解除される', { timeout: 1000 }, async t => {
  mockBluetooth(t);
  const pad = await JoyCon2.connect(options);
  const steps = [];
  const playing = pad.playRumbleJson([{ lowAmp: 0.2, durationMs: 5000 }, { pauseMs: 50 }], {
    onStep: ({ stepIndex }) => steps.push(stepIndex),
  });
  await delay(10);
  await pad.stopRumble();
  await playing;
  assert.deepEqual(steps, [0]);
});

test('ボタンの押下・解放と購読解除、切断後の初期値', async t => {
  const mock = mockBluetooth(t);
  const pad = await JoyCon2.connect(options);
  const events = [];
  const off = pad.onButton('a', ({button}) => events.push(button));
  const offUp = pad.on('buttonup', ({button}) => events.push('-' + button));
  assert.equal(pad.battery.percent, null);
  mock.report(8);
  mock.report(8);
  assert.equal(pad.isPressed('a'), true);
  assert.equal(pad.stick, pad.lastState.stick);
  assert.equal(pad.battery.percent, 80);
  mock.report(0);
  off();
  offUp();
  mock.report(8);
  assert.deepEqual(events, ['a', '-a']);
  mock.device.gatt.disconnect();
  assert.equal(pad.isPressed('a'), false);
  assert.equal(pad.stick.x, 0);
});

test('短縮APIで振動を開始し、入力ミスを検出する', async t => {
  const mock = mockBluetooth(t);
  const pad = await JoyCon2.connect(options);
  assert.throws(() => pad.onButton('unknown', () => {}), RangeError);
  await assert.rejects(pad.vibrate(-1), RangeError);
  await pad.vibrate(200);
  await pad.stopRumble();
  assert.ok(mock.writes.at(-2).slice(2).some(Boolean));
  assert.ok(mock.writes.at(-1).slice(2).every(byte => byte === 0));
});

test('LED送信中でも短い振動の先頭パケットは省略しない', async t => {
  const mock = mockBluetooth(t);
  const pad = await JoyCon2.connect({ ...options, rumbleTickMs: 100 });
  const led = pad.setPlayerLed(1);
  await pad.vibrate(10);
  await led;
  await pad.stopRumble();
  const packets = mock.writes.filter(packet => packet.length === 17);
  assert.equal(packets.length, 2);
  assert.ok(packets[0].slice(2).some(Boolean));
  assert.ok(packets[1].slice(2).every(byte => byte === 0));
});

test('左右の入力と振動を独立して管理し、片側切断後も他方が使える', async t => {
  const left = mockBluetooth(t);
  const right = mockBluetooth(t);
  left.device.id += '-L';
  const pair = new JoyCon2Pair();
  const events = [];
  const off = pair.on('buttondown', ({ side, button }) => events.push([side, button]));
  right.selection = left.device;
  await pair.connect('L', options);
  assert.equal(pair.connected, false);
  right.selection = right.device;
  right.failInit = true;
  await assert.rejects(pair.connect('R', options), /notification/);
  assert.equal(pair.left.connected, true);
  right.failInit = false;
  await Promise.all([pair.connect('R', options), pair.connect('R', options)]);
  assert.equal(right.requests, 3);
  assert.equal(pair.connected, true);
  left.report(4);
  right.report(8);
  assert.deepEqual(events, [['L', 'b'], ['R', 'a']]);
  assert.equal(pair.isPressed('a'), true);
  await pair.vibrate(100);
  await pair.disconnect('R');
  assert.equal(pair.connected, false);
  assert.equal(pair.isPressed('a'), false);
  assert.equal(pair.isPressed('b'), true);
  await pair.right.reconnect();
  right.report(8);
  assert.equal(events.length, 3);
  off();
  await pair.disconnect();
  for (const mock of [left, right]) {
    assert.equal(mock.device.gatt.connected, false);
    assert.ok(mock.writes.some(packet => packet.length === 17 && packet.slice(2).some(Boolean)));
  }
});

test('スティックの中心と可動幅を補正し、角度と8方向を判定する', async t => {
  const mock = mockBluetooth(t);
  const pad = await JoyCon2.connect({ ...options, deadzone: 0 });
  const move = (x, y) => mock.report(0, view => {
    new Uint8Array(view.buffer, 13, 3).set([x & 255, (x >> 8) | (y << 4), y >> 4]);
  });
  assert.throws(() => pad.calibrateStick());
  assert.throws(() => pad.calibrateStick({ rangeX: 0 }));
  move(2100, 2050);
  const center = pad.calibrateStick();
  move(2100, 2050);
  assert.equal(pad.stick.angle, null);
  assert.equal(pad.stick.direction, 'center');
  pad.calibrateStick({ ...center, rangeX: 1000, rangeY: 1000 });
  move(2600, 2550);
  assert.equal(pad.stick.angle, 45);
  assert.equal(pad.stick.direction, 'upRight');
  assert.equal(pad.stick.x, 0.5);
  pad.resetStickCalibration();
  move(2048, 648);
  assert.equal(pad.stick.angle, 270);
  assert.equal(pad.stick.magnitude, 1);
});

test('マウスは接地中だけ差分を通知し、座標折り返しと持ち上げを扱う', async t => {
  const mock = mockBluetooth(t);
  const pad = await JoyCon2.connect(options);
  const moves = [];
  pad.on('mousemove', ({ dx, dy }) => moves.push([dx, dy]));
  const report = (x, y, surface) => mock.report(0, view => {
    view.setUint16(16, x, true);
    view.setUint16(18, y, true);
    view.setUint16(22, surface, true);
  });
  assert.throws(() => pad.configureMouse({ sensitivity: -1 }));
  pad.configureMouse({ sensitivity: 2, surfaceThreshold: 100 });
  report(65535, 1, 10);
  report(1, 65535, 10);
  report(100, 100, 100);
  assert.equal(pad.mouse.onSurface, false);
  report(500, 500, 10);
  assert.equal(pad.mouse.dx, 0);
  report(497, 506, 10);
  assert.deepEqual(moves, [[4, -4], [-6, 12]]);
  await pad.disconnect();
  await pad.reconnect();
  report(500, 500, 10);
  assert.equal(pad.mouse.dx, 0);
});

test('初回と残量・充電状態の変化時にだけバッテリーを通知する', async t => {
  const mock = mockBluetooth(t);
  const pad = await JoyCon2.connect(options);
  const values = [];
  pad.on('batterychange', ({ percent, charging }) => values.push([percent, charging]));
  mock.report(0);
  mock.report(0);
  mock.report(0, v => v.setUint8(33, 1));
  mock.report(0, v => v.setUint16(31, 4150, true));
  assert.deepEqual(values, [[80, false], [80, true], [100, false]]);
});

test('加速度から傾き、ジャイロから相対角を求め、シェイクの重複通知を防ぐ', async t => {
  const mock = mockBluetooth(t);
  const pad = await JoyCon2.connect(options);
  const shakes = [];
  pad.on('shake', motion => shakes.push(motion.strength));
  assert.throws(() => pad.configureMotion({ shakeThreshold: 1 }));
  pad.configureMotion({ shakeThreshold: 1.5 });
  const sample = (timestamp, y) => mock.report(0, view => {
    view.setUint32(42, timestamp, true);
    view.setInt16(50, y, true);
    view.setInt16(58, 1000, true);
  });
  sample(0xfffffff0, 4096);
  assert.equal(pad.motion.tilt.roll, 90);
  sample(9984, 8192);
  assert.ok(Math.abs(pad.motion.rotation.z - 0.607) < 1e-6);
  sample(19984, 8192);
  assert.deepEqual(shakes, [2]);
  pad.resetMotion();
  sample(29984, 4096);
  assert.equal(pad.motion.rotation.z, 0);
  mock.device.gatt.disconnect();
  assert.equal(pad.motion, null);
});

test('IMU時刻の停止時は受信間隔を使い、長時間の通信断では積算しない', async () => {
  const { MotionTracker } = await import('../src/motion.js');
  const tracker = new MotionTracker();
  const imu = { timestamp: 0, gyro: { x: 100, y: 0, z: 0 }, accel: { x: 0, y: 0, z: 1 } };
  tracker.update(imu, 0);
  assert.equal(tracker.update(imu, 10).rotation.x, 1);
  assert.equal(tracker.update(imu, 510).rotation.x, 1);
});

test('簡易振動の強度を調整し、強度0で連続振動を停止する', async t => {
  const mock = mockBluetooth(t);
  const pad = await JoyCon2.connect(options);
  await assert.rejects(pad.vibrate(20, 2), RangeError);
  await pad.vibrate(0, 0.5);
  await pad.vibrate(0, 0);
  const { buildHdRumble2Packet } = await import('../dist/joycon2-webble.js');
  const sample = { lowAmp: 0.25, highAmp: 0.15 };
  assert.deepEqual(mock.writes.at(-2), buildHdRumble2Packet([sample, sample, sample]));
  assert.ok(mock.writes.at(-1).slice(2).every(byte => !byte));
});
