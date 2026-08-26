import { afterEach, describe, expect, it, vi } from "vitest";

import { fetchAuthenticatedProfile } from "../src/x/client";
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
