export interface ScrollDeps {
  query: (selector: string) => Promise<{ top: number } | null>;
  pageScrollTo: (opts: { scrollTop: number; duration?: number }) => void;
}

/** 小程序无 URL 锚点：量元素位置再 pageScrollTo */
export async function scrollToQuestion(deps: ScrollDeps, questionId: string): Promise<boolean> {
  const rect = await deps.query(`#q-${questionId}`);
  if (!rect) return false;
  deps.pageScrollTo({ scrollTop: Math.max(0, Math.round(rect.top)), duration: 240 });
  return true;
}

type WxScrollApi = { createSelectorQuery(): any; pageScrollTo(o: { scrollTop: number; duration?: number }): void };

export function toScrollDeps(api: WxScrollApi): ScrollDeps {
  return {
    query: (selector) =>
      new Promise((resolve) => {
        const q = api.createSelectorQuery();
        q.select(selector).boundingClientRect();
        q.selectViewport().scrollOffset();
        q.exec((res: any[]) => {
          const [rect, view] = res ?? [];
          if (!rect || typeof rect.top !== 'number') return resolve(null);
          resolve({ top: rect.top + (typeof view?.scrollTop === 'number' ? view.scrollTop : 0) });
        });
      }),
    pageScrollTo: (o) => api.pageScrollTo(o),
  };
}
