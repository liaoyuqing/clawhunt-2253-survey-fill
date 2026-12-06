import type { QuestionError, SurveyQuestion } from '../typings/survey';
import { parse422Body, toRenderErrors } from './validate';
import type { SubmitResult } from '../api/survey';

export type SubmitOutcome =
  | { kind: 'success' }
  | { kind: 'invalid'; errors: QuestionError[]; renderErrors: Record<string, string>; anchor: string }
  | { kind: 'error'; message: string };

/**
 * 提交结果归约（纯函数，页面只负责 setData）：
 * - 204 / ok            -> success（页面清草稿并切到感谢视图）
 * - 422 + 可归属题号     -> invalid，逐题错误 + 首错锚点，用于标红与滚动定位
 * - 422 但无题号         -> error，只给整体提示，不误标任何题目
 * - 其他状态码 / 网络异常 -> error
 */
export function reduceSubmitResult(
  questions: SurveyQuestion[],
  result: SubmitResult | null,
  networkFailed = false,
): SubmitOutcome {
  if (networkFailed || result === null) {
    return { kind: 'error', message: '网络异常，请稍后重试' };
  }
  if (result.ok) return { kind: 'success' };

  if (result.status === 422) {
    const fromBody = parse422Body(questions, result.body);
    const errors = fromBody.length > 0 ? fromBody : parse422Body(questions, { errors: result.errors ?? [] });
    if (errors.length === 0) {
      return { kind: 'error', message: '提交未通过服务端校验，请检查答案后重试' };
    }
    return {
      kind: 'invalid',
      errors,
      renderErrors: toRenderErrors(questions, errors),
      anchor: `#q-${errors[0].question_id}`,
    };
  }

  return { kind: 'error', message: `提交失败（HTTP ${result.status}），请稍后重试` };
}

/**
 * 防重复点击：提交中再次触发一律丢弃。
 * 返回 true 表示本次可以真正发起请求。
 */
export function acquireSubmitLock(state: { submitting: boolean; done: boolean }): boolean {
  return !state.submitting && !state.done;
}
