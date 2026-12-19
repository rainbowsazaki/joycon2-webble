/**
 * Parse and validate a JSON string or JS object describing an HD Rumble 2 pattern.
 *
 * Supported formats:
 * 1) Object:
 *    {
 *      "name": "UIクリック",
 *      "repeat": 1,
 *      "gapMs": 0,
 *      "steps": [
 *        { "lowFreq": 160, "lowAmp": 0.15, "highFreq": 380, "highAmp": 0.45, "durationMs": 30 },
 *        { "pauseMs": 80 }
 *      ]
 *    }
 * 2) Array of steps directly: [ { ... }, { "pauseMs": 80 }, ... ]
 *
 * @param {string|object|Array<object>} input
 * @returns {{ name: string, repeat: number, gapMs: number, steps: Array<object>, totalDurationMs: number }}
 */
export function parseRumbleJson(input) {
  let raw = input;
  if (typeof input === 'string') {
    try {
      raw = JSON.parse(input);
    } catch (err) {
      throw new Error(`JSON構文エラー: ${err.message}`);
    }
  }

  let name = 'Custom Pattern';
  let repeat = 1;
  let gapMs = 0;
  let rawSteps;

  if (Array.isArray(raw)) {
    rawSteps = raw;
  } else if (raw && typeof raw === 'object') {
    if (typeof raw.name === 'string' && raw.name.trim()) name = raw.name.trim();
    if (raw.repeat !== undefined) {
      if (!Number.isInteger(raw.repeat) || raw.repeat < 1 || raw.repeat > 50) {
        throw new Error('repeat は 1〜50 の整数で指定してください。');
      }
      repeat = raw.repeat;
    }
    if (raw.gapMs !== undefined) {
      if (typeof raw.gapMs !== 'number' || !Number.isFinite(raw.gapMs) || raw.gapMs < 0 || raw.gapMs > 10000) {
        throw new Error('gapMs は 0〜10000 の数値で指定してください。');
      }
      gapMs = raw.gapMs;
    }
    rawSteps = raw.steps;
  }

  if (!Array.isArray(rawSteps) || rawSteps.length === 0) {
    throw new Error('steps は 1 件以上の配列である必要があります。');
  }

  const steps = rawSteps.map((step, idx) => {
    if (!step || typeof step !== 'object') {
      throw new Error(`steps[${idx}] はオブジェクトである必要があります。`);
    }
    if (step.pauseMs !== undefined) {
      const dur = Number(step.pauseMs);
      if (!Number.isFinite(dur) || dur < 10 || dur > 10000) {
        throw new Error(`steps[${idx}].pauseMs は 10〜10000 (ms) で指定してください。`);
      }
      return { lowFreq: 160, lowAmp: 0, highFreq: 320, highAmp: 0, durationMs: Math.round(dur), isPause: true };
    }

    const lowFreq = step.lowFreq !== undefined ? Number(step.lowFreq) : 160;
    const lowAmp = step.lowAmp !== undefined ? Number(step.lowAmp) : 0;
    const highFreq = step.highFreq !== undefined ? Number(step.highFreq) : 320;
    const highAmp = step.highAmp !== undefined ? Number(step.highAmp) : 0;
    const durationMs = step.durationMs !== undefined ? Number(step.durationMs) : 50;

    if (!Number.isFinite(lowFreq) || lowFreq < 0 || lowFreq > 16000) {
      throw new Error(`steps[${idx}].lowFreq は 0〜16000 Hz の範囲で指定してください。`);
    }
    if (!Number.isFinite(highFreq) || highFreq < 0 || highFreq > 16000) {
      throw new Error(`steps[${idx}].highFreq は 0〜16000 Hz の範囲で指定してください。`);
    }
    if (!Number.isFinite(lowAmp) || lowAmp < 0 || lowAmp > 1) {
      throw new Error(`steps[${idx}].lowAmp は 0〜1 の範囲で指定してください。`);
    }
    if (!Number.isFinite(highAmp) || highAmp < 0 || highAmp > 1) {
      throw new Error(`steps[${idx}].highAmp は 0〜1 の範囲で指定してください。`);
    }
    if (!Number.isFinite(durationMs) || durationMs < 15 || durationMs > 10000) {
      throw new Error(`steps[${idx}].durationMs は 15〜10000 (ms) で指定してください。`);
    }

    const isPause = lowAmp <= 0 && highAmp <= 0;
    return {
      lowFreq,
      lowAmp,
      highFreq,
      highAmp,
      durationMs: Math.round(durationMs),
      isPause,
    };
  });

  const singleDuration = steps.reduce((acc, s) => acc + s.durationMs, 0);
  const totalDurationMs = singleDuration * repeat + (repeat > 1 ? gapMs * (repeat - 1) : 0);

  return { name, repeat, gapMs, steps, totalDurationMs };
}

/**
 * Ready-to-use JSON vibration pattern examples for common tactile scenarios.
 */
