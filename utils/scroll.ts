export interface ScrollMetrics {
  /** 元素上沿到页面顶部的绝对距离（px）。 */
  pageTop: number;
  /** 元素高度（px）。 */
  height: number;
  /** 当前页面滚动量（px）。 */
  scrollTop: number;
  /** 窗口可视高度（px）。 */
  viewportHeight: number;
}

export interface ScrollDeps {
  measure: (selector: string) => Promise<ScrollMetrics | null>;
  pageScrollTo: (opts: { scrollTop: number; duration?: number }) => void;
}

export const ANCHOR_OFFSET = 12;
export const BOTTOM_MARGIN = 24;

/** 量绝对坐标再滚；已完整可见则不打断阅读。 */
export async function scrollToQuestion(deps: ScrollDeps, questionId: string): Promise<boolean> {
  const m = await deps.measure('#q-' + questionId);
  if (!m) return false;
  const visibleTop = m.pageTop - m.scrollTop;
  if (visibleTop >= ANCHOR_OFFSET && visibleTop + m.height <= m.viewportHeight - BOTTOM_MARGIN) return false;
  deps.pageScrollTo({ scrollTop: Math.round(Math.max(0, m.pageTop - ANCHOR_OFFSET)), duration: 240 });
  return true;
}

type WxScrollApi = Pick<ScrollDeps, 'pageScrollTo'> & {
  createSelectorQuery(): any;
  getWindowInfo?(): { windowHeight?: number };
};

export function toScrollDeps(api: WxScrollApi): ScrollDeps {
  const win = api.getWindowInfo?.() ?? {};
  const measure = (selector: string) =>
    new Promise<ScrollMetrics | null>((resolve) => {
      const q = api.createSelectorQuery();
      q.select(selector).boundingClientRect();
      q.selectViewport().scrollOffset();
      q.exec((res: any[]) => {
        const [rect, view] = res ?? [];
        if (!rect || typeof rect.top !== 'number') return resolve(null);
        // 视口坐标 + 当前滚动量 = 页面绝对坐标，只在这里换算一次
        const pageTop = rect.top + (view?.scrollTop ?? 0);
        resolve({ pageTop, height: rect.height ?? 0, scrollTop: view?.scrollTop ?? 0, viewportHeight: win.windowHeight ?? 0 });
      });
    });
  return { ...api, measure };
}
