import type { SurveyQuestion } from '../typings/survey';

/** 一条题型分支：组件名、所在行、wx:if/elif 条件原文。 */
export interface Branch {
  component: string;
  line: number;
  condition: string;
}

/**
 * 把 WXML 的分支条件当数据读出来：按行扫描，遇到以 q- 开头的组件标签记组件名，
 * 紧随其后的 wx:if/wx:elif 记条件。不做模板求值，只做可离线复算的结构提取。
 * 之所以按行扫描而不是正则整段匹配：条件里常含 {{ }} 与单引号，正则容易漏。
 */
export function parseBranches(wxml: string): Branch[] {
  const lines = wxml.split(/\r?\n/);
  const out: Branch[] = [];
  for (let i = 0; i < lines.length; i++) {
    const opened = /^\s*<(q-[a-z]+)\b/.exec(lines[i]);
    if (!opened) continue;
    const cond = /^\s*wx:(?:if|elif)="\{\{(.+?)\}\}"/.exec(lines[i + 1] ?? '');
    // 行号取组件标签所在行（1 基），与正文和截图引用的行号口径一致
    out.push({ component: opened[1], line: i + 1, condition: cond ? cond[1].trim() : '' });
  }
  return out;
}

/** 分支条件里的题型取值：q.type === 'multi' → multi。取不到返回空串。 */
export function branchType(condition: string): string {
  const m = /q\.type\s*===\s*'([a-z]+)'/.exec(condition);
  return m ? m[1] : '';
}

/**
 * 题型 → 组件名：问卷里的每个 type 必须能在分支表里找到落点，缺一即失败。
 * 带条件的分支按 q.type 精确匹配；条件为空的分支（WXML 里的 wx:else）视为兜底，
 * 承接所有未被前面分支认领的题型 —— 与模板的求值顺序一致：else 永远最后命中。
 */
export function planTypes(
  questions: SurveyQuestion[],
  branches: Branch[],
): { type: string; component: string; line: number }[] {
  const table = new Map<string, Branch>();
  let fallback: Branch | null = null;
  for (const b of branches) {
    const t = branchType(b.condition);
    if (t) table.set(t, b);
    else if (!fallback) fallback = b;
  }
  const seen = new Set<string>();
  const plan: { type: string; component: string; line: number }[] = [];
  for (const q of questions) {
    if (seen.has(q.type)) continue;
    seen.add(q.type);
    const hit = table.get(q.type) ?? fallback;
    plan.push({ type: q.type, component: hit ? hit.component : '', line: hit ? hit.line : 0 });
  }
  return plan;
}
/** 未覆盖的题型：plan 里组件名为空的项，空数组表示问卷题型全都有落点。 */
export function uncovered(plan: { type: string; component: string }[]): string[] {
  return plan.filter((p) => !p.component).map((p) => p.type);
}
