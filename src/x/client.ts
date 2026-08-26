import type {
  AccountProfile,
  ArchiveCategory,
  AuthSession,
} from "../shared/types";
import {
  UNFOLLOW_FORM_FIELDS,
  X_MUTATIONS,
  X_PROFILE_ENDPOINTS,
  X_OPERATIONS,
  type XOperationConfig,
} from "./config";
import {
  parseAccountProfile,
} from "./parser";
import {
  fetchWithTimeout,
  GRAPHQL_RESPONSE_LIMIT_BYTES,
  readLimitedText,
} from "./limits";
import {
  parseRateLimit,
  type RateLimitSnapshot,
} from "./rateLimit";
import {
  TransactionIdError,
  transactionIdGenerator,
} from "./transaction";

/** X 在 HTTP 200 的响应体里用错误码表达会话与风控状态。 */
const X_ERROR_SESSION_EXPIRED = 353;
const X_ERROR_AUTOMATION_BLOCKED = 226;

export interface XRequestErrorOptions extends ErrorOptions {
  /**
   * X 判定请求来自自动化程序（错误码 226）。这是暂时性的退避信号，
   * 凭据本身仍然有效，不能据此清除会话。
   */
  automationBlocked?: boolean;
}

export class XRequestError extends Error {
  readonly status: number;
  readonly rateLimited: boolean;
  readonly authenticationFailed: boolean;
  readonly automationBlocked: boolean;

  constructor(message: string, status = 0, options?: XRequestErrorOptions) {
    super(message, options);
    this.name = "XRequestError";
    this.status = status;
    this.automationBlocked = options?.automationBlocked === true;
    this.rateLimited = status === 429 || this.automationBlocked;
    this.authenticationFailed =
      !this.automationBlocked && (status === 401 || status === 403);
  }
}

interface XGraphqlError {
  message?: unknown;
  code?: unknown;
}

let latestRateLimit: RateLimitSnapshot | null = null;

/** 最近一次 X 响应回报的配额，供同步决定翻页间隔。 */
export function readLatestRateLimit(): RateLimitSnapshot | null {
  return latestRateLimit;
}

function queryString(values: Record<string, unknown>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== null && value !== undefined && value !== "") {
      params.set(key, JSON.stringify(value));
    }
  }
  return params.toString();
}

function requestHeaders(
  session: AuthSession,
  transactionId: string,
): HeadersInit {
  const headers: Record<string, string> = {
    Accept: "application/json, text/plain, */*",
    Authorization: session.authorization,
    "x-csrf-token": session.csrfToken,
    "x-client-transaction-id": transactionId,
    "x-twitter-active-user": "true",
    "x-twitter-auth-type": "OAuth2Session",
    "x-twitter-client-language": "zh-cn",
  };
  if (session.clientUuid) headers["x-client-uuid"] = session.clientUuid;
  return headers;
}

async function parseResponseJson(response: Response): Promise<unknown> {
  const text = await readLimitedText(
    response,
    GRAPHQL_RESPONSE_LIMIT_BYTES,
    "X API 响应",
  );
  if (!text) return {};
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    throw new XRequestError(
      `X 返回了无法解析的响应（HTTP ${response.status}）。`,
      response.status,
      { cause: error },
    );
  }
}

function graphqlErrorCodes(payload: unknown): number[] {
  if (typeof payload !== "object" || payload === null) return [];
  const codes: number[] = [];
  const topLevel = (payload as { code?: unknown }).code;
  if (typeof topLevel === "number") codes.push(topLevel);
  const errors = (payload as { errors?: unknown }).errors;
  if (Array.isArray(errors)) {
    for (const entry of errors as XGraphqlError[]) {
      if (typeof entry?.code === "number") codes.push(entry.code);
    }
  }
  return codes;
}

/** X 用 x-rate-limit-reset 返回配额恢复的 Unix 秒时间戳。 */
function rateLimitResetAt(response: Response): number | null {
  const header = Number(response.headers.get("x-rate-limit-reset"));
  if (!Number.isFinite(header) || header <= 0) return null;
  return header * 1_000;
}

