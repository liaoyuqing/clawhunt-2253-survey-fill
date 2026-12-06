import { describe, expect, it } from 'vitest';
import { findMockSurvey } from '../mock/data';
import { acquireSubmitLock, reduceSubmitResult } from '../utils/submit';
import { buildSubmitPayload, sanitizeAnswers, applyAnswer, clearError } from '../utils/answers';

const survey = findMockSurvey('evt-demo-001')!;

describe('AC4 提交结果归约：422 逐题错误 -> 标红 + 定位', () => {
  it('AC4-6 204 成功：归约为 success，页面据此清草稿并切感谢视图', () => {
    const out = reduceSubmitResult(survey.questions, { ok: true, status: 204 });
    expect(out.kind).toBe('success');
  });

  it('AC4-7 422 带题号：逐题错误映射到对应题目，首错题号指向第一道错题', () => {
    const out = reduceSubmitResult(survey.questions, {
      ok: false,
      status: 422,
      body: { errors: [{ question_id: 'q_needs', message: '资源对接最多选择 2 项' }] },
    });
    expect(out.kind).toBe('invalid');
    if (out.kind !== 'invalid') return;
    expect(out.errors).toHaveLength(1);
    expect(out.renderErrors.q_needs).toBe('资源对接最多选择 2 项');
    // 未出错的题目不会误标红
    expect(out.renderErrors.q_overall).toBe('');
    expect(out.questionId).toBe('q_needs');
  });

  it('AC4-8 422 但无题号：只给整体提示，不误标任何题目', () => {
    const out = reduceSubmitResult(survey.questions, { ok: false, status: 422, body: { detail: 'bad request' } });
    expect(out.kind).toBe('error');
  });

  it('AC4-9 422 的错误题号不属于本问卷：同样只给整体提示', () => {
    const out = reduceSubmitResult(survey.questions, {
      ok: false,
      status: 422,
      body: { errors: [{ question_id: 'q_not_exists', message: 'x' }] },
    });
    expect(out.kind).toBe('error');
  });

  it('AC4-10 网络异常 / 非 422 失败：归约为 error，不清草稿也不切视图', () => {
    expect(reduceSubmitResult(survey.questions, null, true).kind).toBe('error');
    expect(reduceSubmitResult(survey.questions, { ok: false, status: 500 }).kind).toBe('error');
  });
});

describe('提交中防重复点击', () => {
  it('未提交时可以发起；提交中或已成功时一律丢弃', () => {
    expect(acquireSubmitLock({ submitting: false, done: false })).toBe(true);
    expect(acquireSubmitLock({ submitting: true, done: false })).toBe(false);
    expect(acquireSubmitLock({ submitting: false, done: true })).toBe(false);
  });
});

describe('提交体构造', () => {
  it('只提交已作答题，未作答项不进 payload', () => {
    let answers = applyAnswer({}, 'q_overall', 0);
    answers = applyAnswer(answers, 'q_comment', '   ');
    const payload = buildSubmitPayload(survey.questions, answers);
    expect(Object.keys(payload.answers)).toEqual(['q_overall']);
  });

  it('sanitizeAnswers 丢弃空白串与空数组，保留 0 分', () => {
    const clean = sanitizeAnswers(survey.questions, { q_overall: 0, q_topic: '  ', q_needs: [], q_comment: 'ok' });
    expect(clean).toEqual({ q_overall: 0, q_comment: 'ok' });
  });

  it('clearError 只清掉指定题目的错误，其余保持不变', () => {
    const next = clearError({ q_topic: 'a', q_needs: 'b' }, 'q_topic');
    expect(next).toEqual({ q_needs: 'b' });
  });
});