export const RUMBLE_JSON_EXAMPLES = Object.freeze({
  uiClick: {
    name: 'UI クリック感（軽快）',
    repeat: 1,
    gapMs: 0,
    steps: [
      { lowFreq: 160, lowAmp: 0.15, highFreq: 380, highAmp: 0.45, durationMs: 25 },
    ],
  },
  hardTap: {
    name: '硬い衝突（コツッ）',
    repeat: 1,
    gapMs: 0,
    steps: [
      { lowFreq: 140, lowAmp: 0.35, highFreq: 450, highAmp: 0.55, durationMs: 35 },
    ],
  },
  heavyImpact: {
    name: '重い着地・爆発（3段階減衰）',
    repeat: 1,
    gapMs: 0,
    steps: [
      { lowFreq: 55, lowAmp: 0.80, highFreq: 160, highAmp: 0.18, durationMs: 80 },
      { lowFreq: 75, lowAmp: 0.45, highFreq: 210, highAmp: 0.15, durationMs: 100 },
      { lowFreq: 100, lowAmp: 0.15, highFreq: 250, highAmp: 0.05, durationMs: 90 },
    ],
  },
  heartbeat: {
    name: '鼓動・ドキドキ（2回リピート）',
    repeat: 2,
    gapMs: 360,
    steps: [
      { lowFreq: 55, lowAmp: 0.68, highFreq: 120, highAmp: 0.12, durationMs: 85 },
      { pauseMs: 110 },
      { lowFreq: 70, lowAmp: 0.48, highFreq: 150, highAmp: 0.08, durationMs: 70 },
    ],
  },
  errorBuzz: {
    name: 'エラー・拒否（ブブッ）',
    repeat: 1,
    gapMs: 0,
    steps: [
      { lowFreq: 110, lowAmp: 0.45, highFreq: 220, highAmp: 0.25, durationMs: 60 },
      { pauseMs: 60 },
      { lowFreq: 110, lowAmp: 0.45, highFreq: 220, highAmp: 0.25, durationMs: 65 },
    ],
  },
  dialScroll: {
    name: 'ダイヤル・目盛りスクロール（5目盛り）',
    repeat: 5,
    gapMs: 55,
    steps: [
      { lowFreq: 160, lowAmp: 0.12, highFreq: 340, highAmp: 0.32, durationMs: 20 },
    ],
  },
  success: {
    name: '決定（短い上昇音）',
    steps: [
      { lowFreq: 160, lowAmp: 0.18, highFreq: 320, highAmp: 0.25, durationMs: 40 },
      { pauseMs: 25 },
      { lowFreq: 240, lowAmp: 0.12, highFreq: 480, highAmp: 0.36, durationMs: 65 },
    ],
  },
  countdown: {
    name: 'カウントダウン（3回）',
    repeat: 3,
    gapMs: 940,
    steps: [{ lowFreq: 140, lowAmp: 0.18, highFreq: 400, highAmp: 0.3, durationMs: 60 }],
  },
  softPulse: {
    name: 'ゆるやかな脈動',
    steps: [0.08, 0.16, 0.28, 0.4, 0.28, 0.16, 0.08].map(lowAmp => ({
      lowFreq: 110, lowAmp, highFreq: 220, highAmp: lowAmp / 3, durationMs: 60,
    })),
  },
  coinChime: {
    name: 'アイテム取得（音階上昇）',
    repeat: 1,
    gapMs: 0,
    steps: [
      { lowFreq: 220, lowAmp: 0.18, highFreq: 440, highAmp: 0.35, durationMs: 55 },
      { lowFreq: 294, lowAmp: 0.18, highFreq: 587, highAmp: 0.38, durationMs: 55 },
      { lowFreq: 440, lowAmp: 0.15, highFreq: 880, highAmp: 0.42, durationMs: 95 },
    ],
  },
});

/**
 * Legacy preset shorthand map (step arrays).
 */
export const RUMBLE_PRESETS = Object.freeze({
  click: RUMBLE_JSON_EXAMPLES.uiClick.steps,
  doubleTap: [
    { lowFreq: 150, lowAmp: 0.3, highFreq: 340, highAmp: 0.65, durationMs: 35 },
    { lowFreq: 160, lowAmp: 0, highFreq: 320, highAmp: 0, durationMs: 65 },
    { lowFreq: 170, lowAmp: 0.35, highFreq: 420, highAmp: 0.75, durationMs: 40 },
  ],
  heartbeat: RUMBLE_JSON_EXAMPLES.heartbeat.steps,
  ringtone: [
    { lowFreq: 160, lowAmp: 0.4, highFreq: 320, highAmp: 0.5, durationMs: 180 },
    { lowFreq: 160, lowAmp: 0, highFreq: 320, highAmp: 0, durationMs: 100 },
    { lowFreq: 160, lowAmp: 0.4, highFreq: 320, highAmp: 0.5, durationMs: 180 },
  ],
  impact: RUMBLE_JSON_EXAMPLES.heavyImpact.steps,
  sweepUp: RUMBLE_JSON_EXAMPLES.coinChime.steps,
});
