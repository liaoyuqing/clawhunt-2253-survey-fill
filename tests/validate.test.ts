import { describe, expect, it } from 'vitest';
import type { SurveyQuestion } from '../typings/survey';
import {
  REQUIRED_MESSAGE,
  firstErrorIndex,
  isOptionDisabled,
  mapServerErrors,
  mergeErrors,
  parse422Body,
  SERVER_MESSAGE_MAX,
  toErrorMap,
  toggleMulti,
  validateRequired,
} from '../utils/validate';

const multi: SurveyQuestion = {
  id: 'q_needs',
  title: '您希望后续获得哪些资源对接（最多选 2 项）',
  type: 'multi',
  required: true,
  max_select: 2,
  options: [
    { key: 'buyer', label: '潜在买方引荐' },
    { key: 'supplier', label: '供应商匹配' },
    { key: 'fund', label: '产业基金对接' },
    { key: 'park', label: '园区落地政策' },
  ],
};

const questions: SurveyQuestion[] = [
  { id: 'q_overall', title: '整体满意度', type: 'rating', scale: 'star5', required: true },
  { id: 'q_topic', title: '关注议题', type: 'single', required: true, options: [{ key: 'supply', label: '供应链协同' }] },
  multi,
  { id: 'q_comment', title: '其他建议', type: 'text', required: false, max_length: 200 },
];

describe('AC3 多选达到 max_select 后其余选项禁用', () => {
  it('AC3-1 未达上限时所有选项可选', () => {
    expect(isOptionDisabled(multi, [], 'buyer')).toBe(false);
    expect(isOptionDisabled(multi, ['buyer'], 'supplier')).toBe(false);
  });

  it('AC3-2 选满 2 项后，未选中项全部禁用，已选中项仍可反选', () => {
    const selected = ['buyer', 'fund'];

    expect(isOptionDisabled(multi, selected, 'supplier')).toBe(true);
    expect(isOptionDisabled(multi, selected, 'park')).toBe(true);
    expect(isOptionDisabled(multi, selected, 'buyer')).toBe(false);
    expect(isOptionDisabled(multi, selected, 'fund')).toBe(false);

    const untouched = multi.options!.filter((o) => !selected.includes(o.key));
    expect(untouched.every((o) => isOptionDisabled(multi, selected, o.key))).toBe(true);
  });

  it('AC3-3 点击第 3 项时 toggleMulti 不新增，返回原集合', () => {
    const selected = ['buyer', 'fund'];
    expect(toggleMulti(multi, selected, 'park')).toEqual(['buyer', 'fund']);
    expect(toggleMulti(multi, selected, 'park')).toHaveLength(2);
  });

  it('AC3-4 反选后腾出名额，之前禁用的选项重新可用并可选中', () => {
    const full = ['buyer', 'fund'];
    const afterRemove = toggleMulti(multi, full, 'buyer');
    expect(afterRemove).toEqual(['fund']);

    expect(isOptionDisabled(multi, afterRemove, 'park')).toBe(false);
    expect(toggleMulti(multi, afterRemove, 'park')).toEqual(['fund', 'park']);
  });

  it('AC3-5 未设 max_select 的多选不限项', () => {
    const unlimited: SurveyQuestion = { ...multi, max_select: undefined };
    expect(isOptionDisabled(unlimited, ['a', 'b', 'c', 'd'], 'e')).toBe(false);
  });

  it('AC3-6 loc 里带下标时也能找回题号，未知题号直接丢弃', () => {
    const tail = parse422Body(questions, { detail: [{ loc: ['body', 'answers', 'q_topic', '0'], msg: '选项非法' }] });
    const head = parse422Body(questions, { detail: [{ loc: ['body', 'answers', 0, 'q_topic'], msg: '选项非法' }] });
    const none = parse422Body(questions, { detail: [{ loc: ['body', 'answers', 'nope', '0'], msg: 'x' }] });

    expect(tail).toEqual([{ question_id: 'q_topic', message: '选项非法' }]);
    expect(head).toEqual([{ question_id: 'q_topic', message: '选项非法' }]);
    expect(none).toEqual([]);
  });
});

