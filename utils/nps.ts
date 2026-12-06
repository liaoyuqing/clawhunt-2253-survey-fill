/** NPS 取值域：0–10 的整数，越界或非整数一律视为非法。 */
export const NPS_MIN = 0;
export const NPS_MAX = 10;

/**
 * 把 dataset 里来的任意值归一化成 NPS 分值。
 * dataset 由 WXML 渲染层写入，可能是字符串、小数或被改写的越界值，
 * 统一收敛成 0–10 的整数；非法返回 null，由调用方丢弃而不是猜一个默认分。
 * 放在 utils 里而不是组件内，是为了能脱离 Component() 在 node 下直接单测。
 */
export function normalizeNps(raw: unknown): number | null {
  const num =
    typeof raw === 'number'
      ? raw
      : typeof raw === 'string' && raw.trim() !== ''
        ? Number(raw)
        : NaN;
  if (!Number.isInteger(num)) return null;
  if (num < NPS_MIN || num > NPS_MAX) return null;
  return num;
}
