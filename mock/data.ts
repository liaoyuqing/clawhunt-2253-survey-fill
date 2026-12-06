import type { Survey } from '../typings/survey';

/**
 * mock 数据：全部为虚构内容，不含任何真实企业或个人信息。
 * 对接点见 README「接口对接点」：
 *   GET  /api/mini/events/{id}/survey         -> Survey
 *   POST /api/mini/events/{id}/survey/submit  -> 204，或 422 {errors:[{question_id,message}]}
 *
 * 每个演示 event_id 对应一种 state，页面截图与手工验收都从这些入口进：
 *   evt-demo-001        available（5 题：star5 / nps / single / multi / text）
 *   evt-demo-noecheckin not_eligible
 *   evt-demo-notopen    not_open
 *   evt-demo-closed     closed
 *   evt-demo-submitted  submitted
 */
export const MOCK_SURVEYS: Record<string, Survey> = {
  'evt-demo-001': {
    event_id: 'evt-demo-001',
    title: '秋季产业对接会 · 会后问卷',
    intro: '感谢参会。问卷大约需要 2 分钟，可随时退出，作答会自动暂存。',
    state: 'available',
    questions: [
      {
        id: 'q_overall',
        title: '您对本次活动的整体满意度',
        type: 'rating',
        scale: 'star5',
        required: true,
      },
      {
        id: 'q_recommend',
        title: '您有多大可能向同行推荐本系列活动？',
        type: 'rating',
        scale: 'nps',
        required: true,
      },
      {
        id: 'q_topic',
        title: '您最关注的议题方向',
        type: 'single',
        required: true,
        options: [
          { key: 'supply', label: '供应链协同' },
          { key: 'capital', label: '资本与融资' },
          { key: 'talent', label: '人才与组织' },
        ],
      },
      {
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
      },
      {
        id: 'q_comment',
        title: '其他建议',
        type: 'text',
        required: false,
        max_length: 200,
        placeholder: '可填写对活动形式、议题或服务的建议',
      },
    ],
  },
  'evt-demo-closed': {
    event_id: 'evt-demo-closed',
    title: '夏季会员沙龙 · 会后问卷',
    intro: '',
    state: 'closed',
    questions: [],
  },
  'evt-demo-notopen': {
    event_id: 'evt-demo-notopen',
    title: '冬季理事会 · 会后问卷',
    intro: '',
    state: 'not_open',
    open_at: '2026-12-20T09:00:00+08:00',
    questions: [],
  },
  'evt-demo-submitted': {
    event_id: 'evt-demo-submitted',
    title: '秋季产业对接会 · 会后问卷',
    intro: '',
    state: 'submitted',
    questions: [],
  },
};

/** 未签到入口：任何请求都返回 not_eligible，用于 AC5 取证。 */
export const NOT_ELIGIBLE_EVENT_ID = 'evt-demo-noecheckin';

export function findMockSurvey(eventId: string): Survey | null {
  if (eventId === NOT_ELIGIBLE_EVENT_ID) {
    return {
      event_id: eventId,
      title: '会员开放日 · 会后问卷',
      intro: '',
      state: 'not_eligible',
      questions: [],
    };
  }
  return MOCK_SURVEYS[eventId] ?? null;
}

/** 演示入口清单，README 与截图脚本引用同一份。 */
export const DEMO_EVENT_IDS = {
  available: 'evt-demo-001',
  /** 与 available 同一份问卷，页面侧预置一组虚构答案，用于出「已作答」截图。 */
  available_filled: 'evt-demo-filled',
  /** 提交恒回 422 的入口（题目复用 available 那份），用于演示逐题错误标红与定位。 */
  available_422: 'evt-demo-422',
  not_eligible: NOT_ELIGIBLE_EVENT_ID,
  not_open: 'evt-demo-notopen',
  closed: 'evt-demo-closed',
  submitted: 'evt-demo-submitted',
} as const;