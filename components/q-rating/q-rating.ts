import type { SurveyQuestion } from '../../typings/survey';
import { normalizeNps } from '../../utils/nps';

Component({
  properties: {
    question: { type: Object, value: {} as SurveyQuestion },
    value: { type: null, value: null },
    ordinal: { type: Number, value: 1 },
    error: { type: String, value: '' },
    disabled: { type: Boolean, value: false },
  },
  data: {
    isStar: true,
    starValue: 0,
    starText: '未评分',
    npsValue: -1,
    npsValues: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
  },
  observers: {
    'value, question': function (value: number | null, question: SurveyQuestion) {
      const isStar = question.scale !== 'nps';
      const num = typeof value === 'number' && Number.isFinite(value) ? value : null;
      if (isStar) {
        const starValue = num ?? 0;
        this.setData({ isStar, starValue, starText: num === null ? '未评分' : `${num}.0 分` });
      } else {
        this.setData({ isStar, npsValue: num === null ? -1 : num });
      }
    },
  },
  methods: {
    onRateChange(e: WechatMiniprogram.CustomEvent<{ value: number }>) {
      const value = Number(e.detail.value) || 0;
      this.setData({ starValue: value, starText: `${value}.0 分` });
      this.triggerEvent('answer', { value });
    },
    /**
     * NPS 只认 0–10 的整数：dataset 来自 WXML 渲染层，可能是字符串、小数或被改写的越界值，
     * 后端按整数评分入库，所以送进 triggerEvent 之前先归一化，非法点击直接丢弃（不 setData、不上报）。
     */
    onNpsTap(e: WechatMiniprogram.TouchEvent) {
      const score = normalizeNps(e.currentTarget.dataset.value);
      if (score === null) return;
      this.setData({ npsValue: score });
      this.triggerEvent('answer', { value: score });
    },
  },
});
