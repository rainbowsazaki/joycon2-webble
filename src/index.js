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

export { default, JoyCon2 } from './controller.js';
export * from './constants.js';
export { buildCommandPacket } from './command.js';
export { parseInputReport05 } from './input.js';
export * from './rumble.js';
export * from './patterns.js';
export { JoyCon2Pair } from './pair.js';
