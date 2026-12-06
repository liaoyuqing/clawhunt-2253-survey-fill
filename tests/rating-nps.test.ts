import { describe, expect, it } from 'vitest';
import { NPS_MAX, NPS_MIN, normalizeNps } from '../utils/nps';

describe('AC1 NPS 评分整数约束', () => {
  it('AC1-20 接受 0 与 10 两端', () => {
    expect(normalizeNps(0)).toBe(0);
    expect(normalizeNps(10)).toBe(10);
    expect(normalizeNps(NPS_MIN)).toBe(0);
    expect(normalizeNps(NPS_MAX)).toBe(10);
  });

  it('AC1-21 接受整数字符串（WXML dataset 传下来就是字符串）', () => {
    expect(normalizeNps('7')).toBe(7);
    expect(normalizeNps(' 3 ')).toBe(3);
  });

  it('AC1-22 丢弃越界值', () => {
    for (const raw of [-1, 11, 100, '-2']) expect(normalizeNps(raw)).toBeNull();
  });

  it('AC1-23 丢弃非整数与非数字', () => {
    for (const raw of [4.5, '4.5', 'abc', '', '   ', null, undefined, {}, []]) {
      expect(normalizeNps(raw)).toBeNull();
    }
  });
});
