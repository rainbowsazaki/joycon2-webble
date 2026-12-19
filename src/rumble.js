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