function formatResetDelay(resetAt: number, now = Date.now()): string {
  const minutes = Math.ceil((resetAt - now) / 60_000);
  if (minutes <= 1) return "约 1 分钟";
  if (minutes < 60) return `约 ${minutes} 分钟`;
  return `约 ${Math.ceil(minutes / 60)} 小时`;
}

function throwForErrorCodes(payload: unknown, status: number): void {
  const codes = graphqlErrorCodes(payload);
  if (codes.includes(X_ERROR_SESSION_EXPIRED)) {
    throw new XRequestError("X 登录会话已失效，请重新连接账号。", 401);
  }
  if (codes.includes(X_ERROR_AUTOMATION_BLOCKED)) {
    throw new XRequestError(
      "X 判定这次请求来自自动化程序，已暂停同步。请先在浏览器里正常浏览 x.com 几分钟，再继续同步；凭据未失效，无需重新连接。",
      status,
      { automationBlocked: true },
    );
  }
}

function graphqlErrorMessage(payload: unknown): string | null {
  if (typeof payload !== "object" || payload === null) return null;
  const errors = (payload as { errors?: unknown }).errors;
  if (!Array.isArray(errors) || errors.length === 0) return null;
  const first = errors[0] as XGraphqlError | undefined;
  const message = typeof first?.message === "string" ? first.message : "未知错误";
  const code =
    typeof first?.code === "number" || typeof first?.code === "string"
      ? `，code ${first.code}`
      : "";
  return `${message}${code}`;
}

interface RequestOptions {
  /**
   * 请求依赖 x-client-transaction-id。X 对签名过期和接口不存在都回 404，
   * 只有带签名的请求才可以把 404 解读为签名失效并重建重试。
   */
  signed?: boolean;
}

async function sendAuthenticatedRequest(
  url: URL,
  session: AuthSession,
  signatureRebuilt: boolean,
): Promise<unknown> {
  let transactionId: string;
  try {
    transactionId = await transactionIdGenerator.generate(
      "GET",
      url.pathname,
    );
  } catch (error) {
    if (error instanceof TransactionIdError) throw error;
    throw new TransactionIdError(
      "无法生成 X 请求签名。请打开并刷新 x.com 后重试；X 的前端 challenge 可能已更新。",
      { cause: error },
    );
  }

  let response: Response;
  try {
    response = await fetchWithTimeout(url, {
      method: "GET",
      headers: requestHeaders(session, transactionId),
      credentials: "include",
      cache: "no-store",
    });
  } catch (error) {
    throw new XRequestError("无法连接 X，请检查网络后重试。", 0, {
      cause: error,
    });
  }
  latestRateLimit = parseRateLimit(response.headers) ?? latestRateLimit;
  if (!response.ok) {
    if (response.status === 429) {
      const resetAt = rateLimitResetAt(response);
      await response.body?.cancel().catch(() => undefined);
      throw new XRequestError(
        resetAt === null
          ? "X 请求频率受限，请稍后继续同步。"
          : `X 请求频率受限，${formatResetDelay(resetAt)}后可继续同步。进度已保存。`,
        429,
      );
    }
    if (response.status === 404) {
      await response.body?.cancel().catch(() => undefined);
      throw new XRequestError(
        signatureRebuilt
          ? "X 接口返回 404：重建请求签名后仍然失败，X 可能已更新内部接口。"
          : `X 请求失败（HTTP ${response.status}）。`,
        404,
      );
    }
    // 403 既可能是会话失效，也可能是风控码 226。两者的处置相反，
    // 必须先看响应体再判定，不能只按状态码下结论。
    const errorPayload = await parseResponseJson(response).catch(() => null);
    throwForErrorCodes(errorPayload, response.status);
    if (response.status === 401 || response.status === 403) {
      throw new XRequestError(
        "X 登录会话已失效，请重新连接账号。",
        response.status,
      );
    }
    throw new XRequestError(
      `X 请求失败（HTTP ${response.status}）。`,
      response.status,
    );
  }
  const payload = await parseResponseJson(response);
  throwForErrorCodes(payload, response.status);
  const graphError = graphqlErrorMessage(payload);
  if (graphError) {
    throw new XRequestError(`X GraphQL 返回错误：${graphError}`, response.status);
  }
  return payload;
}

