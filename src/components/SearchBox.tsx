import { useEffect, useRef, useState } from "react";
import { Search, X } from "lucide-react";

/**
 * 归档内搜索。输入防抖 220ms 再提交：每敲一个字符都重跑一次全表扫描，
 * 上万条记录时输入会明显发涩。
 */
const SEARCH_SYNTAX_HINT = [
  "空格分隔：任一命中",
  '"短语"：整体匹配',
  "+词：必须包含",
  "-词：排除",
  "前缀*：按词首匹配",
].join("\n");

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
      <Search size={18} strokeWidth={1.9} aria-hidden="true">
        <title>搜索归档</title>
      </Search>
      <input
        ref={inputRef}
        type="search"
        value={draft}
        placeholder="搜索归档"
        // 语法写进占位符会被输入框截断，反而露出半截符号像是坏了。
        title={SEARCH_SYNTAX_HINT}
        aria-label="搜索归档内容"
        aria-describedby="search-syntax-hint"
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && draft) {
            event.stopPropagation();
            setDraft("");
            onChange("");
          }
        }}
      />
      <span id="search-syntax-hint" hidden>
        {SEARCH_SYNTAX_HINT}
      </span>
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
          title="清空搜索"
        >
          <X size={16} strokeWidth={2.4} />
        </button>
      ) : null}
    </div>
  );
}
