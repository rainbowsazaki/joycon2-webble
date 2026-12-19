import { MotionTracker } from './motion.js';
import { integer, validateFlags, validateInput } from './validation.js';
import { JOYCON2_COMPANY_ID, JOYCON2_UUIDS, JOYCON2_PLAYER_LEDS, JOYCON2_FEATURE_FLAGS } from './constants.js';
import { buildCommandPacket } from './command.js';
import { decodeReport, parseInputReport05, updateMouse } from './input.js';
import { buildHdRumble2Packet } from './rumble.js';
import { parseRumbleJson, RUMBLE_PRESETS, RUMBLE_JSON_EXAMPLES } from './patterns.js';

const RECONNECT_COOLDOWN_MS = 30000;
const lastDisconnectMap = new Map();
const neutral = parseInputReport05(new DataView(new ArrayBuffer(0)));
Object.freeze(neutral.stick);
Object.freeze(neutral.battery);
Object.freeze(neutral.mouse);

function validateButton(button) {
  if (!Object.hasOwn(neutral.buttons, button)) throw new RangeError('Unknown button: ' + button);
}

/**
 * Main Joy-Con 2 Web Bluetooth controller class.
 * Dispatches CustomEvents: 'input', 'buttondown', 'buttonup', 'disconnect', 'rawreport', 'error'
 */
export class JoyCon2 extends EventTarget {
  constructor({ side = 'L', deadzone = 0.1, rumbleTickMs = 15 } = {}) {
    super();
    validateInput(side, deadzone);
    integer(rumbleTickMs, 'rumbleTickMs', 2147483647, 1);
    this.side = side;
    this._tracker = new MotionTracker();
    this.motion = null;
    this._sensitivity = 1;
    this._surfaceThreshold = 1000;
    this.deadzone = deadzone;
    this._calibration = undefined;
    this.rumbleTickMs = rumbleTickMs;

    this.device = null;
    this.server = null;
    this.service = null;
    this.inputChar = null;
    this.commandChar = null;
    this.vibrationChar = null;

    this._session = null;
    this._opening = null;
    this._closing = null;
    this.connected = false;
    this.lastState = null;
    this._prevButtons = {};
    this._rumbleSeq = 0;
    this._rumbleTimer = null;
    this._rumbleStopTimeout = null;
    this._patternAbort = null;
    this._keepaliveTimer = null;
    this._playerLedMask = JOYCON2_PLAYER_LEDS.P1;
    this._onInputBound = this._handleInput.bind(this);
    this._onDisconnectBound = this._handleDisconnect.bind(this);
  }

  get stick() {
    return this.lastState?.stick ?? neutral.stick;
  }

  calibrateStick(options) {
    if (options === undefined) {
      if (!this.lastState || this.lastState.rawLength < (this.side === 'L' ? 13 : 16)) {
        throw new Error('スティック入力を受信してから補正してください。');
      }
      options = { centerX: this.stick.rawX, centerY: this.stick.rawY };
    }
    const { centerX = 2048, centerY = 2048, rangeX = 1400, rangeY = 1400 } = options;
    integer(centerX, 'centerX', 4095);
    integer(centerY, 'centerY', 4095);
    integer(rangeX, 'rangeX', 4095, 1);
    integer(rangeY, 'rangeY', 4095, 1);
    this._calibration = { centerX, centerY, rangeX, rangeY };
    return { ...this._calibration };
  }

  resetStickCalibration() {
    this._calibration = undefined;
  }

  resetMotion() {
    this._tracker.reset();
    this.motion = null;
  }

  configureMotion({ shakeThreshold = 2 } = {}) {
    if (!Number.isFinite(shakeThreshold) || shakeThreshold <= 1) {
      throw new RangeError('shakeThreshold は 1 より大きい値で指定してください。');
    }
    this._tracker.shakeThreshold = shakeThreshold;
  }

  get mouse() {
    return this.lastState?.mouse ?? neutral.mouse;
  }

  configureMouse({ sensitivity = this._sensitivity, surfaceThreshold = this._surfaceThreshold } = {}) {
    if (!Number.isFinite(sensitivity) || sensitivity <= 0) {
      throw new RangeError('sensitivity は正の数で指定してください。');
    }
    integer(surfaceThreshold, 'surfaceThreshold', 65536, 1);
    this._sensitivity = sensitivity;
    this._surfaceThreshold = surfaceThreshold;
  }

  get battery() {
    return this.lastState?.battery ?? neutral.battery;
  }

  isPressed(button) {
    validateButton(button);
    return this.lastState?.buttons[button] ?? false;
  }

