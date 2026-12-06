import type { SurveyQuestion } from '../../typings/survey';

const DEFAULT_MAX_LENGTH = 500;

Component({
  properties: {
    question: { type: Object, value: {} as SurveyQuestion },
    value: { type: String, value: '' },
    ordinal: { type: Number, value: 1 },
    error: { type: String, value: '' },
    disabled: { type: Boolean, value: false },
  },
  data: {
    textValue: '',
    maxLength: DEFAULT_MAX_LENGTH,
  },
  observers: {
    'value, question': function (value: string, question: SurveyQuestion) {
      this.setData({
        textValue: typeof value === 'string' ? value : '',
        maxLength: question.max_length || DEFAULT_MAX_LENGTH,
      });
    },
  },
  methods: {
    onInput(e: WechatMiniprogram.CustomEvent<{ value: string }>) {
      const value = e.detail.value ?? '';
      this.setData({ textValue: value });
      this.triggerEvent('answer', { value });
    },
  },
});
