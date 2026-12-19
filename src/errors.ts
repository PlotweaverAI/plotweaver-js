/** Base class for every error this library throws. */
export class PlotWeaverError extends Error {
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

/** The request never got an answer (network error, DNS, connection reset). */
export class APIConnectionError extends PlotWeaverError {}

/** The request took longer than the client timeout. */
export class APITimeoutError extends APIConnectionError {}

export interface APIErrorInit {
  status: number;
  code?: string | undefined;
  requestId?: string | undefined;
  retryAfter?: number | undefined;
  body?: unknown;
}

/** The API answered with an error status. `code` is the API's `detail.code` when it sends one. */
export class APIError extends PlotWeaverError {
  readonly status: number;
  readonly code: string | undefined;
  readonly requestId: string | undefined;
  readonly retryAfter: number | undefined;
  readonly body: unknown;

  constructor(message: string, init: APIErrorInit) {
    const bits = [String(init.status), init.code].filter(Boolean).join(" ");
    super(`[${bits}] ${message}${init.requestId ? ` (request id ${init.requestId})` : ""}`);
    this.status = init.status;
    this.code = init.code;
    this.requestId = init.requestId;
    this.retryAfter = init.retryAfter;
    this.body = init.body;
  }
}

/** 400: invalid request (unsupported language, unknown voice, text too long). */
export class BadRequestError extends APIError {}
/** 401: the API key is missing, invalid, revoked or expired. */
export class AuthenticationError extends APIError {}
/** 402: `billing_setup_required` or `payment_overdue`. */
export class PaymentRequiredError extends APIError {}
/** 403: `service_not_enabled`, `access_expired`, `account_suspended` or `password_change_required`. */
export class PermissionDeniedError extends APIError {}
/** 404: the voice, job or resource does not exist. */
export class NotFoundError extends APIError {}
/** 413: the upload is too large. */
export class RequestTooLargeError extends APIError {}
/** 422: the body failed validation, or a document could not be read. */
export class UnprocessableEntityError extends APIError {}
/** 429: `rate_limit_exceeded`, `usage_limit_reached` or the engine is at capacity. See `retryAfter`. */
export class RateLimitError extends APIError {}
/** 5xx: the model engine failed or is busy. Safe to retry with backoff. */
export class InternalServerError extends APIError {}

/**
 * The real-time stream stopped with an `error` event. `status` follows the HTTP codes:
 * 408 (nothing sent for 30 s), 413 (30 minutes reached), 502 / 504 (speech to text dropped:
 * reconnect and resend the audio after the last final), 401 / 402 / 403 / 429 (refused).
 */
export class RealtimeError extends PlotWeaverError {
  readonly status: number | undefined;
  readonly retryAfter: number | undefined;

  constructor(message: string, status?: number, retryAfter?: number) {
    super(status ? `[${status}] ${message}` : message);
    this.status = status;
    this.retryAfter = retryAfter;
  }

  /** True when opening a new stream and carrying on is the right response. */
  get reconnectable(): boolean {
    return this.status !== undefined && [408, 413, 429, 502, 504].includes(this.status);
  }
}

const BY_STATUS: Record<number, typeof APIError> = {
  400: BadRequestError,
  401: AuthenticationError,
  402: PaymentRequiredError,
  403: PermissionDeniedError,
  404: NotFoundError,
  413: RequestTooLargeError,
  422: UnprocessableEntityError,
  429: RateLimitError,
};

/** Build the right error from a response's status, parsed body and headers. */
export function errorFor(status: number, body: unknown, headers: Headers): APIError {
  const detail = body && typeof body === "object" && "detail" in body ? (body as { detail: unknown }).detail : body;
  let code: string | undefined;
  let message: string;
  if (detail && typeof detail === "object" && !Array.isArray(detail)) {
    const d = detail as Record<string, unknown>;
    code = typeof d.code === "string" ? d.code : undefined;
    message = String(d.message ?? d.detail ?? code ?? "Request failed");
  } else if (Array.isArray(detail)) {
    message =
      detail
        .map((item) => {
          if (!item || typeof item !== "object") return String(item);
          const it = item as { loc?: unknown[]; msg?: string };
          const loc = (it.loc ?? []).filter((p) => p !== "body").join(".");
          return loc ? `${loc}: ${it.msg}` : String(it.msg);
        })
        .join("; ") || "Validation failed";
  } else if (detail) {
    message = String(detail);
  } else {
    message = `HTTP ${status}`;
  }
  const ra = headers.get("retry-after");
  const retryAfter = ra && !Number.isNaN(Number(ra)) ? Number(ra) : undefined;
  const requestId = headers.get("x-request-id") ?? undefined;
  const Cls = BY_STATUS[status] ?? (status >= 500 ? InternalServerError : APIError);
  return new Cls(message, { status, code, requestId, retryAfter, body });
}
