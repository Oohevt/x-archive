export const X_FETCH_TIMEOUT_MS = 20_000;
export const GRAPHQL_RESPONSE_LIMIT_BYTES = 12 * 1024 * 1024;
export const CHALLENGE_RESPONSE_LIMIT_BYTES = 8 * 1024 * 1024;

export class XResponseLimitError extends Error {
  constructor(label: string, limitBytes: number) {
    super(`${label} 超过 ${(limitBytes / 1024 / 1024).toFixed(0)}MB 安全上限。`);
    this.name = "XResponseLimitError";
  }
}

export async function fetchWithTimeout(
  input: RequestInfo | URL,
  init: RequestInit = {},
  timeoutMs = X_FETCH_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(input, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timeout);
  }
}

export async function readLimitedText(
  response: Response,
  limitBytes: number,
  label: string,
): Promise<string> {
  const declaredLength = Number(response.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > limitBytes) {
    throw new XResponseLimitError(label, limitBytes);
  }

  if (!response.body) {
    const text = await response.text();
    if (new TextEncoder().encode(text).byteLength > limitBytes) {
      throw new XResponseLimitError(label, limitBytes);
    }
    return text;
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let total = 0;
  let text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limitBytes) {
        await reader.cancel();
        throw new XResponseLimitError(label, limitBytes);
      }
      text += decoder.decode(value, { stream: true });
    }
    return text + decoder.decode();
  } finally {
    reader.releaseLock();
  }
}

