import type {
  AccountProfile,
  ArchiveCategory,
  AuthSession,
} from "../shared/types";
import {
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
  TransactionIdError,
  transactionIdGenerator,
} from "./transaction";

export class XRequestError extends Error {
  readonly status: number;
  readonly rateLimited: boolean;
  readonly authenticationFailed: boolean;

  constructor(message: string, status = 0, options?: ErrorOptions) {
    super(message, options);
    this.name = "XRequestError";
    this.status = status;
    this.rateLimited = status === 429;
    this.authenticationFailed = status === 401 || status === 403;
  }
}

interface XGraphqlError {
  message?: unknown;
  code?: unknown;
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
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    if (response.status === 429) {
      throw new XRequestError("X 请求频率受限，请稍后继续同步。", 429);
    }
    if (response.status === 401 || response.status === 403) {
      throw new XRequestError(
        "X 登录会话已失效，请重新连接账号。",
        response.status,
      );
    }
    if (response.status === 404 && signatureRebuilt) {
      throw new XRequestError(
        "X 接口返回 404：重建请求签名后仍然失败，X 可能已更新内部接口。",
        404,
      );
    }
    throw new XRequestError(
      `X 请求失败（HTTP ${response.status}）。`,
      response.status,
    );
  }
  const payload = await parseResponseJson(response);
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
