import { useEffect, useRef, useState } from "react";
import { Search, X } from "lucide-react";

/**
 * 归档内搜索。输入防抖 220ms 再提交：每敲一个字符都重跑一次全表扫描，
 * 上万条记录时输入会明显发涩。
 */
export function SearchBox({
  value,
  onChange,
}: {
  value: string;
  onChange: (next: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  const inputRef = useRef<HTMLInputElement>(null);

  // 外部清空筛选（比如切换分类）时同步回输入框。
  useEffect(() => setDraft(value), [value]);

  useEffect(() => {
    if (draft === value) return;
    const timer = window.setTimeout(() => onChange(draft), 220);
    return () => window.clearTimeout(timer);
  }, [draft, onChange, value]);

  return (
    <div className="search-box">
      <Search size={18} strokeWidth={1.9} aria-hidden="true" />
      <input
        ref={inputRef}
        type="search"
        value={draft}
        placeholder="搜索归档　空格=任一　&quot;短语&quot;　+必须　-排除　前缀*"
        aria-label="搜索归档内容"
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && draft) {
            event.stopPropagation();
            setDraft("");
            onChange("");
          }
        }}
      />
      {draft ? (
        <button
          className="search-box__clear"
          type="button"
          onClick={() => {
            setDraft("");
            onChange("");
            inputRef.current?.focus();
          }}
          aria-label="清空搜索"
        >
          <X size={16} strokeWidth={2.4} />
        </button>
      ) : null}
    </div>
  );
}
