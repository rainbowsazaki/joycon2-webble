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
