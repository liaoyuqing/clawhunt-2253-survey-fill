import type { AnswerMap } from '../typings/survey';
import { DRAFT_DEBOUNCE_MS, saveDraftNow, type DraftSaveResult, type DraftStorage } from './draft';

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
  /** 每次真正落盘后回调一次：超预算被降级时由页面提示用户，而不是静默吞掉。 */
  onSaved?: (result: DraftSaveResult) => void;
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

  const { onSaved } = options;

  const write = (answers: AnswerMap) => {
    const result = saveDraftNow(storage, eventId, userId, answers, now());
    if (onSaved) onSaved(result);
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
