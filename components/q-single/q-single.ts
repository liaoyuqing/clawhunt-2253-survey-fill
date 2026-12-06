import type { SurveyQuestion } from '../../typings/survey';

Component({
  properties: {
    question: { type: Object, value: {} as SurveyQuestion },
    value: { type: String, value: '' },
    ordinal: { type: Number, value: 1 },
    error: { type: String, value: '' },
    disabled: { type: Boolean, value: false },
  },
  methods: {
    onChange(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
      this.triggerEvent('answer', { value: e.detail.value });
    },
  },
});
