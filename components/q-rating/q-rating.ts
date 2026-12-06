import type { SurveyQuestion } from '../../typings/survey';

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
    onNpsTap(e: WechatMiniprogram.TouchEvent) {
      const value = Number(e.currentTarget.dataset.value);
      this.setData({ npsValue: value });
      this.triggerEvent('answer', { value });
    },
  },
});
