import { afterEach, describe, expect, it, vi } from "vitest";

import { fetchAuthenticatedProfile, requestTimelinePage } from "../src/x/client";
import { transactionIdGenerator } from "../src/x/transaction";
import type { AuthSession } from "../src/shared/types";

const session: AuthSession = {
  authorization: "Bearer fixture",
  csrfToken: "csrf-fixture",
  capturedAt: 1_777_777_777_000,
};

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("fetchAuthenticatedProfile", () => {
  it("使用当前 Relay UserByScreenName 变量并解析 immutable user ID", async () => {
    vi.spyOn(transactionIdGenerator, "generate").mockResolvedValue("fixture-id");
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("", { status: 404 }))
      .mockResolvedValueOnce(new Response("", { status: 404 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ screen_name: "known_owner" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: {
              user_result_by_screen_name: {
                result: {
                  user: {
                    rest_id: "42",
                    core: { name: "Known Owner", screen_name: "known_owner" },
                    avatar: {
                      image_url: "https://pbs.twimg.com/profile_images/42/avatar.jpg",
                    },
                  },
                },
              },
            },
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      );
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchAuthenticatedProfile(session)).resolves.toEqual({
      id: "42",
      name: "Known Owner",
      handle: "known_owner",
      avatarUrl: "https://pbs.twimg.com/profile_images/42/avatar.jpg",
    });
    const requestUrl = new URL(String(fetchMock.mock.calls[3]?.[0]));
    expect(JSON.parse(requestUrl.searchParams.get("variables") || "{}"))
      .toMatchObject({
        screenName: "known_owner",
        __relay_internal__pv__appviewerisloggedinprovider: true,
      });
  });

  it("身份接口无法解析时返回不含凭据的结构化诊断", async () => {
    vi.spyOn(transactionIdGenerator, "generate").mockResolvedValue("fixture-id");
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("", { status: 404 }))
      .mockResolvedValueOnce(new Response("", { status: 404 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ screen_name: "Known_Owner" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      )
      .mockResolvedValueOnce(new Response("", { status: 404 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      fetchAuthenticatedProfile(session),
    ).rejects.toThrow(
      /verify_credentials x\.com=HTTP 404；verify_credentials api\.x\.com=HTTP 404；account\/settings=200且仅有handle；UserByScreenName=HTTP 404/,
    );
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });
});

describe("requestTimelinePage 的签名自愈", () => {
  const timelinePayload = {
    data: { bookmark_timeline_v2: { timeline: { instructions: [] } } },
  };

  function jsonResponse(body: unknown): Response {
    return new Response(JSON.stringify(body), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }

  it("404 时重建 transaction 签名并重试一次即成功", async () => {
    const generate = vi
      .spyOn(transactionIdGenerator, "generate")
      .mockResolvedValueOnce("stale-id")
      .mockResolvedValueOnce("fresh-id");
    const reset = vi.spyOn(transactionIdGenerator, "reset");
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("", { status: 404 }))
      .mockResolvedValueOnce(jsonResponse(timelinePayload));
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      requestTimelinePage("bookmark", session, "42", "", 20),
    ).resolves.toEqual(timelinePayload);

    expect(reset).toHaveBeenCalledTimes(1);
    expect(generate).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const retryHeaders = new Headers(
      (fetchMock.mock.calls[1]?.[1] as RequestInit).headers,
    );
    expect(retryHeaders.get("x-client-transaction-id")).toBe("fresh-id");
  });

  it("重试后仍是 404 时只重试一次并报告协议变更", async () => {
    vi.spyOn(transactionIdGenerator, "generate").mockResolvedValue("fixture-id");
    const reset = vi.spyOn(transactionIdGenerator, "reset");
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response("", { status: 404 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      requestTimelinePage("like", session, "42", "", 20),
    ).rejects.toThrow(/重建请求签名后仍然失败/);

    expect(reset).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("非 404 的失败不触发重建，直接上报", async () => {
    vi.spyOn(transactionIdGenerator, "generate").mockResolvedValue("fixture-id");
    const reset = vi.spyOn(transactionIdGenerator, "reset");
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response("", { status: 429 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(
      requestTimelinePage("following", session, "42", "", 20),
    ).rejects.toThrow(/频率受限/);

    expect(reset).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("身份探测的 404 不算签名失效，不额外重试", async () => {
    vi.spyOn(transactionIdGenerator, "generate").mockResolvedValue("fixture-id");
    const reset = vi.spyOn(transactionIdGenerator, "reset");
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValue(new Response("", { status: 404 }));
    vi.stubGlobal("fetch", fetchMock);

    await expect(fetchAuthenticatedProfile(session)).rejects.toThrow();

    expect(reset).not.toHaveBeenCalled();
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
