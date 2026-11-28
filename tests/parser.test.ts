import { describe, expect, it, vi } from "vitest";

import {
  BOOKMARK_FEATURES,
  PREFERRED_PAGE_SIZE,
  SYNC_PAGE_SIZE,
  syncProtocolRevision,
  X_OPERATIONS,
  X_PROFILE_ENDPOINTS,
} from "../src/x/config";
import { readLimitedText, XResponseLimitError } from "../src/x/limits";
import {
  parseAccountProfile,
  parseProfileFromXHomeHtml,
  parseTimelinePage,
  XSchemaError,
} from "../src/x/parser";
import { XTransactionIdGenerator } from "../src/x/transaction";

const author = {
  __typename: "User",
  rest_id: "42",
  is_blue_verified: true,
  core: {
    name: "Ada Lovelace",
    screen_name: "ada",
    created_at: "Sat Dec 10 12:00:00 +0000 2011",
  },
  legacy: {
    profile_image_url_https: "https://pbs.twimg.com/profile_images/42/a.jpg",
    description: "Analytical engine notes",
    followers_count: 1000,
    friends_count: 120,
    statuses_count: 88,
    favourites_count: 12,
    protected: false,
  },
};

function tweetResult(id: string, text: string) {
  return {
    __typename: "TweetWithVisibilityResults",
    tweet: {
      __typename: "Tweet",
      rest_id: id,
      core: { user_results: { result: author } },
      legacy: {
        id_str: id,
        full_text: text,
        created_at: "Tue Aug 25 08:00:00 +0000 2026",
        lang: "en",
        reply_count: 3,
        retweet_count: 4,
        favorite_count: 5,
        extended_entities: {
          media: [
            {
              id_str: `media-${id}`,
              type: "photo",
              media_url_https: `https://pbs.twimg.com/media/${id}.jpg`,
              original_info: { width: 1200, height: 800 },
            },
          ],
        },
      },
      views: { count: "900" },
    },
  };
}

