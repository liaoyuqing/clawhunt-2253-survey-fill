import type { AnswerMap, AnswerValue, QuestionError, Survey } from '../../typings/survey';
import { clearDraft, createWxStorage, loadDraft } from '../../utils/draft';
import { createDraftWriter } from '../../utils/draft-writer';
import { buildProgress } from '../../utils/progress';
import { toRenderErrors, validateRequired } from '../../utils/validate';
import { describeState } from '../../utils/state';
import { applyAnswer, buildSubmitPayload, clearError } from '../../utils/answers';
import { acquireSubmitLock, reduceSubmitResult } from '../../utils/submit';
import { fetchSurvey, submitSurvey } from '../../api/survey';

/** 演示用户 id：演示工程不接登录，用本地存储里的演示身份；真实接入时换成登录态里的 user_id。 */
const USER_ID_STORAGE_KEY = 'demo_user_id';
const FALLBACK_USER_ID = 'u-demo-guest';
/** 演示用「已填好」入口：与 evt-demo-001 同一份问卷，仅用于截图时预置答案。 */
const DEMO_FILLED_EVENT_ID = 'evt-demo-filled';
/** 演示「服务端 422 逐题错误」入口：题目同上，提交必回 422。 */
const DEMO_422_EVENT_ID = 'evt-demo-422';
const DEMO_BASE_EVENT_ID = 'evt-demo-001';

const DEMO_ANSWERS: AnswerMap = {
  q_overall: 4,
  q_recommend: 8,
  q_topic: 'supply',
  q_needs: ['buyer', 'fund'],
  q_comment: '希望增加圆桌讨论与分组对接环节。',
};

