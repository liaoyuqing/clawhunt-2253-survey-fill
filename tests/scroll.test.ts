import { describe, expect, it } from 'vitest';
import { ANCHOR_OFFSET, scrollToQuestion, toScrollDeps, type ScrollMetrics } from '../utils/scroll';

const metrics = (pageTop: number, scrollTop: number, height: number, viewportHeight = 800): ScrollMetrics => ({
  pageTop,
  height,
  scrollTop,
  viewportHeight,
});

const record = () => {
  const calls: number[] = [];
  return { calls, pageScrollTo: (o: { scrollTop: number }) => calls.push(o.scrollTop) };
};

describe('AC4 滚动定位：量绝对坐标 + 已可见不打断', () => {
  it('AC4-14 适配层把视口坐标换算成页面绝对坐标，selector 为 #q-<id>', async () => {
    const seen: string[] = [];
    const deps = toScrollDeps({
      createSelectorQuery: () => ({
        select: (s: string) => {
          seen.push(s);
          return { boundingClientRect: () => undefined };
        },
        selectViewport: () => ({ scrollOffset: () => undefined }),
        exec: (cb: (res: any[]) => void) => cb([{ top: 120, height: 90 }, { scrollTop: 400 }]),
      }),
      getWindowInfo: () => ({ windowHeight: 800 }),
      pageScrollTo: () => undefined,
    });
    const m = await deps.measure('#q-q_topic');
    expect(seen).toEqual(['#q-q_topic']);
    expect(m).toEqual({ pageTop: 520, height: 90, scrollTop: 400, viewportHeight: 800 });
  });

  it('AC4-15 已完整可见：不滚动、返回 false', async () => {
    const r = record();
    const ok = await scrollToQuestion({ measure: async () => metrics(220, 200, 100), pageScrollTo: r.pageScrollTo }, 'q_topic');
    expect(ok).toBe(false);
    expect(r.calls).toEqual([]);
  });

  it('AC4-16 元素在视口下方：滚到 pageTop - ANCHOR_OFFSET', async () => {
    const r = record();
    const ok = await scrollToQuestion({ measure: async () => metrics(1200, 0, 100), pageScrollTo: r.pageScrollTo }, 'q_needs');
    expect(ok).toBe(true);
    expect(r.calls).toEqual([1188]);
  });

  it('AC4-17 目标在页面顶部以内：夹到 0', async () => {
    const r = record();
    const ok = await scrollToQuestion({ measure: async () => metrics(5, 0, 100), pageScrollTo: r.pageScrollTo }, 'q_overall');
    expect(ok).toBe(true);
    expect(r.calls).toEqual([0]);
  });

  it('AC4-18 量不到元素：返回 false 且不滚动', async () => {
    const r = record();
    const ok = await scrollToQuestion({ measure: async () => null, pageScrollTo: r.pageScrollTo }, 'q_topic');
    expect(ok).toBe(false);
    expect(r.calls).toEqual([]);
  });

  it('AC4-19 元素高过视口：仍滚到首部，不被可见判定短路', async () => {
    const r = record();
    const ok = await scrollToQuestion({ measure: async () => metrics(1200, 0, 900), pageScrollTo: r.pageScrollTo }, 'q_comment');
    expect(ANCHOR_OFFSET).toBe(12);
    expect(ok).toBe(true);
    expect(r.calls).toEqual([1188]);
  });
});
