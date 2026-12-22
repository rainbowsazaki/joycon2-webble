/*!
MIT License

Copyright (c) 2026 rainbowsazaki

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/

// src/motion.js
var degrees = 180 / Math.PI;
var maxGapMs = 100;
var MotionTracker = class {
  constructor() {
    this.shakeThreshold = 2;
    this.reset();
  }
  reset() {
    this.rotation = { x: 0, y: 0, z: 0 };
    this.previous = null;
    this.lastShake = -Infinity;
    this.armed = true;
  }
  update(imu, now) {
    const { accel, gyro, timestamp } = imu;
    const strength = Math.hypot(accel.x, accel.y, accel.z);
    const tilt = strength > 0 ? {
      roll: Math.atan2(accel.y, accel.z) * degrees,
      pitch: Math.atan2(-accel.x, Math.hypot(accel.y, accel.z)) * degrees
    } : null;
    const prev = this.previous;
    if (prev && now - prev.now <= maxGapMs) {
      const deviceMs = (timestamp - prev.timestamp >>> 0) / 1e3;
      const dt = deviceMs > 0 && deviceMs <= maxGapMs ? deviceMs : now - prev.now;
      const rotation = {};
      for (const axis of ["x", "y", "z"]) {
        rotation[axis] = this.rotation[axis] + (prev.gyro[axis] + gyro[axis]) * dt / 2e3;
      }
      this.rotation = rotation;
    }
    this.previous = { now, timestamp, gyro };
    if (strength < 1 + (this.shakeThreshold - 1) / 2) this.armed = true;
    const shake = this.armed && strength >= this.shakeThreshold && now - this.lastShake >= 300;
    if (shake) {
      this.lastShake = now;
      this.armed = false;
    }
    return { tilt, rotation: { ...this.rotation }, strength, shake };
  }
};

// src/validation.js
function integer(value, name, max = 255, min = 0) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(`${name} は ${min}〜${max} の整数で指定してください。`);
  }
}
function validateInput(side, deadzone) {
  if (side !== "L" && side !== "R") throw new RangeError("side は L または R を指定してください。");
  if (!Number.isFinite(deadzone) || deadzone < 0 || deadzone >= 1) {
    throw new RangeError("deadzone は 0 以上 1 未満で指定してください。");
  }
}
function validateFlags(flags) {
  for (const [name, value] of Object.entries(flags)) {
    if (typeof value !== "boolean") throw new TypeError(`${name} は真偽値で指定してください。`);
  }
}

// src/constants.js
var JOYCON2_COMPANY_ID = 1363;
var JOYCON2_UUIDS = Object.freeze({
  PRIMARY_SERVICE: "ab7de9be-89fe-49ad-828f-118f09df7fd0",
  COMMON_INPUT: "ab7de9be-89fe-49ad-828f-118f09df7fd2",
  LEFT_INPUT: "cc1bbbb5-7354-4d32-a716-a81cb241a32a",
  RIGHT_INPUT: "d5a9e01e-2ffc-4cca-b20c-8b67142bf442",
  VIBRATION_L: "289326cb-a471-485d-a8f4-240c14f18241",
  VIBRATION_R: "fa19b0fb-cd1f-46a7-84a1-bbb09e00c149",
  COMMAND: "649d4ac9-8eb7-4e6c-af44-1ea54fe5f005",
  VIBRATION_COMMAND_L: "ce49a830-dced-48ae-931e-c8cf88aadbea",
  VIBRATION_COMMAND_R: "65a724b3-f1e7-4a61-8078-a342376b27ff",
  COMMAND_RESPONSE: "c765a961-d9d8-4d36-a20a-5315b111836a"
});
var JOYCON2_FEATURE_FLAGS = Object.freeze({
  IMU: 4,
  MOUSE: 16,
  BATTERY_CURRENT: 32,
  MAGNETOMETER: 128
});
var JOYCON2_PLAYER_LEDS = Object.freeze({
  P1: 1,
  P2: 3,
  P3: 5,
  P4: 6,
  OFF: 0
});

// src/command.js
function buildCommandPacket(cmd, subcmd, data = []) {
  integer(cmd, "cmd");
  integer(subcmd, "subcmd");
  if (cmd === 21) {
    throw new Error("Command 0x15 (pairing persistence) is blocked for controller safety.");
  }
  if (!Array.isArray(data) && !(data instanceof Uint8Array)) {
    throw new TypeError("data は配列または Uint8Array で指定してください。");
  }
  integer(data.length, "data.length");
  if (Array.isArray(data)) for (const byte of data) integer(byte, "data");
  const payload = data instanceof Uint8Array ? data : new Uint8Array(data);
  const packet = new Uint8Array(8 + payload.length);
  packet[0] = cmd & 255;
  packet[1] = 145;
  packet[2] = 1;
  packet[3] = subcmd & 255;
  packet[4] = 0;
  packet[5] = payload.length & 255;
  packet[6] = 0;
  packet[7] = 0;
  packet.set(payload, 8);
  return packet;
}

// src/input.js
var directions = ["right", "upRight", "up", "upLeft", "left", "downLeft", "down", "downRight"];
function stick(rawX, rawY, x = 0, y = 0) {
  const magnitude = Math.min(1, Math.hypot(x, y));
  const angle = magnitude ? (Math.atan2(y, x) * 180 / Math.PI + 360) % 360 : null;
  const direction = angle === null ? "center" : directions[Math.round(angle / 45) % 8];
  return { rawX, rawY, x, y, magnitude, angle, direction };
}
function decodeStick(view, offset, deadzone, calibration) {
  if (view.byteLength < offset + 3) {
    return stick(2048, 2048);
  }
  const b0 = view.getUint8(offset);
  const b1 = view.getUint8(offset + 1);
  const b2 = view.getUint8(offset + 2);
  const rawX = b0 | (b1 & 15) << 8;
  const rawY = b1 >> 4 | b2 << 4;
  const { centerX = 2048, centerY = 2048, rangeX = 1400, rangeY = 1400 } = calibration ?? {};
  let nx = (rawX - centerX) / rangeX;
  let ny = (rawY - centerY) / rangeY;
  nx = Math.max(-1, Math.min(1, nx));
  ny = Math.max(-1, Math.min(1, ny));
  const mag = Math.hypot(nx, ny);
  if (mag <= deadzone) {
    return stick(rawX, rawY);
  }
  const scaled = (mag - deadzone) / (1 - deadzone);
  const clamped = Math.min(1, scaled);
  return stick(
    rawX,
    rawY,
    Number((nx / mag * clamped).toFixed(3)),
    Number((ny / mag * clamped).toFixed(3))
  );
}
function parseInputReport05(view, side = "L", deadzone = 0.1) {
  return decodeReport(view, side, deadzone);
}
function decodeReport(view, side, deadzone, calibration) {
  validateInput(side, deadzone);
  const len = view.byteLength;
  const counter = len >= 4 ? view.getUint32(0, true) : 0;
  const b0 = len > 4 ? view.getUint8(4) : 0;
  const b1 = len > 5 ? view.getUint8(5) : 0;
  const b2 = len > 6 ? view.getUint8(6) : 0;
  const b3 = len > 7 ? view.getUint8(7) : 0;
  const buttons = {
    y: Boolean(b0 & 1),
    x: Boolean(b0 & 2),
    b: Boolean(b0 & 4),
    a: Boolean(b0 & 8),
    rSr: Boolean(b0 & 16),
    rSl: Boolean(b0 & 32),
    r: Boolean(b0 & 64),
    zr: Boolean(b0 & 128),
    minus: Boolean(b1 & 1),
    plus: Boolean(b1 & 2),
    rStick: Boolean(b1 & 4),
    lStick: Boolean(b1 & 8),
    home: Boolean(b1 & 16),
    capture: Boolean(b1 & 32),
    c: Boolean(b1 & 64),
    down: Boolean(b2 & 1),
    up: Boolean(b2 & 2),
    right: Boolean(b2 & 4),
    left: Boolean(b2 & 8),
    lSr: Boolean(b2 & 16),
    lSl: Boolean(b2 & 32),
    l: Boolean(b2 & 64),
    zl: Boolean(b2 & 128),
    gr: Boolean(b3 & 1),
    gl: Boolean(b3 & 2)
  };
  const leftStick = decodeStick(view, 10, deadzone, side === "L" ? calibration : null);
  const rightStick = decodeStick(view, 13, deadzone, side === "R" ? calibration : null);
  const mouse = len >= 24 ? {
    x: view.getUint16(16, true),
    y: view.getUint16(18, true),
    quality: view.getUint16(20, true),
    surfaceRaw: view.getUint16(22, true),
    onSurface: view.getUint16(22, true) < 1e3 && view.getUint16(22, true) > 0
  } : { x: 0, y: 0, quality: 0, surfaceRaw: 0, onSurface: false };
  mouse.dx = 0;
  mouse.dy = 0;
  const magnetometer = len >= 31 ? {
    x: view.getInt16(25, true),
    y: view.getInt16(27, true),
    z: view.getInt16(29, true)
  } : { x: 0, y: 0, z: 0 };
  const voltageMv = len >= 33 ? view.getUint16(31, true) : 0;
  const chargingState = len >= 34 ? view.getUint8(33) : 0;
  const batteryPercent = voltageMv > 0 ? Math.max(0, Math.min(100, Math.round((voltageMv - 3300) / (4150 - 3300) * 100))) : null;
  let imu = {
    timestamp: 0,
    temperatureC: null,
    accel: { x: 0, y: 0, z: 0 },
    gyro: { x: 0, y: 0, z: 0 }
  };
  if (len >= 60) {
    const motionTs = view.getUint32(42, true);
    const tempRaw = view.getInt16(46, true);
    const ax = view.getInt16(48, true) / 4096;
    const ay = view.getInt16(50, true) / 4096;
    const az = view.getInt16(52, true) / 4096;
    const gx = view.getInt16(54, true) * 0.0607;
    const gy = view.getInt16(56, true) * 0.0607;
    const gz = view.getInt16(58, true) * 0.0607;
    imu = {
      timestamp: motionTs,
      temperatureC: Number((25 + tempRaw / 127).toFixed(1)),
      accel: {
        x: Number(ax.toFixed(3)),
        y: Number(ay.toFixed(3)),
        z: Number(az.toFixed(3))
      },
      gyro: {
        x: Number(gx.toFixed(2)),
        y: Number(gy.toFixed(2)),
        z: Number(gz.toFixed(2))
      }
    };
  }
  return {
    side,
    counter,
    buttons,
    stick: side === "R" ? rightStick : leftStick,
    leftStick,
    rightStick,
    mouse,
    magnetometer,
    battery: {
      voltageMv,
      charging: Boolean(chargingState & 1),
      chargingState,
      percent: batteryPercent
    },
    imu,
    rawLength: len
  };
}
function delta(current, previous) {
  return current - previous << 16 >> 16;
}
function updateMouse(mouse, previous, sensitivity, threshold) {
  mouse.onSurface = mouse.surfaceRaw > 0 && mouse.surfaceRaw < threshold;
  if (previous?.onSurface && mouse.onSurface) {
    mouse.dx = delta(mouse.x, previous.x) * sensitivity;
    mouse.dy = delta(mouse.y, previous.y) * sensitivity;
  }
}

// src/rumble.js
function hzToRumbleCode(hz) {
  if (!Number.isFinite(hz) || hz <= 0) return 0;
  const clampedHz = Math.max(9.9, Math.min(16e3, hz));
  const raw = 1 + 96 * Math.log2(clampedHz / 10);
  const floorCode = Math.max(0, Math.min(1023, Math.floor(raw)));
  const nextCode = Math.min(1023, floorCode + 1);
  const floorHz = 10 * Math.pow(2, (floorCode - 1) / 96);
  const nextHz = 10 * Math.pow(2, (nextCode - 1) / 96);
  return Math.abs(clampedHz - nextHz) < Math.abs(clampedHz - floorHz) ? nextCode : floorCode;
}
function rumbleCodeToHz(code) {
  if (code <= 0) return 0;
  return 10 * Math.pow(2, (code - 1) / 96);
}
function ampToRumbleCode(amp) {
  if (!Number.isFinite(amp) || amp <= 0) return 0;
  const clamped = Math.max(0, Math.min(1, amp));
  return Math.min(1023, Math.round(clamped * 1023));
}
function encodeHdRumble2Sample({
  lowFreq = 160,
  lowAmp = 0,
  highFreq = 320,
  highAmp = 0
} = {}) {
  let lAmp = Math.max(0, Math.min(1, Number(lowAmp) || 0));
  let hAmp = Math.max(0, Math.min(1, Number(highAmp) || 0));
  const sum = lAmp + hAmp;
  if (sum > 0.98) {
    const scale = 0.98 / sum;
    lAmp *= scale;
    hAmp *= scale;
  }
  const lf = lAmp > 0 ? hzToRumbleCode(lowFreq) & 1023 : 0;
  const la = ampToRumbleCode(lAmp) & 1023;
  const hf = hAmp > 0 ? hzToRumbleCode(highFreq) & 1023 : 0;
  const ha = ampToRumbleCode(hAmp) & 1023;
  const out = new Uint8Array(5);
  out[0] = lf & 255;
  out[1] = lf >> 8 & 3 | (la & 63) << 2;
  out[2] = la >> 6 & 15 | (hf & 15) << 4;
  out[3] = hf >> 4 & 63 | (ha & 3) << 6;
  out[4] = ha >> 2 & 255;
  return out;
}
function buildHdRumble2Packet(samples = [], sequence = 0) {
  const list = Array.isArray(samples) ? samples.slice(0, 3) : [samples];
  const count = Math.max(1, Math.min(3, list.length));
  const packet = new Uint8Array(17);
  packet[0] = 0;
  packet[1] = 64 | count << 4 | sequence & 15;
  for (let i = 0; i < count; i++) {
    const encoded = encodeHdRumble2Sample(list[i] || {});
    packet.set(encoded, 2 + i * 5);
  }
  return packet;
}

// src/patterns.js
function parseRumbleJson(input) {
  let raw = input;
  if (typeof input === "string") {
    try {
      raw = JSON.parse(input);
    } catch (err) {
      throw new Error(`JSON構文エラー: ${err.message}`);
    }
  }
  let name = "Custom Pattern";
  let repeat = 1;
  let gapMs = 0;
  let rawSteps;
  if (Array.isArray(raw)) {
    rawSteps = raw;
  } else if (raw && typeof raw === "object") {
    if (typeof raw.name === "string" && raw.name.trim()) name = raw.name.trim();
    if (raw.repeat !== void 0) {
      if (!Number.isInteger(raw.repeat) || raw.repeat < 1 || raw.repeat > 50) {
        throw new Error("repeat は 1〜50 の整数で指定してください。");
      }
      repeat = raw.repeat;
    }
    if (raw.gapMs !== void 0) {
      if (typeof raw.gapMs !== "number" || !Number.isFinite(raw.gapMs) || raw.gapMs < 0 || raw.gapMs > 1e4) {
        throw new Error("gapMs は 0〜10000 の数値で指定してください。");
      }
      gapMs = raw.gapMs;
    }
    rawSteps = raw.steps;
  }
  if (!Array.isArray(rawSteps) || rawSteps.length === 0) {
    throw new Error("steps は 1 件以上の配列である必要があります。");
  }
  const steps = rawSteps.map((step, idx) => {
    if (!step || typeof step !== "object") {
      throw new Error(`steps[${idx}] はオブジェクトである必要があります。`);
    }
    if (step.pauseMs !== void 0) {
      const dur = Number(step.pauseMs);
      if (!Number.isFinite(dur) || dur < 10 || dur > 1e4) {
        throw new Error(`steps[${idx}].pauseMs は 10〜10000 (ms) で指定してください。`);
      }
      return { lowFreq: 160, lowAmp: 0, highFreq: 320, highAmp: 0, durationMs: Math.round(dur), isPause: true };
    }
    const lowFreq = step.lowFreq !== void 0 ? Number(step.lowFreq) : 160;
    const lowAmp = step.lowAmp !== void 0 ? Number(step.lowAmp) : 0;
    const highFreq = step.highFreq !== void 0 ? Number(step.highFreq) : 320;
    const highAmp = step.highAmp !== void 0 ? Number(step.highAmp) : 0;
    const durationMs = step.durationMs !== void 0 ? Number(step.durationMs) : 50;
    if (!Number.isFinite(lowFreq) || lowFreq < 0 || lowFreq > 16e3) {
      throw new Error(`steps[${idx}].lowFreq は 0〜16000 Hz の範囲で指定してください。`);
    }
    if (!Number.isFinite(highFreq) || highFreq < 0 || highFreq > 16e3) {
      throw new Error(`steps[${idx}].highFreq は 0〜16000 Hz の範囲で指定してください。`);
    }
    if (!Number.isFinite(lowAmp) || lowAmp < 0 || lowAmp > 1) {
      throw new Error(`steps[${idx}].lowAmp は 0〜1 の範囲で指定してください。`);
    }
    if (!Number.isFinite(highAmp) || highAmp < 0 || highAmp > 1) {
      throw new Error(`steps[${idx}].highAmp は 0〜1 の範囲で指定してください。`);
    }
    if (!Number.isFinite(durationMs) || durationMs < 15 || durationMs > 1e4) {
      throw new Error(`steps[${idx}].durationMs は 15〜10000 (ms) で指定してください。`);
    }
    const isPause = lowAmp <= 0 && highAmp <= 0;
    return {
      lowFreq,
      lowAmp,
      highFreq,
      highAmp,
      durationMs: Math.round(durationMs),
      isPause
    };
  });
  const singleDuration = steps.reduce((acc, s) => acc + s.durationMs, 0);
  const totalDurationMs = singleDuration * repeat + (repeat > 1 ? gapMs * (repeat - 1) : 0);
  return { name, repeat, gapMs, steps, totalDurationMs };
}
var RUMBLE_JSON_EXAMPLES = Object.freeze({
  uiClick: {
    name: "UI クリック感（軽快）",
    repeat: 1,
    gapMs: 0,
    steps: [
      { lowFreq: 160, lowAmp: 0.15, highFreq: 380, highAmp: 0.45, durationMs: 25 }
    ]
  },
  hardTap: {
    name: "硬い衝突（コツッ）",
    repeat: 1,
    gapMs: 0,
    steps: [
      { lowFreq: 140, lowAmp: 0.35, highFreq: 450, highAmp: 0.55, durationMs: 35 }
    ]
  },
  heavyImpact: {
    name: "重い着地・爆発（3段階減衰）",
    repeat: 1,
    gapMs: 0,
    steps: [
      { lowFreq: 55, lowAmp: 0.8, highFreq: 160, highAmp: 0.18, durationMs: 80 },
      { lowFreq: 75, lowAmp: 0.45, highFreq: 210, highAmp: 0.15, durationMs: 100 },
      { lowFreq: 100, lowAmp: 0.15, highFreq: 250, highAmp: 0.05, durationMs: 90 }
    ]
  },
  heartbeat: {
    name: "鼓動・ドキドキ（2回リピート）",
    repeat: 2,
    gapMs: 360,
    steps: [
      { lowFreq: 55, lowAmp: 0.68, highFreq: 120, highAmp: 0.12, durationMs: 85 },
      { pauseMs: 110 },
      { lowFreq: 70, lowAmp: 0.48, highFreq: 150, highAmp: 0.08, durationMs: 70 }
    ]
  },
  errorBuzz: {
    name: "エラー・拒否（ブブッ）",
    repeat: 1,
    gapMs: 0,
    steps: [
      { lowFreq: 110, lowAmp: 0.45, highFreq: 220, highAmp: 0.25, durationMs: 60 },
      { pauseMs: 60 },
      { lowFreq: 110, lowAmp: 0.45, highFreq: 220, highAmp: 0.25, durationMs: 65 }
    ]
  },
  dialScroll: {
    name: "ダイヤル・目盛りスクロール（5目盛り）",
    repeat: 5,
    gapMs: 55,
    steps: [
      { lowFreq: 160, lowAmp: 0.12, highFreq: 340, highAmp: 0.32, durationMs: 20 }
    ]
  },
  success: {
    name: "決定（短い上昇音）",
    steps: [
      { lowFreq: 160, lowAmp: 0.18, highFreq: 320, highAmp: 0.25, durationMs: 40 },
      { pauseMs: 25 },
      { lowFreq: 240, lowAmp: 0.12, highFreq: 480, highAmp: 0.36, durationMs: 65 }
    ]
  },
  countdown: {
    name: "カウントダウン（3回）",
    repeat: 3,
    gapMs: 940,
    steps: [{ lowFreq: 140, lowAmp: 0.18, highFreq: 400, highAmp: 0.3, durationMs: 60 }]
  },
  softPulse: {
    name: "ゆるやかな脈動",
    steps: [0.08, 0.16, 0.28, 0.4, 0.28, 0.16, 0.08].map((lowAmp) => ({
      lowFreq: 110,
      lowAmp,
      highFreq: 220,
      highAmp: lowAmp / 3,
      durationMs: 60
    }))
  },
  coinChime: {
    name: "アイテム取得（音階上昇）",
    repeat: 1,
    gapMs: 0,
    steps: [
      { lowFreq: 220, lowAmp: 0.18, highFreq: 440, highAmp: 0.35, durationMs: 55 },
      { lowFreq: 294, lowAmp: 0.18, highFreq: 587, highAmp: 0.38, durationMs: 55 },
      { lowFreq: 440, lowAmp: 0.15, highFreq: 880, highAmp: 0.42, durationMs: 95 }
    ]
  }
});
var RUMBLE_PRESETS = Object.freeze({
  click: RUMBLE_JSON_EXAMPLES.uiClick.steps,
  doubleTap: [
    { lowFreq: 150, lowAmp: 0.3, highFreq: 340, highAmp: 0.65, durationMs: 35 },
    { lowFreq: 160, lowAmp: 0, highFreq: 320, highAmp: 0, durationMs: 65 },
    { lowFreq: 170, lowAmp: 0.35, highFreq: 420, highAmp: 0.75, durationMs: 40 }
  ],
  heartbeat: RUMBLE_JSON_EXAMPLES.heartbeat.steps,
  ringtone: [
    { lowFreq: 160, lowAmp: 0.4, highFreq: 320, highAmp: 0.5, durationMs: 180 },
    { lowFreq: 160, lowAmp: 0, highFreq: 320, highAmp: 0, durationMs: 100 },
    { lowFreq: 160, lowAmp: 0.4, highFreq: 320, highAmp: 0.5, durationMs: 180 }
  ],
  impact: RUMBLE_JSON_EXAMPLES.heavyImpact.steps,
  sweepUp: RUMBLE_JSON_EXAMPLES.coinChime.steps
});

// src/controller.js
var RECONNECT_COOLDOWN_MS = 3e4;
var lastDisconnectMap = /* @__PURE__ */ new Map();
var neutral = parseInputReport05(new DataView(new ArrayBuffer(0)));
Object.freeze(neutral.stick);
Object.freeze(neutral.battery);
Object.freeze(neutral.mouse);
function validateButton(button) {
  if (!Object.hasOwn(neutral.buttons, button)) throw new RangeError("Unknown button: " + button);
}
var JoyCon2 = class _JoyCon2 extends EventTarget {
  constructor({ side = "L", deadzone = 0.1, rumbleTickMs = 15 } = {}) {
    super();
    validateInput(side, deadzone);
    integer(rumbleTickMs, "rumbleTickMs", 2147483647, 1);
    this.side = side;
    this._tracker = new MotionTracker();
    this.motion = null;
    this._sensitivity = 1;
    this._surfaceThreshold = 1e3;
    this.deadzone = deadzone;
    this._calibration = void 0;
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
    if (options === void 0) {
      if (!this.lastState || this.lastState.rawLength < (this.side === "L" ? 13 : 16)) {
        throw new Error("スティック入力を受信してから補正してください。");
      }
      options = { centerX: this.stick.rawX, centerY: this.stick.rawY };
    }
    const { centerX = 2048, centerY = 2048, rangeX = 1400, rangeY = 1400 } = options;
    integer(centerX, "centerX", 4095);
    integer(centerY, "centerY", 4095);
    integer(rangeX, "rangeX", 4095, 1);
    integer(rangeY, "rangeY", 4095, 1);
    this._calibration = { centerX, centerY, rangeX, rangeY };
    return { ...this._calibration };
  }
  resetStickCalibration() {
    this._calibration = void 0;
  }
  resetMotion() {
    this._tracker.reset();
    this.motion = null;
  }
  configureMotion({ shakeThreshold = 2 } = {}) {
    if (!Number.isFinite(shakeThreshold) || shakeThreshold <= 1) {
      throw new RangeError("shakeThreshold は 1 より大きい値で指定してください。");
    }
    this._tracker.shakeThreshold = shakeThreshold;
  }
  get mouse() {
    return this.lastState?.mouse ?? neutral.mouse;
  }
  configureMouse({ sensitivity = this._sensitivity, surfaceThreshold = this._surfaceThreshold } = {}) {
    if (!Number.isFinite(sensitivity) || sensitivity <= 0) {
      throw new RangeError("sensitivity は正の数で指定してください。");
    }
    integer(surfaceThreshold, "surfaceThreshold", 65536, 1);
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
    if (typeof listener !== "function") throw new TypeError("listener は関数で指定してください。");
    const handler = (event) => listener(event.detail);
    this.addEventListener(type, handler);
    return () => this.removeEventListener(type, handler);
  }
  onButton(button, listener) {
    validateButton(button);
    if (typeof listener !== "function") throw new TypeError("listener は関数で指定してください。");
    return this.on("buttondown", (detail) => {
      if (detail.button === button) listener(detail);
    });
  }
  async vibrate(durationMs = 300, strength = 1) {
    if (!Number.isFinite(strength) || strength < 0 || strength > 1) {
      throw new RangeError("strength は 0〜1 で指定してください。");
    }
    if (!strength) return this.stopRumble();
    return this.rumble({ durationMs, lowAmp: 0.5 * strength, highAmp: 0.3 * strength });
  }
  static isSupported() {
    return typeof navigator !== "undefined" && Boolean(navigator.bluetooth);
  }
  static async connect({
    side = "L",
    useNameFilter = false,
    enableImu = true,
    enableMouse = true,
    enableMagnetometer = false,
    playerLed,
    deadzone = 0.1,
    rumbleTickMs = 15
  } = {}) {
    validateInput(side === "auto" ? "L" : side, deadzone);
    integer(rumbleTickMs, "rumbleTickMs", 2147483647, 1);
    validateFlags({ enableImu, enableMouse, enableMagnetometer, useNameFilter });
    if (playerLed !== void 0) integer(playerLed, "playerLed", 15);
    if (!_JoyCon2.isSupported()) {
      throw new Error("Web Bluetooth API is not supported in this browser. Use Chrome or Edge.");
    }
    const isBluefy = useNameFilter || typeof navigator !== "undefined" && /Bluefy/i.test(navigator.userAgent || "");
    let filters;
    if (isBluefy) {
      if (side === "L") filters = [{ name: "Joy-Con 2 (L)" }];
      else if (side === "R") filters = [{ name: "Joy-Con 2 (R)" }];
      else filters = [{ namePrefix: "Joy-Con 2" }];
    } else {
      if (side === "L") {
        filters = [
          {
            manufacturerData: [
              {
                companyIdentifier: JOYCON2_COMPANY_ID,
                dataPrefix: new Uint8Array([0, 0, 0, 0, 0, 103, 32]),
                mask: new Uint8Array([0, 0, 0, 0, 0, 255, 255])
              }
            ]
          }
        ];
      } else if (side === "R") {
        filters = [
          {
            manufacturerData: [
              {
                companyIdentifier: JOYCON2_COMPANY_ID,
                dataPrefix: new Uint8Array([0, 0, 0, 0, 0, 102, 32]),
                mask: new Uint8Array([0, 0, 0, 0, 0, 255, 255])
              }
            ]
          }
        ];
      } else {
        filters = [
          {
            manufacturerData: [
              {
                companyIdentifier: JOYCON2_COMPANY_ID,
                dataPrefix: new Uint8Array([0, 0, 0, 0, 0, 103, 32]),
                mask: new Uint8Array([0, 0, 0, 0, 0, 255, 255])
              }
            ]
          },
          {
            manufacturerData: [
              {
                companyIdentifier: JOYCON2_COMPANY_ID,
                dataPrefix: new Uint8Array([0, 0, 0, 0, 0, 102, 32]),
                mask: new Uint8Array([0, 0, 0, 0, 0, 255, 255])
              }
            ]
          }
        ];
      }
    }
    const device = await navigator.bluetooth.requestDevice({
      filters,
      optionalServices: [JOYCON2_UUIDS.PRIMARY_SERVICE]
    });
    const lastDisc = lastDisconnectMap.get(device.id);
    if (lastDisc && Date.now() - lastDisc < RECONNECT_COOLDOWN_MS) {
      console.warn(
        "[JoyCon2] Reconnecting within 30s of disconnect may trigger a controller radio cooldown."
      );
    }
    const detectedSide = side === "auto" ? /\(R\)/i.test(device.name || "") ? "R" : "L" : side;
    const instance = new _JoyCon2({ side: detectedSide, deadzone, rumbleTickMs });
    instance.device = device;
    instance._options = { enableImu, enableMouse, enableMagnetometer, playerLed };
    return instance.reconnect();
  }
  async reconnect() {
    if (!this.device) throw new Error("先に JoyCon2.connect() で機器を選択してください。");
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
    device.addEventListener("gattserverdisconnected", this._onDisconnectBound);
    try {
      await this._initialize(device, initOptions);
      if (this._session !== session || !device.gatt.connected) {
        throw new Error("初期化中に接続が切れました。");
      }
      session.ready = true;
      this.connected = true;
      this.inputChar.addEventListener("characteristicvaluechanged", this._onInputBound);
      this._keepaliveTimer = setInterval(() => {
        if (this.connected && !session.pending) {
          this.setPlayerLed(this._playerLedMask).catch((error) => this._reportError("keepalive", error, session));
        }
      }, 1e3);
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
    const primaryVibUuid = this.side === "R" ? JOYCON2_UUIDS.VIBRATION_R : JOYCON2_UUIDS.VIBRATION_L;
    const fallbackVibUuid = this.side === "R" ? JOYCON2_UUIDS.VIBRATION_L : JOYCON2_UUIDS.VIBRATION_R;
    try {
      this.vibrationChar = await this.service.getCharacteristic(primaryVibUuid);
    } catch {
      this.vibrationChar = await this.service.getCharacteristic(fallbackVibUuid);
      this.side = this.side === "R" ? "L" : "R";
    }
    const defaultLed = this.side === "R" ? JOYCON2_PLAYER_LEDS.P2 : JOYCON2_PLAYER_LEDS.P1;
    await this.setPlayerLed(initOptions.playerLed ?? defaultLed);
    if (initOptions.enableImu || initOptions.enableMouse || initOptions.enableMagnetometer) {
      await this.enableFeatures({
        imu: initOptions.enableImu,
        mouse: initOptions.enableMouse,
        magnetometer: initOptions.enableMagnetometer
      });
    }
    await this.inputChar.startNotifications();
  }
  _reportError(operation, error, session = this._session) {
    if (session === this._session) {
      this.dispatchEvent(new CustomEvent("error", { detail: { operation, error } }));
    }
  }
  // コマンドと振動は同じ GATT 接続を共有する。切断前の処理を次の接続に持ち越さない。
  _write(characteristic, packet) {
    const session = this._session;
    if (!session || session.closing || !characteristic) {
      throw new Error("Joy-Con 2 is not connected.");
    }
    session.pending++;
    const write = session.writes.then(async () => {
      if (session !== this._session) throw new Error("送信前に切断されました。");
      await characteristic.writeValueWithoutResponse(packet);
      return packet;
    }).finally(() => session.pending--);
    session.writes = write.catch(() => {
    });
    return write;
  }
  async sendCommand(cmd, subcmd, data = []) {
    if (!this._session || !this.commandChar) {
      throw new Error("Joy-Con 2 is not connected.");
    }
    const packet = buildCommandPacket(cmd, subcmd, data);
    return this._write(this.commandChar, packet);
  }
  async setPlayerLed(mask = JOYCON2_PLAYER_LEDS.P1) {
    integer(mask, "mask", 15);
    this._playerLedMask = mask;
    return this.sendCommand(9, 7, [this._playerLedMask, 0, 0, 0, 0, 0, 0, 0]);
  }
  async enableFeatures({ imu = true, mouse = true, magnetometer = false } = {}) {
    validateFlags({ imu, mouse, magnetometer });
    let mask = 0;
    if (imu) mask |= JOYCON2_FEATURE_FLAGS.IMU;
    if (mouse) mask |= JOYCON2_FEATURE_FLAGS.MOUSE;
    if (magnetometer) mask |= JOYCON2_FEATURE_FLAGS.MAGNETOMETER;
    const session = this._session;
    await this.sendCommand(12, 2, [mask, 0, 0, 0]);
    await new Promise((r) => setTimeout(r, 500));
    if (session !== this._session) throw new Error("センサー設定中に切断されました。");
    await this.sendCommand(12, 4, [mask, 0, 0, 0]);
    return mask;
  }
  async playBuiltInVibration(sampleId = 3) {
    integer(sampleId, "sampleId");
    return this.sendCommand(10, 2, [sampleId & 255, 0, 0, 0]);
  }
  async sendRumblePacket(samples) {
    const list = Array.isArray(samples) ? samples : [samples, samples, samples];
    const packet = buildHdRumble2Packet(list, this._rumbleSeq);
    this._rumbleSeq = this._rumbleSeq + 1 & 15;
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
    durationMs = 300
  } = {}) {
    integer(durationMs, "durationMs", 2147483647);
    for (const [name, value] of Object.entries({ lowAmp, highAmp, lowFreq, highFreq })) {
      const max = name.endsWith("Amp") ? 1 : 16e3;
      if (!Number.isFinite(value) || value < 0 || value > max) {
        throw new RangeError(`${name} は 0〜${max} の数値で指定してください。`);
      }
    }
    this._clearRumbleTimers();
    const sample = { lowFreq, lowAmp, highFreq, highAmp };
    if (!this.connected || this._closing) throw new Error("Joy-Con 2 is not connected.");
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
    if (!this.connected || this._closing) throw new Error("Joy-Con 2 is not connected.");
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
      await new Promise((resolve) => {
        const timer = setTimeout(resolve, step.durationMs);
        token.cancel = () => {
          clearTimeout(timer);
          resolve();
        };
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
    if (typeof patternOrName === "string") {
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
    await this.sendRumblePacket(silence).catch((error) => this._reportError("stopRumble", error, session));
  }
  _startRumbleLoopOnly(sample) {
    this._stopRumbleLoopOnly();
    const session = this._session;
    const tick = (first = false) => {
      if (session !== this._session || session.closing || !first && session.pending) return;
      this.sendRumblePacket(sample).catch((error) => {
        if (this._rumbleTimer === timer) this._clearRumbleTimers();
        this._reportError("rumble", error, session);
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
    this.dispatchEvent(new CustomEvent("rawreport", { detail: view }));
    const state = decodeReport(view, this.side, this.deadzone, this._calibration);
    const previous = this.lastState;
    updateMouse(state.mouse, previous?.mouse, this._sensitivity, this._surfaceThreshold);
    this.lastState = state;
    if (state.rawLength >= 60) {
      this.motion = this._tracker.update(state.imu, performance.now());
      if (this.motion.shake) {
        this.dispatchEvent(new CustomEvent("shake", { detail: this.motion }));
      }
    } else {
      this.resetMotion();
    }
    const { battery, mouse } = state;
    if (mouse.dx || mouse.dy) {
      this.dispatchEvent(new CustomEvent("mousemove", { detail: mouse }));
    }
    if (state.rawLength >= 34 && (previous?.battery.percent !== battery.percent || previous?.battery.charging !== battery.charging)) {
      this.dispatchEvent(new CustomEvent("batterychange", { detail: battery }));
    }
    for (const [name, pressed] of Object.entries(state.buttons)) {
      const prev = Boolean(this._prevButtons[name]);
      if (pressed && !prev) {
        this.dispatchEvent(new CustomEvent("buttondown", { detail: { button: name, state } }));
      } else if (!pressed && prev) {
        this.dispatchEvent(new CustomEvent("buttonup", { detail: { button: name, state } }));
      }
    }
    this._prevButtons = { ...state.buttons };
    this.dispatchEvent(new CustomEvent("input", { detail: state }));
  }
  _handleDisconnect() {
    const session = this._session;
    this._session = null;
    this.connected = false;
    this.device?.removeEventListener("gattserverdisconnected", this._onDisconnectBound);
    this.inputChar?.removeEventListener("characteristicvaluechanged", this._onInputBound);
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
    this.dispatchEvent(new CustomEvent("disconnect", { detail: { side: this.side } }));
  }
  async disconnect() {
    if (this._opening) await this._opening.catch(() => {
    });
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
};
var controller_default = JoyCon2;

// src/pair.js
function key(side) {
  if (side === "L") return "left";
  if (side === "R") return "right";
  throw new RangeError("side は L または R を指定してください。");
}
var JoyCon2Pair = class extends EventTarget {
  constructor() {
    super();
    this.left = null;
    this.right = null;
    this._pending = /* @__PURE__ */ new Map();
    this._subscriptions = /* @__PURE__ */ new Map();
  }
  get connected() {
    return Boolean(this.left?.connected && this.right?.connected);
  }
  on(type, listener) {
    if (typeof listener !== "function") throw new TypeError("listener は関数で指定してください。");
    const handler = (event) => listener(event.detail);
    this.addEventListener(type, handler);
    return () => this.removeEventListener(type, handler);
  }
  async connect(side, options = {}) {
    const slot = key(side);
    if (this._pending.has(side)) return this._pending.get(side);
    if (this[slot]?.connected) return this[slot];
    const opening = this._open(side, slot, options);
    this._pending.set(side, opening);
    try {
      return await opening;
    } finally {
      this._pending.delete(side);
    }
  }
  async _open(side, slot, options) {
    const pad = await JoyCon2.connect({ ...options, side });
    if (pad.side !== side) {
      await pad.disconnect();
      throw new Error("指定した側と異なる Joy-Con 2 が選択されました。");
    }
    this._subscriptions.get(side)?.forEach((off) => off());
    this[slot] = pad;
    const types = ["input", "buttondown", "buttonup", "disconnect", "error"];
    this._subscriptions.set(side, types.map((type) => pad.on(type, (detail) => {
      const value = type === "input" ? detail : { ...detail, side };
      this.dispatchEvent(new CustomEvent(type, { detail: value }));
    })));
    return pad;
  }
  isPressed(button) {
    return Boolean(this.left?.isPressed(button) || this.right?.isPressed(button));
  }
  async vibrate(durationMs = 300, strength = 1) {
    const pads = [this.left, this.right].filter((pad) => pad?.connected);
    if (!pads.length) throw new Error("Joy-Con 2 is not connected.");
    await Promise.all(pads.map((pad) => pad.vibrate(durationMs, strength)));
  }
  async disconnect(side) {
    if (side === void 0) {
      await Promise.all([this.disconnect("L"), this.disconnect("R")]);
      return;
    }
    const slot = key(side);
    if (this._pending.has(side)) await this._pending.get(side).catch(() => {
    });
    await this[slot]?.disconnect();
  }
};

// src/index.js
/*!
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
export {
  JOYCON2_COMPANY_ID,
  JOYCON2_FEATURE_FLAGS,
  JOYCON2_PLAYER_LEDS,
  JOYCON2_UUIDS,
  JoyCon2,
  JoyCon2Pair,
  RUMBLE_JSON_EXAMPLES,
  RUMBLE_PRESETS,
  ampToRumbleCode,
  buildCommandPacket,
  buildHdRumble2Packet,
  controller_default as default,
  encodeHdRumble2Sample,
  hzToRumbleCode,
  parseInputReport05,
  parseRumbleJson,
  rumbleCodeToHz
};
