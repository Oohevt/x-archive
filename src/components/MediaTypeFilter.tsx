import { useEffect, useId, useRef, useState } from "react";
import { Check, ChevronDown, Images } from "lucide-react";

import type { MediaFilter } from "../data/filters";
import { reduceListboxKey } from "./listboxNavigation";

type MediaTypeOption = MediaFilter | "all";

const OPTIONS: ReadonlyArray<{ value: MediaTypeOption; label: string }> = [
  { value: "all", label: "全部类型" },
  { value: "image", label: "只看图片" },
  { value: "video", label: "只看视频" },
];

/**
 * 按媒体类型筛选：只看图片 / 只看视频（含 GIF）。结构沿用时间范围下拉，
 * 样式与键盘导航都复用同一套，保持顶栏控件的观感一致。
 */
export function MediaTypeFilter({
  value,
  onChange,
}: {
  value: MediaTypeOption;
  onChange: (next: MediaFilter | null) => void;
}) {
  const listboxId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const currentIndex = Math.max(
    OPTIONS.findIndex((option) => option.value === value),
    0,
  );
  const [state, setState] = useState({ open: false, activeIndex: currentIndex });
  const stateRef = useRef(state);
  stateRef.current = state;
  const active = value !== "all";
  const current = OPTIONS[currentIndex];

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
    const selected = OPTIONS[index].value;
    onChange(selected === "all" ? null : selected);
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
        aria-label={`按媒体类型筛选，当前${current.label}`}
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
        <Images size={18} strokeWidth={1.9} aria-hidden="true" />
        <span className="range-filter__label">媒体类型</span>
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
