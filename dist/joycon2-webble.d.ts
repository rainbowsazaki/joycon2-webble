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
export type Side = 'L' | 'R';
export type Button =
  | 'y' | 'x' | 'b' | 'a' | 'rSr' | 'rSl' | 'r' | 'zr'
  | 'minus' | 'plus' | 'rStick' | 'lStick' | 'home' | 'capture' | 'c'
  | 'down' | 'up' | 'right' | 'left' | 'lSr' | 'lSl' | 'l' | 'zl' | 'gr' | 'gl';

export interface StickCalibration {
  centerX: number; centerY: number; rangeX: number; rangeY: number;
}
export interface Stick {
  x: number; y: number; rawX: number; rawY: number;
  magnitude: number;
  angle: number | null;
  direction: 'center' | 'right' | 'upRight' | 'up' | 'upLeft' | 'left' | 'downLeft' | 'down' | 'downRight';
}
export interface Battery {
  voltageMv: number;
  charging: boolean;
  chargingState: number;
  percent: number | null;
}
export interface Vector3 { x: number; y: number; z: number }
export interface Motion {
  tilt: { roll: number; pitch: number } | null;
  rotation: Vector3;
  strength: number;
  shake: boolean;
}
export interface InputState {
  side: Side;
  counter: number;
  buttons: Record<Button, boolean>;
  stick: Stick;
  leftStick: Stick;
  rightStick: Stick;
  mouse: { x: number; y: number; dx: number; dy: number; quality: number; surfaceRaw: number; onSurface: boolean };
  magnetometer: Vector3;
  battery: Battery;
  imu: { timestamp: number; temperatureC: number | null; accel: Vector3; gyro: Vector3 };
  rawLength: number;
}

export interface ControllerOptions {
  side?: Side;
  deadzone?: number;
  rumbleTickMs?: number;
}
export interface ConnectOptions extends Omit<ControllerOptions, 'side'> {
  side?: Side | 'auto';
  useNameFilter?: boolean;
  enableImu?: boolean;
  enableMouse?: boolean;
  enableMagnetometer?: boolean;
  playerLed?: number;
}
export interface FeatureOptions { imu?: boolean; mouse?: boolean; magnetometer?: boolean }
export interface RumbleSample {
  lowFreq?: number;
  lowAmp?: number;
  highFreq?: number;
  highAmp?: number;
}
export interface RumbleOptions extends RumbleSample { durationMs?: number }
export type Step = RumbleOptions | { pauseMs: number };
export interface Pattern {
  name?: string;
  repeat?: number;
  gapMs?: number;
  steps: readonly Step[];
}
export type PatternInput = Pattern | readonly Step[];
export interface ParsedStep extends Required<RumbleOptions> { isPause: boolean }
export interface ParsedPattern {
  name: string;
  repeat: number;
  gapMs: number;
  steps: ParsedStep[];
  totalDurationMs: number;
}
export interface ButtonDetail { button: Button; state: InputState }
export interface JoyCon2Events {
  input: InputState;
  rawreport: DataView;
  mousemove: InputState['mouse'];
  batterychange: Battery;
  shake: Motion;
  buttondown: ButtonDetail;
  buttonup: ButtonDetail;
  disconnect: { side: Side };
  error: { operation: 'rumble' | 'stopRumble' | 'keepalive'; error: unknown };
}

export const JOYCON2_COMPANY_ID: 0x0553;
export const JOYCON2_UUIDS: Readonly<Record<
  'PRIMARY_SERVICE' | 'COMMON_INPUT' | 'LEFT_INPUT' | 'RIGHT_INPUT' |
  'VIBRATION_L' | 'VIBRATION_R' | 'COMMAND' | 'VIBRATION_COMMAND_L' |
  'VIBRATION_COMMAND_R' | 'COMMAND_RESPONSE', string>>;
export const JOYCON2_FEATURE_FLAGS: Readonly<Record<'IMU' | 'MOUSE' | 'BATTERY_CURRENT' | 'MAGNETOMETER', number>>;
export const JOYCON2_PLAYER_LEDS: Readonly<Record<'P1' | 'P2' | 'P3' | 'P4' | 'OFF', number>>;
export const RUMBLE_JSON_EXAMPLES: Readonly<Record<
  'uiClick' | 'hardTap' | 'heavyImpact' | 'heartbeat' | 'errorBuzz' | 'dialScroll' | 'coinChime' | 'success' | 'countdown' | 'softPulse', Pattern>>;
