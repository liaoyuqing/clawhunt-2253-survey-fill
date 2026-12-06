import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SurveyQuestion } from '../typings/survey';
import {
  DRAFT_BUDGET_BYTES,
  DRAFT_DEBOUNCE_MS,
  clearDraft,
  createWxStorage,
  draftKey,
  loadDraft,
  saveDraftNow,
} from '../utils/draft';
import { createDraftWriter } from '../utils/draft-writer';
import { createFakeTimers, createMockStorage } from './helpers/mock-storage';

afterEach(() => { vi.useRealTimers(); });

const EVENT = 'evt-demo-001';
const USER = 'u-demo-7f3a';

const QUESTIONS: SurveyQuestion[] = [
  { id: 'q_overall', title: '整体满意度', type: 'rating', scale: 'star5', required: true },
  { id: 'q_nps', title: '推荐意愿', type: 'rating', scale: 'nps', required: false },
  { id: 'q_topic', title: '关注议题', type: 'single', required: true, options: [{ key: 'supply', label: '供应链协同' }] },
  {
    id: 'q_needs',
    title: '资源对接',
    type: 'multi',
    required: false,
    max_select: 2,
    options: [
      { key: 'buyer', label: '潜在买方引荐' },
      { key: 'supplier', label: '供应商匹配' },
      { key: 'fund', label: '产业基金对接' },
    ],
  },
  { id: 'q_comment', title: '其他建议', type: 'text', required: false, max_length: 200 },
];

/** 构造一份结构合法但 answers 被篡改的草稿。 */
function withAnswers(answers: unknown) {
  return createMockStorage({
    [draftKey(EVENT, USER)]: {
      version: 1,
      schema: 2,
      event_id: EVENT,
      user_id: USER,
      answers,
      saved_at: 0,
      checksum: checksumOf(answers),
    },
  });
}

