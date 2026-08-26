import { X_HOME_URL } from "./config";
import {
  CHALLENGE_RESPONSE_LIMIT_BYTES,
  fetchWithTimeout,
  readLimitedText,
} from "./limits";

const ONDEMAND_NAME = "ondemand.s";
const KEY_BYTE_INDEX_PATTERN = /\(\w\[(\d{1,2})\],\s*16\)/g;
const TIME_EPOCH_MS = 1_682_924_400_000;
const KEYWORD = "obfiowerehiring";
const ADDITIONAL_RANDOM_NUMBER = 3;

const ONDEMAND_HASH_PATTERNS = [
  /(\d+):\s*["']ondemand\.s["'][\s\S]*?\}\[e\]\s*\|\|\s*e\)\s*\+\s*["']\.["']\s*\+\s*\{[\s\S]*?\b\1:\s*["']([a-zA-Z0-9_-]+)["']/,
  /(\d+):\s*["']ondemand\.s["'][\s\S]*?\}\)\[e\]\s*\|\|\s*e\)\s*\+\s*["']\.["']\s*\+\s*\(?\{[\s\S]*?\b\1:\s*["']([a-zA-Z0-9_-]+)["'][\s\S]*?\}\)?\[e\]\s*\+\s*["']a\.js["']/,
] as const;

export class TransactionIdError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "TransactionIdError";
  }
}

class CubicBezier {
  constructor(private readonly curves: number[]) {}

  getValue(progress: number): number {
    if (progress <= 0) {
      let slope = 0;
      if (this.curves[0] > 0) slope = this.curves[1] / this.curves[0];
      else if (this.curves[1] === 0 && this.curves[2] > 0) {
        slope = this.curves[3] / this.curves[2];
      }
      return slope * progress;
    }
    if (progress >= 1) {
      let slope = 0;
      if (this.curves[2] < 1) {
        slope = (this.curves[3] - 1) / (this.curves[2] - 1);
      } else if (this.curves[2] === 1 && this.curves[0] < 1) {
        slope = (this.curves[1] - 1) / (this.curves[0] - 1);
      }
      return 1 + slope * (progress - 1);
    }

    let lower = 0;
    let upper = 1;
    let midpoint = 0;
    while (lower < upper) {
      midpoint = (lower + upper) / 2;
      const calculated = this.calculate(
        this.curves[0],
        this.curves[2],
        midpoint,
      );
      if (Math.abs(progress - calculated) < 0.00001) break;
      if (calculated < progress) lower = midpoint;
      else upper = midpoint;
    }
    return this.calculate(this.curves[1], this.curves[3], midpoint);
  }

  private calculate(first: number, second: number, progress: number): number {
    return (
      3 * first * (1 - progress) ** 2 * progress +
      3 * second * (1 - progress) * progress ** 2 +
      progress ** 3
    );
  }
}

function interpolate(
  from: number[],
  to: number[],
  progress: number,
): number[] {
  if (from.length !== to.length) {
    throw new TransactionIdError("X challenge 动画帧长度不一致。");
  }
  return from.map((value, index) => value * (1 - progress) + to[index] * progress);
}

function decodeBase64(value: string): number[] {
  try {
    const decoded = atob(value);
    return Array.from(decoded, (character) => character.charCodeAt(0));
  } catch (error) {
    throw new TransactionIdError("X 首页 challenge key 不是有效的 Base64。", {
      cause: error,
    });
  }
}

function extractAttribute(tag: string, name: string): string {
  const pattern = new RegExp(`\\b${name}\\s*=\\s*(["'])(.*?)\\1`, "i");
  return pattern.exec(tag)?.[2] ?? "";
}

function extractVerificationKey(html: string): string {
  const metaTags = html.match(/<meta\b[^>]*>/gi) ?? [];
  for (const tag of metaTags) {
    if (extractAttribute(tag, "name") === "twitter-site-verification") {
      const content = extractAttribute(tag, "content");
      if (content) return content;
    }
  }
  throw new TransactionIdError(
    "X 首页未提供 twitter-site-verification challenge key。",
  );
}

