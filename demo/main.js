import JoyCon2, {
  RUMBLE_JSON_EXAMPLES, parseRumbleJson, hzToRumbleCode,
  buildHdRumble2Packet, buildCommandPacket,
} from '../src/index.js';

const state = {
  controller: null, simMode: false, side: 'L', seq: 0,
  rumbleActive: false, rumbleLooping: false, activeSample: null,
  rumbleTimer: null, rumbleStopTimeout: null, patternToken: null,
  simTimer: null,
  packetCount: 0, lastRateTs: performance.now(),
  audioCtx: null, oscLow: null, oscHigh: null, gainLow: null, gainHigh: null,
  wavePhase: 0, activeExampleKey: 'heavyImpact', playingStepIdx: -1,
};

const BUTTON_LABELS = {
  up: 'Up', down: 'Down', left: 'Left', right: 'Right', l: 'L', zl: 'ZL',
  lSl: 'L_SL', lSr: 'L_SR', minus: 'Minus', capture: 'Capture', lStick: 'LStick', gl: 'GL',
  a: 'A', b: 'B', x: 'X', y: 'Y', r: 'R', zr: 'ZR', rSl: 'R_SL', rSr: 'R_SR',
  plus: 'Plus', home: 'Home', c: 'C', rStick: 'RStick', gr: 'GR',
};
const BUTTON_NAMES = Object.keys(BUTTON_LABELS);

const $ = (id) => document.getElementById(id);
const els = {
  supportBadge: $('supportBadge'), connectLBtn: $('connectLBtn'), connectRBtn: $('connectRBtn'),
  simToggleBtn: $('simToggleBtn'), disconnectBtn: $('disconnectBtn'), statusDot: $('statusDot'),
  statusText: $('statusText'), bluefyToggle: $('bluefyToggle'), rateReadout: $('rateReadout'),
  jsonPlayBtn: $('jsonPlayBtn'), jsonStopBtn: $('jsonStopBtn'), jsonFormatBtn: $('jsonFormatBtn'),
  jsonCopyBtn: $('jsonCopyBtn'), jsonExampleBar: $('jsonExampleBar'), jsonEditor: $('jsonEditor'),
  jsonValidationBar: $('jsonValidationBar'), jsonStepStatus: $('jsonStepStatus'), jsonTimeline: $('jsonTimeline'),
  audioPreviewToggle: $('audioPreviewToggle'), waveCanvas: $('waveCanvas'), combinedAmpLabel: $('combinedAmpLabel'),
  lowFreqSlider: $('lowFreqSlider'), lowAmpSlider: $('lowAmpSlider'), highFreqSlider: $('highFreqSlider'),
  highAmpSlider: $('highAmpSlider'), lowFreqVal: $('lowFreqVal'), lowAmpVal: $('lowAmpVal'),
  highFreqVal: $('highFreqVal'), highAmpVal: $('highAmpVal'), lowCodeBadge: $('lowCodeBadge'),
  highCodeBadge: $('highCodeBadge'), rumbleHoldBtn: $('rumbleHoldBtn'), rumblePulseBtn: $('rumblePulseBtn'),
  rumbleLoopBtn: $('rumbleLoopBtn'), rumbleStopBtn: $('rumbleStopBtn'), builtInVibBtn: $('builtInVibBtn'),
  packetHex: $('packetHex'), vibUuidLabel: $('vibUuidLabel'), batteryBadge: $('batteryBadge'),
  featImu: $('featImu'), featMouse: $('featMouse'), featMag: $('featMag'), applyFeatBtn: $('applyFeatBtn'),
  stickCanvas: $('stickCanvas'), stickXVal: $('stickXVal'), stickYVal: $('stickYVal'),
  counterVal: $('counterVal'), mouseVal: $('mouseVal'), buttonGrid: $('buttonGrid'), tempVal: $('tempVal'),
  axVal: $('axVal'), ayVal: $('ayVal'), azVal: $('azVal'), gxVal: $('gxVal'), gyVal: $('gyVal'), gzVal: $('gzVal'),
};

const buttonEls = {};
BUTTON_NAMES.forEach((name) => {
  const span = document.createElement('span');
  span.className = 'pill';
  span.textContent = BUTTON_LABELS[name];
  els.buttonGrid.appendChild(span);
  buttonEls[name] = span;
});