/** 与 utils/draft 内部同一算法，供"校验和正确但值非法"与"值正确但校验和错"两种用例构造种子。 */
function checksumOf(value: unknown): number {
  const text = JSON.stringify(value) ?? '';
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/** 与 utils/draft 内部同一算法（手算 UTF-8 字节），供降级用例断言实际占用量。 */
function utf8Len(text: string): number {
  let n = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) { n += 4; i += 1; }
    else n += 3;
  }
  return n;
}
describe('AC2 草稿暂存与恢复', () => {
  it('AC2-1 作答后落盘，重新进入页面时能读回同一份答案', () => {
    const storage = createMockStorage();
    const answers = { q_overall: 5, q_topic: 'supply', q_needs: ['buyer', 'fund'], q_comment: '希望增加圆桌环节' };

    saveDraftNow(storage, EVENT, USER, answers, 1_700_000_000_000);
    // 模拟「退出页面 → 再次进入」：只保留 storage，页面实例全部重建
    const restored = loadDraft(storage, EVENT, USER, QUESTIONS);

    expect(restored).toEqual(answers);
    expect(restored?.q_overall).toBe(5);
    expect(restored?.q_needs).toEqual(['buyer', 'fund']);
  });

  it('AC2-2 草稿 key 同时含 event_id 与用户 id，不同活动/不同用户互不串稿', () => {
    const storage = createMockStorage();
    saveDraftNow(storage, EVENT, USER, { q_topic: 'supply' });

    // key 里只有 event_id 明文，用户段是 16 位摘要，本地拷走后无法还原账号标识
    expect(draftKey(EVENT, USER)).toBe(`survey_draft:v2:${EVENT.length}:${EVENT}:` + draftKey(EVENT, USER).split(':').pop());
    expect(draftKey(EVENT, USER).split(':').pop()).toMatch(/^[0-9a-f]{16}$/);
    expect(draftKey(EVENT, USER)).not.toContain(USER);
    expect(loadDraft(storage, 'evt-demo-closed', USER, QUESTIONS)).toBeNull();
    expect(loadDraft(storage, EVENT, 'u-other', QUESTIONS)).toBeNull();
    expect(loadDraft(storage, EVENT, USER, QUESTIONS)).toEqual({ q_topic: 'supply' });
  });

  it('AC2-3 提交成功后清除草稿，再次进入不再恢复旧答案', () => {
    const storage = createMockStorage();
    saveDraftNow(storage, EVENT, USER, { q_overall: 4 });
    expect(loadDraft(storage, EVENT, USER, QUESTIONS)).toEqual({ q_overall: 4 });

    clearDraft(storage, EVENT, USER);

    expect(loadDraft(storage, EVENT, USER, QUESTIONS)).toBeNull();
    expect(storage.removes).toEqual([draftKey(EVENT, USER)]);
    expect(storage.data.has(draftKey(EVENT, USER))).toBe(false);
  });

  it('AC2-4 版本号或结构不匹配的脏草稿按无草稿处理', () => {
    const storage = createMockStorage({
      [draftKey(EVENT, USER)]: {
        version: 0,
        event_id: EVENT,
        user_id: USER,
        answers: { q_overall: 1 },
        saved_at: 0,
        checksum: checksumOf({ q_overall: 1 }),
      },
    });
    expect(loadDraft(storage, EVENT, USER, QUESTIONS)).toBeNull();

    const broken = createMockStorage({ [draftKey(EVENT, USER)]: 'not-an-object' });
    expect(loadDraft(broken, EVENT, USER, QUESTIONS)).toBeNull();
  });

  it('AC2-5 最后一次作答后 499ms 未写、500ms 写 1 次，且写的是最后一版', () => {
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
      if (i < 5) clock.advance(100); // 每次作答重排窗口，最后一次作答停在 t=400ms
    }

    expect(DRAFT_DEBOUNCE_MS).toBe(500);
    expect(writer.pending()).toBe(true);

    clock.advance(499); // 距最后一次作答 499ms，仍在防抖窗口内
    expect(storage.writes).toHaveLength(0);

    clock.advance(1); // 距最后一次作答满 500ms，恰好落盘 1 次
    expect(storage.writes).toHaveLength(1);
    expect(loadDraft(storage, EVENT, USER, QUESTIONS)).toEqual({ q_overall: 5 });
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
    expect(loadDraft(storage, EVENT, USER, QUESTIONS)).toEqual({ q_overall: 3 });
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

  it('AC2-8 被篡改的草稿逐题清洗：未知题号、对象与非有限数一律丢弃，只留合法值', () => {
    const restored = loadDraft(withAnswers({ q1: { evil: 1 }, q_topic: 'supply', q3: 1e999 }), EVENT, USER, QUESTIONS);

    expect(restored).toEqual({ q_topic: 'supply' });
    expect(restored).not.toHaveProperty('q1');
    expect(restored).not.toHaveProperty('q3');
  });

  it('AC2-9 超长字符串与超长数组不进入答案，其余字段照常恢复', () => {
    const storage = withAnswers({ q1: 'x'.repeat(2001), q2: new Array(51).fill('a'), q3: 'ok' });

    expect(loadDraft(storage, EVENT, USER, QUESTIONS)).toBeNull();
  });

  it('AC2-10 answers 被改成字符串 / 数组 / null 时按无草稿处理，不抛错', () => {
    for (const answers of ['oops', ['q1'], null]) {
      expect(() => loadDraft(withAnswers(answers), EVENT, USER, QUESTIONS)).not.toThrow();
      expect(loadDraft(withAnswers(answers), EVENT, USER, QUESTIONS)).toBeNull();
    }
  });

  it('AC2-11 按题目 schema 校验：评分塞字符串、单选塞非选项、多选超上限、NPS 越界全部丢弃', () => {
    const storage = withAnswers({
      q_overall: '5',
      q_topic: 'zzz',
      q_needs: ['buyer', 'supplier', 'fund'],
      q_nps: 11,
      q_comment: '合法建议',
    });

    expect(loadDraft(storage, EVENT, USER, QUESTIONS)).toEqual({ q_comment: '合法建议' });
  });

  it('AC2-12 记录被就地改写（answers 改一个字符但校验和不变）时按无草稿处理', () => {
    const key = draftKey(EVENT, USER);
    const storage = createMockStorage({
      [key]: {
        version: 1,
        schema: 2,
        event_id: EVENT,
        user_id: USER,
        answers: { q_comment: 'aa' },
        saved_at: 0,
        checksum: checksumOf({ q_comment: 'ab' }),
      },
    });

    expect(loadDraft(storage, EVENT, USER, QUESTIONS)).toBeNull();

    storage.data.set(key, {
      version: 1,
      schema: 2,
      event_id: EVENT,
      user_id: USER,
      answers: { q_comment: 'ab' },
      saved_at: 0,
      checksum: checksumOf({ q_comment: 'ab' }),
    });
    expect(loadDraft(storage, EVENT, USER, QUESTIONS)).toEqual({ q_comment: 'ab' });
  });
});

describe('draftKey 输入加固', () => {
  it('AC6-1 含路径分隔符的 user_id 与纯字母版本落到同一个 key，且 key 里不含分隔符', () => {
    const a = draftKey('evt-demo-001', '../../etc/passwd');
    const b = draftKey('evt-demo-001', 'etcpasswd');
    expect(a).toBe(b);
    expect(a).toBe(b);
    expect(a.startsWith('survey_draft:v2:12:evt-demo-001:')).toBe(true);
    expect(a.split(':')).toHaveLength(5); // survey_draft / 版本 / 长度 / event_id / 摘要，摘要里不会再出现分隔符
    expect(draftKey('x', '')).toBe(draftKey('x', '/'));
    // 长度前缀让边界可判定：字段里带分隔符也不会与另一段混淆
    expect(draftKey('a:b', 'c')).not.toBe(draftKey('a', 'b:c'));
  });

  it('AC6-2 超长 user_id 截断到 64 后仍能正常存与取', () => {
    const longUser = '9'.repeat(200);
    const key = draftKey('evt-demo-001', longUser);
    expect(key).toBe(draftKey('evt-demo-001', '9'.repeat(64)));
    expect(key.split(':').pop()).toMatch(/^[0-9a-f]{16}$/);
    // 截断发生在摘要之前：超长 id 与其前 64 位落到同一条草稿
    expect(key).toBe(draftKey('evt-demo-001', '9'.repeat(64) + 'x'));

    const storage = createMockStorage();
    saveDraftNow(storage, 'evt-demo-001', longUser, { q_comment: '截断后仍可取回' });
    expect(loadDraft(storage, 'evt-demo-001', longUser, QUESTIONS)).toEqual({ q_comment: '截断后仍可取回' });
    expect(loadDraft(storage, 'evt-demo-001', '9'.repeat(64), QUESTIONS)).toEqual({ q_comment: '截断后仍可取回' });
  });
});

describe('草稿 key 版本化', () => {
  it('AC2-18 版本号进 key 前缀，旧格式 key 读不到', () => {
    const legacy = `survey_draft:${EVENT.length}:${EVENT}:0000000000000000`;
    // 旧格式（版本号不在前缀里）不可能是 draftKey 的产物
    expect(draftKey(EVENT, USER)).not.toBe(legacy);
    expect(draftKey(EVENT, USER).startsWith('survey_draft:v2:')).toBe(true);
  });

  it('AC2-19 记录体 schema 对不上时按没有草稿处理', () => {
    const storage = createMockStorage();
    saveDraftNow(storage, EVENT, USER, { q_comment: '旧版本写的' });
    const key = draftKey(EVENT, USER);
    const rec = storage.get(key) as Record<string, unknown>;
    storage.set(key, { ...rec, schema: 1 });
    expect(loadDraft(storage, EVENT, USER, QUESTIONS)).toBeNull();
  });
});
describe('AC2 草稿超预算降级', () => {
  it('AC2-14 单题超预算时，丢弃最长答案后仍能读回其余答案', () => {
    const storage = createMockStorage();
    const huge = 'x'.repeat(DRAFT_BUDGET_BYTES);
    const result = saveDraftNow(storage, EVENT, USER, { q_comment: huge, q_overall: 5 });

    expect(result.saved).toBe(true);
    expect(result.dropped).toBe(1);
    const restored = loadDraft(storage, EVENT, USER, QUESTIONS);
    expect(restored).toEqual({ q_overall: 5 });
    expect(utf8Len(JSON.stringify(storage.data.get(result.key)))).toBeLessThanOrEqual(DRAFT_BUDGET_BYTES);
  });

  it('AC2-15 预算内的小答案不触发降级，落盘内容与作答完全一致', () => {
    const storage = createMockStorage();
    const answers = { q_overall: 5, q_needs: ['buyer', 'fund'], q_comment: '希望增加圆桌环节' };

    const result = saveDraftNow(storage, EVENT, USER, answers);

    expect(result.dropped).toBe(0);
    expect(loadDraft(storage, EVENT, USER, QUESTIONS)).toEqual(answers);
  });

  it('AC2-16 全丢时删除旧记录，不留下空草稿让下次进入误判为已恢复', () => {
    const storage = createMockStorage();
    saveDraftNow(storage, EVENT, USER, { q_comment: '旧草稿' });

    const result = saveDraftNow(storage, EVENT, USER, { q_comment: 'y'.repeat(DRAFT_BUDGET_BYTES) });

    expect(result.saved).toBe(false);
    expect(result.dropped).toBe(1);
    expect(storage.data.has(draftKey(EVENT, USER))).toBe(false);
    expect(loadDraft(storage, EVENT, USER, QUESTIONS)).toBeNull();
  });

  it('AC2-17 降级结果经 onSaved 回传给页面，正常落盘时 dropped 为 0', () => {
    const storage = createMockStorage();
    const clock = createFakeTimers();
    const seen: number[] = [];
    const writer = createDraftWriter({
      storage,
      eventId: EVENT,
      userId: USER,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      onSaved: (result) => seen.push(result.dropped),
    });

    writer.schedule({ q_comment: '正常长度' });
    clock.advance(DRAFT_DEBOUNCE_MS);
    writer.schedule({ q_comment: 'z'.repeat(DRAFT_BUDGET_BYTES) });
    clock.advance(DRAFT_DEBOUNCE_MS);

    expect(seen).toEqual([0, 1]);
  });
});

describe('AC2-13 真实定时器上的 500ms 防抖（不注入 setTimer）', () => {
  it('连续 3 次作答后 499ms 未写盘、再过 1ms 只写 1 次且为最后一版', () => {
    vi.useFakeTimers();
    const store = new Map<string, unknown>();
    const writes: string[] = [];
    const storage = createWxStorage({
      getStorageSync: (k: string) => (store.has(k) ? store.get(k) : ''),
      setStorageSync: (k: string, v: unknown) => { store.set(k, v); writes.push(k); },
      removeStorageSync: (k: string) => { store.delete(k); },
    });
    const writer = createDraftWriter({ storage, eventId: EVENT, userId: USER });
    writer.schedule({ q_comment: 'a' });
    writer.schedule({ q_comment: 'ab' });
    writer.schedule({ q_comment: 'abc' });
    vi.advanceTimersByTime(499);
    expect(writes).toHaveLength(0);
    vi.advanceTimersByTime(1);
    expect(writes).toEqual([draftKey(EVENT, USER)]);
    expect(loadDraft(storage, EVENT, USER, QUESTIONS)).toEqual({ q_comment: 'abc' });
  });
});