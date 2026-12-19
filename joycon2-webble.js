/**
 * joycon2-webble.js
 * Nintendo Switch 2 Joy-Con 2 (L / R) Web Bluetooth API Library (Zero-dependency ESM)
 *
 * Protocol references:
 * - ndeadly/switch2_controller_research (bluetooth_interface.md)
 * - matiaspalmac/everything-imu (DEVICES.md)
 * - seedds/nxnative (docs/reference/services.md)
 * - mascii/joy-con-2-web-bluetooth-api-demo
 *
 * Safety note:
 * This library intentionally omits pairing-persistence commands (0x15) because
 * malformed writes to 0x15 can brick the controller. Connect via the Sync button.
 */

export const JOYCON2_COMPANY_ID = 0x0553; // 1363 (Nintendo)

export const JOYCON2_UUIDS = Object.freeze({
  PRIMARY_SERVICE: 'ab7de9be-89fe-49ad-828f-118f09df7fd0',
  COMMON_INPUT: 'ab7de9be-89fe-49ad-828f-118f09df7fd2',
  LEFT_INPUT: 'cc1bbbb5-7354-4d32-a716-a81cb241a32a',
  RIGHT_INPUT: 'd5a9e01e-2ffc-4cca-b20c-8b67142bf442',
  VIBRATION_L: '289326cb-a471-485d-a8f4-240c14f18241',
  VIBRATION_R: 'fa19b0fb-cd1f-46a7-84a1-bbb09e00c149',
  COMMAND: '649d4ac9-8eb7-4e6c-af44-1ea54fe5f005',
  VIBRATION_COMMAND_L: 'ce49a830-dced-48ae-931e-c8cf88aadbea',
  VIBRATION_COMMAND_R: '65a724b3-f1e7-4a61-8078-a342376b27ff',
  COMMAND_RESPONSE: 'c765a961-d9d8-4d36-a20a-5315b111836a',
});

export const JOYCON2_FEATURE_FLAGS = Object.freeze({
  IMU: 0x04,
  MOUSE: 0x10,
  BATTERY_CURRENT: 0x20,
  MAGNETOMETER: 0x80,
});

export const JOYCON2_PLAYER_LEDS = Object.freeze({
  P1: 0x01,
  P2: 0x03,
  P3: 0x05,
  P4: 0x06,
  OFF: 0x00,
});

const RECONNECT_COOLDOWN_MS = 30000;
const lastDisconnectMap = new Map();

/**
 * Convert frequency in Hz (~9.9 Hz to 16 kHz) to Joy-Con 2 10-bit logarithmic frequency code.
 * Model: Hz ≈ 10 * 2^((code - 1) / 96), with 333 ≈ 110 Hz.
 * Uses console-style nearest-code rounding.
 * @param {number} hz
 * @returns {number} 10-bit integer (0..1023)
 */
export function hzToRumbleCode(hz) {
  if (!Number.isFinite(hz) || hz <= 0) return 0;
  const clampedHz = Math.max(9.9, Math.min(16000, hz));
  const raw = 1 + 96 * Math.log2(clampedHz / 10);
  const floorCode = Math.max(0, Math.min(1023, Math.floor(raw)));
  const nextCode = Math.min(1023, floorCode + 1);
  const floorHz = 10 * Math.pow(2, (floorCode - 1) / 96);
  const nextHz = 10 * Math.pow(2, (nextCode - 1) / 96);
  return Math.abs(clampedHz - nextHz) < Math.abs(clampedHz - floorHz) ? nextCode : floorCode;
}

/**
 * Convert 10-bit frequency code back to approximate Hz.
 * @param {number} code
 * @returns {number}
 */
export function rumbleCodeToHz(code) {
  if (code <= 0) return 0;
  return 10 * Math.pow(2, (code - 1) / 96);
}

/**
 * Convert normalized amplitude (0..1) to 10-bit linear amplitude (0..1023).
 * @param {number} amp
 * @returns {number}
 */
export function ampToRumbleCode(amp) {
  if (!Number.isFinite(amp) || amp <= 0) return 0;
  const clamped = Math.max(0, Math.min(1, amp));
  return Math.min(1023, Math.round(clamped * 1023));
}

