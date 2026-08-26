/**
 * 归档内搜索的查询解析。语法对齐 Twillot：
 *
 *   关键词          单词匹配
 *   词1 词2         空格分隔 = 任一命中即可（OR）
 *   "完整短语"       引号内按整体匹配，空格不再拆分
 *   +必须词         前缀 + = 必须命中（AND）
 *   -排除词         前缀 - = 命中则排除
 *   前缀*           尾部 * = 前缀匹配
 *
 * 不建全文索引：X Archive 的量级下逐条比对足够快，而倒排索引要在每次
 * 同步时维护，代价和出错面都更大。Twillot 的 IndexedDB 里同样没有全文索引。
 */
export interface SearchTerm {
  /** 已转小写，比对时两侧统一。 */
  value: string;
  mode: "any" | "must" | "exclude";
  /** 尾部带 * 时按前缀匹配，否则子串匹配。 */
  prefix: boolean;
}

export interface SearchQuery {
  terms: SearchTerm[];
}

const TOKEN_PATTERN = /[+-]?"[^"]*"\*?|[^\s]+/g;

export function parseSearchQuery(input: string): SearchQuery {
  const terms: SearchTerm[] = [];
  for (const raw of input.match(TOKEN_PATTERN) ?? []) {
    let rest = raw;
    let mode: SearchTerm["mode"] = "any";
    if (rest.startsWith("+")) {
      mode = "must";
      rest = rest.slice(1);
    } else if (rest.startsWith("-")) {
      mode = "exclude";
      rest = rest.slice(1);
    }

    let prefix = false;
    if (rest.endsWith("*")) {
      prefix = true;
      rest = rest.slice(0, -1);
    }
    // 引号内原样保留，空格不再拆分。
    if (rest.length >= 2 && rest.startsWith('"') && rest.endsWith('"')) {
      rest = rest.slice(1, -1);
    }

    const value = rest.trim().toLowerCase();
    if (value) terms.push({ value, mode, prefix });
  }
  return { terms };
}

function termHits(haystack: string, term: SearchTerm): boolean {
  if (!term.prefix) return haystack.includes(term.value);
  // 前缀匹配：词首或串首命中即可。
  if (haystack.startsWith(term.value)) return true;
  let index = haystack.indexOf(term.value);
  while (index > 0) {
    if (/\s|[.,;:!?()[\]{}"'@#/-]/.test(haystack[index - 1])) return true;
    index = haystack.indexOf(term.value, index + 1);
  }
  return false;
}

/**
 * 只有 must 与 exclude 时不要求任何 any 命中；存在 any 词时至少命中一个。
 * 这样 "+react -vue" 能筛出全部含 react 且不含 vue 的内容，而不是空集。
 */
export function matchesSearchQuery(
  query: SearchQuery,
  haystack: string,
): boolean {
  if (query.terms.length === 0) return true;
  const text = haystack.toLowerCase();

  let anyCount = 0;
  let anyHit = false;
  for (const term of query.terms) {
    const hit = termHits(text, term);
    if (term.mode === "must" && !hit) return false;
    if (term.mode === "exclude" && hit) return false;
    if (term.mode === "any") {
      anyCount += 1;
      if (hit) anyHit = true;
    }
  }
  return anyCount === 0 || anyHit;
}

export function isEmptySearchQuery(query: SearchQuery): boolean {
  return query.terms.length === 0;
}
