import type { SurveyQuestion } from '../../typings/survey';
import { isOptionDisabled, toggleMulti } from '../../utils/validate';

Component({
  properties: {
    question: { type: Object, value: {} as SurveyQuestion },
    value: { type: Array, value: [] as string[] },
    ordinal: { type: Number, value: 1 },
    error: { type: String, value: '' },
    disabled: { type: Boolean, value: false },
  },
  data: {
    selected: [] as string[],
    disabledKeys: {} as Record<string, boolean>,
    limitText: '',
  },
  observers: {
    'value, question': function (value: string[], question: SurveyQuestion) {
      const selected = Array.isArray(value) ? value : [];
      this.applySelectionInternal(question, selected);
    },
  },
  methods: {
    buildDisabled(question: SurveyQuestion, selected: string[]): Record<string, boolean> {
      const map: Record<string, boolean> = {};
      for (const option of question.options ?? []) {
        map[option.key] = isOptionDisabled(question, selected, option.key);
      }
      return map;
    },
    limitTextOf(question: SurveyQuestion, selected: string[]): string {
      const limit = question.max_select;
      if (!limit) return '';
      return `已选 ${selected.length} / ${limit} 项，达到上限后其余选项不可选`;
    },
    applySelectionInternal(question: SurveyQuestion, selected: string[]) {
      this.setData({
        selected,
        disabledKeys: this.buildDisabled(question, selected),
        limitText: this.limitTextOf(question, selected),
      });
    },
    onChange(e: WechatMiniprogram.CustomEvent<{ value: string[] }>) {
      const question = this.data.question as SurveyQuestion;
      const next = e.detail.value ?? [];
      const limit = question.max_select || 0;
      if (limit > 0 && next.length > limit) {
        // 兜底：原生 checkbox-group 未拦住时回退，并提示上限
        this.applySelectionInternal(question, this.data.selected as string[]);
        this.triggerEvent('overflow', { max: limit });
        return;
      }
      this.applySelectionInternal(question, next);
      this.triggerEvent('answer', { value: next });
    },
    /** 供外部在服务端 422 后重置选中项，走同一条上限校验路径。 */
    applySelection(keys: string[]) {
      const question = this.data.question as SurveyQuestion;
      let acc: string[] = [];
      for (const key of keys) acc = toggleMulti(question, acc, key);
      this.applySelectionInternal(question, acc);
      return acc;
    },
  },
});