function renderExampleButtons() {
  els.jsonExampleBar.replaceChildren();
  for (const [key, pattern] of Object.entries(RUMBLE_JSON_EXAMPLES)) {
    const btn = document.createElement('button');
    btn.className = state.activeExampleKey === key ? 'btn-chip active' : 'btn-chip';
    btn.textContent = pattern.name;
    btn.addEventListener('click', () => loadJsonExample(key));
    els.jsonExampleBar.appendChild(btn);
  }
}

function loadJsonExample(key) {
  const pattern = RUMBLE_JSON_EXAMPLES[key];
  if (!pattern) return;
  state.activeExampleKey = key;
  els.jsonEditor.value = JSON.stringify(pattern, null, 2);
  renderExampleButtons();
  validateAndRenderJsonTimeline(-1);
}

function validateAndRenderJsonTimeline(activeIdx) {
  try {
    const parsed = parseRumbleJson(els.jsonEditor.value);
    els.jsonValidationBar.textContent = '有効なJSON — 「' + parsed.name + '」 / ' + parsed.steps.length + 'ステップ × ' + parsed.repeat + '回（合計 ' + parsed.totalDurationMs + ' ms）';
    els.jsonValidationBar.style.color = '#6ee7b7';
    els.jsonTimeline.replaceChildren();
    parsed.steps.forEach((s, idx) => {
      const row = document.createElement('div');
      row.className = idx === activeIdx ? 'step-row playing' : 'step-row';
      const left = document.createElement('span');
      left.textContent = s.isPause
        ? '#' + (idx + 1) + ' 無音 (pause)'
        : '#' + (idx + 1) + ' L:' + Math.round(s.lowFreq) + 'Hz(' + Math.round(s.lowAmp * 100) + '%) / H:' + Math.round(s.highFreq) + 'Hz(' + Math.round(s.highAmp * 100) + '%)';
      const right = document.createElement('span');
      right.textContent = s.durationMs + 'ms';
      row.appendChild(left);
      row.appendChild(right);
      els.jsonTimeline.appendChild(row);
    });
    return parsed;
  } catch (err) {
    els.jsonValidationBar.textContent = err.message;
    els.jsonValidationBar.style.color = '#fda4af';
    const errDiv = document.createElement('div');
    errDiv.style.color = '#fda4af';
    errDiv.textContent = 'JSONを修正するとステップ構成が表示されます';
    els.jsonTimeline.replaceChildren(errDiv);
    return null;
  }
}

if (navigator.bluetooth) {
  els.supportBadge.textContent = 'Web Bluetooth 利用可能';
  els.supportBadge.className = 'badge badge-ok';
} else {
  els.supportBadge.textContent = 'Web Bluetooth 非対応（シミュレーション可）';
  els.supportBadge.className = 'badge badge-warn';
}

function setStatus(text, color) {
  els.statusText.textContent = text;
  els.statusDot.className = 'dot ' + (color || '');
}

function getSliderSample() {
  return {
    lowFreq: Number(els.lowFreqSlider.value),
    lowAmp: Number(els.lowAmpSlider.value) / 100,
    highFreq: Number(els.highFreqSlider.value),
    highAmp: Number(els.highAmpSlider.value) / 100,
  };
}

function formatHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(' ');
}

function updateRumbleInspector(sampleOverride) {
  const s = sampleOverride || getSliderSample();
  els.lowFreqVal.textContent = Math.round(s.lowFreq) + ' Hz';
  els.lowAmpVal.textContent = Math.round(s.lowAmp * 100) + '%';
  els.highFreqVal.textContent = Math.round(s.highFreq) + ' Hz';
  els.highAmpVal.textContent = Math.round(s.highAmp * 100) + '%';
  els.lowCodeBadge.textContent = 'code: ' + hzToRumbleCode(s.lowFreq);
  els.highCodeBadge.textContent = 'code: ' + hzToRumbleCode(s.highFreq);
  const sumPct = Math.round((s.lowAmp + s.highAmp) * 100);
  els.combinedAmpLabel.textContent = sumPct > 98 ? '合成振幅: ' + sumPct + '% → 98%に自動正規化' : '合成振幅: ' + sumPct + '% (上限98%)';
  els.packetHex.textContent = formatHex(buildHdRumble2Packet([s, s, s], state.seq));
  els.vibUuidLabel.textContent = state.side === 'R' ? 'fa19b0fb-...c149 (Joy-Con 2 R)' : '289326cb-...8241 (Joy-Con 2 L)';
}