describe("parseTimelinePage", () => {
  it("解析 TimelineAddEntries、TimelineAddToModule 和 bottom cursor", () => {
    const payload = {
      data: {
        bookmark_timeline_v2: {
          timeline: {
            instructions: [
              {
                type: "TimelineAddEntries",
                entries: [
                  {
                    entryId: "tweet-101",
                    sortIndex: "200",
                    content: {
                      itemContent: {
                        __typename: "TimelineTweet",
                        tweet_results: { result: tweetResult("101", "first") },
                      },
                    },
                  },
                  {
                    entryId: "cursor-bottom-1",
                    sortIndex: "100",
                    content: {
                      cursorType: "Bottom",
                      value: "cursor-next-page",
                    },
                  },
                ],
              },
              {
                type: "TimelineAddToModule",
                moduleItems: [
                  {
                    entryId: "tweet-102",
                    item: {
                      sortIndex: "190",
                      itemContent: {
                        __typename: "TimelineTweet",
                        tweet_results: { result: tweetResult("102", "second") },
                      },
                    },
                  },
                ],
              },
            ],
          },
        },
      },
    };

    const page = parseTimelinePage(
      payload,
      "owner-1",
      "bookmark",
      1_777_777_777_000,
    );

    expect(page.bottomCursor).toBe("cursor-next-page");
    expect(page.topSortIndex).toBe("200");
    expect(page.sortIndexes).toEqual(["200", "190"]);
    expect(page.users).toEqual([]);
    expect(page.posts).toHaveLength(2);
    expect(page.posts[0]).toMatchObject({
      id: "owner-1:bookmark:101",
      ownerId: "owner-1",
      category: "bookmark",
      tweetId: "101",
      sortIndex: "200",
      authorId: "42",
      authorName: "Ada Lovelace",
      authorHandle: "ada",
      authorVerified: true,
      text: "first",
      archivedAt: 1_777_777_777_000,
      metrics: { replies: 3, reposts: 4, likes: 5, views: 900 },
    });
    expect(page.posts[0].media[0]).toMatchObject({
      type: "image",
      url: "https://pbs.twimg.com/media/101.jpg",
      width: 1200,
      height: 800,
    });
  });

  it("失效条目计入 unavailable 并记录其 sortIndex", () => {
    const payload = {
      data: {
        bookmark_timeline_v2: {
          timeline: {
            instructions: [
              {
                type: "TimelineAddEntries",
                entries: [
                  {
                    entryId: "tweet-101",
                    sortIndex: "200",
                    content: {
                      itemContent: {
                        __typename: "TimelineTweet",
                        tweet_results: { result: tweetResult("101", "alive") },
                      },
                    },
                  },
                  {
                    // 已删除的推文：条目还在，内容被 X 换成墓碑。
                    entryId: "tweet-99",
                    sortIndex: "190",
                    content: {
                      itemContent: {
                        __typename: "TimelineTweet",
                        tweet_results: {
                          result: {
                            __typename: "TweetTombstone",
                            tombstone: { text: "此帖子已删除" },
                          },
                        },
                      },
                    },
                  },
                ],
              },
            ],
          },
        },
      },
    };

    const page = parseTimelinePage(payload, "owner-1", "bookmark");

    expect(page.unavailableCount).toBe(1);
    expect(page.unavailableSortIndexes).toEqual(["190"]);
    expect(page.posts).toHaveLength(1);
    expect(page.posts[0].tweetId).toBe("101");
  });

  it("解析 Following 用户并按账号生成隔离主键", () => {
    const payload = {
      data: {
        user: {
          result: {
            timeline: {
              timeline: {
                instructions: [
                  {
                    type: "TimelineAddToModule",
                    moduleItems: [
                      {
                        item: {
                          sortIndex: "987654321",
                          itemContent: {
                            __typename: "TimelineUser",
                            user_results: { result: author },
                          },
                        },
                      },
                    ],
                  },
                ],
              },
            },
          },
        },
      },
    };

    const page = parseTimelinePage(payload, "owner-2", "following", 1234);

    expect(page.posts).toEqual([]);
    expect(page.users).toHaveLength(1);
    expect(page.users[0]).toMatchObject({
      id: "owner-2:following:42",
      ownerId: "owner-2",
      category: "following",
      userId: "42",
      sortIndex: "987654321",
      name: "Ada Lovelace",
      handle: "ada",
      bio: "Analytical engine notes",
      followersCount: 1000,
      followingCount: 120,
      postsCount: 88,
      likesCount: 12,
      verified: true,
      protected: false,
      archivedAt: 1234,
    });
  });

  it("拒绝未知响应结构，避免把协议漂移误报为同步完成", () => {
    expect(() =>
      parseTimelinePage({ data: { changed_schema: true } }, "owner", "bookmark"),
    ).toThrow(XSchemaError);
  });

  it("接受带已识别空指令的合法空时间线", () => {
    expect(
      parseTimelinePage(
        {
          data: {
            timeline: {
              instructions: [{ type: "TimelineAddEntries", entries: [] }],
            },
          },
        },
        "owner",
        "bookmark",
      ),
    ).toMatchObject({
      posts: [],
      users: [],
      bottomCursor: null,
      topSortIndex: null,
    });
  });

  it("拒绝已识别时间线中的未知实体包装，避免静默漏项", () => {
    expect(() =>
      parseTimelinePage(
        {
          data: {
            timeline: {
              instructions: [
                {
                  type: "TimelineAddEntries",
                  entries: [
                    {
                      sortIndex: "99",
                      content: {
                        itemContent: {
                          __typename: "TimelineTweet",
                          tweet_results: {
                            result: { __typename: "NewTweetEnvelope" },
                          },
                        },
                      },
                    },
                  ],
                },
              ],
            },
          },
        },
        "owner",
        "bookmark",
      ),
    ).toThrow(XSchemaError);
  });

  it("拒绝非空 entry 的未知容器结构", () => {
    expect(() =>
      parseTimelinePage(
        {
          data: {
            timeline: {
              instructions: [
                {
                  type: "TimelineAddEntries",
                  entries: [
                    {
                      entryId: "tweet-new-shape",
                      sortIndex: "97",
                      content: {
                        entryType: "TimelineTimelineItem",
                        newItemContainer: { payload: {} },
                      },
                    },
                  ],
                },
              ],
            },
          },
        },
        "owner",
        "bookmark",
      ),
    ).toThrow(XSchemaError);
  });

  it("模块中任一 child 无法解析时整页失败关闭", () => {
    expect(() =>
      parseTimelinePage(
        {
          data: {
            timeline: {
              instructions: [
                {
                  type: "TimelineAddEntries",
                  entries: [
                    {
                      sortIndex: "96",
                      content: {
                        entryType: "TimelineTimelineModule",
                        items: [
                          {
                            item: {
                              sortIndex: "96",
                              itemContent: {
                                __typename: "TimelineTweet",
                                tweet_results: {
                                  result: tweetResult("106", "known"),
                                },
                              },
                            },
                          },
                          { item: { newItemContainer: { payload: {} } } },
                        ],
                      },
                    },
                  ],
                },
              ],
            },
          },
        },
        "owner",
        "bookmark",
      ),
    ).toThrow(XSchemaError);
  });

  it("允许明确的不可用推文作为空结果", () => {
    expect(
      parseTimelinePage(
        {
          data: {
            timeline: {
              instructions: [
                {
                  type: "TimelineAddEntries",
                  entries: [
                    {
                      sortIndex: "98",
                      content: {
                        itemContent: {
                          __typename: "TimelineTweet",
                          tweet_results: {
                            result: { __typename: "TweetUnavailable" },
                          },
                        },
                      },
                    },
                  ],
                },
              ],
            },
          },
        },
        "owner",
        "bookmark",
      ),
    ).toMatchObject({ posts: [], users: [], bottomCursor: null });
  });

  it("拒绝超过解析深度预算的时间线", () => {
    let payload: unknown = {
      type: "TimelineAddEntries",
      entries: [],
    };
    for (let index = 0; index < 70; index += 1) payload = { nested: payload };
    expect(() => parseTimelinePage(payload, "owner", "bookmark")).toThrow(
      /嵌套过深/,
    );
  });
});

