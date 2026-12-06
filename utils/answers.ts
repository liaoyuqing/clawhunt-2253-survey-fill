import type { AnswerMap, AnswerValue, SurveyQuestion } from '../typings/survey';
import { isQuestionAnswered } from './progress';

/**
 * 只提交本问卷里存在的题，并丢弃未作答项（null / 空串 / 空白 / 空数组）。
 * 服务端按 question_id 回 422，因此提交体只保留真实作答，避免把 undefined 传给后端。
 */
export function sanitizeAnswers(questions: SurveyQuestion[], answers: AnswerMap): AnswerMap {
  const out: AnswerMap = {};
  for (const q of questions) {
    if (isQuestionAnswered(q, answers)) out[q.id] = answers[q.id];
  }
  return out;
}

/** 提交体：{ answers: {...} }，与 POST /api/mini/events/{id}/survey/submit 约定一致。 */
export interface SubmitPayload {
  answers: AnswerMap;
}

export function buildSubmitPayload(
  questions: SurveyQuestion[],
  answers: AnswerMap,
): SubmitPayload {
  return { answers: sanitizeAnswers(questions, answers) };
}

/**
 * 把一次作答合并进既有答案表（纯函数，页面与测试共用）。
 * 传 null 表示清空该题。
 */
export function applyAnswer(answers: AnswerMap, questionId: string, value: AnswerValue): AnswerMap {
  return { ...answers, [questionId]: value };
}

/** 清掉某题的错误（作答即撤销标红）。 */
export function clearError(errors: Record<string, string>, questionId: string): Record<string, string> {
  if (!(questionId in errors)) return errors;
  const next = { ...errors };
  delete next[questionId];
  return next;
}
