import type { CategoryPageCursor } from "../data/db";

/**
 * 翻页器的页码跳转。无筛选时归档用游标分页，只有真的翻到过的页才有
 * 已记录的游标；跳到没去过的页必须改用 offset 定位，跳回去过的页则
 * 沿用游标，保持与顺序翻页一致的稳定性。
 */

/**
 * 目标页能否用已记录的游标定位。第 1 页永远可以——空游标就代表从头
 * 开始，不必真的翻过。
 */
export function isCursorKnown(
  cursors: readonly (CategoryPageCursor | undefined)[],
  targetIndex: number,
): boolean {
  return targetIndex === 0 || cursors[targetIndex] !== undefined;
}

/**
 * 解析输入框里的页码。非纯数字或超出范围时返回 null，让输入框退回
 * 当前页码；合法但越界的数字收敛到边界，而不是拒绝掉。
 */
export function parsePageJump(raw: string, totalPages: number): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const page = Number(trimmed);
  if (!Number.isSafeInteger(page) || page < 1) return null;
  return Math.min(page, Math.max(1, totalPages));
}

/**
 * 归档条数变了（同步写入或整理删除），已记下的翻页游标全部作废：
 * 新条目插在时间线头部后，旧的「第 2 页起点」会跳过中间几条。
 */
export function shouldResetPagerOnCountChange(
  previousCount: number | null,
  nextCount: number,
): boolean {
  return previousCount !== null && previousCount !== nextCount;
}

/**
 * 当前页里找选中项。没有选中时预览栏默认看第一条；选中了却不在本页
 * 时返回 null，绝不能悄悄换成别人——删除按钮会点错。
 */
export function resolveSelectedItem<T extends { id: string }>(
  items: readonly T[],
  selectedId: string | null,
): T | null {
  if (items.length === 0) return null;
  if (!selectedId) return items[0] ?? null;
  return items.find((item) => item.id === selectedId) ?? null;
}
