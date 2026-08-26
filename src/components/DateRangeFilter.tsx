import { useRef, useState } from "react";
import { CalendarRange, ChevronDown } from "lucide-react";

import type { DateRangePreset } from "../data/filters";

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
 * 仍用原生 select 承载交互——它自带键盘导航、无障碍语义和移动端选择器，
 * 自绘下拉只会更差。但 select 铺满整个控件并置为透明，可见内容由自己
 * 渲染：把 select 放在 label 里的话，点图标和文字只会聚焦而不展开，
 * 整个框看着可点、实际只有右侧那一小块能点。
 */
export function DateRangeFilter({
  value,
  onChange,
}: {
  value: DateRangePreset;
  onChange: (next: DateRangePreset) => void;
}) {
  const active = value !== "all";
  const current = OPTIONS.find((option) => option.value === value) ?? OPTIONS[0];

  /*
   * 只在键盘聚焦时显示焦点环。Chrome 对 <select> 在鼠标点击后同样匹配
   * :focus-visible（与 button 不同），于是点一下就留一圈线框，而紧邻的
   * 排序按钮不会——同一排控件表现不一致。这里自行区分来源：聚焦前是否
   * 刚发生过指针按下。
   */
  const [keyboardFocus, setKeyboardFocus] = useState(false);
  const pointerFocusRef = useRef(false);

  return (
    <div
      className={`range-filter${active ? " is-active" : ""}`}
      data-keyboard-focus={keyboardFocus || undefined}
      onPointerDown={() => {
        pointerFocusRef.current = true;
      }}
    >
      <CalendarRange size={18} strokeWidth={1.9} aria-hidden="true" />
      <span className="range-filter__label">时间范围</span>
      <span className="range-filter__value">{current.label}</span>
      <ChevronDown size={16} strokeWidth={2} aria-hidden="true" />
      <select
        className="range-filter__input"
        value={value}
        onChange={(event) => onChange(event.target.value as DateRangePreset)}
        aria-label="按发布时间筛选"
        onFocus={() => {
          setKeyboardFocus(!pointerFocusRef.current);
          pointerFocusRef.current = false;
        }}
        onBlur={() => setKeyboardFocus(false)}
      >
        {OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}
