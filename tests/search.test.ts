import { describe, expect, it } from "vitest";

import {
  isEmptySearchQuery,
  matchesSearchQuery,
  parseSearchQuery,
} from "../src/data/search";

function matches(query: string, text: string): boolean {
  return matchesSearchQuery(parseSearchQuery(query), text);
}

describe("parseSearchQuery", () => {
  it("空查询不含任何条件，等同于不筛选", () => {
    expect(isEmptySearchQuery(parseSearchQuery(""))).toBe(true);
    expect(isEmptySearchQuery(parseSearchQuery("   "))).toBe(true);
  });

  it("空格拆成多个可选词", () => {
    expect(parseSearchQuery("react vue").terms).toEqual([
      { value: "react", mode: "any", prefix: false },
      { value: "vue", mode: "any", prefix: false },
    ]);
  });

  it("引号内不再按空格拆分", () => {
    expect(parseSearchQuery('"hello world"').terms).toEqual([
      { value: "hello world", mode: "any", prefix: false },
    ]);
  });

  it("识别必须、排除与前缀标记", () => {
    expect(parseSearchQuery("+a -b c*").terms).toEqual([
      { value: "a", mode: "must", prefix: false },
      { value: "b", mode: "exclude", prefix: false },
      { value: "c", mode: "any", prefix: true },
    ]);
  });

  it("标记可以叠加在短语上", () => {
    expect(parseSearchQuery('+"hello world"').terms).toEqual([
      { value: "hello world", mode: "must", prefix: false },
    ]);
  });

  it("大小写统一，比对时不受输入影响", () => {
    expect(parseSearchQuery("ReAct").terms[0].value).toBe("react");
  });
});

describe("matchesSearchQuery", () => {
  it("空查询匹配一切", () => {
    expect(matches("", "任意内容")).toBe(true);
  });

  it("多个可选词命中任意一个即可", () => {
    expect(matches("react vue", "我在学 vue")).toBe(true);
    expect(matches("react vue", "我在学 svelte")).toBe(false);
  });

  it("短语要求整体出现，而非各词分别出现", () => {
    expect(matches('"hello world"', "say hello world now")).toBe(true);
    expect(matches('"hello world"', "hello there, world")).toBe(false);
  });

  it("必须词缺失即淘汰，无论其他词是否命中", () => {
    expect(matches("+react vue", "vue 很好")).toBe(false);
    expect(matches("+react vue", "react 和 vue")).toBe(true);
  });

  it("排除词命中即淘汰", () => {
    expect(matches("react -vue", "react 和 vue")).toBe(false);
    expect(matches("react -vue", "只有 react")).toBe(true);
  });

  it("只有必须与排除时不额外要求可选词命中", () => {
    // "+react -vue" 应筛出全部含 react 且不含 vue 的内容，而不是空集。
    expect(matches("+react -vue", "react 真不错")).toBe(true);
  });

  it("前缀匹配从词首起算，不匹配词中间", () => {
    expect(matches("java*", "javascript 很流行")).toBe(true);
    expect(matches("script*", "javascript 很流行")).toBe(false);
    expect(matches("script*", "script kiddie")).toBe(true);
  });

  it("中文按子串匹配，不依赖分词", () => {
    expect(matches("客户端", "又一款免费的 Clash 客户端上线了")).toBe(true);
    expect(matches("服务端", "又一款免费的 Clash 客户端上线了")).toBe(false);
  });

  it("大小写不敏感", () => {
    expect(matches("CLASH", "clash 客户端")).toBe(true);
  });
});
