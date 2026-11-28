import { Images, Timer } from "lucide-react";

import {
  VIDEO_DURATION_RANGES,
  type MediaFilter,
  type VideoDurationFilter,
} from "../data/filters";
import { FilterDropdown } from "./FilterDropdown";

const MEDIA_OPTIONS: ReadonlyArray<{ value: MediaFilter | "all"; label: string }> = [
  { value: "all", label: "全部类型" },
  { value: "image", label: "只看图片" },
  { value: "video", label: "只看视频" },
];

const VIDEO_DURATION_OPTIONS = [
  { value: "all" as const, label: "不限时长" },
  ...Object.keys(VIDEO_DURATION_RANGES).map((key) => {
    const value = key as VideoDurationFilter;
    return { value, label: VIDEO_DURATION_RANGES[value].label };
  }),
];

export function MediaTypeFilter({
  value,
  onChange,
}: {
  value: MediaFilter | null;
  onChange: (next: MediaFilter | null) => void;
}) {
  return (
    <FilterDropdown
      value={value ?? "all"}
      options={MEDIA_OPTIONS}
      label="媒体类型"
      hint="按媒体类型筛选，可只看图片或视频（含 GIF）"
      icon={<Images size={18} strokeWidth={1.9} aria-hidden="true" />}
      onChange={(next) => onChange(next === "all" ? null : next)}
    />
  );
}

export function VideoDurationFilterControl({
  value,
  onChange,
}: {
  value: VideoDurationFilter | null;
  onChange: (next: VideoDurationFilter | null) => void;
}) {
  return (
    <FilterDropdown
      value={value ?? "all"}
      options={VIDEO_DURATION_OPTIONS}
      label="视频时长"
      hint="按视频时长筛选。没有时长信息的视频只出现在不限时长中。"
      icon={<Timer size={18} strokeWidth={1.9} aria-hidden="true" />}
      onChange={(next) => onChange(next === "all" ? null : next)}
    />
  );
}