  on(type, listener) {
    if (typeof listener !== 'function') throw new TypeError('listener は関数で指定してください。');
    const handler = event => listener(event.detail);
    this.addEventListener(type, handler);
    return () => this.removeEventListener(type, handler);
  }

  onButton(button, listener) {
    validateButton(button);
    if (typeof listener !== 'function') throw new TypeError('listener は関数で指定してください。');
    return this.on('buttondown', detail => {
      if (detail.button === button) listener(detail);
    });
  }

  async vibrate(durationMs = 300, strength = 1) {
    if (!Number.isFinite(strength) || strength < 0 || strength > 1) {
      throw new RangeError('strength は 0〜1 で指定してください。');
    }
    if (!strength) return this.stopRumble();
    return this.rumble({ durationMs, lowAmp: 0.5 * strength, highAmp: 0.3 * strength });
  }

  static isSupported() {
    return typeof navigator !== 'undefined' && Boolean(navigator.bluetooth);
  }

  static async connect({
    side = 'L',
    useNameFilter = false,
    enableImu = true,
    enableMouse = true,
    enableMagnetometer = false,
    playerLed,
    deadzone = 0.1,
    rumbleTickMs = 15,
  } = {}) {
    validateInput(side === 'auto' ? 'L' : side, deadzone);
    integer(rumbleTickMs, 'rumbleTickMs', 2147483647, 1);
    validateFlags({ enableImu, enableMouse, enableMagnetometer, useNameFilter });
    if (playerLed !== undefined) integer(playerLed, 'playerLed', 15);
    if (!JoyCon2.isSupported()) {
      throw new Error('Web Bluetooth API is not supported in this browser. Use Chrome or Edge.');
    }

    const isBluefy =
      useNameFilter ||
      (typeof navigator !== 'undefined' && /Bluefy/i.test(navigator.userAgent || ''));

    let filters;
    if (isBluefy) {
      if (side === 'L') filters = [{ name: 'Joy-Con 2 (L)' }];
      else if (side === 'R') filters = [{ name: 'Joy-Con 2 (R)' }];
      else filters = [{ namePrefix: 'Joy-Con 2' }];
    } else {
      if (side === 'L') {
        filters = [
          {
            manufacturerData: [
              {
                companyIdentifier: JOYCON2_COMPANY_ID,
                dataPrefix: new Uint8Array([0, 0, 0, 0, 0, 0x67, 0x20]),
                mask: new Uint8Array([0, 0, 0, 0, 0, 0xff, 0xff]),
              },
            ],
          },
        ];
      } else if (side === 'R') {
        filters = [
          {
            manufacturerData: [
              {
                companyIdentifier: JOYCON2_COMPANY_ID,
                dataPrefix: new Uint8Array([0, 0, 0, 0, 0, 0x66, 0x20]),
                mask: new Uint8Array([0, 0, 0, 0, 0, 0xff, 0xff]),
              },
            ],
          },
        ];
      } else {
        filters = [
          {
            manufacturerData: [
              {
                companyIdentifier: JOYCON2_COMPANY_ID,
                dataPrefix: new Uint8Array([0, 0, 0, 0, 0, 0x67, 0x20]),
                mask: new Uint8Array([0, 0, 0, 0, 0, 0xff, 0xff]),
              },
            ],
          },
          {
            manufacturerData: [
              {
                companyIdentifier: JOYCON2_COMPANY_ID,
                dataPrefix: new Uint8Array([0, 0, 0, 0, 0, 0x66, 0x20]),
                mask: new Uint8Array([0, 0, 0, 0, 0, 0xff, 0xff]),
              },
            ],
          },
        ];
      }
    }

    const device = await navigator.bluetooth.requestDevice({
      filters,
      optionalServices: [JOYCON2_UUIDS.PRIMARY_SERVICE],
    });

    const lastDisc = lastDisconnectMap.get(device.id);
    if (lastDisc && Date.now() - lastDisc < RECONNECT_COOLDOWN_MS) {
      console.warn(
        '[JoyCon2] Reconnecting within 30s of disconnect may trigger a controller radio cooldown.'
      );
    }

    const detectedSide =
      side === 'auto' ? (/\(R\)/i.test(device.name || '') ? 'R' : 'L') : side;

    const instance = new JoyCon2({ side: detectedSide, deadzone, rumbleTickMs });
    instance.device = device;
    instance._options = { enableImu, enableMouse, enableMagnetometer, playerLed };
    return instance.reconnect();
  }