/**
 * Encode one 5-byte (40-bit) HD Rumble 2 sample.
 * Layout: Low-band 10-bit freq + Low-band 10-bit amp + High-band 10-bit freq + High-band 10-bit amp.
 * Combined low + high amplitude is capped at 0.98 per hardware specification.
 *
 * @param {object} sample
 * @param {number} [sample.lowFreq=160] Low-band frequency in Hz
 * @param {number} [sample.lowAmp=0] Low-band amplitude (0..1)
 * @param {number} [sample.highFreq=320] High-band frequency in Hz
 * @param {number} [sample.highAmp=0] High-band amplitude (0..1)
 * @returns {Uint8Array} 5-byte encoded sample
 */
export function encodeHdRumble2Sample({
  lowFreq = 160,
  lowAmp = 0,
  highFreq = 320,
  highAmp = 0,
} = {}) {
  let lAmp = Math.max(0, Math.min(1, Number(lowAmp) || 0));
  let hAmp = Math.max(0, Math.min(1, Number(highAmp) || 0));

  // Hardware limit: combined amplitude across both bands <= 0.98
  const sum = lAmp + hAmp;
  if (sum > 0.98) {
    const scale = 0.98 / sum;
    lAmp *= scale;
    hAmp *= scale;
  }

  const lf = lAmp > 0 ? hzToRumbleCode(lowFreq) & 0x3ff : 0;
  const la = ampToRumbleCode(lAmp) & 0x3ff;
  const hf = hAmp > 0 ? hzToRumbleCode(highFreq) & 0x3ff : 0;
  const ha = ampToRumbleCode(hAmp) & 0x3ff;

  // Pack 4 x 10-bit values (40 bits) into 5 bytes (LSB-first)
  const out = new Uint8Array(5);
  out[0] = lf & 0xff;
  out[1] = ((lf >> 8) & 0x03) | ((la & 0x3f) << 2);
  out[2] = ((la >> 6) & 0x0f) | ((hf & 0x0f) << 4);
  out[3] = ((hf >> 4) & 0x3f) | ((ha & 0x03) << 6);
  out[4] = (ha >> 2) & 0xff;
  return out;
}

/**
 * Build a 17-byte BLE HD Rumble 2 output report for a single Joy-Con 2 actuator.
 * Byte 0: 0x00 (Bluetooth report ID)
 * Byte 1: 0x40 | (sampleCount << 4) | (sequence & 0x0F)
 * Bytes 2..16: up to 3 x 5-byte samples (5 ms each)
 *
 * @param {Array<object>} samples Up to 3 sample objects
 * @param {number} [sequence=0] 4-bit rolling sequence counter (0..15)
 * @returns {Uint8Array} 17-byte packet
 */
export function buildHdRumble2Packet(samples = [], sequence = 0) {
  const list = Array.isArray(samples) ? samples.slice(0, 3) : [samples];
  const count = Math.max(1, Math.min(3, list.length));
  const packet = new Uint8Array(17);
  packet[0] = 0x00;
  packet[1] = 0x40 | (count << 4) | (sequence & 0x0f);

  for (let i = 0; i < count; i++) {
    const encoded = encodeHdRumble2Sample(list[i] || {});
    packet.set(encoded, 2 + i * 5);
  }
  return packet;
}

/**
 * Build a Joy-Con 2 BLE command packet.
 * Header: [CMD, 0x91, 0x01, SUBCMD, 0x00, LEN, 0x00, 0x00, ...DATA]
 * @param {number} cmd
 * @param {number} subcmd
 * @param {Uint8Array|number[]} [data=[]]
 * @returns {Uint8Array}
 */
export function buildCommandPacket(cmd, subcmd, data = []) {
  if (cmd === 0x15) {
    throw new Error('Command 0x15 (pairing persistence) is blocked for controller safety.');
  }
  const payload = data instanceof Uint8Array ? data : new Uint8Array(data);
  const packet = new Uint8Array(8 + payload.length);
  packet[0] = cmd & 0xff;
  packet[1] = 0x91;
  packet[2] = 0x01;
  packet[3] = subcmd & 0xff;
  packet[4] = 0x00;
  packet[5] = payload.length & 0xff;
  packet[6] = 0x00;
  packet[7] = 0x00;
  packet.set(payload, 8);
  return packet;
}

/**
 * Parse and validate a JSON string or JS object describing an HD Rumble 2 pattern.
 *
 * Supported formats:
 * 1) Object:
 *    {
 *      "name": "UIクリック",
 *      "repeat": 1,
 *      "gapMs": 0,
 *      "steps": [
 *        { "lowFreq": 160, "lowAmp": 0.15, "highFreq": 380, "highAmp": 0.45, "durationMs": 30 },
 *        { "pauseMs": 80 }
 *      ]
 *    }
 * 2) Array of steps directly: [ { ... }, { "pauseMs": 80 }, ... ]
 *
 * @param {string|object|Array<object>} input
 * @returns {{ name: string, repeat: number, gapMs: number, steps: Array<object>, totalDurationMs: number }}
 */
