import type { DraftStorage } from '../../utils/draft';

export interface MockStorage extends DraftStorage {
  readonly data: Map<string, unknown>;
  readonly writes: { key: string; value: unknown }[];
  readonly removes: string[];
  setFailure: Error | null;
}

/** 内存 storage，模拟 wx.getStorageSync / setStorageSync / removeStorageSync。 */
export function createMockStorage(seed?: Record<string, unknown>): MockStorage {
  const data = new Map<string, unknown>(Object.entries(seed ?? {}));
  const writes: { key: string; value: unknown }[] = [];
  const removes: string[] = [];
  const storage: MockStorage = {
    data,
    writes,
    removes,
    setFailure: null,
    get(key: string) {
      return data.get(key);
    },
    set(key: string, value: unknown) {
      if (storage.setFailure) throw storage.setFailure;
      data.set(key, value);
      writes.push({ key, value });
    },
    remove(key: string) {
      data.delete(key);
      removes.push(key);
    },
  };
  return storage;
}

/** 假定时器：手动推进时间，验证 500ms 防抖。 */
export function createFakeTimers() {
  let seq = 0;
  const timers = new Map<number, { fn: () => void; at: number }>();
  let now = 0;
  return {
    now: () => now,
    setTimer: (fn: () => void, ms: number) => {
      const id = ++seq;
      timers.set(id, { fn, at: now + ms });
      return id;
    },
    clearTimer: (handle: unknown) => {
      timers.delete(handle as number);
    },
    advance(ms: number) {
      now += ms;
      for (const [id, t] of [...timers.entries()]) {
        if (t.at <= now) {
          timers.delete(id);
          t.fn();
        }
      }
    },
    pendingCount: () => timers.size,
  };
}
