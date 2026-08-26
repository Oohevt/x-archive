import { Bookmark, Database, Heart, UsersRound } from "lucide-react";

import type { ArchiveCategory, CategoryCounts } from "../shared/types";

const NAV_ITEMS = [
  { category: "like", label: "点赞", Icon: Heart },
  { category: "bookmark", label: "书签", Icon: Bookmark },
  { category: "following", label: "关注", Icon: UsersRound },
] as const;

interface SidebarProps {
  category: ArchiveCategory;
  counts: CategoryCounts;
  connected: boolean;
  isExtension: boolean;
  profileHandle?: string;
  onCategoryChange: (category: ArchiveCategory) => void;
}

export function Sidebar({
  category,
  counts,
  connected,
  isExtension,
  profileHandle,
  onCategoryChange,
}: SidebarProps) {
  return (
    <aside className="sidebar">
      <div className="brand" aria-label="X Archive">
        <span className="brand__mark">X</span>
        <span className="brand__name">Archive</span>
      </div>

      <nav className="sidebar__nav" aria-label="归档分类">
        {NAV_ITEMS.map(({ category: itemCategory, label, Icon }) => (
          <button
            className={`nav-item${category === itemCategory ? " is-active" : ""}`}
            type="button"
            key={itemCategory}
            onClick={() => onCategoryChange(itemCategory)}
            aria-current={category === itemCategory ? "page" : undefined}
            title={`${label} · ${counts[itemCategory].toLocaleString("zh-CN")}`}
          >
            <Icon size={24} strokeWidth={1.8} />
            <span className="nav-item__label">{label}</span>
          </button>
        ))}
      </nav>

      <div className="storage-status">
        <Database size={23} strokeWidth={1.7} aria-hidden="true" />
        <div className="storage-status__copy">
          <span>本地存储</span>
          <span className={`connection-state${connected ? " is-connected" : ""}`}>
            <i aria-hidden="true" />
            {connected
              ? profileHandle
                ? `@${profileHandle}`
                : "已连接"
              : profileHandle
                ? `@${profileHandle} · 仅本地`
              : isExtension
                ? "等待连接"
                : "演示数据"}
          </span>
        </div>
      </div>
    </aside>
  );
}
