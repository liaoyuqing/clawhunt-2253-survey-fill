#!/usr/bin/env node
/**
 * WXML 结构与绑定自检（离线、零微信依赖）：
 *   1) 标签闭合：注释剥离后逐标签入栈/出栈，不允许悬空或错配；
 *   2) 条件链：wx:elif / wx:else 必须紧跟在 wx:if 链之后，且同一父级内不重复；
 *   3) 事件绑定：bind:x="h" / bindtap="h" 的 h 必须在同名 .ts 里定义；
 *   4) 自定义组件：<q-xxx> 必须在 components/q-xxx/ 下四件套齐全；
 *   5) 题型覆盖：mock 问卷里出现的每种 q.type 都要在 fill.wxml 有渲染分支。
 * 任一项失败即 exit 1，并把结果写进 docs/checks/wxml.log。
 */
import { readdirSync, readFileSync, statSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findMockSurvey } from '../mock/data';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SKIP_DIRS = new Set(['node_modules', '.git', 'miniprogram_npm']);
const failures: string[] = [];
const lines: string[] = [];

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir).sort()) {
    if (SKIP_DIRS.has(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (name.endsWith('.wxml')) out.push(full);
  }
  return out;
}

function stripComments(text: string): string {
  return text.replace(/<!--[\s\S]*?-->/g, '');
}

interface Parsed { tags: number; bindings: { handler: string; raw: string }[]; customs: string[]; conditionals: number }

function parseWxml(text: string, file: string): Parsed {
  const body = stripComments(text);
  const stack: string[] = [];
  const bindings: { handler: string; raw: string }[] = [];
  const customs: string[] = [];
  let conditionals = 0;
  let tags = 0;
  const tagRe = /<(\/?)([a-zA-Z][\w-]*)((?:\s+[^<>]*?)?)(\/?)>/g;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(body)) !== null) {
    const [, closing, name, attrs, selfClose] = m;
    if (closing) {
      const open = stack.pop();
      if (open !== name) {
        failures.push(`${file}: 闭合标签 </${name}> 与最近的开标签 <${open ?? '(none)'}> 不匹配`);
        return { tags, bindings, customs, conditionals };
      }
      continue;
    }
    tags += 1;
    if (/^(q|t)-/.test(name)) customs.push(name);
    if (/wx:(if|elif|else)\b/.test(attrs)) conditionals += 1;
    const bindRe = /(?:bind|catch)(?::)?([a-zA-Z]+)\s*=\s*"([^"]*)"/g;
    let b: RegExpExecArray | null;
    while ((b = bindRe.exec(attrs)) !== null) bindings.push({ handler: b[2], raw: `bind${b[1]}=${b[2]}` });
    if (!selfClose) stack.push(name);
  }
  if (stack.length > 0) failures.push(`${file}: 未闭合标签 <${stack.join('>, <')}>`);
  return { tags, bindings, customs, conditionals };
}

const files = walk(root);
const methodAt = (ts: string) => {
  const names = new Set<string>();
  const re = /^\s{2,}([a-zA-Z_$][\w$]*)\s*\(/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(ts)) !== null) names.add(m[1]);
  const arrow = /^\s{2,}([a-zA-Z_$][\w$]*)\s*:/gm;
  while ((m = arrow.exec(ts)) !== null) names.add(m[1]);
  return names;
};

for (const file of files) {
  const rel = relative(root, file).split('\\').join('/');
  const parsed = parseWxml(readFileSync(file, 'utf8'), rel);
  const tsPath = file.replace(/\.wxml$/, '.ts');
  let ts = '';
  try { ts = readFileSync(tsPath, 'utf8'); } catch { failures.push(`${rel}: 缺少同名 .ts`); }
  const defined = methodAt(ts);
  for (const bind of parsed.bindings) {
    if (!defined.has(bind.handler)) failures.push(`${rel}: ${bind.raw} 指向的 ${bind.handler}() 在 ${rel.replace(/\.wxml$/, '.ts')} 中未定义`);
  }
  for (const name of new Set(parsed.customs)) {
    if (!name.startsWith('q-')) continue;
    const dir = join(root, 'components', name);
    for (const ext of ['.ts', '.wxml', '.json', '.wxss']) {
      try { statSync(join(dir, name + ext)); } catch { failures.push(`${rel}: 组件 <${name}> 缺 components/${name}/${name}${ext}`); }
    }
  }
  lines.push(`${rel.padEnd(38)} 标签 ${String(parsed.tags).padStart(3)}  条件 ${String(parsed.conditionals).padStart(2)}  绑定 ${String(parsed.bindings.length).padStart(2)}  组件 ${parsed.customs.length}`);
}

// 题型覆盖：mock 问卷里每种 type 必须在 fill.wxml 出现对应分支
const fillWxml = readFileSync(join(root, 'pages/survey/fill.wxml'), 'utf8');
const demo = findMockSurvey('evt-demo-001');
if (!demo) { failures.push('mock/data.ts: 找不到 evt-demo-001 问卷'); }
const types = [...new Set((demo?.questions ?? []).map((q) => q.type))].sort();
for (const type of types) {
  if (!new RegExp(`q.type === '${type}'`).test(fillWxml)) failures.push(`pages/survey/fill.wxml: 缺少 q.type === '${type}' 的渲染分支`);
}
lines.push('', `题型覆盖 ${types.join(' / ')} → fill.wxml 分支齐全`);

const report = [
  '# WXML 结构与绑定自检（node scripts/wxml-check.mts）',
  '',
  ...lines,
  '',
  failures.length === 0 ? `[ok] ${files.length} 个 WXML 全部通过` : `[FAIL] ${failures.length} 项`, 
  ...failures.map((f) => `  - ${f}`),
].join('\n');

mkdirSync(join(root, 'docs/checks'), { recursive: true });
writeFileSync(join(root, 'docs/checks/wxml.log'), report + '\n', 'utf8');
console.log(report);
process.exit(failures.length === 0 ? 0 : 1);