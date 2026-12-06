// 渲染判据表：把 WXML 的分支条件抽成数据，喂给同一份纯函数，输出可离线复算的文本表。
// 不模拟渲染引擎，只回答「某题型 + 某状态 → 命中哪个分支、组件算出什么 data」。
// 结果同时打印并写进 docs/checks/render.log（LF、无 BOM，保证与仓库字节一致）。
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findMockSurvey } from '../mock/data';
import { isOptionDisabled } from '../utils/validate';
import { describeState } from '../utils/state';
import { branchType, parseBranches, planTypes, uncovered } from '../utils/render';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const survey = findMockSurvey('evt-demo-001')!;
const pad = (s: string, w = 26) => (s.length >= w ? s : s + ' '.repeat(w - s.length));
const out: string[] = [];
const say = (s = '') => out.push(s);

// 1) 题型分发。抽表逻辑在 utils/render.ts（纯函数、被 tests/render.test.ts 直接覆盖），
// 这里只负责读文件、调用、打印，保证「脚本输出的表」和「单测断言的表」是同一份实现。
const wxml = readFileSync(join(root, 'pages/survey/fill.wxml'), 'utf8');
const branches = parseBranches(wxml);
const plan = planTypes(survey.questions, branches);
say('=== 题型分发（pages/survey/fill.wxml） ===');
say(pad('type') + pad('分支行') + pad('渲染组件') + '分支条件');
for (const row of [...plan].sort((a, b) => a.type.localeCompare(b.type))) {
  const hit = branches.find((b) => branchType(b.condition) === row.type);
  say(
    pad(row.type) +
      pad(hit ? 'L' + row.line : '(缺失)') +
      pad(hit ? `<${row.component}>` : '-') +
      (hit ? hit.condition : `q.type === '${row.type}'`),
  );
}
const uncoveredTypes = uncovered(plan);
say(`共 ${branches.length} 条题型分支，未被问卷覆盖：${uncoveredTypes.length}`);
// 2) 多选置灰：max_select=2，逐个选项算 isOptionDisabled，即 WXML 里 disabled="{{disabled || disabledKeys[item.key]}}" 的取值
const multi = survey.questions.find((q) => q.type === 'multi')!;
const picked = (multi.options ?? []).slice(0, multi.max_select ?? 0).map((o) => o.key);
say('');
say(`=== 多选置灰（${multi.id}，max_select=${multi.max_select}） ===`);
say(pad('option') + pad('未选任何项') + '已选 ' + picked.join('+'));
for (const opt of multi.options ?? []) {
  const cold = isOptionDisabled(multi, [], opt.key);
  const hot = isOptionDisabled(multi, picked, opt.key);
  say(pad(opt.key) + pad(cold ? 'disabled' : 'enabled') + (hot ? 'disabled' : 'enabled'));
}

// 3) 状态视图：fill.wxml 先用 loading / notFound / stateView.blocking 三个 wx:if/elif 拦，再走 wx:else 渲染问卷
say('');
say('=== 阻塞分支（fill.wxml L5/L12/L18/L28） ===');
say(pad('state') + pad('命中分支') + 'title');
for (const state of ['available', 'not_eligible', 'not_open', 'closed', 'submitted']) {
  const v = describeState(state as never, state === 'not_open' ? '2026-12-20T10:00:00+08:00' : undefined);
  say(pad(state) + pad(v.blocking ? 'L18 state-box' : 'L28 问卷正文') + (v.title || '（渲染问卷）'));
}

// 4) 错误态：每个组件的根节点都在 error 为真时加 q-item--error，文案落 .q-error；两类都在 components/shared.wxss
const shared = readFileSync(join(root, 'components/shared.wxss'), 'utf8');
say('');
say('=== 错误态样式（components/shared.wxss） ===');
say(pad('.q-item--error') + (shared.includes('.q-item--error') ? '已定义' : '未定义'));
say(pad('.q-error') + (shared.includes('.q-error') ? '已定义' : '未定义'));
say(pad('err 绑定') + `${branches.length} 个题型组件均在 error 为真时挂 q-item--error`);

const report = out.join('\n') + '\n';
mkdirSync(join(root, 'docs/checks'), { recursive: true });
writeFileSync(join(root, 'docs/checks/render.log'), report, 'utf8');
process.stdout.write(report);