async function authenticatedJsonRequest(
  url: URL,
  session: AuthSession,
  options: RequestOptions = {},
): Promise<unknown> {
  try {
    return await sendAuthenticatedRequest(url, session, false);
  } catch (error) {
    const staleSignature =
      options.signed === true &&
      error instanceof XRequestError &&
      error.status === 404;
    if (!staleSignature) throw error;
    // 缓存的 challenge 取自上一次 x.com 前端版本。丢掉它重建一次，
    // 避免用户为了一次前端发版重装扩展。只重试一次，失败即上报协议变更。
    transactionIdGenerator.reset();
    return sendAuthenticatedRequest(url, session, true);
  }
}

/**
 * 写操作。X 对 POST 一律要求真实签名，因此这里不复用只读路径的
 * signed 选项，而是直接按方法生成。
 */
async function mutate(
  endpoint: string,
  session: AuthSession,
  body: string,
  contentType: string,
): Promise<unknown> {
  const url = new URL(endpoint);
  let transactionId: string;
  try {
    transactionId = await transactionIdGenerator.generate("POST", url.pathname);
  } catch (error) {
    if (error instanceof TransactionIdError) throw error;
    throw new TransactionIdError("无法生成 X 请求签名。", { cause: error });
  }

  let response: Response;
  try {
    response = await fetchWithTimeout(url, {
      method: "POST",
      headers: {
        ...(requestHeaders(session, transactionId) as Record<string, string>),
        "Content-Type": contentType,
      },
      body,
      credentials: "include",
      cache: "no-store",
    });
  } catch (error) {
    throw new XRequestError("无法连接 X，请检查网络后重试。", 0, {
      cause: error,
    });
  }

  const payload = await parseResponseJson(response).catch(() => null);
  throwForErrorCodes(payload, response.status);
  if (!response.ok) {
    if (response.status === 429) {
      throw new XRequestError("X 请求频率受限，请稍后再试。", 429);
    }
    if (response.status === 401 || response.status === 403) {
      throw new XRequestError("X 登录会话已失效，请重新连接账号。", response.status);
    }
    throw new XRequestError(`X 操作失败（HTTP ${response.status}）。`, response.status);
  }
  const graphError = graphqlErrorMessage(payload);
  if (graphError) {
    throw new XRequestError(`X 拒绝了本次操作：${graphError}`, response.status);
  }
  return payload;
}

function graphqlMutationBody(queryId: string, tweetId: string): string {
  return JSON.stringify({ variables: { tweet_id: tweetId }, queryId });
}

export async function removeBookmark(
  session: AuthSession,
  tweetId: string,
): Promise<void> {
  const operation = X_MUTATIONS.removeBookmark;
  await mutate(
    operation.endpoint,
    session,
    graphqlMutationBody(operation.queryId, tweetId),
    "application/json",
  );
}

export async function removeLike(
  session: AuthSession,
  tweetId: string,
): Promise<void> {
  const operation = X_MUTATIONS.removeLike;
  await mutate(
    operation.endpoint,
    session,
    graphqlMutationBody(operation.queryId, tweetId),
    "application/json",
  );
}

export async function unfollowUser(
  session: AuthSession,
  userId: string,
): Promise<void> {
  await mutate(
    X_MUTATIONS.unfollow.endpoint,
    session,
    `${UNFOLLOW_FORM_FIELDS}&user_id=${encodeURIComponent(userId)}`,
    "application/x-www-form-urlencoded",
  );
}

function timelineVariables(
  category: ArchiveCategory,
  ownerId: string,
  cursor: string,
  count: number,
): Record<string, unknown> {
  switch (category) {
    case "bookmark":
      return {
        cursor,
        count,
        includePromotedContent: false,
      };
    case "like":
      return {
        userId: ownerId,
        count,
        cursor,
        includePromotedContent: false,
        withClientEventToken: false,
        withBirdwatchNotes: false,
        withVoice: true,
      };
    case "following":
      return {
        userId: ownerId,
        count,
        includePromotedContent: false,
        cursor,
      };
  }
}