export function parseRumbleJson(input) {
  let raw = input;
  if (typeof input === 'string') {
    try {
      raw = JSON.parse(input);
    } catch (err) {
      throw new Error(`JSON構文エラー: ${err.message}`);
    }
  }

  let name = 'Custom Pattern';
  let repeat = 1;
  let gapMs = 0;
  let rawSteps;

  if (Array.isArray(raw)) {
    rawSteps = raw;
  } else if (raw && typeof raw === 'object') {
    if (typeof raw.name === 'string' && raw.name.trim()) name = raw.name.trim();
    if (raw.repeat !== undefined) {
      if (!Number.isInteger(raw.repeat) || raw.repeat < 1 || raw.repeat > 50) {
        throw new Error('repeat は 1〜50 の整数で指定してください。');
      }
      repeat = raw.repeat;
    }
    if (raw.gapMs !== undefined) {
      if (typeof raw.gapMs !== 'number' || !Number.isFinite(raw.gapMs) || raw.gapMs < 0 || raw.gapMs > 10000) {
        throw new Error('gapMs は 0〜10000 の数値で指定してください。');
      }
      gapMs = raw.gapMs;
    }
    rawSteps = raw.steps;
  }

  if (!Array.isArray(rawSteps) || rawSteps.length === 0) {
    throw new Error('steps は 1 件以上の配列である必要があります。');
  }

  const steps = rawSteps.map((step, idx) => {
    if (!step || typeof step !== 'object') {
      throw new Error(`steps[${idx}] はオブジェクトである必要があります。`);
    }
    if (step.pauseMs !== undefined) {
      const dur = Number(step.pauseMs);
      if (!Number.isFinite(dur) || dur < 10 || dur > 10000) {
        throw new Error(`steps[${idx}].pauseMs は 10〜10000 (ms) で指定してください。`);
      }
      return { lowFreq: 160, lowAmp: 0, highFreq: 320, highAmp: 0, durationMs: Math.round(dur), isPause: true };
    }

    const lowFreq = step.lowFreq !== undefined ? Number(step.lowFreq) : 160;
    const lowAmp = step.lowAmp !== undefined ? Number(step.lowAmp) : 0;
    const highFreq = step.highFreq !== undefined ? Number(step.highFreq) : 320;
    const highAmp = step.highAmp !== undefined ? Number(step.highAmp) : 0;
    const durationMs = step.durationMs !== undefined ? Number(step.durationMs) : 50;

    if (!Number.isFinite(lowFreq) || lowFreq < 0 || lowFreq > 16000) {
      throw new Error(`steps[${idx}].lowFreq は 0〜16000 Hz の範囲で指定してください。`);
    }
    if (!Number.isFinite(highFreq) || highFreq < 0 || highFreq > 16000) {
      throw new Error(`steps[${idx}].highFreq は 0〜16000 Hz の範囲で指定してください。`);
    }
    if (!Number.isFinite(lowAmp) || lowAmp < 0 || lowAmp > 1) {
      throw new Error(`steps[${idx}].lowAmp は 0〜1 の範囲で指定してください。`);
    }
    if (!Number.isFinite(highAmp) || highAmp < 0 || highAmp > 1) {
      throw new Error(`steps[${idx}].highAmp は 0〜1 の範囲で指定してください。`);
    }
    if (!Number.isFinite(durationMs) || durationMs < 15 || durationMs > 10000) {
      throw new Error(`steps[${idx}].durationMs は 15〜10000 (ms) で指定してください。`);
    }

    const isPause = lowAmp <= 0 && highAmp <= 0;
    return {
      lowFreq,
      lowAmp,
      highFreq,
      highAmp,
      durationMs: Math.round(durationMs),
      isPause,
    };
  });

  const singleDuration = steps.reduce((acc, s) => acc + s.durationMs, 0);
  const totalDurationMs = singleDuration * repeat + (repeat > 1 ? gapMs * (repeat - 1) : 0);

  return { name, repeat, gapMs, steps, totalDurationMs };
}

/**
 * Ready-to-use JSON vibration pattern examples for common tactile scenarios.
 */