  async reconnect() {
    if (!this.device) throw new Error('先に JoyCon2.connect() で機器を選択してください。');
    if (this._closing) await this._closing;
    if (this._opening) return this._opening;
    if (this.connected) return this;
    this._opening = this._attachDevice(this.device, this._options);
    try {
      await this._opening;
      return this;
    } finally {
      this._opening = null;
    }
  }

  async _attachDevice(device, initOptions) {
    const session = { ready: false, writes: Promise.resolve(), pending: 0 };
    this._session = session;
    device.addEventListener('gattserverdisconnected', this._onDisconnectBound);
    try {
      await this._initialize(device, initOptions);
      if (this._session !== session || !device.gatt.connected) {
        throw new Error('初期化中に接続が切れました。');
      }
      session.ready = true;
      this.connected = true;
      this.inputChar.addEventListener('characteristicvaluechanged', this._onInputBound);
      this._keepaliveTimer = setInterval(() => {
        if (this.connected && !session.pending) {
          this.setPlayerLed(this._playerLedMask).catch(error => this._reportError('keepalive', error, session));
        }
      }, 1000);
      return this;
    } catch (error) {
      this._handleDisconnect();
      if (device.gatt?.connected) device.gatt.disconnect();
      throw error;
    }
  }

  async _initialize(device, initOptions) {
    this.server = await device.gatt.connect();
    this.service = await this.server.getPrimaryService(JOYCON2_UUIDS.PRIMARY_SERVICE);

    this.commandChar = await this.service.getCharacteristic(JOYCON2_UUIDS.COMMAND);
    this.inputChar = await this.service.getCharacteristic(JOYCON2_UUIDS.COMMON_INPUT);

    const primaryVibUuid =
      this.side === 'R' ? JOYCON2_UUIDS.VIBRATION_R : JOYCON2_UUIDS.VIBRATION_L;
    const fallbackVibUuid =
      this.side === 'R' ? JOYCON2_UUIDS.VIBRATION_L : JOYCON2_UUIDS.VIBRATION_R;

    try {
      this.vibrationChar = await this.service.getCharacteristic(primaryVibUuid);
    } catch {
      this.vibrationChar = await this.service.getCharacteristic(fallbackVibUuid);
      this.side = this.side === 'R' ? 'L' : 'R';
    }

    const defaultLed = this.side === 'R' ? JOYCON2_PLAYER_LEDS.P2 : JOYCON2_PLAYER_LEDS.P1;
    await this.setPlayerLed(initOptions.playerLed ?? defaultLed);

    if (initOptions.enableImu || initOptions.enableMouse || initOptions.enableMagnetometer) {
      await this.enableFeatures({
        imu: initOptions.enableImu,
        mouse: initOptions.enableMouse,
        magnetometer: initOptions.enableMagnetometer,
      });
    }

    await this.inputChar.startNotifications();
  }

  _reportError(operation, error, session = this._session) {
    if (session === this._session) {
      this.dispatchEvent(new CustomEvent('error', { detail: { operation, error } }));
    }
  }

  // コマンドと振動は同じ GATT 接続を共有する。切断前の処理を次の接続に持ち越さない。
  _write(characteristic, packet) {
    const session = this._session;
    if (!session || session.closing || !characteristic) {
      throw new Error('Joy-Con 2 is not connected.');
    }
    session.pending++;
    const write = session.writes.then(async () => {
      if (session !== this._session) throw new Error('送信前に切断されました。');
      await characteristic.writeValueWithoutResponse(packet);
      return packet;
    }).finally(() => session.pending--);
    // 呼び出し元には失敗を返し、後続の書き込みは続行する。
    session.writes = write.catch(() => {});
    return write;
  }

  async sendCommand(cmd, subcmd, data = []) {
    if (!this._session || !this.commandChar) {
      throw new Error('Joy-Con 2 is not connected.');
    }
    const packet = buildCommandPacket(cmd, subcmd, data);
    return this._write(this.commandChar, packet);
  }

  async setPlayerLed(mask = JOYCON2_PLAYER_LEDS.P1) {
    integer(mask, 'mask', 15);
    this._playerLedMask = mask;
    return this.sendCommand(0x09, 0x07, [this._playerLedMask, 0, 0, 0, 0, 0, 0, 0]);
  }

