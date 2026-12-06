import type { AnswerMap } from '../typings/survey';

/** 只依赖同步 get/set/remove 三个方法，便于注入 mock。 */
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
}

export const DRAFT_VERSION = 1;
export const DRAFT_DEBOUNCE_MS = 500;

/** key 同时含 event_id 与当前用户 id，避免同一设备多账号串稿。 */
export function draftKey(eventId: string, userId: string): string {
  return `survey_draft:${eventId}:${userId}`;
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
  return typeof value === 'object' && value !== null;
}

/** 读草稿；key 不匹配、版本不匹配或结构损坏一律视为没有草稿。 */
export function loadDraft(storage: DraftStorage, eventId: string, userId: string): AnswerMap | null {
  const raw = storage.get(draftKey(eventId, userId));
  if (!isRecord(raw)) return null;
  const record = raw as unknown as DraftRecord;
  if (record.version !== DRAFT_VERSION) return null;
  if (record.event_id !== eventId || record.user_id !== userId) return null;
  if (!isRecord(record.answers)) return null;
  return record.answers as AnswerMap;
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
    event_id: eventId,
    user_id: userId,
    answers,
    saved_at: now,
  };
  storage.set(key, record);
  return key;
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

/**
 * 500ms 防抖写入器。定时器与时钟都可注入，单测用假定时器断言"连续 5 次作答只写 1 次"。
 */
export function createDraftWriter(options: DraftWriterOptions): DraftWriter {
  const { storage, eventId, userId } = options;
  const delayMs = options.delayMs ?? DRAFT_DEBOUNCE_MS;
  const now = options.now ?? (() => Date.now());
  const setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms) as unknown);
  const clearTimer = options.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));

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