describe("parseAccountProfile", () => {
  it("兼容 verify_credentials 的扁平用户结构", () => {
    expect(
      parseAccountProfile({
        id_str: "777",
        name: "Grace Hopper",
        screen_name: "ghopper",
        profile_image_url_https: "https://pbs.twimg.com/grace.jpg",
      }),
    ).toEqual({
      id: "777",
      name: "Grace Hopper",
      handle: "ghopper",
      avatarUrl: "https://pbs.twimg.com/grace.jpg",
    });
  });

  it("兼容当前 Relay UserByScreenName 的 user 包装结构", () => {
    expect(
      parseAccountProfile({
        data: {
          user_result_by_screen_name: {
            result: {
              __typename: "UserResults",
              user: {
                __typename: "User",
                rest_id: "888",
                core: { name: "Katherine Johnson", screen_name: "kjohnson" },
                avatar: { image_url: "https://pbs.twimg.com/katherine.jpg" },
              },
            },
          },
        },
      }),
    ).toEqual({
      id: "888",
      name: "Katherine Johnson",
      handle: "kjohnson",
      avatarUrl: "https://pbs.twimg.com/katherine.jpg",
    });
  });

  it("从 X 首页的 balanced users 对象识别当前账号", () => {
    const html = String.raw`<!doctype html>
      <script>window.__noise__={"users":{}};</script>
      <script type="application/json">
        {"entities":{"users":{"entities":{"999":{
          "name":"Alan Turing } Lab",
          "screen_name":"aturing",
          "profile_image_url_https":"https://pbs.twimg.com/alan.jpg",
          "description":"escaped quote: \" and a brace }"
        }}}},"tail":true}
      </script>`;

    expect(parseProfileFromXHomeHtml(html)).toEqual({
      id: "999",
      name: "Alan Turing } Lab",
      handle: "aturing",
      avatarUrl: "https://pbs.twimg.com/alan.jpg",
    });
  });
});

