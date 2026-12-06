import type { AnswerMap, AnswerValue, SurveyQuestion } from '../typings/survey';

/** 草稿只存本题答案，不含手机号/姓名等个人信息；提交成功即 clearDraft，用户也可在小程序设置里清缓存。 */
export interface DraftStorage {
  get(key: string): unknown;
  set(key: string, value: unknown): void;
  remove(key: string): void;
}

/** 索引记录：只存元信息，答案本体按段散在 c0…cn 里，单 key 体积永远远低于 wx 的上限。 */
export interface DraftIndex {
  version: number;
  /** key schema 版本：摘要算法或段格式变化时递增，旧记录随之失配、旧草稿自动作废。 */
  schema: number;
  /** 归属用摘要而非明文 id：索引体也存在本机 storage 里，写明文等于把「谁参加过哪场活动」摊在设备上。 */
  event_tag: string;
  user_tag: string;
  saved_at: number;
  /** 段数；读的时候遍历 c0…c{n-1} 合并，段数本身也参与校验。 */
  chunks: number;
  /** 合并后整份答案的校验和，任何一段被就地改写都会失配。 */
  checksum: number;
}

export const DRAFT_VERSION = 1;
export const DRAFT_DEBOUNCE_MS = 500;

/** key 段格式 survey_draft:<event_len>:<event_id>:<16 位摘要> 的版本号。 */
export const KEY_SCHEMA_VERSION = 3;

const MAX_TEXT = 2000, MAX_ARRAY = 50, MAX_ITEM = 200, MAX_ID = 64;

/**
 * 单个存储段的字节上限。wx 的 setStorageSync 单 key 上限 1MB、整机 10MB，这里取 32KB 留足余量。
 * 计长按 UTF-8 字节（中文一个字 3 字节），不按字符，否则中文答案会低估 3 倍。
 * 超过一段就再开一段（key 后缀 c0、c1…），而不是丢弃答案——草稿的语义是「重进后接着填」，
 * 少一题就等于用户白填一次，宁可多占几个 key。
 */
export const DRAFT_CHUNK_BYTES = 32768;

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
export function userTag(userId: unknown): string {
  const s = safeSeg(userId);
  const head = fnv1a(s, 2166136261).toString(16).padStart(8, '0');
  const tail = fnv1a(`${s.length}:${s}`, 2166136261).toString(16).padStart(8, '0');
  return head + tail;
}

/**
 * key = 版本前缀 + event_id 摘要 + 用户摘要。两段都是摘要、不含任何明文标识：
 * key 在设备上可被别的代码或备份读到，把 event_id 明写进去等于泄露用户参加过哪场活动。
 * 版本号进 key 本身：摘要算法或段格式一变，新 key 直接落不到旧记录上，
 * 不需要额外的迁移分支，旧草稿自然读不到而不是被新逻辑误读。
 * 两段摘要各自带长度前缀，边界可判定，摘要里也不会出现分隔符。
 */
export function draftKey(eventId: string, userId: string): string {
  const e = userTag(eventId);
  const u = userTag(userId);
  return `survey_draft:v${KEY_SCHEMA_VERSION}:${e.length}:${e}:${u.length}:${u}`;
}

/** 一次性 32 位校验和：不改动也校验不了密码学强度，只用于发现本地记录被就地改写。 */
function checksum(text: string): number {
  return fnv1a(text, 2166136261);
}

export interface DraftSaveResult {
  key: string;
  /** 本次写出的段数；删旧记录时为 0。 */
  chunks: number;
  /** 是否写成功；空答卷时删除旧记录并返回 false，避免下次进入误判为「已恢复」。 */
  saved: boolean;
}

/** 段 key：索引 key 加 c<序号> 后缀。段序号在 key 里，读的时候不需要任何额外清单。 */
function chunkKey(key: string, index: number): string {
  return `${key}#c${index}`;
}

/**
 * 按字节把答案切成若干段：逐题累加，超一段就开下一段。
 * 切分单位是「整题」而不是「整串」，所以任何一段都能独立解析出若干完整答案，
 * 不存在把某道题的 JSON 截断成半截、读回来变成垃圾的可能。
 */
function splitAnswers(answers: AnswerMap): AnswerMap[] {
  const chunks: AnswerMap[] = [];
  let current: AnswerMap = {};
  let currentBytes = 2; // '{}'
  for (const [k, v] of Object.entries(answers)) {
    const piece = byteLen(JSON.stringify(k)) + valueBytes(v) + 2;
    if (Object.keys(current).length > 0 && currentBytes + piece > DRAFT_CHUNK_BYTES) {
      chunks.push(current);
      current = {};
      currentBytes = 2;
    }
    current[k] = v;
    currentBytes += piece;
  }
  if (Object.keys(current).length > 0) chunks.push(current);
  return chunks;
}

