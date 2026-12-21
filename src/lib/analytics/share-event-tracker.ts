import type {
  ShareActionInput,
  ShareEventAttemptResult,
  ShareEventFailureReason,
  ShareEventInput,
  ShareEventTrackingResult,
} from "./share-events";

export const SHARE_EVENT_TRACKING_MAX_ATTEMPTS = 3;
export const SHARE_EVENT_TRACKING_TIMEOUT_MS = 4000;
export const SHARE_EVENT_TRACKING_RETRY_DELAY_MS = 200;
export const SHARE_TRACKING_GENERIC_FAILURE_MESSAGE =
  "分享已完成，但分享統計暫時未能記錄，請稍後再試。";

export type ShareEventSender = (input: ShareEventInput) => Promise<ShareEventAttemptResult>;

export type ShareEventTrackerOptions = {
  actionId?: string;
  maxAttempts?: number;
  timeoutMs?: number;
  retryDelayMs?: number;
  sleep?: (delayMs: number) => Promise<void>;
};

type RandomSource = {
  randomUUID?: () => string;
  getRandomValues?: (array: Uint8Array) => Uint8Array;
};

function defaultSleep(delayMs: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, delayMs));
}

function bytesToUuid(bytes: Uint8Array) {
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function createShareActionId(randomSource?: RandomSource | null) {
  const source =
    randomSource === undefined
      ? ((globalThis.crypto as unknown as RandomSource | undefined) ?? null)
      : randomSource;
  if (typeof source?.randomUUID === "function") return source.randomUUID();
  if (typeof source?.getRandomValues !== "function") {
    throw new Error("Secure random values are unavailable.");
  }
  const bytes = new Uint8Array(16);
  source.getRandomValues(bytes);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  return bytesToUuid(bytes);
}

function errorStatus(error: unknown) {
  if (typeof error !== "object" || error === null) return null;
  const record = error as Record<string, unknown>;
  for (const key of ["status", "statusCode"]) {
    if (typeof record[key] === "number" && Number.isFinite(record[key])) {
      return record[key] as number;
    }
  }
  const response = record.response;
  if (typeof response === "object" && response !== null) {
    const status = (response as Record<string, unknown>).status;
    if (typeof status === "number" && Number.isFinite(status)) return status;
  }
  return null;
}

export function classifyShareEventError(error: unknown): ShareEventAttemptResult {
  const status = errorStatus(error);
  let reason: ShareEventFailureReason;
  if (status === 400 || status === 422) reason = "validation";
  else if (status === 401) reason = "authentication";
  else if (status === 403) reason = "forbidden";
  else if (status !== null) reason = "server";
  else {
    const name =
      typeof error === "object" &&
      error !== null &&
      typeof (error as { name?: unknown }).name === "string"
        ? String((error as { name: string }).name)
        : "";
    reason = name === "TimeoutError" || name === "AbortError" ? "timeout" : "network";
  }
  return { status: "failed", recorded: false, available: false, reason };
}

export function isRetryableShareEventResult(result: ShareEventAttemptResult) {
  return (
    result.status === "failed" &&
    (result.reason === "network" || result.reason === "timeout" || result.reason === "server")
  );
}

export async function withShareEventTimeout<T>(work: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => {
        const error = new Error("SHARE_EVENT_TIMEOUT");
        error.name = "TimeoutError";
        reject(error);
      },
      Math.max(1, timeoutMs),
    );
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

function boundedAttempts(value: number | undefined) {
  if (value === undefined || !Number.isFinite(value)) return SHARE_EVENT_TRACKING_MAX_ATTEMPTS;
  return Math.min(5, Math.max(1, Math.floor(value)));
}

export async function runShareEventTracker(
  input: ShareActionInput,
  send: ShareEventSender,
  options: ShareEventTrackerOptions = {},
): Promise<ShareEventTrackingResult> {
  const actionId = options.actionId ?? createShareActionId();
  const maxAttempts = boundedAttempts(options.maxAttempts);
  const timeoutMs = options.timeoutMs ?? SHARE_EVENT_TRACKING_TIMEOUT_MS;
  const retryDelayMs = options.retryDelayMs ?? SHARE_EVENT_TRACKING_RETRY_DELAY_MS;
  const sleep = options.sleep ?? defaultSleep;
  let result: ShareEventAttemptResult = {
    status: "failed",
    recorded: false,
    available: false,
    reason: "unexpected",
  };
  let attempts = 0;
  for (let index = 0; index < maxAttempts; index += 1) {
    attempts += 1;
    try {
      result = await withShareEventTimeout(send({ ...input, clientActionId: actionId }), timeoutMs);
    } catch (error) {
      result = classifyShareEventError(error);
    }
    if (
      result.status === "recorded" ||
      result.status === "duplicate" ||
      result.status === "skipped"
    ) {
      return { ...result, actionId, attempts };
    }
    if (!isRetryableShareEventResult(result) || attempts >= maxAttempts) break;
    await sleep(retryDelayMs * 2 ** index);
  }
  return { ...result, actionId, attempts };
}

export async function runPresentStaffShareTracker<T>(
  input: ShareActionInput,
  dependencies: {
    prepare: () => Promise<T | null>;
    send: (input: ShareEventInput, prepared: T) => Promise<ShareEventAttemptResult>;
  },
  options: ShareEventTrackerOptions = {},
): Promise<ShareEventTrackingResult> {
  let prepared: T | null;
  try {
    prepared = await withShareEventTimeout(
      dependencies.prepare(),
      options.timeoutMs ?? SHARE_EVENT_TRACKING_TIMEOUT_MS,
    );
  } catch {
    return {
      status: "skipped",
      recorded: false,
      available: false,
      reason: "auth-unavailable",
      actionId: null,
      attempts: 0,
    };
  }
  if (prepared === null) {
    return {
      status: "skipped",
      recorded: false,
      available: false,
      reason: "authentication",
      actionId: null,
      attempts: 0,
    };
  }
  const ready = prepared;
  const result = await runShareEventTracker(
    input,
    (payload) => dependencies.send(payload, ready),
    options,
  );
  if (
    result.status === "failed" &&
    (result.reason === "authentication" || result.reason === "forbidden")
  ) {
    return { ...result, status: "skipped", recorded: false, available: false };
  }
  return result;
}

export function shareTrackingFailureMessage(
  result: ShareEventAttemptResult | null | undefined,
): string | null {
  if (!result || result.status !== "failed") return null;
  switch (result.reason) {
    case "authentication":
      return "分享已完成，但分享統計未能記錄：登入狀態已失效。";
    case "forbidden":
      return "分享已完成，但分享統計未能記錄：沒有記錄權限。";
    case "validation":
      return "分享已完成，但分享統計未能記錄：分享資料無效。";
    case "schema":
      return "分享已完成，但分享統計未啟用。";
    default:
      return SHARE_TRACKING_GENERIC_FAILURE_MESSAGE;
  }
}