export const RUMBLE_JSON_EXAMPLES = Object.freeze({
  uiClick: {
    name: 'UI クリック感（軽快）',
    repeat: 1,
    gapMs: 0,
    steps: [
      { lowFreq: 160, lowAmp: 0.15, highFreq: 380, highAmp: 0.45, durationMs: 25 },
    ],
  },
  hardTap: {
    name: '硬い衝突（コツッ）',
    repeat: 1,
    gapMs: 0,
    steps: [
      { lowFreq: 140, lowAmp: 0.35, highFreq: 450, highAmp: 0.55, durationMs: 35 },
    ],
  },
  heavyImpact: {
    name: '重い着地・爆発（3段階減衰）',
    repeat: 1,
    gapMs: 0,
    steps: [
      { lowFreq: 55, lowAmp: 0.80, highFreq: 160, highAmp: 0.18, durationMs: 80 },
      { lowFreq: 75, lowAmp: 0.45, highFreq: 210, highAmp: 0.15, durationMs: 100 },
      { lowFreq: 100, lowAmp: 0.15, highFreq: 250, highAmp: 0.05, durationMs: 90 },
    ],
  },
  heartbeat: {
    name: '鼓動・ドキドキ（2回リピート）',
    repeat: 2,
    gapMs: 360,
    steps: [
      { lowFreq: 55, lowAmp: 0.68, highFreq: 120, highAmp: 0.12, durationMs: 85 },
      { pauseMs: 110 },
      { lowFreq: 70, lowAmp: 0.48, highFreq: 150, highAmp: 0.08, durationMs: 70 },
    ],
  },
  errorBuzz: {
    name: 'エラー・拒否（ブブッ）',
    repeat: 1,
    gapMs: 0,
    steps: [
      { lowFreq: 110, lowAmp: 0.45, highFreq: 220, highAmp: 0.25, durationMs: 60 },
      { pauseMs: 60 },
      { lowFreq: 110, lowAmp: 0.45, highFreq: 220, highAmp: 0.25, durationMs: 65 },
    ],
  },
  dialScroll: {
    name: 'ダイヤル・目盛りスクロール（5目盛り）',
    repeat: 5,
    gapMs: 55,
    steps: [
      { lowFreq: 160, lowAmp: 0.12, highFreq: 340, highAmp: 0.32, durationMs: 20 },
    ],
  },
  coinChime: {
    name: 'アイテム取得（音階上昇）',
    repeat: 1,
    gapMs: 0,
    steps: [
      { lowFreq: 220, lowAmp: 0.18, highFreq: 440, highAmp: 0.35, durationMs: 55 },
      { lowFreq: 294, lowAmp: 0.18, highFreq: 587, highAmp: 0.38, durationMs: 55 },
      { lowFreq: 440, lowAmp: 0.15, highFreq: 880, highAmp: 0.42, durationMs: 95 },
    ],
  },
});

/**
 * Decode packed 12-bit stick X/Y from 3 bytes into normalized [-1, 1].
 * @param {DataView} view
 * @param {number} offset
 * @param {number} [deadzone=0.1]
 */
function decodeStick(view, offset, deadzone = 0.1) {
  if (view.byteLength < offset + 3) {
    return { rawX: 2048, rawY: 2048, x: 0, y: 0 };
  }
  const b0 = view.getUint8(offset);
  const b1 = view.getUint8(offset + 1);
  const b2 = view.getUint8(offset + 2);
  const rawX = b0 | ((b1 & 0x0f) << 8);
  const rawY = (b1 >> 4) | (b2 << 4);

  let nx = (rawX - 2048) / 1400;
  let ny = (rawY - 2048) / 1400;
  nx = Math.max(-1, Math.min(1, nx));
  ny = Math.max(-1, Math.min(1, ny));

  const mag = Math.hypot(nx, ny);
  if (mag < deadzone) {
    return { rawX, rawY, x: 0, y: 0 };
  }
  const scaled = (mag - deadzone) / (1 - deadzone);
  const clamped = Math.min(1, scaled);
  return {
    rawX,
    rawY,
    x: Number(((nx / mag) * clamped).toFixed(3)),
    y: Number(((ny / mag) * clamped).toFixed(3)),
  };
}

/**
 * Parse Joy-Con 2 common input report (0x05, 62 bytes plaintext).
 * @param {DataView} view
 * @param {'L'|'R'} side
 * @param {number} [deadzone=0.1]
 */
