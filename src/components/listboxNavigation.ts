/**
 * 下拉列表的键盘导航。自绘下拉必须自己补齐原生 select 免费提供的这套
 * 行为，否则键盘用户就只剩鼠标可用了。
 */
export type ListboxKey =
  | "ArrowDown"
  | "ArrowUp"
  | "Home"
  | "End"
  | "Escape"
  | "Enter"
  | " "
  | "Tab";

export interface ListboxState {
  open: boolean;
  activeIndex: number;
}

export interface ListboxAction {
  next: ListboxState;
  /** 该按键是否应被消费，避免页面跟着滚动或提交表单。 */
  preventDefault: boolean;
  /** 需要提交当前高亮项。 */
  commit: boolean;
}

function clamp(index: number, count: number): number {
  if (count === 0) return 0;
  return Math.min(Math.max(index, 0), count - 1);
}

export function reduceListboxKey(
  state: ListboxState,
  key: string,
  count: number,
): ListboxAction {
  const keep: ListboxAction = { next: state, preventDefault: false, commit: false };
  if (count === 0) return keep;

  if (!state.open) {
    // 收起时，上下键与确认键都用于展开，并把高亮落在当前项上。
    if (key === "ArrowDown" || key === "ArrowUp" || key === "Enter" || key === " ") {
      return {
        next: { open: true, activeIndex: clamp(state.activeIndex, count) },
        preventDefault: true,
        commit: false,
      };
    }
    return keep;
  }

  switch (key) {
    case "ArrowDown":
      return {
        // 到底不回卷：回卷会让人以为列表还很长，反复越过边界。
        next: { open: true, activeIndex: clamp(state.activeIndex + 1, count) },
        preventDefault: true,
        commit: false,
      };
    case "ArrowUp":
      return {
        next: { open: true, activeIndex: clamp(state.activeIndex - 1, count) },
        preventDefault: true,
        commit: false,
      };
    case "Home":
      return { next: { open: true, activeIndex: 0 }, preventDefault: true, commit: false };
    case "End":
      return {
        next: { open: true, activeIndex: count - 1 },
        preventDefault: true,
        commit: false,
      };
    case "Enter":
    case " ":
      return {
        next: { open: false, activeIndex: state.activeIndex },
        preventDefault: true,
        commit: true,
      };
    case "Escape":
      // 关闭但不提交，让用户能反悔。
      return {
        next: { open: false, activeIndex: state.activeIndex },
        preventDefault: true,
        commit: false,
      };
    case "Tab":
      // 不拦截 Tab：焦点应当正常离开，只是顺手收起列表。
      return {
        next: { open: false, activeIndex: state.activeIndex },
        preventDefault: false,
        commit: false,
      };
    default:
      return keep;
  }
}
