import { APIConnectionError, APITimeoutError, PlotWeaverError, errorFor } from "./errors.js";
import type { FileInput } from "./types.js";
import { VERSION } from "./version.js";

export const DEFAULT_BASE_URL = "https://api.plotweaver.app/v1";
export const DEFAULT_TIMEOUT_MS = 120_000;
export const DEFAULT_MAX_RETRIES = 2;
const RETRY_STATUS = new Set([429, 502, 503, 504]);
const NO_RETRY_CODES = new Set(["usage_limit_reached"]);
const MAX_RETRY_WAIT_MS = 30_000;

export interface ClientOptions {
  /** Defaults to the `PLOTWEAVER_API_KEY` environment variable. Keep it on your server. */
  apiKey?: string | undefined;
  /**
   * A short-lived client token (from `client.tokens.create()` on your server), for apps and browsers.
   * Pass a function that fetches a fresh token from your backend and it is called again shortly
   * before each token expires, or when one is refused as expired.
   */
  token?: string | (() => string | Promise<string>) | undefined;
  /** Defaults to `https://api.plotweaver.app/v1` (or `PLOTWEAVER_BASE_URL`). */
  baseURL?: string | undefined;
  /** Per request, in milliseconds. Default 120 000. */
  timeout?: number | undefined;
  /** Retries for busy engines (429, 502, 503, 504) and network errors. Default 2. */
  maxRetries?: number | undefined;
  /** A custom fetch (for tests, proxies or older runtimes). */
  fetch?: typeof fetch | undefined;
  defaultHeaders?: Record<string, string> | undefined;
  /**
   * Allow use in a browser. Off by default: an API key shipped to a browser can be copied by anyone.
   * Only turn this on behind your own proxy that adds the key server side.
   */
  dangerouslyAllowBrowser?: boolean | undefined;
}

export interface RequestOptions {
  /** Cancel the request. */
  signal?: AbortSignal | undefined;
  /** Override the client timeout for this request (milliseconds). */
  timeout?: number | undefined;
}

export interface Req {
  method: string;
  path: string;
  query?: Record<string, string | number | boolean | undefined | null> | undefined;
  json?: unknown;
  form?: FormData | undefined;
  timeout?: number | undefined;
}

function env(name: string): string | undefined {
  const p = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  return p?.env?.[name];
}

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal?.addEventListener("abort", () => {
      clearTimeout(t);
      reject(signal.reason);
    });
  });

function waitMs(attempt: number, res?: Response): number {
  const ra = res?.headers.get("retry-after");
  if (ra && !Number.isNaN(Number(ra))) return Math.min(Number(ra) * 1000, MAX_RETRY_WAIT_MS);
  return Math.min(500 * 2 ** attempt + Math.random() * 250, MAX_RETRY_WAIT_MS);
}

async function readBody(res: Response): Promise<unknown> {
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    return text || null;
  }
}

const TOKEN_PREFIX = "pw_tmp_";
const REFRESH_EARLY_MS = 30_000;

/** When a client token expires (ms since epoch), read from its payload; undefined if unreadable. */
export function tokenExpiry(token: string): number | undefined {
  try {
    const body = token.slice(TOKEN_PREFIX.length).split(".")[0] ?? "";
    const b64 = body.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (body.length % 4)) % 4);
    const g = globalThis as { atob?: (s: string) => string; Buffer?: { from(s: string, e: string): { toString(e: string): string } } };
    const text = g.atob ? g.atob(b64) : g.Buffer!.from(b64, "base64").toString("utf8");
    const e = (JSON.parse(text) as { e?: number }).e;
    return typeof e === "number" ? e * 1000 : undefined;
  } catch {
    return undefined;
  }
}

export class Transport {
  readonly baseURL: string;
  readonly timeout: number;
  readonly maxRetries: number;
  readonly fetch: typeof fetch;
  private readonly headers: Record<string, string>;

