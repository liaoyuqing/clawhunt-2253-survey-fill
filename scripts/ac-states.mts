// 场景表：把纯函数套到 docs/fixtures/*.json 上，输出固定顺序的文本表（不需要微信开发者工具）。
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { findMockSurvey } from '../mock/data';
import { buildProgress } from '../utils/progress';
import { describeState } from '../utils/state';
import { mapServerErrors, validateRequired } from '../utils/validate';
import { acquireSubmitLock, reduceSubmitResult } from '../utils/submit';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const fixture = (name: string) => JSON.parse(readFileSync(join(root, 'docs/fixtures', name), 'utf8'));
const survey = findMockSurvey('evt-demo-001')!;
const pad = (s: string, w = 26) => (s.length >= w ? s + ' ' : s + ' '.repeat(w - s.length));
const states = ['available', 'not_eligible', 'not_open', 'closed', 'submitted'];

console.log('=== 状态视图（describeState） ===');
console.log(pad('state') + pad('blocking') + pad('badge') + 'text');
for (const state of states) {
  const openAt = state === 'not_open' ? fixture('not-open.json').open_at : undefined;
  const v = describeState(state as never, openAt);
  console.log(pad(state) + pad(String(v.blocking)) + pad(v.badge || '-') + (v.text || '（渲染问卷）'));
}

console.log('=== 进度（buildProgress） ===');
console.log(pad('fixture') + pad('answered') + 'text');
for (const name of ['answers-partial.json', 'answers-empty.json']) {
  const p = buildProgress(survey, fixture(name));
  console.log(pad(name) + pad(String(p.answered)) + p.text);
}

console.log('=== 必填校验（validateRequired -> toErrorMap） ===');
const missing = validateRequired(survey.questions, fixture('answers-empty.json'));
console.log('missing=' + missing.map((e) => e.question_id).join(',') + '  map=' + JSON.stringify(mapServerErrors(survey.questions, missing)));

console.log('=== 服务端 422 逐题映射（mapServerErrors） ===');
for (const name of ['server-422.json', 'server-422-unmapped.json']) {
  const body = fixture(name);
  const out = reduceSubmitResult(survey.questions, { ok: false, status: 422, body });
  const marked = out.kind === 'invalid' ? out.errors.map((e) => e.question_id).join(',') : '(none)';
  const first = out.kind === 'invalid' ? out.questionId : '-';
  console.log(pad(name) + pad(out.kind) + pad('标红:' + marked) + '首错:' + first);
}

console.log('=== 提交锁（acquireSubmitLock） ===');
for (const s of [{ submitting: false, done: false }, { submitting: true, done: false }, { submitting: false, done: true }]) {
  console.log(JSON.stringify(s) + ' -> ' + acquireSubmitLock(s));
}
