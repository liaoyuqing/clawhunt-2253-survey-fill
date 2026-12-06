import { describe, expect, it, vi } from 'vitest';
import { scrollToQuestion, toScrollDeps } from '../utils/scroll';

describe('AC4 滚动定位：createSelectorQuery 量位置 + pageScrollTo', () => {
  it('AC4-11 命中题目：pageScrollTo 收到位置并返回 true', async () => {
    const calls: number[] = [];
    const ok = await scrollToQuestion(
      { query: async () => ({ top: 336 }), pageScrollTo: (o) => calls.push(o.scrollTop) },
      'q_topic',
    );
    expect(ok).toBe(true);
    expect(calls).toEqual([336]);
  });

  it('AC4-12 元素不存在：不滚动、返回 false', async () => {
    const calls: number[] = [];
    const ok = await scrollToQuestion(
      { query: async () => null, pageScrollTo: (o) => calls.push(o.scrollTop) },
      'q_topic',
    );
    expect(ok).toBe(false);
    expect(calls).toEqual([]);
  });

  it('AC4-13 位置为负：夹到 0 再滚动', async () => {
    const calls: number[] = [];
    await scrollToQuestion({ query: async () => ({ top: -42 }), pageScrollTo: (o) => calls.push(o.scrollTop) }, 'q_nps');
    expect(calls).toEqual([0]);
  });

  it('AC4-14 toScrollDeps 走真 API：selector 带 #q- 前缀，viewport.scrollTop 计入最终位置', async () => {
    const seen: string[] = [];
    let scrolled = -1;
    const deps = toScrollDeps({
      createSelectorQuery: () => ({
        select: (s: string) => {
          seen.push(s);
          return { boundingClientRect: () => undefined };
        },
        selectViewport: () => ({ scrollOffset: () => undefined }),
        exec: (cb: (res: any[]) => void) => cb([{ top: 120 }, { scrollTop: 400 }]),
      }),
      pageScrollTo: (o: { scrollTop: number }) => { scrolled = o.scrollTop; },
    });
    expect(await scrollToQuestion(deps, 'q_topic')).toBe(true);
    expect(seen).toEqual(['#q-q_topic']);
    expect(scrolled).toBe(520);
  });

  it('AC4-15 量不到元素（rect 为 null）：返回 false 且不滚动', async () => {
    let scrolled = false;
    const deps = toScrollDeps({
      createSelectorQuery: () => ({
        select: () => ({ boundingClientRect: () => undefined }),
        selectViewport: () => ({ scrollOffset: () => undefined }),
        exec: (cb: (res: any[]) => void) => cb([null, { scrollTop: 0 }]),
      }),
      pageScrollTo: () => { scrolled = true; },
    });
    expect(await scrollToQuestion(deps, 'q_topic')).toBe(false);
    expect(scrolled).toBe(false);
  });
});