function updateAudioPreview(active, sample) {
  if (!els.audioPreviewToggle.checked || !active) {
    if (state.gainLow) state.gainLow.gain.setTargetAtTime(0, state.audioCtx.currentTime, 0.015);
    if (state.gainHigh) state.gainHigh.gain.setTargetAtTime(0, state.audioCtx.currentTime, 0.015);
    return;
  }
  if (!state.audioCtx) {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    state.audioCtx = new Ctx();
    state.oscLow = state.audioCtx.createOscillator();
    state.oscHigh = state.audioCtx.createOscillator();
    state.gainLow = state.audioCtx.createGain();
    state.gainHigh = state.audioCtx.createGain();
    state.oscLow.type = 'sine'; state.oscHigh.type = 'sine';
    state.gainLow.gain.value = 0; state.gainHigh.gain.value = 0;
    state.oscLow.connect(state.gainLow).connect(state.audioCtx.destination);
    state.oscHigh.connect(state.gainHigh).connect(state.audioCtx.destination);
    state.oscLow.start(); state.oscHigh.start();
  }
  if (state.audioCtx.state === 'suspended') state.audioCtx.resume().catch(() => {});
  const now = state.audioCtx.currentTime;
  state.oscLow.frequency.setTargetAtTime(Math.max(20, sample.lowFreq), now, 0.01);
  state.oscHigh.frequency.setTargetAtTime(Math.max(20, sample.highFreq), now, 0.01);
  state.gainLow.gain.setTargetAtTime(sample.lowAmp * 0.12, now, 0.015);
  state.gainHigh.gain.setTargetAtTime(sample.highAmp * 0.09, now, 0.015);
}

function showWriteError(error) {
  setStatus('通信エラー: ' + error.message, 'red');
}

async function sendRumbleSample(sample) {
  const seq = state.seq;
  state.seq = (seq + 1) & 0x0f;
  const packet = state.controller
    ? await state.controller.sendRumblePacket(sample)
    : buildHdRumble2Packet([sample, sample, sample], seq);
  els.packetHex.textContent = formatHex(packet);
}

function stopRumbleLoopOnly() {
  if (state.rumbleTimer) { clearInterval(state.rumbleTimer); state.rumbleTimer = null; }
  if (state.rumbleStopTimeout) { clearTimeout(state.rumbleStopTimeout); state.rumbleStopTimeout = null; }
}

function clearRumbleTimers() {
  if (state.patternToken) { state.patternToken.aborted = true; state.patternToken = null; }
  stopRumbleLoopOnly();
}

function startRumbleLoopOnly(sampleProvider) {
  stopRumbleLoopOnly();
  state.rumbleActive = true;
  let sending = false;
  const tick = () => {
    const s = typeof sampleProvider === 'function' ? sampleProvider() : sampleProvider;
    state.activeSample = s;
    updateAudioPreview(true, s);
    if (sending) return;
    sending = true;
    sendRumbleSample(s).catch(error => {
      if (state.rumbleTimer !== timer) return;
      stopRumble();
      showWriteError(error);
    }).finally(() => { sending = false; });
  };
  const timer = setInterval(tick, 15);
  state.rumbleTimer = timer;
  tick();
}

async function startRumble(sampleProvider, durationMs) {
  clearRumbleTimers();
  startRumbleLoopOnly(sampleProvider);
  if (durationMs > 0) state.rumbleStopTimeout = setTimeout(() => { stopRumble(); }, durationMs);
}

async function stopRumble() {
  clearRumbleTimers();
  state.rumbleActive = false;
  state.rumbleLooping = false;
  state.activeSample = null;
  state.playingStepIdx = -1;
  els.jsonStepStatus.textContent = '待機中';
  validateAndRenderJsonTimeline(-1);
  els.rumbleLoopBtn.textContent = '連続振動 ON';
  els.rumbleLoopBtn.className = '';
  updateAudioPreview(false, { lowFreq: 160, lowAmp: 0, highFreq: 320, highAmp: 0 });
  try {
    await sendRumbleSample({ lowFreq: 160, lowAmp: 0, highFreq: 320, highAmp: 0 });
    return true;
  } catch (error) {
    showWriteError(error);
    return false;
  }
}

async function sendPause(sample) {
  try {
    await sendRumbleSample(sample);
    return true;
  } catch (error) {
    await stopRumble();
    showWriteError(error);
    return false;
  }
}

