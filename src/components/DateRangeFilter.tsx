import { CalendarRange } from "lucide-react";

import type { DateRangePreset } from "../data/filters";

const OPTIONS: ReadonlyArray<{ value: DateRangePreset; label: string }> = [
  { value: "all", label: "全部时间" },
  { value: "thisWeek", label: "本周" },
  { value: "lastWeek", label: "上周" },
  { value: "thisMonth", label: "本月" },
  { value: "lastMonth", label: "上月" },
];

/**
 * 按推文发布时间筛选。用原生 select 而非自绘下拉：五个固定选项，
 * 原生控件自带键盘导航、无障碍语义和移动端适配，自己写只会更差。
 */
export function DateRangeFilter({
  value,
  onChange,
}: {
  value: DateRangePreset;
  onChange: (next: DateRangePreset) => void;
}) {
  const active = value !== "all";
  return (
    <label className={`range-filter${active ? " is-active" : ""}`}>
      <CalendarRange size={18} strokeWidth={1.9} aria-hidden="true" />
      <span className="range-filter__label">时间范围</span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value as DateRangePreset)}
        aria-label="按发布时间筛选"
      >
        {OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}
