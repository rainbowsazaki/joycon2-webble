import { JoyCon2 } from './controller.js';

function key(side) {
  if (side === 'L') return 'left';
  if (side === 'R') return 'right';
  throw new RangeError('side は L または R を指定してください。');
}

// 左右それぞれのユーザー操作から connect を呼ぶ。接続状況は片側ごとに管理する。
export class JoyCon2Pair extends EventTarget {
  constructor() {
    super();
    this.left = null;
    this.right = null;
    this._pending = new Map();
    this._subscriptions = new Map();
  }

  get connected() {
    return Boolean(this.left?.connected && this.right?.connected);
  }

  on(type, listener) {
    if (typeof listener !== 'function') throw new TypeError('listener は関数で指定してください。');
    const handler = event => listener(event.detail);
    this.addEventListener(type, handler);
    return () => this.removeEventListener(type, handler);
  }

  async connect(side, options = {}) {
    const slot = key(side);
    if (this._pending.has(side)) return this._pending.get(side);
    if (this[slot]?.connected) return this[slot];
    const opening = this._open(side, slot, options);
    this._pending.set(side, opening);
    try {
      return await opening;
    } finally {
      this._pending.delete(side);
    }
  }

  async _open(side, slot, options) {
    const pad = await JoyCon2.connect({ ...options, side });
    if (pad.side !== side) {
      await pad.disconnect();
      throw new Error('指定した側と異なる Joy-Con 2 が選択されました。');
    }
    this._subscriptions.get(side)?.forEach(off => off());
    this[slot] = pad;
    const types = ['input', 'buttondown', 'buttonup', 'disconnect', 'error'];
    this._subscriptions.set(side, types.map(type => pad.on(type, detail => {
      const value = type === 'input' ? detail : { ...detail, side };
      this.dispatchEvent(new CustomEvent(type, { detail: value }));
    })));
    return pad;
  }

  isPressed(button) {
    return Boolean(this.left?.isPressed(button) || this.right?.isPressed(button));
  }

  async vibrate(durationMs = 300, strength = 1) {
    const pads = [this.left, this.right].filter(pad => pad?.connected);
    if (!pads.length) throw new Error('Joy-Con 2 is not connected.');
    await Promise.all(pads.map(pad => pad.vibrate(durationMs, strength)));
  }

  async disconnect(side) {
    if (side === undefined) {
      await Promise.all([this.disconnect('L'), this.disconnect('R')]);
      return;
    }
    const slot = key(side);
    if (this._pending.has(side)) await this._pending.get(side).catch(() => {});
    await this[slot]?.disconnect();
  }
}