async function playJsonEditorPattern() {
  const pattern = validateAndRenderJsonTimeline(-1);
  if (!pattern) { setStatus('JSONにエラーがあるため再生できません。', 'red'); return; }
  if (!await stopRumble()) return;
  const token = { aborted: false };
  state.patternToken = token;

  for (let loop = 0; loop < pattern.repeat; loop++) {
    if (token.aborted) break;
    for (let i = 0; i < pattern.steps.length; i++) {
      if (token.aborted) break;
      const step = pattern.steps[i];
      state.playingStepIdx = i;
      els.jsonStepStatus.textContent = '再生中 (' + (loop + 1) + '/' + pattern.repeat + ') Step ' + (i + 1) + '/' + pattern.steps.length;
      validateAndRenderJsonTimeline(i);
      if (step.isPause) {
        stopRumbleLoopOnly();
        state.rumbleActive = false;
        state.activeSample = step;
        updateAudioPreview(false, step);
        if (!await sendPause(step)) return;
      } else {
        startRumbleLoopOnly(step);
      }
      await new Promise((r) => setTimeout(r, step.durationMs));
    }
    if (loop < pattern.repeat - 1 && pattern.gapMs > 0 && !token.aborted) {
      stopRumbleLoopOnly();
      state.rumbleActive = false;
      els.jsonStepStatus.textContent = 'インターバル待機 (' + pattern.gapMs + 'ms)';
      validateAndRenderJsonTimeline(-1);
      const silence = { lowFreq: 160, lowAmp: 0, highFreq: 320, highAmp: 0 };
      state.activeSample = silence;
      updateAudioPreview(false, silence);
      if (!await sendPause(silence)) return;
      await new Promise((r) => setTimeout(r, pattern.gapMs));
    }
  }
  if (!token.aborted) {
    if (!await stopRumble()) return;
    setStatus('JSONパターン「' + pattern.name + '」の再生を完了しました', state.controller ? 'green' : 'amber');
  }
}

function setConnectDisabled(disabled) {
  els.connectLBtn.disabled = els.connectRBtn.disabled = disabled;
  els.simToggleBtn.disabled = disabled;
}

async function connectJoyCon(side) {
  if (!JoyCon2.isSupported()) {
    setStatus('このブラウザは Web Bluetooth API に非対応です。Chrome / Edge をお使いください。', 'red');
    return;
  }
  stopSimulation();
  setConnectDisabled(true);
  setStatus('Joy-Con 2 (' + side + ') を検索中... シンクロボタンを押してください', 'amber');
  try {
    const controller = await JoyCon2.connect({
      side,
      useNameFilter: els.bluefyToggle.checked,
      enableImu: els.featImu.checked,
      enableMouse: els.featMouse.checked,
      enableMagnetometer: els.featMag.checked,
    });
    state.controller = controller;
    state.side = controller.side;
    state.seq = 0;
    controller.on('input', renderTelemetry);
    controller.on('error', ({ error }) => showWriteError(error));
    controller.addEventListener('disconnect', onDisconnected, { once: true });
    els.disconnectBtn.disabled = false;
    updateRumbleInspector();
    setStatus('接続完了: ' + (controller.device.name || 'Joy-Con 2 (' + state.side + ')'), 'green');
  } catch (err) {
    setConnectDisabled(false);
    setStatus('接続キャンセルまたはエラー: ' + err.message, 'red');
  }
}

async function applyFeatureFlags() {
  if (!state.controller) {
    setStatus('センサー設定は接続時に適用します', 'amber');
    return;
  }
  try {
    const mask = await state.controller.enableFeatures({
      imu: els.featImu.checked,
      mouse: els.featMouse.checked,
      magnetometer: els.featMag.checked,
    });
    setStatus('センサー設定を適用しました (mask: 0x' + mask.toString(16).padStart(2, '0') + ')', 'green');
  } catch (err) {
    setStatus('センサー設定エラー: ' + err.message, 'red');
  }
}

function onDisconnected() {
  state.controller = null;
  stopRumble();
  setConnectDisabled(false);
  els.disconnectBtn.disabled = true;
  setStatus('切断されました（再接続する場合は30秒ほど待つと安定します）', '');
}

async function disconnectAll() {
  stopSimulation();
  clearRumbleTimers();
  if (state.controller) await state.controller.disconnect().catch(showWriteError);
  else onDisconnected();
}

