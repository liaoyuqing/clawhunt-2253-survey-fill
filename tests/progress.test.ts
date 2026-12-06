import { describe, expect, it } from 'vitest';
import { buildProgress, countAnswered, isAnswered } from '../utils/progress';
import { MOCK_SURVEYS } from '../mock/data';

describe('顶部进度「已答 N / 共 M 题」', () => {
  const survey = MOCK_SURVEYS['evt-demo-001'];

  it('未作答时为 0 / 5', () => {
    expect(buildProgress(survey, {}).text).toBe('已答 0 / 共 5 题');
  });

  it('按题型分别计数（评分 0 分、多选数组、文本空白）', () => {
    const answers = { q_overall: 4, q_recommend: 0, q_topic: 'supply', q_needs: [], q_comment: ' ' };
    const progress = buildProgress(survey, answers);
    expect(progress.answered).toBe(3);
    expect(progress.total).toBe(5);
    expect(progress.text).toBe('已答 3 / 共 5 题');
  });

  it('全部作答时为 5 / 5', () => {
    const answers = { q_overall: 5, q_recommend: 9, q_topic: 'capital', q_needs: ['buyer'], q_comment: '很好' };
    expect(buildProgress(survey, answers).text).toBe('已答 5 / 共 5 题');
    expect(countAnswered(survey.questions, answers)).toBe(5);
  });

  it('isAnswered 对各类空值返回 false', () => {
    expect(isAnswered(null)).toBe(false);
    expect(isAnswered(undefined)).toBe(false);
    expect(isAnswered('')).toBe(false);
    expect(isAnswered([])).toBe(false);
    expect(isAnswered(Number.NaN)).toBe(false);
    expect(isAnswered(0)).toBe(true);
    expect(isAnswered(['buyer'])).toBe(true);
  });
});