export const RUMBLE_PRESETS: Readonly<Record<
  'click' | 'doubleTap' | 'heartbeat' | 'ringtone' | 'impact' | 'sweepUp', readonly Step[]>>;
export type Preset = keyof typeof RUMBLE_JSON_EXAMPLES | keyof typeof RUMBLE_PRESETS;
type Bytes = Uint8Array | readonly number[];

export function hzToRumbleCode(hz: number): number;
export function rumbleCodeToHz(code: number): number;
export function ampToRumbleCode(amp: number): number;
export function encodeHdRumble2Sample(sample?: RumbleSample): Uint8Array;
export function buildHdRumble2Packet(samples?: RumbleSample | readonly RumbleSample[], sequence?: number): Uint8Array;
export function buildCommandPacket(cmd: number, subcmd: number, data?: Bytes): Uint8Array;
export function parseInputReport05(view: DataView, side?: Side, deadzone?: number): InputState;
export function parseRumbleJson(input: string | PatternInput): ParsedPattern;

export class JoyCon2 extends EventTarget {
  constructor(options?: ControllerOptions);
  static isSupported(): boolean;
  static connect(options?: ConnectOptions): Promise<JoyCon2>;
  readonly connected: boolean;
  readonly side: Side;
  readonly device: (EventTarget & { readonly id: string; readonly name?: string }) | null;
  readonly lastState: InputState | null;
  readonly stick: Stick;
  calibrateStick(options?: Partial<StickCalibration>): StickCalibration;
  resetStickCalibration(): void;
  readonly battery: Battery;
  readonly motion: Motion | null;
  resetMotion(): void;
  configureMotion(options?: { shakeThreshold?: number }): void;
  readonly mouse: InputState['mouse'];
  configureMouse(options?: { sensitivity?: number; surfaceThreshold?: number }): void;
  deadzone: number;
  rumbleTickMs: number;
  reconnect(): Promise<JoyCon2>;
  disconnect(): Promise<void>;
  isPressed(button: Button): boolean;
  on<K extends keyof JoyCon2Events>(type: K, listener: (detail: JoyCon2Events[K]) => void): () => void;
  onButton(button: Button, listener: (detail: ButtonDetail) => void): () => void;
  addEventListener<K extends keyof JoyCon2Events>(type: K, listener: (event: CustomEvent<JoyCon2Events[K]>) => void, options?: boolean | AddEventListenerOptions): void;
  addEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions): void;
  removeEventListener<K extends keyof JoyCon2Events>(type: K, listener: (event: CustomEvent<JoyCon2Events[K]>) => void, options?: boolean | EventListenerOptions): void;
  removeEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | EventListenerOptions): void;
  setPlayerLed(mask?: number): Promise<Uint8Array>;
  enableFeatures(options?: FeatureOptions): Promise<number>;
  sendCommand(cmd: number, subcmd: number, data?: Bytes): Promise<Uint8Array>;
  playBuiltInVibration(sampleId?: number): Promise<Uint8Array>;
  sendRumblePacket(samples: RumbleSample | readonly RumbleSample[]): Promise<Uint8Array>;
  vibrate(durationMs?: number, strength?: number): Promise<void>;
  rumble(options?: RumbleOptions): Promise<void>;
  playRumblePattern(patternOrName: Preset | PatternInput): Promise<void>;
  playRumbleJson(input: string | PatternInput, options?: {
    onStep?: (info: { loop: number; stepIndex: number; step: ParsedStep }) => void;
  }): Promise<void>;
  stopRumble(): Promise<void>;
}
export default JoyCon2;

export interface PairEvents {
  input: InputState;
  buttondown: ButtonDetail & { side: Side };
  buttonup: ButtonDetail & { side: Side };
  disconnect: { side: Side };
  error: JoyCon2Events['error'] & { side: Side };
}
export class JoyCon2Pair extends EventTarget {
  readonly left: JoyCon2 | null;
  readonly right: JoyCon2 | null;
  readonly connected: boolean;
  connect(side: Side, options?: Omit<ConnectOptions, 'side'>): Promise<JoyCon2>;
  disconnect(side?: Side): Promise<void>;
  on<K extends keyof PairEvents>(type: K, listener: (detail: PairEvents[K]) => void): () => void;
  isPressed(button: Button): boolean;
  vibrate(durationMs?: number, strength?: number): Promise<void>;
}