function startSimulation() {
  if (state.simMode) return;
  state.simMode = true;
  els.simToggleBtn.textContent = 'シミュレーション: ON';
  els.simToggleBtn.className = 'btn-emerald';
  els.disconnectBtn.disabled = false;
  setStatus('シミュレーション稼働中 — JSONパターン再生・波形・Web Audioプレビューを試せます', 'green');
  let t = 0;
  state.simTimer = setInterval(() => {
    t += 0.08;
    const buttons = {};
    if (Math.sin(t * 2) > 0.75) buttons.a = true;
    if (Math.cos(t * 1.5) > 0.8) buttons.zr = true;
    if (state.rumbleActive) buttons.l = true;
    renderTelemetry({
      counter: Math.floor(t * 100), buttons,
      stick: { x: Math.sin(t) * 0.75, y: Math.cos(t * 0.8) * 0.75 },
      mouse: { x: Math.round(500 + Math.sin(t) * 120), y: Math.round(300 + Math.cos(t) * 80), onSurface: Math.sin(t * 0.5) > 0 },
      battery: { voltageMv: 3980, charging: false, percent: 80 },
      imu: { temperatureC: 31.4, accel: { x: Math.sin(t) * 0.25, y: Math.cos(t) * 0.2, z: 0.98 }, gyro: { x: Math.cos(t * 2) * 18, y: Math.sin(t * 1.7) * 24, z: Math.sin(t) * 12 } },
    });
  }, 30);
}

function stopSimulation() {
  if (!state.simMode) return;
  state.simMode = false;
  clearInterval(state.simTimer); state.simTimer = null;
  els.simToggleBtn.textContent = 'シミュレーション: OFF';
  els.simToggleBtn.className = '';
  if (!state.controller) { els.disconnectBtn.disabled = true; setStatus('シミュレーション停止', ''); }
}

function renderTelemetry(data) {
  state.packetCount++;
  const now = performance.now();
  if (now - state.lastRateTs >= 1000) { els.rateReadout.textContent = state.packetCount + ' Hz'; state.packetCount = 0; state.lastRateTs = now; }
  els.counterVal.textContent = String(data.counter);
  els.stickXVal.textContent = data.stick.x.toFixed(3);
  els.stickYVal.textContent = data.stick.y.toFixed(3);
  els.mouseVal.textContent = data.mouse.x + ', ' + data.mouse.y + ' (' + (data.mouse.onSurface ? '接地' : '浮上') + ')';
  const { voltageMv, charging, percent: pct } = data.battery;
  if (voltageMv > 0) {
    els.batteryBadge.textContent = 'バッテリー: ' + pct + '% (' + (voltageMv / 1000).toFixed(2) + 'V' + (charging ? ' ⚡' : '') + ')';
  }
  if (data.imu.temperatureC !== null) els.tempVal.textContent = '温度: ' + data.imu.temperatureC.toFixed(1) + ' °C';
  els.axVal.textContent = data.imu.accel.x.toFixed(3);
  els.ayVal.textContent = data.imu.accel.y.toFixed(3);
  els.azVal.textContent = data.imu.accel.z.toFixed(3);
  els.gxVal.textContent = data.imu.gyro.x.toFixed(2);
  els.gyVal.textContent = data.imu.gyro.y.toFixed(2);
  els.gzVal.textContent = data.imu.gyro.z.toFixed(2);
  for (const name of BUTTON_NAMES) buttonEls[name].classList.toggle('active', Boolean(data.buttons[name]));
  drawStick(data.stick.x, data.stick.y);
}

function drawStick(x, y) {
  const ctx = els.stickCanvas.getContext('2d');
  const w = els.stickCanvas.width, h = els.stickCanvas.height, cx = w / 2, cy = h / 2, r = 40;
  ctx.clearRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(148,163,184,0.25)'; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(cx - r, cy); ctx.lineTo(cx + r, cy); ctx.moveTo(cx, cy - r); ctx.lineTo(cx, cy + r); ctx.stroke();
  ctx.fillStyle = '#38bdf8';
  ctx.beginPath(); ctx.arc(cx + x * (r - 6), cy - y * (r - 6), 6.5, 0, Math.PI * 2); ctx.fill();
}

