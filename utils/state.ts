import type { SurveyState } from '../typings/survey';

export interface StateView {
  /** 是否展示状态提示视图（available 时为 false，渲染问卷）。 */
  blocking: boolean;
  title: string;
  text: string;
  badge: string;
}

/** 把 ISO 时间按东八区格式化成「X 月 X 日」；非法/缺失返回空串。 */
export function formatOpenDate(iso: string | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const shifted = new Date(d.getTime() + (8 * 60 + d.getTimezoneOffset()) * 60_000);
  return `${shifted.getMonth() + 1} 月 ${shifted.getDate()} 日`;
}

/**
 * 五种 state 的文案映射（工单原文措辞）：
 *   not_eligible -> 签到后才能填写问卷
 *   not_open     -> 问卷将于 X 月 X 日开放
 *   closed       -> 问卷已截止
 *   submitted    -> 感谢你的反馈
 *   available    -> 渲染问卷
 */
export function describeState(state: SurveyState, openAt?: string): StateView {
  switch (state) {
    case 'not_eligible':
      return { blocking: true, title: '暂不可填写', text: '签到后才能填写问卷', badge: '未签到' };
    case 'not_open': {
      const date = formatOpenDate(openAt);
      return {
        blocking: true,
        title: '问卷尚未开放',
        text: date ? `问卷将于 ${date} 开放` : '问卷将于活动结束后开放',
        badge: '未开放',
      };
    }
    case 'closed':
      return { blocking: true, title: '问卷已结束', text: '问卷已截止', badge: '已截止' };
    case 'submitted':
      return { blocking: true, title: '已提交', text: '感谢你的反馈', badge: '已提交' };
    case 'available':
    default:
      return { blocking: false, title: '', text: '', badge: '' };
  }
}