  async enableFeatures({ imu = true, mouse = true, magnetometer = false } = {}) {
    validateFlags({ imu, mouse, magnetometer });
    let mask = 0;
    if (imu) mask |= JOYCON2_FEATURE_FLAGS.IMU;
    if (mouse) mask |= JOYCON2_FEATURE_FLAGS.MOUSE;
    if (magnetometer) mask |= JOYCON2_FEATURE_FLAGS.MAGNETOMETER;

    const session = this._session;
    await this.sendCommand(0x0c, 0x02, [mask, 0x00, 0x00, 0x00]);
    await new Promise((r) => setTimeout(r, 500));
    if (session !== this._session) throw new Error('センサー設定中に切断されました。');
    await this.sendCommand(0x0c, 0x04, [mask, 0x00, 0x00, 0x00]);
    return mask;
  }

  async playBuiltInVibration(sampleId = 0x03) {
    integer(sampleId, 'sampleId');
    return this.sendCommand(0x0a, 0x02, [sampleId & 0xff, 0x00, 0x00, 0x00]);
  }

  async sendRumblePacket(samples) {
    const list = Array.isArray(samples) ? samples : [samples, samples, samples];
    const packet = buildHdRumble2Packet(list, this._rumbleSeq);
    this._rumbleSeq = (this._rumbleSeq + 1) & 0x0f;

    if (this.connected && this.vibrationChar) {
      return this._write(this.vibrationChar, packet);
    }
    return packet;
  }

  async rumble({
    lowFreq = 160,
    lowAmp = 0.5,
    highFreq = 320,
    highAmp = 0.3,
    durationMs = 300,
  } = {}) {
    integer(durationMs, 'durationMs', 2147483647);
    for (const [name, value] of Object.entries({ lowAmp, highAmp, lowFreq, highFreq })) {
      const max = name.endsWith('Amp') ? 1 : 16000;
      if (!Number.isFinite(value) || value < 0 || value > max) {
        throw new RangeError(`${name} は 0〜${max} の数値で指定してください。`);
      }
    }
    this._clearRumbleTimers();
    const sample = { lowFreq, lowAmp, highFreq, highAmp };
    if (!this.connected || this._closing) throw new Error('Joy-Con 2 is not connected.');
    this._startRumbleLoopOnly(sample);
    if (durationMs > 0) {
      this._rumbleStopTimeout = setTimeout(() => {
        this.stopRumble();
      }, durationMs);
    }
  }

  /**
   * Play a vibration pattern described in JSON string or object/array format.
   * Supports repeat, gapMs, pauseMs, and optional onStep callback.
   *
   * @param {string|object|Array<object>} jsonOrObject
   * @param {object} [options]
   * @param {(info: { loop: number, stepIndex: number, step: object }) => void} [options.onStep]
   */
  async playRumbleJson(jsonOrObject, { onStep } = {}) {
    const pattern = parseRumbleJson(jsonOrObject);
    this._clearRumbleTimers();
    if (!this.connected || this._closing) throw new Error('Joy-Con 2 is not connected.');
    const token = {};
    this._patternAbort = token;
    const play = async (step) => {
      if (step.isPause) {
        this._stopRumbleLoopOnly();
        await this.sendRumblePacket({});
      } else {
        this._startRumbleLoopOnly(step);
      }
      if (token !== this._patternAbort) return;
      await new Promise(resolve => {
        const timer = setTimeout(resolve, step.durationMs);
        token.cancel = () => { clearTimeout(timer); resolve(); };
      });
    };
    try {
      for (let loop = 0; loop < pattern.repeat; loop++) {
        for (const [stepIndex, step] of pattern.steps.entries()) {
          if (token !== this._patternAbort) return;
          onStep?.({ loop, stepIndex, step });
          if (token !== this._patternAbort) return;
          await play(step);
        }
        if (token !== this._patternAbort) return;
        if (loop + 1 < pattern.repeat && pattern.gapMs > 0) {
          await play({ isPause: true, durationMs: pattern.gapMs });
        }
      }
    } finally {
      if (token === this._patternAbort) await this.stopRumble();
    }
  }

  /**
   * Play a multi-step HD Rumble 2 pattern (or named preset from RUMBLE_PRESETS / RUMBLE_JSON_EXAMPLES).
   * @param {string|Array<object>|object} patternOrName
   */
  async playRumblePattern(patternOrName) {
    if (typeof patternOrName === 'string') {
      if (RUMBLE_JSON_EXAMPLES[patternOrName]) {
        return this.playRumbleJson(RUMBLE_JSON_EXAMPLES[patternOrName]);
      }
      if (RUMBLE_PRESETS[patternOrName]) {
        return this.playRumbleJson(RUMBLE_PRESETS[patternOrName]);
      }
      throw new Error(`Unknown rumble preset: ${patternOrName}`);
    }
    return this.playRumbleJson(patternOrName);
  }