function drawWaveLoop() {
  const canvas = els.waveCanvas;
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  if (rect.width > 0 && canvas.width !== Math.round(rect.width * dpr)) {
    canvas.width = Math.round(rect.width * dpr);
    canvas.height = Math.round(rect.height * dpr);
  }
  const ctx = canvas.getContext('2d');
  const w = canvas.width, h = canvas.height;
  ctx.clearRect(0, 0, w, h);
  ctx.strokeStyle = 'rgba(148,163,184,0.2)'; ctx.lineWidth = 1 * dpr;
  ctx.beginPath(); ctx.moveTo(0, h / 2); ctx.lineTo(w, h / 2); ctx.stroke();
  const s = state.activeSample || getSliderSample();
  let lAmp = s.lowAmp || 0, hAmp = s.highAmp || 0;
  if (lAmp + hAmp > 0.98) { const sc = 0.98 / (lAmp + hAmp); lAmp *= sc; hAmp *= sc; }
  if (state.rumbleActive) state.wavePhase += 0.25;
  ctx.strokeStyle = state.rumbleActive ? '#fbbf24' : '#38bdf8';
  ctx.lineWidth = 2 * dpr;
  ctx.beginPath();
  const samples = 220;
  for (let i = 0; i <= samples; i++) {
    const t = (i / samples) * 0.03;
    const yNorm = lAmp * Math.sin(2 * Math.PI * (s.lowFreq || 160) * t + state.wavePhase) + hAmp * Math.sin(2 * Math.PI * (s.highFreq || 320) * t + state.wavePhase * 1.3);
    const px = (i / samples) * w, py = h / 2 - yNorm * (h * 0.42);
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.stroke();
  requestAnimationFrame(drawWaveLoop);
}

els.connectLBtn.addEventListener('click', () => connectJoyCon('L'));
els.connectRBtn.addEventListener('click', () => connectJoyCon('R'));
els.disconnectBtn.addEventListener('click', disconnectAll);
els.simToggleBtn.addEventListener('click', () => { if (state.simMode) stopSimulation(); else startSimulation(); });
els.jsonEditor.addEventListener('input', () => validateAndRenderJsonTimeline(state.playingStepIdx));
els.jsonPlayBtn.addEventListener('click', playJsonEditorPattern);
els.jsonStopBtn.addEventListener('click', stopRumble);
els.jsonFormatBtn.addEventListener('click', () => {
  try { els.jsonEditor.value = JSON.stringify(JSON.parse(els.jsonEditor.value), null, 2); validateAndRenderJsonTimeline(state.playingStepIdx); }
  catch (err) { setStatus('JSON整形エラー: ' + err.message, 'red'); }
});
els.jsonCopyBtn.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(els.jsonEditor.value);
    setStatus('JSONパターンをクリップボードにコピーしました', 'green');
  } catch {
    els.jsonEditor.select();
    setStatus('JSONテキストを選択しました（Cmd/Ctrl+C でコピーできます）', 'amber');
  }
});
[els.lowFreqSlider, els.lowAmpSlider, els.highFreqSlider, els.highAmpSlider].forEach((sl) => sl.addEventListener('input', () => updateRumbleInspector()));
els.rumbleHoldBtn.addEventListener('pointerdown', () => startRumble(getSliderSample, 0));
['pointerup', 'pointerleave', 'pointercancel'].forEach((ev) => els.rumbleHoldBtn.addEventListener(ev, () => { if (!state.rumbleLooping) stopRumble(); }));
els.rumblePulseBtn.addEventListener('click', () => startRumble(getSliderSample, 400));
els.rumbleLoopBtn.addEventListener('click', () => {
  if (state.rumbleLooping) stopRumble();
  else {
    state.rumbleLooping = true;
    els.rumbleLoopBtn.textContent = '連続振動 停止';
    els.rumbleLoopBtn.className = 'btn-rose';
    startRumble(getSliderSample, 0);
  }
});
els.rumbleStopBtn.addEventListener('click', stopRumble);
els.builtInVibBtn.addEventListener('click', async () => {
  try {
    const pkt = state.controller ? await state.controller.playBuiltInVibration() : buildCommandPacket(0x0a, 0x02, [0x03, 0, 0, 0]);
    els.packetHex.textContent = 'CMD 0x0A: ' + formatHex(pkt);
    setStatus(state.controller ? '内蔵接続バイブ (0x0A / 0x02) を送信しました' : '内蔵接続バイブパケット生成済み（実機接続時に振動します）', state.controller ? 'green' : 'amber');
  } catch (err) { setStatus('送信エラー: ' + err.message, 'red'); }
});
document.querySelectorAll('.led-btn').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const mask = Number(btn.dataset.led);
    document.querySelectorAll('.led-btn').forEach((b) => { b.className = 'led-btn btn-chip'; });
    btn.className = 'led-btn btn-chip active';
    await state.controller?.setPlayerLed(mask).catch(showWriteError);
  });
});
els.applyFeatBtn.addEventListener('click', applyFeatureFlags);

loadJsonExample('heavyImpact');
updateRumbleInspector();
drawStick(0, 0);
requestAnimationFrame(drawWaveLoop);