describe("X protocol config", () => {
  it("锁定当前发布包验证过的 query ids、operation 和书签关键 flag", () => {
    expect(X_OPERATIONS.bookmark).toMatchObject({
      queryId: "tUVliYsHyxrQIT4HXUWNdA",
      operationName: "Bookmarks",
    });
    expect(X_OPERATIONS.like).toMatchObject({
      queryId: "Ov0pT_9__tQmK-XIzOf7pQ",
      operationName: "Likes",
    });
    expect(X_OPERATIONS.following).toMatchObject({
      queryId: "UEMg7scHEoC_FsYmXhkRkQ",
      operationName: "Following",
    });
    expect(X_PROFILE_ENDPOINTS.userByScreenName).toMatchObject({
      queryId: "L_eCyvUxu-QprwFaWK0Wyg",
      operationName: "UserByScreenName",
    });
    expect(BOOKMARK_FEATURES.responsive_web_jetfuel_frame).toBe(true);
  });

  it("分页用自适应档位：优先 50 条，20 条安全档兜底", () => {
    // count 偏大时 X 会提前给出终止 cursor；大档位触发终止信号时必须
    // 降回安全档复核（见 syncCursor.shouldDemotePageSize）。
    expect(PREFERRED_PAGE_SIZE).toBe(50);
    expect(SYNC_PAGE_SIZE).toBe(20);
    expect(syncProtocolRevision("like")).toContain(
      "Ov0pT_9__tQmK-XIzOf7pQ",
    );
    expect(syncProtocolRevision("like")).toContain("page-size:adaptive");
    expect(syncProtocolRevision("bookmark")).toContain("schema:4");
  });

  // query id 与 features、variables 是配套的，改错直接 400/404。
  // 来源与比对见 docs/reverse-engineering/README.md。
  it("换 query id 会改变协议版本，从而强制该分类全量重放", () => {
    for (const category of ["bookmark", "like", "following"] as const) {
      expect(syncProtocolRevision(category)).toContain(
        X_OPERATIONS[category].queryId,
      );
    }
  });
});

describe("response budgets", () => {
  it("按实际字节限制流式响应", async () => {
    await expect(
      readLimitedText(new Response("123456"), 5, "fixture"),
    ).rejects.toBeInstanceOf(XResponseLimitError);
    await expect(
      readLimitedText(new Response("你好"), 6, "fixture"),
    ).resolves.toBe("你好");
  });
});

