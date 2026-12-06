import type { AnswerMap, QuestionError, SurveyQuestion } from '../typings/survey';
import { isQuestionAnswered } from './progress';

export const REQUIRED_MESSAGE = '此题为必答题';
export const MAX_SELECT_MESSAGE = '已达到最多可选项数';

/** 服务端文案长度上限：超出的截断，避免一条畸形响应把页面撑成通告板。 */
export const SERVER_MESSAGE_MAX = 60;

/**
 * 服务端文案清洗：422 的 message/msg/detail 是远端输入，可能夹带标签、换行或超长串。
 * WXML 的 {{}} 文本插值本身不解析 HTML，这里是第二道：去掉控制字符与 < >，压平空白，按字符截断。
 * 清洗后为空则回落到调用方的固定文案，绝不把原始串直接渲染。
 */
export function sanitizeServerMessage(raw: string): string {
  const flat = raw
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/[<>]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const chars = Array.from(flat);
  return chars.length > SERVER_MESSAGE_MAX ? chars.slice(0, SERVER_MESSAGE_MAX).join('') + '…' : flat;
}

/**
 * 多选选项是否应禁用：未选中且已达 max_select 上限。
 * 已选中的选项永远可点（否则无法反选）。
 */
export function isOptionDisabled(
  question: Pick<SurveyQuestion, 'max_select'>,
  selected: string[],
  optionKey: string,
): boolean {
  const limit = question.max_select;
  if (!limit || limit <= 0) return false;
  if (selected.includes(optionKey)) return false;
  return selected.length >= limit;
}

/** 多选点击后的新选中集合；超限时返回原集合（调用方据此提示）。 */
export function toggleMulti(question: SurveyQuestion, selected: string[], optionKey: string): string[] {
  if (isOptionDisabled(question, selected, optionKey)) return selected;
  return selected.includes(optionKey)
    ? selected.filter((k) => k !== optionKey)
    : [...selected, optionKey];
}

/**
 * 提交前前端必填校验。
 * 返回逐题错误（顺序与题目顺序一致），空数组表示可以提交。
 */
export function validateRequired(questions: SurveyQuestion[], answers: AnswerMap): QuestionError[] {
  const errors: QuestionError[] = [];
  for (const q of questions) {
    if (!q.required) continue;
    if (!isQuestionAnswered(q, answers)) {
      errors.push({ question_id: q.id, message: REQUIRED_MESSAGE });
    }
  }
  return errors;
}

/** 把逐题错误折成 question_id -> message，供渲染层标红。 */
export function toErrorMap(errors: QuestionError[]): Record<string, string> {
  const map: Record<string, string> = {};
  for (const e of errors) map[e.question_id] = e.message;
  return map;
}

/** 第一个未通过校验的题号，用于滚动定位；全部通过返回 -1。 */
export function firstErrorIndex(errors: QuestionError[]): number {
  return errors.length > 0 ? 0 : -1;
}

/** 本题问卷的题号集合，用于把服务端错误归属到已知题目。 */
export function knownIds(questions: SurveyQuestion[]): Set<string> {
  return new Set(questions.map((q) => q.id));
}

/**
 * 服务端 422 的逐题错误映射。
 * 入参刻意放宽：只认 question_id/questionId/id 三种字段与 message/msg/detail 三种文案，
 * 其余忽略；无法归属到已知题目的条目丢弃，避免把网络层错误误标到题目上。
 */
export interface RawServerError {
  question_id?: string;
  questionId?: string;
  id?: string;
  message?: string;
  msg?: string;
  detail?: string;
}

export function mapServerErrors(
  questions: SurveyQuestion[],
  raw: RawServerError[] | undefined | null,
): QuestionError[] {
  if (!raw || !Array.isArray(raw)) return [];
  const known = knownIds(questions);
  const out: QuestionError[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const id = item.question_id ?? item.questionId ?? item.id;
    if (typeof id !== 'string' || !known.has(id) || seen.has(id)) continue;
    // 不遮蔽入参 raw：循环体里另起名字，避免读到列表本身
    const rawText =
      (typeof item.message === 'string' && item.message) ||
      (typeof item.msg === 'string' && item.msg) ||
      (typeof item.detail === 'string' && item.detail) ||
      '';
    const message = sanitizeServerMessage(rawText) || '该题未通过服务端校验';
    seen.add(id);
    out.push({ question_id: id, message });
  }
  return out;
}

/**
 * 422 响应体解析：兼容 {errors:[...]} / {detail:[...]} / {detail:{errors:[...]}} /
 * FastAPI 风格 {detail:[{loc:['body','answers','q1'],msg:'...'}]}。
 */
export function parse422Body(questions: SurveyQuestion[], body: unknown): QuestionError[] {
  if (!body || typeof body !== 'object') return [];
  const b = body as Record<string, unknown>;
  const candidates: unknown[] = [];
  if (Array.isArray(b.errors)) candidates.push(...b.errors);
  if (Array.isArray(b.detail)) candidates.push(...b.detail);
  if (b.detail && typeof b.detail === 'object' && Array.isArray((b.detail as Record<string, unknown>).errors)) {
    candidates.push(...((b.detail as Record<string, unknown>).errors as unknown[]));
  }
  const known = knownIds(questions);
  // 服务端 body 完全不可信：只接受 string 与有限数字，其余一律忽略，不做隐式 String 转换。
  const text = (x: unknown): string | undefined => (typeof x === 'string' && x.length > 0 ? x : undefined);
  const normalized: RawServerError[] = candidates.map((item) => {
    if (!item || typeof item !== 'object') return {};
    const it = item as Record<string, unknown>;
    const loc = Array.isArray(it.loc)
      ? (it.loc as unknown[]).filter((x) => typeof x === 'string' || Number.isFinite(x)).map((x) => String(x))
      : [];
    // 从后往前找属于本题问卷的题号：loc=['body','answers','q_topic','0'] 也能归到 q_topic
    const fromLoc = loc.length > 0 ? [...loc].reverse().find((x) => known.has(x)) : undefined;
    return {
      question_id: text(it.question_id) ?? text(it.questionId) ?? text(it.id) ?? fromLoc,
      message: text(it.message) ?? text(it.msg),
      detail: text(it.detail),
    };
  });
  return mapServerErrors(questions, normalized);
}

/** 合并前端校验错误与服务端错误，服务端优先（同题覆盖文案）。 */
export function mergeErrors(client: QuestionError[], server: QuestionError[]): QuestionError[] {
  const map = new Map<string, string>();
  for (const e of client) map.set(e.question_id, e.message);
  for (const e of server) map.set(e.question_id, e.message);
  return [...map.entries()].map(([question_id, message]) => ({ question_id, message }));
}
/** 渲染用错误表：每道题都给一个字符串（无错误为空串），组件直接绑定。 */
export function toRenderErrors(
  questions: SurveyQuestion[],
  errors: QuestionError[],
): Record<string, string> {
  const map: Record<string, string> = {};
  for (const q of questions) map[q.id] = '';
  for (const e of errors) {
    if (e.question_id in map) map[e.question_id] = e.message;
  }
  return map;
}

/** 已标红题号列表，供日志/断言使用。 */
export function erroredQuestionIds(errors: QuestionError[]): string[] {
  return errors.map((e) => e.question_id);
}