  constructor(opts: ClientOptions = {}) {
    const token = opts.token;
    const key = token === undefined ? (opts.apiKey ?? env("PLOTWEAVER_API_KEY")) : undefined;
    if (!key && token === undefined) {
      throw new PlotWeaverError(
        "No API key. Pass { apiKey } or set the PLOTWEAVER_API_KEY environment variable " +
          "(in an app, pass { token } from your server instead). Create a key in the PlotWeaver app under API keys.",
      );
    }
    const isBrowser = typeof (globalThis as { document?: unknown }).document !== "undefined";
    const isToken = token !== undefined || (key ?? "").startsWith(TOKEN_PREFIX);
    if (isBrowser && !isToken && !opts.dangerouslyAllowBrowser) {
      throw new PlotWeaverError(
        "PlotWeaver API keys must not be used in a browser, where anyone can copy them. " +
          "Mint a short-lived token on your server (client.tokens.create()) and pass { token } here.",
      );
    }
    if (typeof token === "function") this.tokenSource = token;
    else this.current = token ?? key;
    this.baseURL = (opts.baseURL ?? env("PLOTWEAVER_BASE_URL") ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
    this.timeout = opts.timeout ?? DEFAULT_TIMEOUT_MS;
    this.maxRetries = opts.maxRetries ?? DEFAULT_MAX_RETRIES;
    this.fetch = opts.fetch ?? globalThis.fetch.bind(globalThis);
    this.headers = { "X-PlotWeaver-Client": `plotweaver-js/${VERSION}`, ...opts.defaultHeaders };
    // browsers refuse to let scripts set User-Agent; elsewhere it identifies the library in our logs
    if (!isBrowser) this.headers["User-Agent"] = `plotweaver-js/${VERSION}`;
  }

  private tokenSource?: () => string | Promise<string>;
  private current?: string | undefined;
  private currentExpiry?: number | undefined;

  /** The key or token to send: a token from the source is refreshed shortly before it expires. */
  async credential(forceRefresh = false): Promise<string> {
    if (!this.tokenSource) return this.current!;
    const stale = this.currentExpiry !== undefined && this.currentExpiry - Date.now() < REFRESH_EARLY_MS;
    if (forceRefresh || !this.current || stale) {
      const t = await this.tokenSource();
      if (!t) throw new PlotWeaverError("The token function returned no token");
      this.current = t;
      this.currentExpiry = tokenExpiry(t);
    }
    return this.current;
  }

  url(path: string, query?: Req["query"]): string {
    const u = new URL(this.baseURL + path);
    for (const [k, v] of Object.entries(query ?? {})) {
      if (v !== undefined && v !== null) u.searchParams.set(k, String(v));
    }
    return u.toString();
  }

  /** Send a request with retries; resolves to a successful Response, or throws the matching error. */
  async send(req: Req, opts: RequestOptions = {}): Promise<Response> {
    const url = this.url(req.path, req.query);
    const timeout = opts.timeout ?? req.timeout ?? this.timeout;
    let refreshed = false;
    for (let attempt = 0; ; attempt++) {
      const credential = await this.credential();
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(new APITimeoutError(`Request timed out: ${req.method} ${req.path}`)), timeout);
      const onAbort = () => ctrl.abort(opts.signal?.reason);
      opts.signal?.addEventListener("abort", onAbort);
      let res: Response;
      try {
        const headers: Record<string, string> = { ...this.headers, "X-API-Key": credential };
        let body: BodyInit | undefined;
        if (req.form) body = req.form;
        else if (req.json !== undefined) {
          headers["Content-Type"] = "application/json";
          body = JSON.stringify(req.json);
        }
        res = await this.fetch(url, { method: req.method, headers, body, signal: ctrl.signal });
      } catch (e) {
        clearTimeout(timer);
        opts.signal?.removeEventListener("abort", onAbort);
        if (opts.signal?.aborted) throw e;
        const timedOut = ctrl.signal.reason instanceof APITimeoutError;
        if (attempt < this.maxRetries) {
          await sleep(waitMs(attempt), opts.signal);
          continue;
        }
        if (timedOut) throw ctrl.signal.reason;
        throw new APIConnectionError(`Could not reach PlotWeaver: ${(e as Error)?.message ?? e}`);
      }
      // the timer keeps running while a streamed body is read; only clear it for whole responses
      const finish = () => {
        clearTimeout(timer);
        opts.signal?.removeEventListener("abort", onAbort);
      };
      if (res.ok) {
        (res as Response & { _finish?: () => void })._finish = finish;
        return res;
      }
      const body = await readBody(res);
      finish();
      const err = errorFor(res.status, body, res.headers);
      if (res.status === 401 && this.tokenSource && !refreshed) {
        // the token ran out (or was minted by a key since rotated): fetch a fresh one once
        refreshed = true;
        await this.credential(true);
        attempt--;
        continue;
      }
      if (attempt < this.maxRetries && RETRY_STATUS.has(res.status) && !NO_RETRY_CODES.has(err.code ?? "")) {
        await sleep(waitMs(attempt, res), opts.signal);
        continue;
      }
      throw err;
    }
  }

  async json<T>(req: Req, opts?: RequestOptions): Promise<T> {
    const res = await this.send(req, opts);
    try {
      return (await res.json()) as T;
    } finally {
      done(res);
    }
  }

  async empty(req: Req, opts?: RequestOptions): Promise<void> {
    const res = await this.send(req, opts);
    await res.arrayBuffer().catch(() => undefined);
    done(res);
  }
}

/** Stop the timeout timer of a finished response. */
export function done(res: Response): void {
  (res as Response & { _finish?: () => void })._finish?.();
}

/** Form fields as the API expects them: booleans as true/false, lists as JSON. */
export function formValue(v: unknown): string | undefined {
  if (v === undefined || v === null) return undefined;
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

export async function buildForm(
  fields: Record<string, unknown>,
  files: Record<string, { file: FileInput; defaultName: string } | undefined> = {},
): Promise<FormData> {
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) {
    const s = formValue(v);
    if (s !== undefined) form.append(k, s);
  }
  for (const [k, f] of Object.entries(files)) {
    if (!f) continue;
    const { blob, name } = await toBlob(f.file, f.defaultName);
    form.append(k, blob, name);
  }
  return form;
}

async function toBlob(file: FileInput, defaultName: string): Promise<{ blob: Blob; name: string }> {
  if (typeof file === "string") {
    const [{ readFile }, { basename }] = await Promise.all([import("node:fs/promises"), import("node:path")]);
    const data = await readFile(file);
    return { blob: new Blob([new Uint8Array(data)]), name: basename(file) };
  }
  if (typeof Blob !== "undefined" && file instanceof Blob) {
    const name = (file as Blob & { name?: string }).name;
    return { blob: file, name: name || defaultName };
  }
  if (file instanceof Uint8Array) return { blob: new Blob([new Uint8Array(file)]), name: defaultName };
  if (file instanceof ArrayBuffer) return { blob: new Blob([file]), name: defaultName };
  if (file && typeof file === "object" && "data" in file) {
    const inner = await toBlob(file.data, file.name);
    return { blob: inner.blob, name: file.name };
  }
  throw new PlotWeaverError("Unsupported file: pass a path, Blob/File, Uint8Array, ArrayBuffer or { name, data }");
}

export function clean<T extends Record<string, unknown>>(o: T): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null) out[k] = v;
  return out as Partial<T>;
}
