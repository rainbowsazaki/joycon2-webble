import { integer, validateFlags, validateInput } from './validation.js';
import { JOYCON2_COMPANY_ID, JOYCON2_UUIDS, JOYCON2_PLAYER_LEDS, JOYCON2_FEATURE_FLAGS } from './constants.js';
import { buildCommandPacket } from './command.js';
import { parseInputReport05 } from './input.js';
import { buildHdRumble2Packet } from './rumble.js';
import { parseRumbleJson, RUMBLE_PRESETS, RUMBLE_JSON_EXAMPLES } from './patterns.js';

const RECONNECT_COOLDOWN_MS = 30000;
const lastDisconnectMap = new Map();

/**
 * Main Joy-Con 2 Web Bluetooth controller class.
 * Dispatches CustomEvents: 'input', 'buttondown', 'buttonup', 'disconnect', 'rawreport'
 */
export class JoyCon2 extends EventTarget {
  constructor({ side = 'L', deadzone = 0.1, rumbleTickMs = 15 } = {}) {
    super();
    validateInput(side, deadzone);
    integer(rumbleTickMs, 'rumbleTickMs', 2147483647, 1);
    this.side = side;
    this.deadzone = deadzone;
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
    const session = { ready: false };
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
        if (this.connected) this.setPlayerLed(this._playerLedMask).catch(() => {});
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

  async sendCommand(cmd, subcmd, data = []) {
    if (!this._session || !this.commandChar) {
      throw new Error('Joy-Con 2 is not connected.');
    }
    const packet = buildCommandPacket(cmd, subcmd, data);
    await this.commandChar.writeValueWithoutResponse(packet);
    return packet;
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

    await this.sendCommand(0x0c, 0x02, [mask, 0x00, 0x00, 0x00]);
    await new Promise((r) => setTimeout(r, 500));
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
      await this.vibrationChar.writeValueWithoutResponse(packet);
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
    const tick = () => {
      if (!this.connected) {
        this._clearRumbleTimers();
        return;
      }
      this.sendRumblePacket([sample, sample, sample]).catch(() => {});
    };

    tick();
    this._rumbleTimer = setInterval(tick, this.rumbleTickMs);

    if (durationMs > 0) {
      this._rumbleStopTimeout = setTimeout(() => {
        this.stopRumble().catch(() => {});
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
    const token = { aborted: false };
    this._patternAbort = token;

    for (let loop = 0; loop < pattern.repeat; loop++) {
      if (token.aborted || !this.connected) break;

      for (let i = 0; i < pattern.steps.length; i++) {
        if (token.aborted || !this.connected) break;
        const step = pattern.steps[i];
        if (typeof onStep === 'function') {
          onStep({ loop, stepIndex: i, step });
        }

        if (step.isPause) {
          this._stopRumbleLoopOnly();
          await this.sendRumblePacket([{}, {}, {}]).catch(() => {});
          await new Promise((r) => setTimeout(r, step.durationMs));
        } else {
          this._startRumbleLoopOnly(step);
          await new Promise((r) => setTimeout(r, step.durationMs));
        }
      }

      if (loop < pattern.repeat - 1 && pattern.gapMs > 0 && !token.aborted && this.connected) {
        this._stopRumbleLoopOnly();
        await this.sendRumblePacket([{}, {}, {}]).catch(() => {});
        await new Promise((r) => setTimeout(r, pattern.gapMs));
      }
    }

    if (!token.aborted) {
      await this.stopRumble();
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
    await this.sendRumblePacket([silence, silence, silence]).catch(() => {});
  }

  _startRumbleLoopOnly(sample) {
    this._stopRumbleLoopOnly();
    const tick = () => {
      if (!this.connected) {
        this._stopRumbleLoopOnly();
        return;
      }
      this.sendRumblePacket([sample, sample, sample]).catch(() => {});
    };
    tick();
    this._rumbleTimer = setInterval(tick, this.rumbleTickMs);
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
      this._patternAbort.aborted = true;
      this._patternAbort = null;
    }
    this._stopRumbleLoopOnly();
  }

  _handleInput(event) {
    const view = event.target.value;
    this.dispatchEvent(new CustomEvent('rawreport', { detail: view }));

    const state = parseInputReport05(view, this.side, this.deadzone);
    this.lastState = state;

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
      await this.stopRumble();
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
