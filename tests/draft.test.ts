import { describe, expect, it } from 'vitest';
import {
  DRAFT_DEBOUNCE_MS,
  clearDraft,
  createDraftWriter,
  createWxStorage,
  draftKey,
  loadDraft,
  saveDraftNow,
} from '../utils/draft';
import { createFakeTimers, createMockStorage } from './helpers/mock-storage';

const EVENT = 'evt-demo-001';
const USER = 'u-demo-7f3a';

/** 构造一份结构合法但 answers 被篡改的草稿。 */
function withAnswers(answers: unknown) {
  return createMockStorage({
    [draftKey(EVENT, USER)]: { version: 1, event_id: EVENT, user_id: USER, answers, saved_at: 0 },
  });
}

describe('AC2 草稿暂存与恢复', () => {
  it('AC2-1 作答后落盘，重新进入页面时能读回同一份答案', () => {
    const storage = createMockStorage();
    const answers = { q_overall: 5, q_topic: 'supply', q_needs: ['buyer', 'fund'], q_comment: '希望增加圆桌环节' };

    saveDraftNow(storage, EVENT, USER, answers, 1_700_000_000_000);
    // 模拟「退出页面 → 再次进入」：只保留 storage，页面实例全部重建
    const restored = loadDraft(storage, EVENT, USER);

    expect(restored).toEqual(answers);
    expect(restored?.q_overall).toBe(5);
    expect(restored?.q_needs).toEqual(['buyer', 'fund']);
  });

  it('AC2-2 草稿 key 同时含 event_id 与用户 id，不同活动/不同用户互不串稿', () => {
    const storage = createMockStorage();
    saveDraftNow(storage, EVENT, USER, { q_topic: 'supply' });

    expect(draftKey(EVENT, USER)).toBe('survey_draft:' + EVENT + ':' + USER);
    expect(loadDraft(storage, 'evt-demo-closed', USER)).toBeNull();
    expect(loadDraft(storage, EVENT, 'u-other')).toBeNull();
    expect(loadDraft(storage, EVENT, USER)).toEqual({ q_topic: 'supply' });
  });

  it('AC2-3 提交成功后清除草稿，再次进入不再恢复旧答案', () => {
    const storage = createMockStorage();
    saveDraftNow(storage, EVENT, USER, { q_overall: 4 });
    expect(loadDraft(storage, EVENT, USER)).toEqual({ q_overall: 4 });

    clearDraft(storage, EVENT, USER);

    expect(loadDraft(storage, EVENT, USER)).toBeNull();
    expect(storage.removes).toEqual([draftKey(EVENT, USER)]);
    expect(storage.data.has(draftKey(EVENT, USER))).toBe(false);
  });

  it('AC2-4 版本号或结构不匹配的脏草稿按无草稿处理', () => {
    const storage = createMockStorage({
      [draftKey(EVENT, USER)]: { version: 0, event_id: EVENT, user_id: USER, answers: { q_overall: 1 }, saved_at: 0 },
    });
    expect(loadDraft(storage, EVENT, USER)).toBeNull();

    const broken = createMockStorage({ [draftKey(EVENT, USER)]: 'not-an-object' });
    expect(loadDraft(broken, EVENT, USER)).toBeNull();
  });

  it('AC2-5 作答后 500ms 防抖：连续 5 次作答只写 1 次，且写的是最后一版', () => {
    const storage = createMockStorage();
    const clock = createFakeTimers();
    const writer = createDraftWriter({
      storage,
      eventId: EVENT,
      userId: USER,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      now: clock.now,
    });

    for (let i = 1; i <= 5; i += 1) {
      writer.schedule({ q_overall: i });
      clock.advance(100); // 每次间隔 100ms，5 次共 500ms 内都不该落盘
    }

    expect(DRAFT_DEBOUNCE_MS).toBe(500);
    expect(storage.writes).toHaveLength(0);
    expect(writer.pending()).toBe(true);

    clock.advance(500); // 距最后一次作答满 500ms
    expect(storage.writes).toHaveLength(1);
    expect(loadDraft(storage, EVENT, USER)).toEqual({ q_overall: 5 });
    expect(writer.pending()).toBe(false);
  });

  it('AC2-6 flush 立即落盘（页面 onHide 场景），cancel 则放弃', () => {
    const storage = createMockStorage();
    const clock = createFakeTimers();
    const writer = createDraftWriter({
      storage,
      eventId: EVENT,
      userId: USER,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      now: clock.now,
    });

    writer.schedule({ q_overall: 3 });
    writer.flush();
    expect(storage.writes).toHaveLength(1);
    expect(clock.pendingCount()).toBe(0);

    writer.schedule({ q_overall: 2 });
    writer.cancel();
    clock.advance(1000);
    expect(storage.writes).toHaveLength(1);
    expect(loadDraft(storage, EVENT, USER)).toEqual({ q_overall: 3 });
  });

  it('AC2-7 wx 存储适配层把 getStorageSync 的空串归一成 undefined', () => {
    const store = new Map<string, unknown>([['empty', ''], ['value', { v: 1 }]]);
    const wxLike = {
      getStorageSync: (key: string) => (store.has(key) ? store.get(key) : ''),
      setStorageSync: (key: string, value: unknown) => void store.set(key, value),
      removeStorageSync: (key: string) => void store.delete(key),
    };
    const storage = createWxStorage(wxLike);

    expect(storage.get('missing')).toBeUndefined();
    expect(storage.get('empty')).toBeUndefined();
    expect(storage.get('value')).toEqual({ v: 1 });
  });

  it('AC2-8 被篡改的草稿逐字段清洗：只保留合法值，对象与非有限数一律丢弃', () => {
    const restored = loadDraft(withAnswers({ q1: { evil: 1 }, q2: 'ok', q3: 1e999 }), EVENT, USER);

    expect(restored).toEqual({ q2: 'ok' });
    expect(restored).not.toHaveProperty('q1');
    expect(restored).not.toHaveProperty('q3');
  });

  it('AC2-9 超长字符串与超长数组不进入答案，其余字段照常恢复', () => {
    const storage = withAnswers({ q1: 'x'.repeat(2001), q2: new Array(51).fill('a'), q3: 'ok' });

    expect(loadDraft(storage, EVENT, USER)).toEqual({ q3: 'ok' });
  });

  it('AC2-10 answers 被改成字符串 / 数组 / null 时按无草稿处理，不抛错', () => {
    for (const answers of ['oops', ['q1'], null]) {
      expect(() => loadDraft(withAnswers(answers), EVENT, USER)).not.toThrow();
      expect(loadDraft(withAnswers(answers), EVENT, USER)).toBeNull();
    }
  });
});
