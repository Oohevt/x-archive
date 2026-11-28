import { CalendarRange } from "lucide-react";

import type { DateRangePreset } from "../data/filters";
import { FilterDropdown } from "./FilterDropdown";

const OPTIONS: ReadonlyArray<{ value: DateRangePreset; label: string }> = [
  { value: "all", label: "全部时间" },
  { value: "thisWeek", label: "本周" },
  { value: "lastWeek", label: "上周" },
  { value: "thisMonth", label: "本月" },
  { value: "lastMonth", label: "上月" },
];

export function DateRangeFilter({
  value,
  onChange,
}: {
  value: DateRangePreset;
  onChange: (next: DateRangePreset) => void;
}) {
  return (
    <FilterDropdown
      value={value}
      options={OPTIONS}
      label="时间范围"
      hint="按发布时间筛选"
      icon={<CalendarRange size={18} strokeWidth={1.9} aria-hidden="true" />}
      onChange={onChange}
    />
  );
}