function buildIndex(eventId: string, userId: string, answers: AnswerMap, chunks: number, now: number): DraftIndex {
  return {
    version: DRAFT_VERSION,
    schema: KEY_SCHEMA_VERSION,
    event_tag: userTag(safeSeg(eventId)),
    user_tag: userTag(safeSeg(userId)),
    saved_at: now,
    chunks,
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


function valueBytes(value: AnswerValue): number {
  return byteLen(JSON.stringify(value));
}

/**
 * 立即写一次草稿（不防抖）：先按段写答案，再写索引。
 * 顺序很重要——索引最后写，读的时候只要索引在位就说明各段已经落盘；
 * 段数变化（比如上一轮 3 段、这一轮 2 段）时，把多出来的旧段删掉，不留残段。
 */
export function saveDraftNow(
  storage: DraftStorage,
  eventId: string,
  userId: string,
  answers: AnswerMap,
  now: number = Date.now(),
): DraftSaveResult {
  const key = draftKey(eventId, userId);
  const previous = readIndex(storage, key);
  const chunks = splitAnswers(answers);
  if (chunks.length === 0) {
    removeAll(storage, key, previous ? previous.chunks : 0);
    return { key, chunks: 0, saved: false };
  }
  chunks.forEach((chunk, i) => storage.set(chunkKey(key, i), chunk));
  storage.set(key, buildIndex(eventId, userId, answers, chunks.length, now));
  // 上一轮段数更多时，尾部旧段会变成孤儿：不清掉的话它永远滞留在 storage 里占配额
  for (let i = chunks.length; previous && i < previous.chunks; i++) storage.remove(chunkKey(key, i));
  return { key, chunks: chunks.length, saved: true };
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

/** 读索引并做三道校验（记录体版本、schema、归属）；任一不符返回 null。 */
function readIndex(storage: DraftStorage, key: string): DraftIndex | null {
  const raw = storage.get(key);
  if (!isRecord(raw)) return null;
  const index = raw as unknown as DraftIndex;
  if (index.version !== DRAFT_VERSION) return null;
  // 版本既写在 key 前缀里（旧版本 key 根本读不到这条记录），也写在记录体内：
  // 两道独立判据，任一处对不上都当没有草稿，不做静默迁移。
  if (index.schema !== KEY_SCHEMA_VERSION) return null;
  if (typeof index.chunks !== 'number' || !Number.isInteger(index.chunks) || index.chunks <= 0) return null;
  if (typeof index.checksum !== 'number') return null;
  return index;
}

/** 把 c0…c{n-1} 逐个读出来合并；任何一段缺失或不是对象，整份草稿判为不可用（不做半份恢复）。 */
function collectAnswers(storage: DraftStorage, key: string, chunks: number): AnswerMap | null {
  const merged: AnswerMap = {};
  for (let i = 0; i < chunks; i++) {
    const part = storage.get(chunkKey(key, i));
    if (!isRecord(part)) return null;
    for (const [k, v] of Object.entries(part)) merged[k] = v as AnswerValue;
  }
  return merged;
}

/** 删除索引与全部段。 */
function removeAll(storage: DraftStorage, key: string, chunks: number): void {
  for (let i = 0; i < chunks; i++) storage.remove(chunkKey(key, i));
  storage.remove(key);
}

/** 读草稿；索引、版本、归属、段完整性、校验和任一不符，或清洗后为空，一律视为没有草稿。 */
export function loadDraft(
  storage: DraftStorage,
  eventId: string,
  userId: string,
  questions: SurveyQuestion[],
): AnswerMap | null {
  const key = draftKey(eventId, userId);
  const index = readIndex(storage, key);
  if (!index) return null;
  // 归属校验比的是摘要：索引体里没有明文 id 可读，本地拷走也还原不出账号或活动标识
  if (index.event_tag !== userTag(safeSeg(eventId)) || index.user_tag !== userTag(safeSeg(userId))) return null;
  const merged = collectAnswers(storage, key, index.chunks);
  if (!merged) return null;
  if (index.checksum !== checksum(JSON.stringify(merged))) return null;
  const answers = sanitizeAnswers(merged, questions);
  return Object.keys(answers).length > 0 ? answers : null;
}

/** 提交成功（或问卷已提交）后清除草稿：索引与全部段一起删，不留孤儿段占配额。 */
export function clearDraft(storage: DraftStorage, eventId: string, userId: string): void {
  const key = draftKey(eventId, userId);
  const index = readIndex(storage, key);
  removeAll(storage, key, index ? index.chunks : 0);
}