export function parseInputReport05(view, side = 'L', deadzone = 0.1) {
  const len = view.byteLength;
  const counter = len >= 4 ? view.getUint32(0, true) : 0;

  const b0 = len > 4 ? view.getUint8(4) : 0;
  const b1 = len > 5 ? view.getUint8(5) : 0;
  const b2 = len > 6 ? view.getUint8(6) : 0;
  const b3 = len > 7 ? view.getUint8(7) : 0;

  const buttons = {
    y: Boolean(b0 & 0x01),
    x: Boolean(b0 & 0x02),
    b: Boolean(b0 & 0x04),
    a: Boolean(b0 & 0x08),
    rSr: Boolean(b0 & 0x10),
    rSl: Boolean(b0 & 0x20),
    r: Boolean(b0 & 0x40),
    zr: Boolean(b0 & 0x80),
    minus: Boolean(b1 & 0x01),
    plus: Boolean(b1 & 0x02),
    rStick: Boolean(b1 & 0x04),
    lStick: Boolean(b1 & 0x08),
    home: Boolean(b1 & 0x10),
    capture: Boolean(b1 & 0x20),
    c: Boolean(b1 & 0x40),
    down: Boolean(b2 & 0x01),
    up: Boolean(b2 & 0x02),
    right: Boolean(b2 & 0x04),
    left: Boolean(b2 & 0x08),
    lSr: Boolean(b2 & 0x10),
    lSl: Boolean(b2 & 0x20),
    l: Boolean(b2 & 0x40),
    zl: Boolean(b2 & 0x80),
    gr: Boolean(b3 & 0x01),
    gl: Boolean(b3 & 0x02),
  };

  const leftStick = decodeStick(view, 0x0a, deadzone);
  const rightStick = decodeStick(view, 0x0d, deadzone);

  const mouse =
    len >= 0x18
      ? {
          x: view.getUint16(0x10, true),
          y: view.getUint16(0x12, true),
          quality: view.getUint16(0x14, true),
          surfaceRaw: view.getUint16(0x16, true),
          onSurface: view.getUint16(0x16, true) < 1000 && view.getUint16(0x16, true) > 0,
        }
      : { x: 0, y: 0, quality: 0, surfaceRaw: 0, onSurface: false };

  const magnetometer =
    len >= 0x1f
      ? {
          x: view.getInt16(0x19, true),
          y: view.getInt16(0x1b, true),
          z: view.getInt16(0x1d, true),
        }
      : { x: 0, y: 0, z: 0 };

  const voltageMv = len >= 0x21 ? view.getUint16(0x1f, true) : 0;
  const chargingState = len >= 0x22 ? view.getUint8(0x21) : 0;
  const batteryPercent =
    voltageMv > 0
      ? Math.max(0, Math.min(100, Math.round(((voltageMv - 3300) / (4150 - 3300)) * 100)))
      : null;

  let imu = {
    timestamp: 0,
    temperatureC: null,
    accel: { x: 0, y: 0, z: 0 },
    gyro: { x: 0, y: 0, z: 0 },
  };
  if (len >= 0x3c) {
    const motionTs = view.getUint32(0x2a, true);
    const tempRaw = view.getInt16(0x2e, true);
    const ax = view.getInt16(0x30, true) / 4096;
    const ay = view.getInt16(0x32, true) / 4096;
    const az = view.getInt16(0x34, true) / 4096;
    const gx = view.getInt16(0x36, true) * 0.0607;
    const gy = view.getInt16(0x38, true) * 0.0607;
    const gz = view.getInt16(0x3a, true) * 0.0607;
    imu = {
      timestamp: motionTs,
      temperatureC: Number((25 + tempRaw / 127).toFixed(1)),
      accel: {
        x: Number(ax.toFixed(3)),
        y: Number(ay.toFixed(3)),
        z: Number(az.toFixed(3)),
      },
      gyro: {
        x: Number(gx.toFixed(2)),
        y: Number(gy.toFixed(2)),
        z: Number(gz.toFixed(2)),
      },
    };
  }

  return {
    side,
    counter,
    buttons,
    stick: side === 'R' ? rightStick : leftStick,
    leftStick,
    rightStick,
    mouse,
    magnetometer,
    battery: {
      voltageMv,
      charging: Boolean(chargingState & 0x01),
      chargingState,
      percent: batteryPercent,
    },
    imu,
    rawLength: len,
  };
}

/**
 * Legacy preset shorthand map (step arrays).
 */
