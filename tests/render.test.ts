import { describe, expect, it } from 'vitest';
import { findMockSurvey } from '../mock/data';
import { branchType, parseBranches, planTypes, uncovered } from '../utils/render';

// 固定夹具：与 pages/survey/fill.wxml 的写法同构（组件标签行在前、wx:if/elif 在下一行）。
// 用夹具而不是读文件，是为了让这条判据不依赖 node 的文件系统 API（小程序工程不装 @types/node）。
const WXML = [
  '<view class="page">',
  '  <block wx:for="{{survey.questions}}" wx:key="id">',
  '    <q-rating',
  "      wx:if=\"{{q.type === 'rating'}}\"",
  '    />',
  '    <q-single',
  "      wx:elif=\"{{q.type === 'single'}}\"",
  '    />',
  '    <q-multi',
  "      wx:elif=\"{{q.type === 'multi'}}\"",
  '    />',
  '    <q-text',
  "      wx:else",
  '    />',
  '  </block>',
  '</view>',
].join('\n');

const survey = findMockSurvey('evt-demo-001')!;

describe('AC1 题型分发表（与 render-cases 同一实现）', () => {
  const branches = parseBranches(WXML);
  const plan = planTypes(survey.questions, branches);

  it('AC1-24 四题型各命中一个分支，无遗漏', () => {
    expect(uncovered(plan)).toEqual([]);
    expect(plan.map((p) => p.type).sort()).toEqual(['multi', 'rating', 'single', 'text']);
    expect(plan.every((p) => p.component !== '' && p.line > 0)).toBe(true);
  });

  it('AC1-25 带条件的分支能反解出题型，wx:else 分支条件为空且作为兜底', () => {
    const types = branches.map((b) => branchType(b.condition)).filter(Boolean).sort();
    expect(types).toEqual(['multi', 'rating', 'single']);
    expect(branchType('')).toBe('');
    // 夹具第 4 支是 wx:else，承接 text
    expect(plan.find((p) => p.type === 'text')).toMatchObject({ component: 'q-text', line: 12 });
  });

  it('AC1-26 分支行号取组件标签所在行（1 基）', () => {
    const lines = WXML.split('\n');
    for (const b of branches) {
      expect(b.line).toBeGreaterThan(0);
      expect(b.line).toBeLessThanOrEqual(lines.length);
      expect(lines[b.line - 1]).toContain('<' + b.component);
    }
    // 夹具里 q-rating 在第 3 行
    expect(branches[0]).toMatchObject({ component: 'q-rating', line: 3 });
  });

  it('AC1-27 有 wx:else 兜底时不会有未覆盖题型；去掉兜底后 uncovered 能点名', () => {
    const fake = [...survey.questions, { ...survey.questions[0], id: 'q_new', type: 'matrix' as never }];
    // 兜底分支承接一切，矩阵题也有落点
    expect(uncovered(planTypes(fake, branches))).toEqual([]);
    // 去掉 wx:else 后 text 与 matrix 都没有分支认领，必须被点名而不是静默跳过
    const strict = branches.filter((b) => b.condition !== '');
    expect(uncovered(planTypes(fake, strict)).sort()).toEqual(['matrix', 'text']);
  });
});

describe('AC5 阻塞分支与状态视图同源', () => {
  it('AC5-20 四种非 available 状态都带 blocking，available 不带', async () => {
    const { describeState } = await import('../utils/state');
    expect(describeState('available').blocking).toBe(false);
    for (const s of ['not_eligible', 'not_open', 'closed', 'submitted'] as const) {
      expect(describeState(s, s === 'not_open' ? '2026-12-20T10:00:00+08:00' : undefined).blocking).toBe(true);
    }
  });
});
