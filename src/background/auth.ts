import {
  getActiveProfile,
  setActiveProfile,
} from "../data/db";
import type {
  AccountProfile,
  AuthSession,
} from "../shared/types";
import type { AuthStatusResponse } from "../shared/messages";
import { X_CONNECT_URL } from "../x/config";
import { fetchAuthenticatedProfile } from "../x/client";

const AUTH_SESSION_KEY = "xArchive.authSession";
const VERIFIED_OWNER_ID_KEY = "xArchive.verifiedOwnerId";

let profileRefresh: Promise<AccountProfile> | null = null;
let profileRefreshCsrf: string | null = null;
let lastProfileRefreshAt = 0;

interface VerifiedOwnerBinding {
  ownerId: string;
  csrfToken: string;
}

function validBinding(value: unknown): value is VerifiedOwnerBinding {
  if (typeof value !== "object" || value === null) return false;
  const binding = value as Partial<VerifiedOwnerBinding>;
  return (
    typeof binding.ownerId === "string" &&
    typeof binding.csrfToken === "string"
  );
}

function validSession(value: unknown): value is AuthSession {
  if (typeof value !== "object" || value === null) return false;
  const session = value as Partial<AuthSession>;
  return (
    typeof session.authorization === "string" &&
    session.authorization.length > 0 &&
    typeof session.csrfToken === "string" &&
    session.csrfToken.length > 0 &&
    typeof session.capturedAt === "number"
  );
}

export async function configureSessionStorage(): Promise<void> {
  // Explicitly keep the captured X headers unavailable to content scripts.
  await chrome.storage.session.setAccessLevel({
    accessLevel: "TRUSTED_CONTEXTS",
  });
}

export async function getAuthSession(): Promise<AuthSession | null> {
  const result = await chrome.storage.session.get(AUTH_SESSION_KEY);
  return validSession(result[AUTH_SESSION_KEY])
    ? result[AUTH_SESSION_KEY]
    : null;
}

export async function getVerifiedAuthContext(): Promise<{
  session: AuthSession;
  profile: AccountProfile;
}> {
  const session = await getAuthSession();
  if (!session) {
    throw new Error("尚未连接 X 账号，请先完成连接。");
  }
  // Re-resolve the authoritative account immediately before every sync. X
  // cookies are ambient and can change while the extension remains open.
  const profile = await refreshProfile(true);
  const values = await chrome.storage.session.get(VERIFIED_OWNER_ID_KEY);
  const binding = values[VERIFIED_OWNER_ID_KEY];
  if (
    !validBinding(binding) ||
    binding.csrfToken !== session.csrfToken ||
    !profile ||
    binding.ownerId !== profile.id
  ) {
    throw new Error("X 账号身份仍在确认，请刷新连接页后重试。");
  }
  return { session, profile };
}

export async function authContextIsCurrent(
  session: AuthSession,
  ownerId: string,
): Promise<boolean> {
  const values = await chrome.storage.session.get([
    AUTH_SESSION_KEY,
    VERIFIED_OWNER_ID_KEY,
  ]);
  return (
    validSession(values[AUTH_SESSION_KEY]) &&
    values[AUTH_SESSION_KEY].csrfToken === session.csrfToken &&
    validBinding(values[VERIFIED_OWNER_ID_KEY]) &&
    values[VERIFIED_OWNER_ID_KEY].csrfToken === session.csrfToken &&
    values[VERIFIED_OWNER_ID_KEY].ownerId === ownerId
  );
}

function normalizedHeaders(
  headers: chrome.webRequest.HttpHeader[] | undefined,
): Map<string, string> {
  const result = new Map<string, string>();
  for (const header of headers ?? []) {
    if (header.name && typeof header.value === "string") {
      result.set(header.name.toLowerCase(), header.value);
    }
  }
  return result;
}

