export function integer(value, name, max = 255, min = 0) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(`${name} は ${min}〜${max} の整数で指定してください。`);
  }
}

export function validateInput(side, deadzone) {
  if (side !== 'L' && side !== 'R') throw new RangeError('side は L または R を指定してください。');
  if (!Number.isFinite(deadzone) || deadzone < 0 || deadzone >= 1) {
    throw new RangeError('deadzone は 0 以上 1 未満で指定してください。');
  }
}

export function validateFlags(flags) {
  for (const [name, value] of Object.entries(flags)) {
    if (typeof value !== 'boolean') throw new TypeError(`${name} は真偽値で指定してください。`);
  }
}
