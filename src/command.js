import { integer } from './validation.js';

/**
 * Build a Joy-Con 2 BLE command packet.
 * Header: [CMD, 0x91, 0x01, SUBCMD, 0x00, LEN, 0x00, 0x00, ...DATA]
 * @param {number} cmd
 * @param {number} subcmd
 * @param {Uint8Array|number[]} [data=[]]
 * @returns {Uint8Array}
 */
export function buildCommandPacket(cmd, subcmd, data = []) {
  integer(cmd, 'cmd');
  integer(subcmd, 'subcmd');
  if (cmd === 0x15) {
    throw new Error('Command 0x15 (pairing persistence) is blocked for controller safety.');
  }
  if (!Array.isArray(data) && !(data instanceof Uint8Array)) {
    throw new TypeError('data は配列または Uint8Array で指定してください。');
  }
  integer(data.length, 'data.length');
  if (Array.isArray(data)) for (const byte of data) integer(byte, 'data');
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
