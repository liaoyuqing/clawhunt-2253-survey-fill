import type { AnswerMap, AnswerValue, SurveyQuestion } from '../typings/survey';

/** 草稿只存本题答案，不含手机号/姓名等个人信息；提交成功即 clearDraft，用户也可在小程序设置里清缓存。 */
export interface DraftStorage {
  get(key: string): unknown;
  set(key: string, value: unknown): void;
  remove(key: string): void;
}

export interface DraftRecord {
  version: number;
  event_id: string;
  user_id: string;
  answers: AnswerMap;
  saved_at: number;
  checksum: number;
}

export const DRAFT_VERSION = 1;
export const DRAFT_DEBOUNCE_MS = 500;

const MAX_TEXT = 2000, MAX_ARRAY = 50, MAX_ITEM = 200, MAX_ID = 64;

/**
 * key 里的两段都取自 query/登录态，属外部输入：只留字母数字与 -_，超长截断，
 * 空则退化为 anon。避免 `/`、`..` 之类的字符进入 storage key 或把 key 撑爆。
 */
function safeSeg(value: unknown): string {
  const cleaned = String(value ?? '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, MAX_ID);
  return cleaned || 'anon';
}

/** key 同时含 event_id 与当前用户 id，避免同一设备多账号串稿。 */
export function draftKey(eventId: string, userId: string): string {
  return `survey_draft:${safeSeg(eventId)}:${safeSeg(userId)}`;
}

/** 一次性 32 位校验和：不改动也校验不了密码学强度，只用于发现本地记录被就地改写。 */
function checksum(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/** 立即写一次草稿（不防抖），返回写入的 key。 */
export function saveDraftNow(
  storage: DraftStorage,
  eventId: string,
  userId: string,
  answers: AnswerMap,
  now: number = Date.now(),
): string {
  const key = draftKey(eventId, userId);
  const record: DraftRecord = {
    version: DRAFT_VERSION,
    event_id: safeSeg(eventId),
    user_id: safeSeg(userId),
    answers,
    saved_at: now,
    checksum: checksum(JSON.stringify(answers)),
  };
  storage.set(key, record);
  return key;
}

/**
 * 把 wx 的异步 storage API 包成同步接口，供页面与测试共用。
 * wx 侧取值走 getStorageSync，写入走 setStorageSync。
 */
export function createWxStorage(wxLike: {
  getStorageSync(key: string): unknown;
  setStorageSync(key: string, value: unknown): void;
  removeStorageSync(key: string): void;
}): DraftStorage {
  return {
    get: (key) => {
      try {
        const raw = wxLike.getStorageSync(key);
        return raw === '' ? undefined : raw;
      } catch {
        return undefined;
      }
    },
    set: (key, value) => wxLike.setStorageSync(key, value),
    remove: (key) => wxLike.removeStorageSync(key),
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** 按题目 schema 逐题校验：题型、选项集合、评分范围、文本长度、多选上限。 */
function cleanValue(q: SurveyQuestion | undefined, v: unknown): AnswerValue | undefined {
  if (!q) return undefined;
  if (typeof v === 'number') {
    const max = q.scale === 'nps' ? 10 : q.scale === 'star5' ? 5 : -1;
    return max >= 0 && Number.isInteger(v) && v >= 0 && v <= max ? v : undefined;
  }
  if (typeof v === 'string') {
    if (v.length > Math.min(MAX_TEXT, q.max_length ?? MAX_TEXT)) return undefined;
    if (q.type === 'single') return (q.options ?? []).some((o) => o.key === v) ? v : undefined;
    return q.type === 'text' ? v : undefined;
  }
  if (Array.isArray(v)) {
    if (q.type !== 'multi') return undefined;
    const keys = new Set((q.options ?? []).map((o) => o.key));
    const out = v.filter((x): x is string => typeof x === 'string' && x.length <= MAX_ITEM && keys.has(x));
    const limit = q.max_select && q.max_select > 0 ? Math.min(q.max_select, MAX_ARRAY) : MAX_ARRAY;
    return out.length > 0 && out.length === v.length && out.length <= limit ? out : undefined;
  }
  return undefined;
}

export function sanitizeAnswers(raw: unknown, questions: SurveyQuestion[]): AnswerMap {
  if (!isRecord(raw)) return {};
  const byId = new Map(questions.map((q) => [q.id, q]));
  const out: AnswerMap = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof k !== 'string' || k.length === 0 || k.length > MAX_ID) continue;
    const ok = cleanValue(byId.get(k), v);
    if (ok !== undefined) out[k] = ok;
  }
  return out;
}

/**
 * 读草稿；key、版本、归属、校验和任一不符，或清洗后为空，一律视为没有草稿。
 * 不对 key 加盐：草稿只在设备本地，加盐不增加本地防护强度，反而会让同一用户换设备后无法恢复。
 */
export function loadDraft(
  storage: DraftStorage,
  eventId: string,
  userId: string,
  questions: SurveyQuestion[],
): AnswerMap | null {
  const raw = storage.get(draftKey(eventId, userId));
  if (!isRecord(raw)) return null;
  const record = raw as unknown as DraftRecord;
  if (record.version !== DRAFT_VERSION) return null;
  // 归属校验同样用清洗后的 id 比较：同一个非法 id 前后必须落到同一条记录
  if (record.event_id !== safeSeg(eventId) || record.user_id !== safeSeg(userId)) return null;
  if (!isRecord(record.answers)) return null;
  if (record.checksum !== checksum(JSON.stringify(record.answers))) return null;
  const answers = sanitizeAnswers(record.answers, questions);
  return Object.keys(answers).length > 0 ? answers : null;
}

/** 提交成功（或问卷已提交）后清除草稿。 */
export function clearDraft(storage: DraftStorage, eventId: string, userId: string): void {
  storage.remove(draftKey(eventId, userId));
}

export interface DraftWriter {
  /** 作答后调用；同一窗口内连续调用只落最后一次。 */
  schedule(answers: AnswerMap): void;
  /** 立刻落盘并取消挂起的定时器（页面 onHide/onUnload 用）。 */
  flush(answers?: AnswerMap): void;
  /** 取消挂起的定时器，不写盘。 */
  cancel(): void;
  /** 当前是否有挂起的写入。 */
  pending(): boolean;
}

export interface DraftWriterOptions {
  storage: DraftStorage;
  eventId: string;
  userId: string;
  delayMs?: number;
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

const DEFAULT_SET_TIMER = (fn: () => void, ms: number): unknown => setTimeout(fn, ms) as unknown;
const DEFAULT_CLEAR_TIMER = (h: unknown): void => clearTimeout(h as ReturnType<typeof setTimeout>);

/**
 * 500ms 防抖写入器。定时器与时钟都可注入，单测用假定时器断言"连续 5 次作答只写 1 次"。
 */
export function createDraftWriter(options: DraftWriterOptions): DraftWriter {
  const { storage, eventId, userId } = options;
  const delayMs = options.delayMs ?? DRAFT_DEBOUNCE_MS;
  const now = options.now ?? (() => Date.now());
  const setTimer = options.setTimer ?? DEFAULT_SET_TIMER;
  const clearTimer = options.clearTimer ?? DEFAULT_CLEAR_TIMER;

  let handle: unknown = null;
  let lastAnswers: AnswerMap | null = null;

  const write = (answers: AnswerMap) => {
    saveDraftNow(storage, eventId, userId, answers, now());
    handle = null;
    lastAnswers = null;
  };

  return {
    schedule(answers: AnswerMap) {
      lastAnswers = answers;
      if (handle !== null) clearTimer(handle);
      handle = setTimer(() => {
        if (lastAnswers) write(lastAnswers);
      }, delayMs);
    },
    flush(answers?: AnswerMap) {
      if (handle !== null) {
        clearTimer(handle);
        handle = null;
      }
      const target = answers ?? lastAnswers;
      if (target) write(target);
    },
    cancel() {
      if (handle !== null) clearTimer(handle);
      handle = null;
      lastAnswers = null;
    },
    pending() {
      return handle !== null;
    },
  };
}
