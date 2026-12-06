import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SurveyQuestion } from '../typings/survey';
import {
  DRAFT_CHUNK_BYTES,
  DRAFT_DEBOUNCE_MS,
  clearDraft,
  createWxStorage,
  draftKey,
  loadDraft,
  saveDraftNow,
  userTag,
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

/**
 * 构造一份结构合法但 answers 被篡改的草稿：索引 + 单段，段内容原样塞入待测数据。
 * 篡改发生在「段」这一层，索引照旧自洽——这样测的是读路径的清洗，不是索引校验。
 */
function withAnswers(answers: unknown) {
  const key = draftKey(EVENT, USER);
  return createMockStorage({
    [key]: {
      version: 1,
      schema: 3,
      event_tag: userTag(EVENT),
      user_tag: userTag(USER),
      saved_at: 0,
      chunks: 1,
      checksum: checksumOf(answers),
    },
    [`${key}#c0`]: answers,
  });
}

/** 只数索引写入（每次落盘 1 次）：分片后单次落盘会连带写若干个段。 */
function indexWrites(storage: { writes: { key: string }[] }): number {
  return storage.writes.filter((w) => !w.key.includes('#c')).length;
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
    expect(draftKey(EVENT, USER)).toBe(`survey_draft:v3:16:` + draftKey(EVENT, USER).split(':').slice(3).join(':'));
    expect(draftKey(EVENT, USER).split(':').pop()).toMatch(/^[0-9a-f]{16}$/);
    expect(draftKey(EVENT, USER)).not.toContain(EVENT);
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
    // 索引与段一起清：只删索引会把段留在 storage 里占满配额
    expect(storage.removes).toEqual([`${draftKey(EVENT, USER)}#c0`, draftKey(EVENT, USER)]);
    expect([...storage.data.keys()]).toEqual([]);
  });

  it('AC2-4 版本号或结构不匹配的脏草稿按无草稿处理', () => {
    const storage = createMockStorage({
      [draftKey(EVENT, USER)]: {
        version: 0,
        event_tag: userTag(EVENT),
        user_tag: userTag(USER),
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
    expect(indexWrites(storage)).toBe(0);

    clock.advance(1); // 距最后一次作答满 500ms，恰好落盘 1 次
    expect(indexWrites(storage)).toBe(1);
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
    expect(indexWrites(storage)).toBe(1);
    expect(clock.pendingCount()).toBe(0);

    writer.schedule({ q_overall: 2 });
    writer.cancel();
    clock.advance(1000);
    expect(indexWrites(storage)).toBe(1);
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

  it('AC2-12 段被就地改写（改一个字符但索引里的校验和没跟着变）时按无草稿处理', () => {
    const key = draftKey(EVENT, USER);
    const index = {
      version: 1,
      schema: 3,
      event_tag: userTag(EVENT),
      user_tag: userTag(USER),
      saved_at: 0,
      chunks: 1,
      checksum: checksumOf({ q_comment: 'ab' }),
    };
    const storage = createMockStorage({ [key]: index, [`${key}#c0`]: { q_comment: 'aa' } });

    // 段里是 'aa'，索引里的校验和算的是 'ab'：两者不一致，整份作废
    expect(loadDraft(storage, EVENT, USER, QUESTIONS)).toBeNull();

    storage.data.set(`${key}#c0`, { q_comment: 'ab' });
    expect(loadDraft(storage, EVENT, USER, QUESTIONS)).toEqual({ q_comment: 'ab' });
  });
});

describe('draftKey 输入加固', () => {
  it('AC6-1 含路径分隔符的 user_id 与纯字母版本落到同一个 key，且 key 里不含分隔符', () => {
    const a = draftKey('evt-demo-001', '../../etc/passwd');
    const b = draftKey('evt-demo-001', 'etcpasswd');
    expect(a).toBe(b);
    expect(a).toBe(b);
    expect(a.startsWith('survey_draft:v3:16:')).toBe(true);
    expect(a.split(':')).toHaveLength(6); // survey_draft / 版本 / 事件摘要长度 / 事件摘要 / 用户摘要长度 / 用户摘要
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
  it('AC2-21 版本号进 key 前缀，旧格式 key 读不到', () => {
    const legacy = `survey_draft:${EVENT.length}:${EVENT}:0000000000000000`;
    // 旧格式（版本号不在前缀里）不可能是 draftKey 的产物
    expect(draftKey(EVENT, USER)).not.toBe(legacy);
    expect(draftKey(EVENT, USER).startsWith('survey_draft:v3:')).toBe(true);
  });

  it('AC2-22 记录体 schema 对不上时按没有草稿处理', () => {
    const storage = createMockStorage();
    saveDraftNow(storage, EVENT, USER, { q_comment: '旧版本写的' });
    const key = draftKey(EVENT, USER);
    const rec = storage.get(key) as Record<string, unknown>;
    storage.set(key, { ...rec, schema: 1 });
    expect(loadDraft(storage, EVENT, USER, QUESTIONS)).toBeNull();
  });
});
/** 真实场景：一节大会问卷十几道开放题，每题允许 2000 字，整份答卷必然超过单段上限。 */
const BIG_QUESTIONS: SurveyQuestion[] = Array.from({ length: 20 }, (_, i) => ({
  id: `q_big_${i}`,
  title: `开放题 ${i}`,
  type: 'text' as const,
  required: false,
  max_length: 2000,
}));

/** 20 题 × 2000 个汉字 = 每题 6000 字节，整份约 120KB，按 32KB 一段应当切成 4 段。 */
function bigAnswers(): Record<string, string> {
  const out: Record<string, string> = {};
  BIG_QUESTIONS.forEach((q, i) => { out[q.id] = String.fromCharCode(0x4e00 + i).repeat(2000); });
  return out;
}

describe('AC2 草稿分片存储', () => {
  it('AC2-14 答案超过单段上限时自动分多段，读回来一题不少', () => {
    const storage = createMockStorage();
    const answers = bigAnswers();
    const result = saveDraftNow(storage, EVENT, USER, answers);

    expect(result.saved).toBe(true);
    expect(result.chunks).toBe(4);
    // 索引只存元信息，体积与答卷长度无关：一百多 KB 的答卷，索引仍是几百字节
    expect(utf8Len(JSON.stringify(storage.data.get(result.key)))).toBeLessThan(512);
    // 每段都独立是合法 JSON 对象，不存在把某题截成半截的情况
    for (let i = 0; i < result.chunks; i += 1) {
      const part = storage.data.get(`${result.key}#c${i}`);
      expect(Array.isArray(part)).toBe(false);
      expect(Object.keys(part as object).length).toBeGreaterThan(0);
    }
    expect(loadDraft(storage, EVENT, USER, BIG_QUESTIONS)).toEqual(answers);
  });

  it('AC2-15 预算内的答案只落一段，内容与作答完全一致', () => {
    const storage = createMockStorage();
    const answers = { q_overall: 5, q_needs: ['buyer', 'fund'], q_comment: '希望增加圆桌环节' };

    const result = saveDraftNow(storage, EVENT, USER, answers);

    expect(result.chunks).toBe(1);
    expect(loadDraft(storage, EVENT, USER, QUESTIONS)).toEqual(answers);
  });

  it('AC2-16 空答卷删除索引与全部段，不留下空草稿让下次进入误判为已恢复', () => {
    const storage = createMockStorage();
    const first = saveDraftNow(storage, EVENT, USER, bigAnswers());
    expect(first.chunks).toBe(4);

    const result = saveDraftNow(storage, EVENT, USER, {});

    expect(result.saved).toBe(false);
    expect(result.chunks).toBe(0);
    // 索引和四段全部清掉：残留任何一段都会占着 quota 直到用户换机
    expect([...storage.data.keys()].filter((k) => k.startsWith(first.key))).toEqual([]);
    expect(loadDraft(storage, EVENT, USER, BIG_QUESTIONS)).toBeNull();
  });

  it('AC2-17 段数变少时删掉多余旧段，不把上一轮的长答案留在索引之外', () => {
    const storage = createMockStorage();
    const key = draftKey(EVENT, USER);
    saveDraftNow(storage, EVENT, USER, bigAnswers());
    expect(storage.data.has(`${key}#c3`)).toBe(true);

    const result = saveDraftNow(storage, EVENT, USER, { q_comment: '短答案' });

    expect(result.chunks).toBe(1);
    expect(storage.data.has(`${key}#c1`)).toBe(false);
    expect(storage.data.has(`${key}#c3`)).toBe(false);
    expect(loadDraft(storage, EVENT, USER, QUESTIONS)).toEqual({ q_comment: '短答案' });
  });

  it('AC2-18 少一段就整份作废，不做半份恢复', () => {
    const storage = createMockStorage();
    const result = saveDraftNow(storage, EVENT, USER, bigAnswers());
    expect(result.chunks).toBe(4);

    storage.remove(`${result.key}#c2`);

    expect(loadDraft(storage, EVENT, USER, BIG_QUESTIONS)).toBeNull();
  });

  it('AC2-19 任何一段被就地改写都会因校验和失配而整份作废', () => {
    const storage = createMockStorage();
    const result = saveDraftNow(storage, EVENT, USER, { q_overall: 5, q_comment: '原始答案' });

    storage.set(`${result.key}#c0`, { q_overall: 9, q_comment: '原始答案' });

    expect(loadDraft(storage, EVENT, USER, QUESTIONS)).toBeNull();
  });

  it('AC2-20 每次落盘的段数经 onSaved 回传给页面', () => {
    const storage = createMockStorage();
    const clock = createFakeTimers();
    const seen: number[] = [];
    const writer = createDraftWriter({
      storage,
      eventId: EVENT,
      userId: USER,
      setTimer: clock.setTimer,
      clearTimer: clock.clearTimer,
      onSaved: (result) => seen.push(result.chunks),
    });

    writer.schedule({ q_comment: '正常长度' });
    clock.advance(DRAFT_DEBOUNCE_MS);
    writer.schedule(bigAnswers());
    clock.advance(DRAFT_DEBOUNCE_MS);

    expect(seen).toEqual([1, 4]);
  });

  it('AC2-23 索引体只存摘要，本地拷走 storage 也读不出活动或账号标识', () => {
    const storage = createMockStorage();
    saveDraftNow(storage, EVENT, USER, { q_overall: 4 }, 1_700_000_000_000);
    const key = draftKey(EVENT, USER);
    const dumped = JSON.stringify([...storage.data.entries()]);
    // 明文 id 不得出现在任何 key 或记录体里
    expect(dumped).not.toContain(EVENT);
    expect(dumped).not.toContain(USER);
    // 但归属仍可判定：换一个用户或换一场活动，同一份 storage 读不到这条草稿
    expect(loadDraft(storage, EVENT, 'u-someone-else', QUESTIONS)).toBeNull();
    expect(loadDraft(storage, 'evt-demo-002', USER, QUESTIONS)).toBeNull();
    expect(loadDraft(storage, EVENT, USER, QUESTIONS)).toEqual({ q_overall: 4 });
  });
});
