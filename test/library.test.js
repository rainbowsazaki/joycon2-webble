import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import * as src from '../src/index.js';
import * as dist from '../dist/joycon2-webble.js';

test('単一JSの公開APIと振動サンプルが開発版と一致する', async () => {
  assert.deepEqual(Object.keys(dist), Object.keys(src));
  assert.equal(dist.default, dist.JoyCon2);
  const json = await readFile(new URL('../examples/rumble-patterns.json', import.meta.url), 'utf8');
  assert.deepEqual(JSON.parse(json), src.RUMBLE_JSON_EXAMPLES);
  for (const pattern of Object.values(src.RUMBLE_JSON_EXAMPLES)) {
    assert.deepEqual(dist.parseRumbleJson(pattern), src.parseRumbleJson(pattern));
  }
});

test('コマンドにヘッダーを付け、0x15 を拒否する', () => {
  assert.deepEqual([...src.buildCommandPacket(9, 7, [3])], [9, 0x91, 1, 7, 0, 1, 0, 0, 3]);
  assert.throws(() => src.buildCommandPacket(0x15, 0), /0x15/);
});

test('左右のスティックとボタンを読み分ける', () => {
  const view = new DataView(new ArrayBuffer(16));
  view.setUint8(4, 8);
  view.setUint8(6, 2);
  new Uint8Array(view.buffer, 10).set([0, 8, 128, 255, 15, 128]);
  const left = src.parseInputReport05(view, 'L');
  assert.equal(left.buttons.a, true);
  assert.equal(left.buttons.up, true);
  assert.equal(left.stick.x, 0);
  assert.equal(src.parseInputReport05(view, 'R').stick.x, 1);
});

test('振動パケットは最大3サンプルで連番は4ビットに収まる', () => {
  const packet = src.buildHdRumble2Packet([{}, {}, {}, {}], 17);
  assert.equal(packet.length, 17);
  assert.equal(packet[1], 0x71);
  assert.ok(packet.slice(2).every(byte => byte === 0));
});

test('繰り返しと休止を合計し、範囲外の振幅は拒否する', () => {
  const steps = [{ lowAmp: 0.5, durationMs: 25 }, { pauseMs: 20 }];
  const pattern = src.parseRumbleJson({ steps, repeat: 2, gapMs: 10 });
  assert.equal(pattern.totalDurationMs, 100);
  assert.equal(pattern.steps[1].isPause, true);
  assert.throws(() => src.parseRumbleJson([{ lowAmp: 2 }]), /lowAmp/);
});

test('配布用JSと型定義の先頭にルートのライセンス全文を収録する', async () => {
  const license = await readFile(new URL('../LICENSE', import.meta.url), 'utf8');
  assert.match(license, /^MIT License\n\nCopyright \(c\) 2026 rainbowsazaki\n/);
  for (const file of ['joycon2-webble.js', 'joycon2-webble.d.ts']) {
    const content = await readFile(new URL('../dist/' + file, import.meta.url), 'utf8');
    assert.ok(content.startsWith(`/*!\n${license.trimEnd()}\n*/\n`), file);
  }
});
