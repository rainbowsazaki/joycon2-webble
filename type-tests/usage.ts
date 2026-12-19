import JoyCon2, { type Button, type InputState, JOYCON2_PLAYER_LEDS, RUMBLE_JSON_EXAMPLES } from '../dist/joycon2-webble.js';

const pad = await JoyCon2.connect({ side: 'R', deadzone: 0 });
const unsubscribe = pad.onButton('a', ({ state }) => console.log(state.stick.x));
pad.on('buttondown', ({ button }) => {
  const key: Button = button;
  if (pad.isPressed(key)) void pad.vibrate(200);
});
pad.on('error', ({ operation, error }) => console.error(operation, error));
pad.addEventListener('input', event => {
  const state: InputState = event.detail;
  console.log(state.imu.gyro.x, pad.battery.percent?.toFixed());
});
await pad.setPlayerLed(JOYCON2_PLAYER_LEDS.P1);
await pad.playRumbleJson(RUMBLE_JSON_EXAMPLES.uiClick, {
  onStep: ({ step }) => console.log(step.durationMs.toFixed()),
});
await pad.playRumblePattern('click');
unsubscribe();
await pad.disconnect();
await pad.reconnect();

// @ts-expect-error ボタン名の誤記
pad.onButton('A', () => {});
// @ts-expect-error 入力イベントに button はない
pad.on('input', state => console.log(state.button));
// @ts-expect-error 残量は不明な場合がある
pad.battery.percent.toFixed();

import { JoyCon2Pair } from '../dist/joycon2-webble.js';
const pair = new JoyCon2Pair();
pair.on('buttondown', ({ side, button }) => console.log(side, button));
await pair.connect('L', { enableMouse: true });
await pair.right?.reconnect();
await pair.disconnect();
// @ts-expect-error 左右を明示する
await pair.connect('auto');
pad.calibrateStick({ centerX: 2000, rangeX: 1350 });
console.log(pad.stick.direction, pad.stick.angle?.toFixed());
pad.resetStickCalibration();
pad.configureMouse({ sensitivity: 1.5 });
pad.on('mousemove', ({ dx, dy }) => console.log(dx, dy));
pad.on('batterychange', ({ percent }) => console.log(percent));
pad.configureMotion({ shakeThreshold: 2.5 });
pad.on('shake', motion => console.log(motion.tilt?.roll, motion.rotation.z));
pad.resetMotion();
await pair.vibrate(80, 0.5);
await pad.playRumblePattern('softPulse');