function resolveOndemandUrl(html: string): string {
  const direct = /https:\/\/abs\.twimg\.com\/responsive-web\/client-web\/ondemand\.s\.([a-zA-Z0-9_-]+)a\.js/.exec(
    html,
  );
  if (direct) return direct[0];

  for (const pattern of ONDEMAND_HASH_PATTERNS) {
    const match = pattern.exec(html);
    if (match) {
      return `https://abs.twimg.com/responsive-web/client-web/${ONDEMAND_NAME}.${match[2]}a.js`;
    }
  }
  throw new TransactionIdError("无法从 X 首页解析 ondemand challenge 脚本地址。");
}

function extractFramePaths(html: string): string[] {
  const frames: string[] = [];
  const svgPattern = /<svg\b[^>]*\bid\s*=\s*(["'])loading-x-anim[^"']*\1[^>]*>([\s\S]*?)<\/svg>/gi;
  let svgMatch = svgPattern.exec(html);
  while (svgMatch) {
    const paths: string[] = [];
    const pathPattern = /<path\b[^>]*\bd\s*=\s*(["'])(.*?)\1/gi;
    let pathMatch = pathPattern.exec(svgMatch[2]);
    while (pathMatch) {
      paths.push(pathMatch[2]);
      pathMatch = pathPattern.exec(svgMatch[2]);
    }
    if (paths[1]) frames.push(paths[1]);
    svgMatch = svgPattern.exec(html);
  }
  if (frames.length < 4) {
    throw new TransactionIdError("X 首页 challenge 动画帧缺失或结构已变化。");
  }
  return frames;
}

function frameToRows(path: string): number[][] {
  return path
    .substring(9)
    .split("C")
    .map((chunk) => {
      const normalized = chunk.replace(/[^\d]+/g, " ").trim();
      if (!normalized) return [];
      return normalized.split(/\s+/).map((value) => Number.parseInt(value, 10));
    });
}

function solve(
  value: number,
  minimum: number,
  maximum: number,
  floor: boolean,
): number {
  const result = (value * (maximum - minimum)) / 255 + minimum;
  return floor ? Math.floor(result) : Math.round(result * 100) / 100;
}

function rotationMatrix(angle: number): number[] {
  const radians = (angle * Math.PI) / 180;
  return [
    Math.cos(radians),
    -Math.sin(radians),
    Math.sin(radians),
    Math.cos(radians),
  ];
}

function decimalToHex(value: number): string {
  const digits: string[] = [];
  let integer = Math.floor(value);
  let fraction = value - integer;
  let current = value;
  while (integer > 0) {
    integer = Math.floor(current / 16);
    const remainder = Math.floor(current - integer * 16);
    digits.unshift(
      remainder > 9 ? String.fromCharCode(remainder + 55) : remainder.toString(),
    );
    current = integer;
  }
  if (fraction === 0) return digits.join("");
  digits.push(".");
  // The challenge values are rounded to two decimal places. The guard keeps a
  // malformed challenge from creating an unbounded conversion loop.
  for (let index = 0; fraction > 0 && index < 16; index += 1) {
    fraction *= 16;
    const digit = Math.floor(fraction);
    fraction -= digit;
    digits.push(digit > 9 ? String.fromCharCode(digit + 55) : digit.toString());
  }
  return digits.join("");
}

function animate(frame: number[], progress: number): string {
  if (frame.length < 11) {
    throw new TransactionIdError("X challenge 动画数据不完整。");
  }
  const fromColor = frame.slice(0, 3).concat(1).map(Number);
  const toColor = frame.slice(3, 6).concat(1).map(Number);
  const angle = [solve(frame[6], 60, 360, true)];
  const curves = frame
    .slice(7)
    .map((value, index) => solve(value, index % 2 ? -1 : 0, 1, false));
  const eased = new CubicBezier(curves).getValue(progress);
  const color = interpolate(fromColor, toColor, eased).map((value) =>
    value > 0 ? value : 0,
  );
  const matrix = rotationMatrix(interpolate([0], angle, eased)[0]);
  const parts = color.slice(0, -1).map((value) => Math.round(value).toString(16));
  for (const value of matrix) {
    const rounded = Math.abs(Math.round(value * 100) / 100);
    const hex = decimalToHex(rounded);
    parts.push(hex.startsWith(".") ? `0${hex}`.toLowerCase() : hex || "0");
  }
  parts.push("0", "0");
  return parts.join("").replace(/[.-]/g, "");
}

function base64WithoutPadding(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/=/g, "");
}

export class XTransactionIdGenerator {
  private keyBytes: number[] | null = null;
  private animationKey: string | null = null;
  private initialization: Promise<void> | null = null;

  async generate(method: string, path: string, now = Date.now()): Promise<string> {
    await this.ensureInitialized();
    if (!this.keyBytes || !this.animationKey) {
      throw new TransactionIdError("X request transaction challenge 未初始化。");
    }
    const time = Math.floor((now - TIME_EPOCH_MS) / 1_000);
    const timeBytes = [
      time & 255,
      (time >> 8) & 255,
      (time >> 16) & 255,
      (time >> 24) & 255,
    ];
    const payload = `${method.toUpperCase()}!${path}!${time}${KEYWORD}${this.animationKey}`;
    const digest = Array.from(
      new Uint8Array(
        await crypto.subtle.digest("SHA-256", new TextEncoder().encode(payload)),
      ),
    );
    const random = Math.floor(Math.random() * 256);
    return base64WithoutPadding(
      new Uint8Array([
        random,
        ...[
          ...this.keyBytes,
          ...timeBytes,
          ...digest.slice(0, 16),
          ADDITIONAL_RANDOM_NUMBER,
        ].map((byte) => byte ^ random),
      ]),
    );
  }

  reset(): void {
    this.keyBytes = null;
    this.animationKey = null;
    this.initialization = null;
  }

  private async ensureInitialized(): Promise<void> {
    if (this.keyBytes && this.animationKey) return;
    if (!this.initialization) {
      this.initialization = this.initialize().catch((error: unknown) => {
        this.initialization = null;
        if (error instanceof TransactionIdError) throw error;
        throw new TransactionIdError(
          "无法生成 X 请求签名。请打开并刷新 x.com 后重试；X 的前端 challenge 可能已更新。",
          { cause: error },
        );
      });
    }
    await this.initialization;
  }

  private async initialize(): Promise<void> {
    const homeResponse = await fetchWithTimeout(X_HOME_URL, {
      method: "GET",
      credentials: "include",
      cache: "no-store",
    });
    if (!homeResponse.ok) {
      throw new TransactionIdError(
        `读取 X 首页 challenge 失败（HTTP ${homeResponse.status}）。`,
      );
    }
    const homeHtml = await readLimitedText(
      homeResponse,
      CHALLENGE_RESPONSE_LIMIT_BYTES,
      "X 首页 challenge",
    );
    const keyBytes = decodeBase64(extractVerificationKey(homeHtml));
    const framePaths = extractFramePaths(homeHtml);
    const ondemandUrl = resolveOndemandUrl(homeHtml);
    const ondemandResponse = await fetchWithTimeout(ondemandUrl, {
      method: "GET",
      cache: "no-store",
    });
    if (!ondemandResponse.ok) {
      throw new TransactionIdError(
        `读取 X ondemand challenge 失败（HTTP ${ondemandResponse.status}）。请确认扩展拥有 abs.twimg.com 访问权限。`,
      );
    }
    const ondemandSource = await readLimitedText(
      ondemandResponse,
      CHALLENGE_RESPONSE_LIMIT_BYTES,
      "X ondemand challenge",
    );
    const indices = [...ondemandSource.matchAll(KEY_BYTE_INDEX_PATTERN)].map(
      (match) => Number.parseInt(match[1], 10),
    );
    if (indices.length < 2) {
      throw new TransactionIdError("X ondemand challenge 未包含 key byte 索引。");
    }
    const rowIndex = indices[0];
    const keyByteIndices = indices.slice(1);
    if (rowIndex >= keyBytes.length) {
      throw new TransactionIdError("X challenge row index 越界。");
    }
    const frameIndex = keyBytes[5] % 4;
    const rows = frameToRows(framePaths[frameIndex]);
    const row = rows[keyBytes[rowIndex] % 16];
    if (!row) throw new TransactionIdError("X challenge animation row 缺失。");
    const product = keyByteIndices.reduce((total, index) => {
      if (index >= keyBytes.length) {
        throw new TransactionIdError("X challenge key byte index 越界。");
      }
      return total * (keyBytes[index] % 16);
    }, 1);
    const roundedProduct = 10 * Math.round(product / 10);

    this.keyBytes = keyBytes;
    this.animationKey = animate(row, roundedProduct / 4096);
  }
}

export const transactionIdGenerator = new XTransactionIdGenerator();
