import type { AnswerMap, AnswerValue, Survey, SurveyQuestion } from '../typings/survey';

/**
 * 判断题目的答案是否"已作答"。
 * - 单选 / 文本：非空字符串即已答（去掉首尾空白后非空）
 * - 多选：数组长度 > 0
 * - 评分：数字（含 0，NPS 的 0 分是合法答案）
 */
export function isAnswered(value: AnswerValue | undefined): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === 'string') return value.trim().length > 0;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) return value.length > 0;
  return false;
}

/** 单题是否已答，按题型归一。 */
export function isQuestionAnswered(question: SurveyQuestion, answers: AnswerMap): boolean {
  return isAnswered(answers[question.id]);
}

/**
 * 顶部进度「已答 N / 共 M 题」。
 * M 为题目总数（含非必填），N 为已作答题目数。
 */
export function countAnswered(questions: SurveyQuestion[], answers: AnswerMap): number {
  return questions.reduce((n, q) => (isQuestionAnswered(q, answers) ? n + 1 : n), 0);
}

export interface Progress {
  answered: number;
  total: number;
  text: string;
}

export function buildProgress(survey: Pick<Survey, 'questions'>, answers: AnswerMap): Progress {
  const total = survey.questions.length;
  const answered = countAnswered(survey.questions, answers);
  return { answered, total, text: `已答 ${answered} / 共 ${total} 题` };
}