export const RUMBLE_PRESETS = Object.freeze({
  click: RUMBLE_JSON_EXAMPLES.uiClick.steps,
  doubleTap: [
    { lowFreq: 150, lowAmp: 0.3, highFreq: 340, highAmp: 0.65, durationMs: 35 },
    { lowFreq: 160, lowAmp: 0, highFreq: 320, highAmp: 0, durationMs: 65 },
    { lowFreq: 170, lowAmp: 0.35, highFreq: 420, highAmp: 0.75, durationMs: 40 },
  ],
  heartbeat: RUMBLE_JSON_EXAMPLES.heartbeat.steps,
  ringtone: [
    { lowFreq: 160, lowAmp: 0.4, highFreq: 320, highAmp: 0.5, durationMs: 180 },
    { lowFreq: 160, lowAmp: 0, highFreq: 320, highAmp: 0, durationMs: 100 },
    { lowFreq: 160, lowAmp: 0.4, highFreq: 320, highAmp: 0.5, durationMs: 180 },
  ],
  impact: RUMBLE_JSON_EXAMPLES.heavyImpact.steps,
  sweepUp: RUMBLE_JSON_EXAMPLES.coinChime.steps,
});

/**
 * Main Joy-Con 2 Web Bluetooth controller class.
 * Dispatches CustomEvents: 'input', 'buttondown', 'buttonup', 'disconnect', 'rawreport'
 */
export class JoyCon2 extends EventTarget {
  constructor({ side = 'L', deadzone = 0.1, rumbleTickMs = 15 } = {}) {
    super();
    this.side = side;
    this.deadzone = deadzone;
    this.rumbleTickMs = rumbleTickMs;

    this.device = null;
    this.server = null;
    this.service = null;
    this.inputChar = null;
    this.commandChar = null;
    this.vibrationChar = null;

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
  } = {}) {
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

    const instance = new JoyCon2({ side: detectedSide });
    await instance._attachDevice(device, {
      enableImu,
      enableMouse,
      enableMagnetometer,
      playerLed: playerLed ?? (detectedSide === 'R' ? JOYCON2_PLAYER_LEDS.P2 : JOYCON2_PLAYER_LEDS.P1),
    });
    return instance;
  }

  async _attachDevice(device, initOptions) {
    this.device = device;
    this.device.addEventListener('gattserverdisconnected', this._onDisconnectBound);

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

    this.connected = true;
    await this.setPlayerLed(initOptions.playerLed);

    if (initOptions.enableImu || initOptions.enableMouse || initOptions.enableMagnetometer) {
      await this.enableFeatures({
        imu: initOptions.enableImu,
        mouse: initOptions.enableMouse,
        magnetometer: initOptions.enableMagnetometer,
      });
    }

    await this.inputChar.startNotifications();
    this.inputChar.addEventListener('characteristicvaluechanged', this._onInputBound);

    this._keepaliveTimer = setInterval(() => {
      if (this.connected) {
        this.setPlayerLed(this._playerLedMask).catch(() => {});
      }
    }, 1000);
  }

  async sendCommand(cmd, subcmd, data = []) {
    if (!this.connected || !this.commandChar) {
      throw new Error('Joy-Con 2 is not connected.');
    }
    const packet = buildCommandPacket(cmd, subcmd, data);
    await this.commandChar.writeValueWithoutResponse(packet);
    return packet;
  }

  async setPlayerLed(mask = JOYCON2_PLAYER_LEDS.P1) {
    this._playerLedMask = mask & 0x0f;
    return this.sendCommand(0x09, 0x07, [this._playerLedMask, 0, 0, 0, 0, 0, 0, 0]);
  }

  async enableFeatures({ imu = true, mouse = true, magnetometer = false } = {}) {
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
    this.connected = false;
    this._clearRumbleTimers();
    if (this._keepaliveTimer) {
      clearInterval(this._keepaliveTimer);
      this._keepaliveTimer = null;
    }
    if (this.device) {
      lastDisconnectMap.set(this.device.id, Date.now());
    }
    this.dispatchEvent(new CustomEvent('disconnect', { detail: { side: this.side } }));
  }

  async disconnect() {
    await this.stopRumble().catch(() => {});
    if (this.inputChar) {
      this.inputChar.removeEventListener('characteristicvaluechanged', this._onInputBound);
      await this.inputChar.stopNotifications().catch(() => {});
    }
    if (this.device && this.device.gatt && this.device.gatt.connected) {
      this.device.gatt.disconnect();
    }
    this._handleDisconnect();
  }
}

export default JoyCon2;