function timelineUrl(
  operation: XOperationConfig,
  ownerId: string,
  cursor: string,
  count: number,
): URL {
  const url = new URL(operation.endpoint);
  url.search = queryString({
    variables: timelineVariables(operation.category, ownerId, cursor, count),
    features: operation.features,
    fieldToggles: operation.fieldToggles,
  });
  return url;
}

export async function requestTimelinePage(
  category: ArchiveCategory,
  session: AuthSession,
  ownerId: string,
  cursor: string,
  count: number,
): Promise<unknown> {
  return authenticatedJsonRequest(
    timelineUrl(X_OPERATIONS[category], ownerId, cursor, count),
    session,
    { signed: true },
  );
}

async function requestVerifyCredentials(
  endpoint: string,
  session: AuthSession,
): Promise<AccountProfile | null> {
  const payload = await authenticatedJsonRequest(new URL(endpoint), session);
  return parseAccountProfile(payload);
}

async function requestUserByScreenName(
  handle: string,
  session: AuthSession,
): Promise<AccountProfile | null> {
  const operation = X_PROFILE_ENDPOINTS.userByScreenName;
  const url = new URL(operation.endpoint);
  url.search = queryString({
    variables: {
      screenName: handle,
      __relay_internal__pv__appviewerisloggedinprovider: true,
    },
  });
  const payload = await authenticatedJsonRequest(url, session);
  return parseAccountProfile(payload);
}

export async function fetchAuthenticatedProfile(
  session: AuthSession,
): Promise<AccountProfile> {
  const diagnostics: string[] = [];
  for (const endpoint of X_PROFILE_ENDPOINTS.verifyCredentials) {
    try {
      const profile = await requestVerifyCredentials(endpoint, session);
      if (profile) return profile;
      diagnostics.push(
        `verify_credentials ${new URL(endpoint).hostname}=200但缺少账号字段`,
      );
    } catch (error) {
      if (!(error instanceof XRequestError) || error.status === 401) throw error;
      diagnostics.push(
        `verify_credentials ${new URL(endpoint).hostname}=${error.status ? `HTTP ${error.status}` : "网络失败"}`,
      );
    }
  }

  let settingsPayload: unknown = null;
  try {
    settingsPayload = await authenticatedJsonRequest(
      new URL(X_PROFILE_ENDPOINTS.accountSettings),
      session,
    );
  } catch (error) {
    if (error instanceof XRequestError && error.status !== 401) {
      diagnostics.push(
        `account/settings=${error.status ? `HTTP ${error.status}` : "网络失败"}`,
      );
      settingsPayload = null;
    } else {
      throw error;
    }
  }
  if (settingsPayload) {
    const settingsProfile = parseAccountProfile(settingsPayload);
    if (settingsProfile) return settingsProfile;

    const settingsHandle =
      typeof settingsPayload === "object" &&
      settingsPayload !== null &&
      "screen_name" in settingsPayload &&
      typeof settingsPayload.screen_name === "string"
        ? settingsPayload.screen_name.trim().replace(/^@/, "")
        : "";

    diagnostics.push(
      settingsHandle
        ? "account/settings=200且仅有handle"
        : "account/settings=200但缺少账号字段",
    );

    if (
      settingsHandle
    ) {
      try {
        const graphProfile = await requestUserByScreenName(
          settingsHandle,
          session,
        );
        if (graphProfile) return graphProfile;
      } catch (error) {
        if (!(error instanceof XRequestError) || error.status === 401) {
          throw error;
        }
        diagnostics.push(
          `UserByScreenName=${error.status ? `HTTP ${error.status}` : "网络失败"}`,
        );
      }
    }
  }

  throw new XRequestError(
    `已捕获 X 会话，但无法识别当前账号。诊断：${diagnostics.join("；") || "身份接口没有返回可用信息"}。`,
  );
}
