import { validateInput } from './validation.js';

const directions = ['right', 'upRight', 'up', 'upLeft', 'left', 'downLeft', 'down', 'downRight'];

function stick(rawX, rawY, x = 0, y = 0) {
  const magnitude = Math.min(1, Math.hypot(x, y));
  const angle = magnitude ? (Math.atan2(y, x) * 180 / Math.PI + 360) % 360 : null;
  const direction = angle === null ? 'center' : directions[Math.round(angle / 45) % 8];
  return { rawX, rawY, x, y, magnitude, angle, direction };
}

/**
 * Decode packed 12-bit stick X/Y from 3 bytes into normalized [-1, 1].
 * @param {DataView} view
 * @param {number} offset
 * @param {number} [deadzone=0.1]
 */
function decodeStick(view, offset, deadzone, calibration) {
  if (view.byteLength < offset + 3) {
    return stick(2048, 2048);
  }
  const b0 = view.getUint8(offset);
  const b1 = view.getUint8(offset + 1);
  const b2 = view.getUint8(offset + 2);
  const rawX = b0 | ((b1 & 0x0f) << 8);
  const rawY = (b1 >> 4) | (b2 << 4);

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
  return stick(rawX, rawY,
    Number(((nx / mag) * clamped).toFixed(3)),
    Number(((ny / mag) * clamped).toFixed(3))
  );
}

/**
 * Parse Joy-Con 2 common input report (0x05, 62 bytes plaintext).
 * @param {DataView} view
 * @param {'L'|'R'} side
 * @param {number} [deadzone=0.1]
 */
export function parseInputReport05(view, side = 'L', deadzone = 0.1) {
  return decodeReport(view, side, deadzone);
}

export function decodeReport(view, side, deadzone, calibration) {
  validateInput(side, deadzone);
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

  const leftStick = decodeStick(view, 0x0a, deadzone, side === 'L' ? calibration : null);
  const rightStick = decodeStick(view, 0x0d, deadzone, side === 'R' ? calibration : null);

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

  mouse.dx = 0;
  mouse.dy = 0;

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

// 16ビット座標の折り返しを考慮し、最短の符号付き差分に変換する。
function delta(current, previous) {
  return ((current - previous) << 16) >> 16;
}

export function updateMouse(mouse, previous, sensitivity, threshold) {
  mouse.onSurface = mouse.surfaceRaw > 0 && mouse.surfaceRaw < threshold;
  if (previous?.onSurface && mouse.onSurface) {
    mouse.dx = delta(mouse.x, previous.x) * sensitivity;
    mouse.dy = delta(mouse.y, previous.y) * sensitivity;
  }
}