describe("X transaction id", () => {
  it("从首页 challenge 生成 id 并在同一实例复用初始化", async () => {
    const key = btoa(String.fromCharCode(...Array<number>(32).fill(1)));
    const row = "10 20 30 40 50 60 70 80 90 100 110";
    const path = `M00000000${Array<string>(16).fill(row).join("C")}`;
    const frames = Array.from(
      { length: 4 },
      (_, index) =>
        `<svg id="loading-x-anim-${index}"><g><path d="M0"/><path d="${path}"/></g></svg>`,
    ).join("");
    const home = `<html><head>
      <meta name="twitter-site-verification" content="${key}">
      <script>"https://abs.twimg.com/responsive-web/client-web/ondemand.s.fixturea.js"</script>
      </head><body>${frames}</body></html>`;
    const ondemand = "(x[0], 16);(x[1], 16);(x[2], 16);";
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(home, { status: 200 }))
      .mockResolvedValueOnce(new Response(ondemand, { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    vi.spyOn(Math, "random").mockReturnValue(0.25);

    try {
      const generator = new XTransactionIdGenerator();
      const first = await generator.generate(
        "GET",
        "/i/api/graphql/fixture/Bookmarks",
        1_700_000_000_000,
      );
      const second = await generator.generate(
        "GET",
        "/i/api/graphql/fixture/Likes",
        1_700_000_001_000,
      );

      expect(first).toMatch(/^[A-Za-z0-9+/]+$/);
      expect(second).toMatch(/^[A-Za-z0-9+/]+$/);
      expect(first).not.toBe(second);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
    }
  });
});

describe("视频清晰度变体", () => {
  function videoPayload(variants: Array<{ url: string; bitrate: number; content_type: string }>) {
    return {
      data: {
        bookmark_timeline_v2: {
          timeline: {
            instructions: [
              {
                type: "TimelineAddEntries",
                entries: [
                  {
                    entryId: "tweet-1",
                    sortIndex: "1000",
                    content: {
                      entryType: "TimelineTimelineItem",
                      itemContent: {
                        itemType: "TimelineTweet",
                        tweet_results: {
                          result: {
                            __typename: "Tweet",
                            rest_id: "1",
                            core: {
                              user_results: {
                                result: {
                                  __typename: "User",
                                  rest_id: "9",
                                  legacy: { screen_name: "a", name: "A" },
                                },
                              },
                            },
                            legacy: {
                              full_text: "video",
                              created_at: "Wed Aug 26 00:00:00 +0000 2026",
                              extended_entities: {
                                media: [
                                  {
                                    id_str: "m1",
                                    type: "video",
                                    media_url_https: "https://pbs.twimg.com/x.jpg",
                                    video_info: { variants },
                                  },
                                ],
                              },
                            },
                          },
                        },
                      },
                    },
                  },
                ],
              },
            ],
          },
        },
      },
    };
  }

  const mp4 = (h: number, bitrate: number) => ({
    url: `https://video.twimg.com/ext/vid/avc1/${h * 16 / 9 | 0}x${h}/v.mp4`,
    bitrate,
    content_type: "video/mp4",
  });

  /** 竖屏：短边是宽度。1860 x 9/16 = 1046，正好是 16:9 竖屏。 */
  const portrait = (h: number, bitrate: number) => ({
    url: `https://video.twimg.com/ext/vid/avc1/${Math.round((h * 9) / 16)}x${h}/p${h}.mp4`,
    bitrate,
    content_type: "video/mp4",
  });

  it("按码率降序保留全部清晰度，并用分辨率命名", () => {
    const page = parseTimelinePage(
      videoPayload([mp4(360, 632000), mp4(1080, 10368000), mp4(720, 2176000)]),
      "owner",
      "bookmark",
    );
    const media = page.posts[0].media[0];
    expect(media.variants?.map((v) => v.label)).toEqual(["1080p", "720p", "360p"]);
    expect(media.url).toBe(media.variants?.[0].url);
  });

  it("默认播放源仍是码率最高的那一档", () => {
    const page = parseTimelinePage(
      videoPayload([mp4(360, 632000), mp4(1080, 10368000)]),
      "owner",
      "bookmark",
    );
    expect(page.posts[0].media[0].url).toContain("1080");
  });

  it("同一清晰度只保留最高码率的一档，菜单里不出现两个 720p", () => {
    const page = parseTimelinePage(
      videoPayload([mp4(720, 2176000), mp4(720, 832000), mp4(360, 632000)]),
      "owner",
      "bookmark",
    );
    const variants = page.posts[0].media[0].variants;
    expect(variants?.map((v) => v.label)).toEqual(["720p", "360p"]);
    // 保留的是同标签里码率更高的那一条。
    expect(variants?.[0].bitrate).toBe(2176000);
  });

  it("去重后只剩一档时同样不写入 variants", () => {
    const page = parseTimelinePage(
      videoPayload([mp4(720, 2176000), mp4(720, 832000)]),
      "owner",
      "bookmark",
    );
    expect(page.posts[0].media[0].variants).toBeUndefined();
  });

  it("只有一档时不写入 variants，播放器不必显示只有一个选项的菜单", () => {
    const page = parseTimelinePage(
      videoPayload([mp4(720, 2176000)]),
      "owner",
      "bookmark",
    );
    expect(page.posts[0].media[0].variants).toBeUndefined();
  });

  it("竖屏视频不虚标：1046x1860 是 1046p 而不是 1860p", () => {
    // 取高度会让竖屏看着比 1440p 的 2K 还高，实际只相当于 1080p 档。
    const page = parseTimelinePage(
      videoPayload([portrait(1860, 10368000), portrait(1518, 2176000)]),
      "owner",
      "bookmark",
    );
    expect(page.posts[0].media[0].variants?.map((v) => v.label)).toEqual([
      "1046p",
      "854p",
    ]);
  });

  it("横屏视频不受影响，短边本来就是高度", () => {
    const page = parseTimelinePage(
      videoPayload([mp4(1080, 10368000), mp4(720, 2176000)]),
      "owner",
      "bookmark",
    );
    expect(page.posts[0].media[0].variants?.map((v) => v.label)).toEqual([
      "1080p",
      "720p",
    ]);
  });

  it("保留完整分辨率，界面可在竖屏时说明真实尺寸", () => {
    const page = parseTimelinePage(
      videoPayload([portrait(1860, 10368000), portrait(1518, 2176000)]),
      "owner",
      "bookmark",
    );
    expect(page.posts[0].media[0].variants?.[0].resolution).toBe("1046×1860");
  });

  it("忽略非 mp4 的变体，浏览器播不了 m3u8", () => {
    const page = parseTimelinePage(
      videoPayload([
        { url: "https://video.twimg.com/x.m3u8", bitrate: 0, content_type: "application/x-mpegURL" },
        mp4(720, 2176000),
        mp4(360, 632000),
      ]),
      "owner",
      "bookmark",
    );
    const variants = page.posts[0].media[0].variants;
    expect(variants?.every((v) => v.url.endsWith(".mp4"))).toBe(true);
    expect(variants).toHaveLength(2);
  });
});