describe('AC4 服务端 422 逐题错误映射到题目', () => {
  it('AC4-1 标准 {errors:[{question_id,message}]} 映射到对应题号', () => {
    const errors = parse422Body(questions, {
      status: 422,
      errors: [
        { question_id: 'q_overall', message: '请完成评分' },
        { question_id: 'q_needs', message: '请至少选择 1 项' },
      ],
    });

    expect(errors).toEqual([
      { question_id: 'q_overall', message: '请完成评分' },
      { question_id: 'q_needs', message: '请至少选择 1 项' },
    ]);
    expect(toErrorMap(errors)).toMatchObject({ q_overall: '请完成评分', q_needs: '请至少选择 1 项' });
    expect(errors.some((e) => e.question_id === 'q_topic')).toBe(false);
  });

  it('AC4-2 FastAPI 风格 {detail:[{loc,msg}]} 取 loc 末段作题号', () => {
    const errors = parse422Body(questions, {
      detail: [
        { loc: ['body', 'answers', 'q_topic'], msg: 'field required', type: 'value_error.missing' },
        { loc: ['body', 'answers', 'q_comment'], msg: 'too long' },
      ],
    });

    expect(errors).toEqual([
      { question_id: 'q_topic', message: 'field required' },
      { question_id: 'q_comment', message: 'too long' },
    ]);
    expect(toErrorMap(errors).q_topic).toBe('field required');
  });

  it('AC4-3 未知题号 / 重复题号 / 脏数据被丢弃，不会误标到别的题', () => {
    const errors = mapServerErrors(questions, [
      { question_id: 'q_not_exist', message: 'x' },
      { question_id: 'q_overall', message: '第一次' },
      { question_id: 'q_overall', message: '第二次' },
      {} as never,
      null as never,
    ]);

    expect(errors).toEqual([{ question_id: 'q_overall', message: '第一次' }]);
  });

  it('AC4-4 非 422 形态的响应体解析结果为空，不影响页面（不抛出）', () => {
    expect(parse422Body(questions, null)).toEqual([]);
    expect(parse422Body(questions, 'boom')).toEqual([]);
    expect(parse422Body(questions, { detail: 'Not Found' })).toEqual([]);
    expect(parse422Body(questions, { errors: [] })).toEqual([]);
  });

  it('AC4-5 前端必填错误与服务端错误合并时服务端文案优先', () => {
    const client = validateRequired(questions, {});
    const merged = mergeErrors(client, [{ question_id: 'q_topic', message: '服务端：请选择议题' }]);

    expect(client).toHaveLength(3);
    expect(toErrorMap(merged).q_topic).toBe('服务端：请选择议题');
    expect(toErrorMap(merged).q_overall).toBe(REQUIRED_MESSAGE);
  });
});

describe('必填校验与滚动定位', () => {
  it('全部必答已填时错误为空', () => {
    const errors = validateRequired(questions, {
      q_overall: 5,
      q_topic: 'supply',
      q_needs: ['buyer'],
    });
    expect(errors).toEqual([]);
    expect(firstErrorIndex(errors)).toBe(-1);
  });

  it('NPS 的 0 分算已答，不会被判为未填', () => {
    const errors = validateRequired(
      [{ id: 'q_nps', title: '推荐意愿', type: 'rating', scale: 'nps', required: true }],
      { q_nps: 0 },
    );
    expect(errors).toEqual([]);
  });

  it('空白字符串等同于未作答', () => {
    const errors = validateRequired(
      [{ id: 'q_text', title: '建议', type: 'text', required: true }],
      { q_text: '   ' },
    );
    expect(errors).toHaveLength(1);
    expect(errors[0].question_id).toBe('q_text');
  });

  it('存在错误时 firstErrorIndex 指向待定位的首个错误下标', () => {
    const errors = validateRequired(questions, { q_overall: 3 });
    expect(errors.map((e) => e.question_id)).toEqual(['q_topic', 'q_needs']);
    expect(firstErrorIndex(errors)).toBe(0);
  });

  it('AC4-6 服务端文案被清洗：标签/控制字符去掉、超长截断', () => {
    const errors = parse422Body(questions, {
      detail: [
        { loc: ['body', 'answers', 'q_topic'], msg: '<img src=x onerror=alert(1)>议题\n非法' },
        { loc: ['body', 'answers', 'q_comment'], msg: '长'.repeat(80) },
      ],
    });

    expect(toErrorMap(errors).q_topic).toBe('img src=x onerror=alert(1) 议题 非法');
    expect(toErrorMap(errors).q_comment).toHaveLength(SERVER_MESSAGE_MAX + 1);
    expect(toErrorMap(errors).q_comment.endsWith('…')).toBe(true);
  });

  it('AC4-7 清洗后为空则回落固定文案，不渲染空串', () => {
    const errors = parse422Body(questions, { detail: [{ loc: ['body', 'answers', 'q_topic'], msg: '<>\u0001  ' }] });

    expect(toErrorMap(errors).q_topic).toBe('该题未通过服务端校验');
  });
});
