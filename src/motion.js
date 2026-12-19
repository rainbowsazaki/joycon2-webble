const degrees = 180 / Math.PI;
const maxGapMs = 100;

export class MotionTracker {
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
      pitch: Math.atan2(-accel.x, Math.hypot(accel.y, accel.z)) * degrees,
    } : null;

    // 受信間隔が開いた場合は、欠けた区間を直前の角速度で埋めない。
    const prev = this.previous;
    if (prev && now - prev.now <= maxGapMs) {
      const deviceMs = ((timestamp - prev.timestamp) >>> 0) / 1000;
      const dt = deviceMs > 0 && deviceMs <= maxGapMs ? deviceMs : now - prev.now;
      const rotation = {};
      for (const axis of ['x', 'y', 'z']) {
        rotation[axis] = this.rotation[axis] + (prev.gyro[axis] + gyro[axis]) * dt / 2000;
      }
      this.rotation = rotation;
    }
    this.previous = { now, timestamp, gyro };

    // 振り続けたときの連続通知を抑える。静止時は重力を含めて約1g。
    if (strength < 1 + (this.shakeThreshold - 1) / 2) this.armed = true;
    const shake = this.armed && strength >= this.shakeThreshold && now - this.lastShake >= 300;
    if (shake) {
      this.lastShake = now;
      this.armed = false;
    }
    return { tilt, rotation: { ...this.rotation }, strength, shake };
  }
}