Page({
  data: {
    loading: true,
    notFound: false,
    survey: null as Survey | null,
    stateView: describeState('available'),
    answers: {} as AnswerMap,
    errors: {} as Record<string, string>,
    progress: { answered: 0, total: 0, text: '已答 0 / 共 0 题' },
    progressPercent: 0,
    submitting: false,
    submitted: false,
    submitError: '',
    draftSavedAt: '',
  },

  storage: null as ReturnType<typeof createWxStorage> | null,
  writer: null as ReturnType<typeof createDraftWriter> | null,
  survey: null as Survey | null,
  userId: FALLBACK_USER_ID,

  demoMode: '',

  onLoad(query: Record<string, string | undefined>) {
    let eventId = query.event_id || '';
    this.demoMode = query.demo || '';
    // 两个演示入口都用单一参数（避免 `&` 在命令行里被 shell 截断），等价于 demo=answers
    if (eventId === DEMO_FILLED_EVENT_ID) {
      eventId = DEMO_BASE_EVENT_ID;
      this.demoMode = 'answers';
    } else if (eventId === DEMO_422_EVENT_ID) {
      this.demoMode = 'answers';
    }
    this.setData({ loading: true, notFound: false });

    if (!eventId) {
      this.setData({ loading: false, notFound: true });
      return;
    }

    this.initDeps();
    this.loadSurvey(eventId);
  },

  onHide() {
    // 离开页面立刻落盘，避免 500ms 防抖窗口内的作答丢失
    this.writer?.flush();
  },

  onUnload() {
    this.writer?.flush();
    this.writer?.cancel();
  },

  /** 建立 storage / 草稿写入器 / 用户身份。 */
  initDeps() {
    const storage = createWxStorage(wx);
    this.storage = storage;

    let userId = '';
    try {
      const raw = wx.getStorageSync(USER_ID_STORAGE_KEY);
      userId = typeof raw === 'string' && raw ? raw : '';
    } catch {
      userId = '';
    }
    if (!userId) {
      userId = FALLBACK_USER_ID;
      try {
        wx.setStorageSync(USER_ID_STORAGE_KEY, userId);
      } catch {
        // 存储不可用时降级为内存态：草稿能力失效但不阻塞填写
      }
    }
    this.userId = userId;
  },

  loadSurvey(eventId: string) {
    fetchSurvey(eventId)
      .then((survey) => {
        if (!survey) {
          this.setData({ loading: false, notFound: true });
          return;
        }
        this.survey = survey;
        const stateView = describeState(survey.state, survey.open_at);
        wx.setNavigationBarTitle({ title: survey.title || '会后问卷' });

        if (stateView.blocking) {
          this.setData({ loading: false, survey, stateView });
          return;
        }

        const restored = this.storage ? loadDraft(this.storage, survey.event_id, this.userId, survey.questions) : null;
        const answers: AnswerMap = { ...(restored ?? {}) };
        this.writer = createDraftWriter({
          storage: this.storage!,
          eventId: survey.event_id,
          userId: this.userId,
        });

        this.setData({ loading: false, survey, stateView, answers, draftSavedAt: restored ? '已恢复上次草稿' : '' }, () => {
          this.refreshProgress();
          this.applyDemoAnswers();
        });
      })
      .catch(() => {
        this.setData({ loading: false, notFound: true });
      });
  },

  /**
   * 演示入口（README「演示入口参数」同步说明）：query 带 demo=answers 时预填一组虚构答案，
   * 用于截取「4 种题型渲染」与「多选达上限」画面。它只调用与手工作答完全相同的
   * writeAnswer 路径（防抖草稿、进度刷新、清错），不绕过任何渲染或校验分支；
   * 生产接入时删掉这个分支即可，页面其余逻辑不受影响。
   */
  applyDemoAnswers() {
    if (this.demoMode !== 'answers') return;
    const survey = this.survey;
    if (!survey) return;
    for (const q of survey.questions) {
      if (q.id in DEMO_ANSWERS) this.writeAnswer(q.id, DEMO_ANSWERS[q.id]);
    }
  },

  /** 作答统一入口：写 answers → 刷新进度 → 500ms 防抖存草稿。 */
  onAnswer(e: WechatMiniprogram.CustomEvent<{ value: AnswerValue }>) {
    const qid = this.resolveQuestionId(e);
    if (!qid) return;
    this.writeAnswer(qid, e.detail.value);
  },

  writeAnswer(qid: string, value: AnswerValue) {
    const answers = applyAnswer(this.data.answers, qid, value);
    const errors = clearError(this.data.errors, qid);

    this.setData({ answers, errors }, () => {
      this.refreshProgress();
    });

    this.writer?.schedule(answers);
    this.setData({ draftSavedAt: `草稿已自动保存 ${formatClock(new Date())}（退出后再次进入会自动恢复）` });
  },

  /** 组件事件不带题号时，从事件源的 data-qid 定位。 */
  resolveQuestionId(e: WechatMiniprogram.CustomEvent): string {
    const dataset = (e.currentTarget as unknown as { dataset?: { qid?: string } })?.dataset;
    if (dataset?.qid) return dataset.qid;
    const target = (e.target as unknown as { dataset?: { qid?: string } })?.dataset;
    return target?.qid ?? '';
  },

  refreshProgress() {
    const survey = this.survey;
    if (!survey) return;
    const progress = buildProgress(survey, this.data.answers);
    const percent = progress.total === 0 ? 0 : Math.round((progress.answered / progress.total) * 100);
    this.setData({ progress, progressPercent: percent });
  },

  /** 多选超限兜底提示（组件已按 max_select 禁用其余选项）。 */
  onOverflow(e: WechatMiniprogram.CustomEvent<{ max: number }>) {
    wx.showToast({ title: `最多选择 ${e.detail.max} 项`, icon: 'none' });
  },

  onSubmit() {
    const survey = this.survey;
    if (!survey) return;
    // 防重复点击：提交中或已提交成功时直接丢弃
    if (!acquireSubmitLock({ submitting: this.data.submitting, done: this.data.submitted })) return;

    const clientErrors = validateRequired(survey.questions, this.data.answers);
    if (clientErrors.length > 0) {
      this.applyErrors(clientErrors);
      wx.showToast({ title: `还有 ${clientErrors.length} 道必答题未填`, icon: 'none' });
      return;
    }

    this.setData({ submitting: true, submitError: '' });
    const payload = buildSubmitPayload(survey.questions, this.data.answers);

    submitSurvey(survey.event_id, payload.answers)
      .then((res) => {
        const outcome = reduceSubmitResult(survey.questions, res);
        if (outcome.kind === 'success') {
          this.onSubmitSuccess(survey);
          return;
        }
        this.setData({ submitting: false });
        if (outcome.kind === 'invalid') {
          this.applyErrors(outcome.errors);
        } else {
          this.setData({ submitError: outcome.message });
        }
      })
      .catch(() => {
        this.setData({ submitting: false, submitError: '网络异常，请稍后重试' });
      });
  },

  /** 提交成功：清草稿 + 切到「感谢你的反馈」视图。 */
  onSubmitSuccess(survey: Survey) {
    if (this.storage) clearDraft(this.storage, survey.event_id, this.userId);
    this.writer?.cancel();
    this.setData({
      submitting: false,
      submitted: true,
      answers: {},
      errors: {},
      draftSavedAt: '',
      stateView: describeState('submitted'),
      survey: { ...survey, state: 'submitted' },
    });
  },

  /** 标红 + 滚动定位到第一道错题。 */
  applyErrors(errors: QuestionError[]) {
    const survey = this.survey;
    if (!survey || errors.length === 0) return;
    this.setData({ errors: toRenderErrors(survey.questions, errors) }, () => {
      this.scrollToQuestion(errors[0].question_id);
    });
  },

  scrollToQuestion(qid: string) {
    const query = wx.createSelectorQuery();
    query.select(`#q-${qid}`).boundingClientRect();
    query.selectViewport().scrollOffset();
    query.exec((res: unknown[]) => {
      const rect = res[0] as { top?: number } | null;
      const viewport = res[1] as { scrollTop?: number } | null;
      if (!rect || typeof rect.top !== 'number') return;
      wx.pageScrollTo({ scrollTop: Math.max(0, (viewport?.scrollTop ?? 0) + rect.top - 12), duration: 220 });
    });
  },

  onBackToSignup() {
    wx.navigateBack({
      delta: 1,
      fail: () => {
        wx.showToast({ title: '返回我的报名', icon: 'none' });
      },
    });
  },
});

function formatClock(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}