async function refreshProfile(force = false): Promise<AccountProfile> {
  const session = await getAuthSession();
  if (!session) throw new Error("尚未捕获 X 登录会话，请先连接账号。");
  if (profileRefresh && profileRefreshCsrf === session.csrfToken) {
    return profileRefresh;
  }

  const current = await getActiveProfile();
  const binding = await chrome.storage.session.get(VERIFIED_OWNER_ID_KEY);
  const verifiedBinding = binding[VERIFIED_OWNER_ID_KEY];
  const recentlyRefreshed = Date.now() - lastProfileRefreshAt < 30_000;
  if (
    !force &&
    current &&
    validBinding(verifiedBinding) &&
    verifiedBinding.csrfToken === session.csrfToken &&
    verifiedBinding.ownerId === current.id &&
    recentlyRefreshed
  ) {
    return current;
  }

  const expectedCsrfToken = session.csrfToken;
  const refresh = fetchAuthenticatedProfile(session)
    .then(async (profile) => {
      const latestSession = await getAuthSession();
      if (latestSession?.csrfToken !== expectedCsrfToken) {
        throw new Error("X 账号已在认证期间切换，请重新确认连接。");
      }
      await setActiveProfile(profile);
      await chrome.storage.session.set({
        [VERIFIED_OWNER_ID_KEY]: {
          ownerId: profile.id,
          csrfToken: expectedCsrfToken,
        } satisfies VerifiedOwnerBinding,
      });
      lastProfileRefreshAt = Date.now();
      return profile;
    })
    .finally(() => {
      if (profileRefresh === refresh) {
        profileRefresh = null;
        profileRefreshCsrf = null;
      }
    });
  profileRefresh = refresh;
  profileRefreshCsrf = expectedCsrfToken;
  return refresh;
}

export async function captureRequestHeaders(
  details: chrome.webRequest.WebRequestHeadersDetails,
): Promise<void> {
  // Ignore requests initiated by the extension itself. Otherwise profile and
  // sync fetches would recursively trigger another profile refresh.
  if (details.tabId < 0) return;
  const headers = normalizedHeaders(details.requestHeaders);
  const authorization = headers.get("authorization");
  const csrfToken = headers.get("x-csrf-token");
  if (!authorization || !csrfToken) return;

  const previous = await getAuthSession();
  const session: AuthSession = {
    authorization,
    csrfToken,
    clientUuid: headers.get("x-client-uuid") ?? previous?.clientUuid,
    capturedAt: Date.now(),
  };
  const sessionChanged =
    previous === null || previous.csrfToken !== session.csrfToken;
  if (sessionChanged) {
    await chrome.storage.session.remove(VERIFIED_OWNER_ID_KEY);
  }
  await chrome.storage.session.set({ [AUTH_SESSION_KEY]: session });

  // Authentication capture must never block the observed X request. A failed
  // profile lookup is surfaced by auth:get-status, where the UI can act on it.
  void refreshProfile(sessionChanged).catch(() => undefined);
}

export async function beginAuthentication(): Promise<void> {
  profileRefresh = null;
  profileRefreshCsrf = null;
  lastProfileRefreshAt = 0;
  // Keep the durable active profile so an interrupted/failed reconnection can
  // never make an existing local archive unreachable. The profile is replaced
  // only after the new X session has been verified.
  await chrome.storage.session.remove([
    AUTH_SESSION_KEY,
    VERIFIED_OWNER_ID_KEY,
  ]);
  await chrome.tabs.create({ url: X_CONNECT_URL, active: true });
}

/** 后台连接的等待上限。超时多半是当前浏览器没有登录 x.com。 */
const AUTO_CONNECT_TIMEOUT_MS = 12_000;
const AUTO_CONNECT_POLL_MS = 400;

/**
 * 打开归档页时静默重连，省掉每次都要手点"连接 X"。
 *
 * 与 beginAuthentication 的区别是标签页放在后台且用完即关：认证头是靠
 * 观察 x.com 自己发出的 GraphQL 请求捕获的，这一步无法省略，但没有理由
 * 把用户从归档页拽到 x.com 去。
 *
 * 捕获失败不报错，只返回 false —— 最常见的原因是当前浏览器没有登录
 * x.com，那属于正常情况，应当安静地退回手动连接。
 */
export async function beginBackgroundAuthentication(): Promise<boolean> {
  if (await getAuthSession()) return true;

  profileRefresh = null;
  profileRefreshCsrf = null;
  lastProfileRefreshAt = 0;

  const tab = await chrome.tabs.create({ url: X_CONNECT_URL, active: false });
  try {
    const deadline = Date.now() + AUTO_CONNECT_TIMEOUT_MS;
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, AUTO_CONNECT_POLL_MS));
      if (await getAuthSession()) return true;
    }
    return false;
  } finally {
    if (tab.id !== undefined) {
      await chrome.tabs.remove(tab.id).catch(() => undefined);
    }
  }
}

export async function clearAuthentication(): Promise<void> {
  profileRefresh = null;
  profileRefreshCsrf = null;
  lastProfileRefreshAt = 0;
  await chrome.storage.session.remove([
    AUTH_SESSION_KEY,
    VERIFIED_OWNER_ID_KEY,
  ]);
}

export async function getAuthenticationStatus(): Promise<AuthStatusResponse> {
  const session = await getAuthSession();
  if (!session) {
    return {
      connected: false,
      profile: await getActiveProfile(),
    };
  }
  const profile = await refreshProfile();
  return { connected: true, profile };
}
