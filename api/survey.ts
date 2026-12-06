import type { Survey } from '../typings/survey';
import { findMockSurvey } from '../mock/data';

/**
 * 接口对接点（README「接口对接点」同步列出）：
 *   GET  /api/mini/events/{id}/survey          -> Survey
 *   POST /api/mini/events/{id}/survey/submit   -> 204，或 422 {errors:[{question_id,message}]}
 *
 * 本单按工单允许先用 mock：useMock 由 app.ts 的 globalData.apiMode 决定，
 * 默认 'mock'。切换到 'http' 时只替换本文件的两个函数，页面与组件无需改动。
 */
export interface SubmitResult {
  ok: boolean;
  status: number;
  errors?: { question_id: string; message: string }[];
  body?: unknown;
}

export const API_MODE: 'mock' | 'http' = 'mock';

/** mock 提交失败开关：用于演示 422 逐题错误路径（AC4 的页面侧呈现）。 */
let forced422: { question_id: string; message: string }[] | null = null;

export function __setMockSubmitErrors(errors: { question_id: string; message: string }[] | null): void {
  forced422 = errors;
}

/** 演示「服务端 422 逐题错误」用的入口：与 evt-demo-001 同一份问卷，提交必回 422。 */
export const DEMO_422_EVENT_ID = 'evt-demo-422';

/** 服务端返回的逐题错误样例（页面据此标红并定位，AC4 的页面侧呈现）。 */
export const DEMO_422_ERRORS: { question_id: string; message: string }[] = [
  { question_id: 'q_topic', message: '该议题场次已满，请改选其他方向' },
  { question_id: 'q_needs', message: '资源对接最多选择 2 项' },
];

export function fetchSurvey(eventId: string): Promise<Survey | null> {
  // mock 分支：同步返回，包一层 Promise 保持与真实接口同形。
  // evt-demo-422 复用 available 那份题目，仅换 event_id，保证演示与真实问卷同形
  const survey = findMockSurvey(eventId === DEMO_422_EVENT_ID ? 'evt-demo-001' : eventId);
  if (survey && eventId === DEMO_422_EVENT_ID) {
    return Promise.resolve({
      ...survey,
      event_id: DEMO_422_EVENT_ID,
      intro: '演示：提交后服务端返回 422，逐题错误会标红并滚动定位到第一道错题。',
    });
  }
  return Promise.resolve(survey);
}

export function submitSurvey(
  eventId: string,
  answers: Record<string, unknown>,
): Promise<SubmitResult> {
  if (eventId === DEMO_422_EVENT_ID) {
    const errors = forced422 && forced422.length > 0 ? forced422 : DEMO_422_ERRORS;
    return Promise.resolve({ ok: false, status: 422, errors, body: { errors } });
  }
  if (forced422 && forced422.length > 0) {
    return Promise.resolve({ ok: false, status: 422, errors: forced422, body: { errors: forced422 } });
  }
  void answers;
  return Promise.resolve({ ok: true, status: 204 });
}