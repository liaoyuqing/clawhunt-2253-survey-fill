import type { AnswerMap, AnswerValue, SurveyQuestion } from '../typings/survey';

/** 草稿只存本题答案，不含手机号/姓名等个人信息；提交成功即 clearDraft，用户也可在小程序设置里清缓存。 */
export interface DraftStorage {
  get(key: string): unknown;
  set(key: string, value: unknown): void;
  remove(key: string): void;
}

export interface DraftRecord {
  version: number;
  /** key schema 版本：摘要算法或段格式变化时递增，旧记录随之失配、旧草稿自动作废。 */
  schema: number;
  event_id: string;
  user_id: string;
  answers: AnswerMap;
  saved_at: number;
  checksum: number;
}

export const DRAFT_VERSION = 1;
export const DRAFT_DEBOUNCE_MS = 500;

/** key 段格式 survey_draft:<event_len>:<event_id>:<16 位摘要> 的版本号。 */
export const KEY_SCHEMA_VERSION = 2;

const MAX_TEXT = 2000, MAX_ARRAY = 50, MAX_ITEM = 200, MAX_ID = 64;

/**
 * 单条草稿的字节预算。wx 的 setStorageSync 单条上限 1MB，整机 storage 只有 10MB 且要留给业务数据；
 * 计长按 UTF-8 字节（中文一个字 3 字节），不按字符，否则中文答案会低估 3 倍。
 * 超预算时按「先丢最长答案」逐题降级，宁可少存几题，也不让写入因 quota 超限静默失败。
 */
export const DRAFT_BUDGET_BYTES = 32768;

/**
 * key 里的两段都取自 query/登录态，属外部输入：只留字母数字与 -_，超长截断，
 * 空则退化为 anon。避免 `/`、`..` 之类的字符进入 storage key 或把 key 撑爆。
 */
function safeSeg(value: unknown): string {
  const cleaned = String(value ?? '').replace(/[^A-Za-z0-9_-]/g, '').slice(0, MAX_ID);
  return cleaned || 'anon';
}

/**
 * FNV-1a。2166136261 与 16777619 是该算法的公开常量（不是密钥、不是配置），
 * 本方案不持有任何密钥：服务端密钥一律只从环境变量读，前端不做任何加密。
 */
function fnv1a(text: string, seed: number): number {
  let h = seed;
  for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); }
  return h >>> 0;
}

/**
 * 用户段落 16 位摘要：storage key 在设备上明文可读，直接写 user_id 等于把账号标识摊在本地。
 * 两段 FNV-1a（原串 + 长度加盐串）拼成 64 位，8 位时的碰撞概率（同设备两个账号撞键即串稿）不再成立，
 * 且仍不可反推账号标识。
 */
function userTag(userId: unknown): string {
  const s = safeSeg(userId);
  const head = fnv1a(s, 2166136261).toString(16).padStart(8, '0');
  const tail = fnv1a(`${s.length}:${s}`, 2166136261).toString(16).padStart(8, '0');
  return head + tail;
}

/**
 * key = event_id 明文 + 用户摘要，避免同一设备多账号串稿。
 * event_id 带长度前缀：段边界可判定，含分隔符也不会与摘要段混淆。
 */
export function draftKey(eventId: string, userId: string): string {
  const e = safeSeg(eventId);
  return `survey_draft:${e.length}:${e}:${userTag(userId)}`;
}

/**
 * 反向解析 key：段数、长度前缀、摘要长度任一不符即视为旧格式。
 * 让「key 格式将来变了」在读路径上立刻暴露，而不是悄悄命中另一套 hash 写下的记录。
 */
export function parseDraftKey(key: string): { eventId: string; tag: string } | null {
  const head = 'survey_draft:';
  if (!key.startsWith(head)) return null;
  const parts = key.slice(head.length).split(':');
  if (parts.length !== 3) return null;
  const [lenText, eventId, tag] = parts;
  if (!/^[0-9]+$/.test(lenText) || Number(lenText) !== eventId.length) return null;
  if (!/^[0-9a-f]{16}$/.test(tag)) return null;
  return { eventId, tag };
}

/** 一次性 32 位校验和：不改动也校验不了密码学强度，只用于发现本地记录被就地改写。 */
function checksum(text: string): number {
  return fnv1a(text, 2166136261);
}

export interface DraftSaveResult {
  key: string;
  /** 因超出 DRAFT_BUDGET_CHARS 被丢弃的题数；0 表示整份答案完整落盘。 */
  dropped: number;
  /** 丢弃后仍有答案才写盘；全部丢弃时删掉旧记录，避免留下一份空草稿。 */
  saved: boolean;
}

function buildRecord(eventId: string, userId: string, answers: AnswerMap, now: number): DraftRecord {
  return {
    version: DRAFT_VERSION,
    schema: KEY_SCHEMA_VERSION,
    event_id: safeSeg(eventId),
    user_id: safeSeg(userId),
    answers,
    saved_at: now,
    checksum: checksum(JSON.stringify(answers)),
  };
}

/** UTF-8 字节数：手算，不依赖 TextEncoder（小程序侧 TS lib 无此全局类型）。 */
function byteLen(text: string): number {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c < 0x80) n += 1;
    else if (c < 0x800) n += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < text.length) { n += 4; i += 1; }
    else n += 3;
  }
  return n;
}

function recordBytes(eventId: string, userId: string, answers: AnswerMap, now: number): number {
  return byteLen(JSON.stringify(buildRecord(eventId, userId, answers, now)));
}

function valueBytes(value: AnswerValue): number {
  return byteLen(JSON.stringify(value));
}

/**
 * 超预算降级：每次丢掉当前最长的一题（文本题最先被牺牲），直到序列化长度回到预算以内或已无题可丢。
 * 丢弃是确定的（同长度按题号字典序），同一次作答在任何设备上截断结果一致。
 */
function trimToBudget(
  answers: AnswerMap,
  eventId: string,
  userId: string,
  now: number,
): { answers: AnswerMap; dropped: number } {
  const kept: AnswerMap = { ...answers };
  let dropped = 0;
  while (Object.keys(kept).length > 0 && recordBytes(eventId, userId, kept, now) > DRAFT_BUDGET_BYTES) {
    const victim = Object.keys(kept).sort((a, b) => valueBytes(kept[b]) - valueBytes(kept[a]) || (a < b ? -1 : 1))[0];
    delete kept[victim];
    dropped += 1;
  }
  return { answers: kept, dropped };
}

/** 立即写一次草稿（不防抖）。超预算时按最长答案降级，并把丢弃题数回传给调用方。 */
export function saveDraftNow(
  storage: DraftStorage,
  eventId: string,
  userId: string,
  answers: AnswerMap,
  now: number = Date.now(),
): DraftSaveResult {
  const key = draftKey(eventId, userId);
  const { answers: kept, dropped } = trimToBudget(answers, eventId, userId, now);
  if (Object.keys(kept).length === 0) {
    storage.remove(key);
    return { key, dropped, saved: false };
  }
  storage.set(key, buildRecord(eventId, userId, kept, now));
  return { key, dropped, saved: true };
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
  if (record.schema !== KEY_SCHEMA_VERSION || !parseDraftKey(draftKey(eventId, userId))) return null;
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