  async stopRumble() {
    this._clearRumbleTimers();
    if (!this.connected || !this.vibrationChar) return;
    const silence = { lowFreq: 160, lowAmp: 0, highFreq: 320, highAmp: 0 };
    const session = this._session;
    await this.sendRumblePacket(silence).catch(error => this._reportError('stopRumble', error, session));
  }

  _startRumbleLoopOnly(sample) {
    this._stopRumbleLoopOnly();
    const session = this._session;
    const tick = (first = false) => {
      // 先頭は必ず順番待ちに入れ、遅い接続では繰り返し分だけを間引く。
      if (session !== this._session || session.closing || (!first && session.pending)) return;
      this.sendRumblePacket(sample).catch(error => {
        if (this._rumbleTimer === timer) this._clearRumbleTimers();
        this._reportError('rumble', error, session);
      });
    };
    const timer = setInterval(tick, this.rumbleTickMs);
    this._rumbleTimer = timer;
    tick(true);
  }

  _stopRumbleLoopOnly() {
    if (this._rumbleTimer) {
      clearInterval(this._rumbleTimer);
      this._rumbleTimer = null;
    }
    if (this._rumbleStopTimeout) {
      clearTimeout(this._rumbleStopTimeout);
      this._rumbleStopTimeout = null;
    }
  }

  _clearRumbleTimers() {
    if (this._patternAbort) {
      this._patternAbort.cancel?.();
      this._patternAbort = null;
    }
    this._stopRumbleLoopOnly();
  }

  _handleInput(event) {
    const view = event.target.value;
    this.dispatchEvent(new CustomEvent('rawreport', { detail: view }));

    const state = decodeReport(view, this.side, this.deadzone, this._calibration);
    const previous = this.lastState;
    updateMouse(state.mouse, previous?.mouse, this._sensitivity, this._surfaceThreshold);
    this.lastState = state;
    if (state.rawLength >= 60) {
      this.motion = this._tracker.update(state.imu, performance.now());
      if (this.motion.shake) {
        this.dispatchEvent(new CustomEvent('shake', { detail: this.motion }));
      }
    } else {
      this.resetMotion();
    }
    const { battery, mouse } = state;
    if (mouse.dx || mouse.dy) {
      this.dispatchEvent(new CustomEvent('mousemove', { detail: mouse }));
    }
    if (state.rawLength >= 34 && (previous?.battery.percent !== battery.percent ||
        previous?.battery.charging !== battery.charging)) {
      this.dispatchEvent(new CustomEvent('batterychange', { detail: battery }));
    }

    for (const [name, pressed] of Object.entries(state.buttons)) {
      const prev = Boolean(this._prevButtons[name]);
      if (pressed && !prev) {
        this.dispatchEvent(new CustomEvent('buttondown', { detail: { button: name, state } }));
      } else if (!pressed && prev) {
        this.dispatchEvent(new CustomEvent('buttonup', { detail: { button: name, state } }));
      }
    }
    this._prevButtons = { ...state.buttons };

    this.dispatchEvent(new CustomEvent('input', { detail: state }));
  }

  _handleDisconnect() {
    const session = this._session;
    this._session = null;
    this.connected = false;
    this.device?.removeEventListener('gattserverdisconnected', this._onDisconnectBound);
    this.inputChar?.removeEventListener('characteristicvaluechanged', this._onInputBound);
    this._clearRumbleTimers();
    clearInterval(this._keepaliveTimer);
    this._keepaliveTimer = null;
    this.server = this.service = this.commandChar = this.inputChar = this.vibrationChar = null;
    this.lastState = null;
    this.resetMotion();
    this._prevButtons = {};
    this._rumbleSeq = 0;
    if (!session?.ready) return;
    lastDisconnectMap.set(this.device.id, Date.now());
    this.dispatchEvent(new CustomEvent('disconnect', { detail: { side: this.side } }));
  }

  async disconnect() {
    if (this._opening) await this._opening.catch(() => {});
    if (this._closing) return this._closing;
    if (!this.connected) return;
    this._closing = this._close();
    try {
      await this._closing;
    } finally {
      this._closing = null;
    }
  }

  async _close() {
    clearInterval(this._keepaliveTimer);
    try {
      const session = this._session;
      const stopped = this.stopRumble();
      session.closing = true;
      await stopped;
      await this.inputChar?.stopNotifications();
    } finally {
      try {
        if (this.device.gatt.connected) this.device.gatt.disconnect();
      } finally {
        this._handleDisconnect();
      }
    }
  }
}

export default JoyCon2;
