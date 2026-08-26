import { useEffect, useId, useRef, useState } from "react";
import { CalendarRange, Check, ChevronDown } from "lucide-react";

import type { DateRangePreset } from "../data/filters";
import { reduceListboxKey } from "./listboxNavigation";

const OPTIONS: ReadonlyArray<{ value: DateRangePreset; label: string }> = [
  { value: "all", label: "全部时间" },
  { value: "thisWeek", label: "本周" },
  { value: "lastWeek", label: "上周" },
  { value: "thisMonth", label: "本月" },
  { value: "lastMonth", label: "上月" },
];

/**
 * 按推文发布时间筛选。
 *
 * 自绘下拉而非原生 select：macOS 的原生弹层由系统绘制，会把选中项对齐到
 * 控件正上方、盖住按钮本身，CSS 无法干预。代价是原生 select 免费提供的
 * 键盘导航与 ARIA 语义都要自己补齐，见 listboxNavigation.ts。
 */
export function DateRangeFilter({
  value,
  onChange,
}: {
  value: DateRangePreset;
  onChange: (next: DateRangePreset) => void;
}) {
  const listboxId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const currentIndex = Math.max(
    OPTIONS.findIndex((option) => option.value === value),
    0,
  );
  const [state, setState] = useState({ open: false, activeIndex: currentIndex });
  /*
   * 按键处理读这里而非闭包里的 state：按住方向键时事件以约 30/秒 触发，
   * React 未必在两次之间重新渲染，连续按键会都基于同一个旧值，移动被吞掉。
   * 不用 setState 的更新函数形式，是因为 preventDefault 是副作用，
   * 放进更新函数会在 StrictMode 的双调用下执行两次。
   */
  const stateRef = useRef(state);
  stateRef.current = state;
  const active = value !== "all";
  const current = OPTIONS[currentIndex];

  // 点击控件之外即收起。用 pointerdown 而非 click：后者在按下与抬起
  // 之间若发生重排，可能落在别的元素上而收不起来。
  useEffect(() => {
    if (!state.open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) {
        setState((previous) => ({ ...previous, open: false }));
      }
    };
    document.addEventListener("pointerdown", onPointerDown);
    return () => document.removeEventListener("pointerdown", onPointerDown);
  }, [state.open]);

  const commit = (index: number) => {
    const next = { open: false, activeIndex: index };
    stateRef.current = next;
    setState(next);
    onChange(OPTIONS[index].value);
  };

  return (
    <div
      className={`range-filter${active ? " is-active" : ""}${state.open ? " is-open" : ""}`}
      ref={containerRef}
    >
      <button
        type="button"
        className="range-filter__trigger"
        aria-haspopup="listbox"
        aria-expanded={state.open}
        aria-controls={state.open ? listboxId : undefined}
        aria-label={`按发布时间筛选，当前${current.label}`}
        onClick={() =>
          setState((previous) => ({
            open: !previous.open,
            activeIndex: previous.open ? previous.activeIndex : currentIndex,
          }))
        }
        onKeyDown={(event) => {
          const action = reduceListboxKey(
            stateRef.current,
            event.key,
            OPTIONS.length,
          );
          if (action.preventDefault) event.preventDefault();
          if (action.commit) {
            commit(action.next.activeIndex);
            return;
          }
          stateRef.current = action.next;
          setState(action.next);
        }}
      >
        <CalendarRange size={18} strokeWidth={1.9} aria-hidden="true" />
        <span className="range-filter__label">时间范围</span>
        <span className="range-filter__value">{current.label}</span>
        <ChevronDown size={16} strokeWidth={2} aria-hidden="true" />
      </button>

      {state.open ? (
        <ul className="range-filter__menu" id={listboxId} role="listbox">
          {OPTIONS.map((option, index) => (
            <li
              key={option.value}
              role="option"
              aria-selected={option.value === value}
              className={`range-filter__option${
                index === state.activeIndex ? " is-active" : ""
              }`}
              // 用 pointerdown 而非 click：click 要等抬起，而外部的
              // pointerdown 监听会先一步把列表收起，导致选不中。
              onPointerDown={(event) => {
                event.preventDefault();
                commit(index);
              }}
              onPointerEnter={() =>
                setState((previous) => ({ ...previous, activeIndex: index }))
              }
            >
              <span className="range-filter__check" aria-hidden="true">
                {option.value === value ? <Check size={15} strokeWidth={2.4} /> : null}
              </span>
              {option.label}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
