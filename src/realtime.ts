import { PlotWeaverError, RealtimeError } from "./errors.js";
import type { Keyterm, RealtimeEvent, TranscriptFormat } from "./types.js";
import { VERSION } from "./version.js";

export interface RealtimeOptions {
  /** Sample rate of the audio you send, 8000 to 48000. Default 16000. */
  sampleRate?: number;
  /** `pcm_s16le` (default) or `mulaw` (8-bit phone audio). */
  encoding?: "pcm_s16le" | "mulaw";
  /** How long a pause (ms, 200 to 5000) ends a sentence. Default 700. */
  endpointMs?: number;
  language?: string;
  domain?: "medical" | (string & {});
  format?: TranscriptFormat;
  /** Sent with a `configure` message as soon as the stream opens. */
  keyterms?: Keyterm[];
  /** Also yield `heartbeat` events. Default false. */
  includeHeartbeats?: boolean;
}

type Final = Extract<RealtimeEvent, { event: "final" }>;

interface MinimalSocket {
  readyState: number;
  send(data: string | ArrayBufferLike | ArrayBufferView): void;
  close(code?: number, reason?: string): void;
}

/**
 * A live transcription stream.
 *
 * ```ts
 * const conn = await client.transcriptions.realtime({ sampleRate: 16000 });
 * mic.on("data", (frame) => conn.sendAudio(frame));     // 20 to 100 ms of 16-bit PCM each
 * for await (const event of conn) {
 *   if (event.event === "speech_started") agent.stopSpeaking();
 *   if (event.event === "final") console.log(event.text, event.languages);
 * }
 * ```
 *
 * The stream never ends silently: iteration throws a {@link RealtimeError} with the status, and
 * `error.reconnectable` says whether to open a new stream and carry on.
 */
export class RealtimeConnection implements AsyncIterable<RealtimeEvent> {
  /** Every finished sentence so far. */
  readonly finals: Final[] = [];
  /** Seconds of audio sent and billed, once the stream has closed. */
  audioSeconds: number | undefined;

  private readonly queue: RealtimeEvent[] = [];
  private waiter: (() => void) | undefined;
  private finished = false;
  private failure: RealtimeError | undefined;

  private constructor(
    private readonly ws: MinimalSocket,
    private readonly includeHeartbeats: boolean,
  ) {}

  /** @internal */
  static async open(apiKey: string, baseURL: string, opts: RealtimeOptions): Promise<RealtimeConnection> {
    const encoding = opts.encoding ?? "pcm_s16le";
    if (encoding !== "pcm_s16le" && encoding !== "mulaw") throw new PlotWeaverError("encoding must be 'pcm_s16le' or 'mulaw'");
    const u = new URL(baseURL.replace(/^http/, "ws") + "/transcriptions/stream");
    const q: Record<string, unknown> = {
      sample_rate: opts.sampleRate ?? 16000,
      encoding,
      endpoint_ms: opts.endpointMs,
      language: opts.language,
      domain: opts.domain,
      format: opts.format,
    };
    for (const [k, v] of Object.entries(q)) if (v !== undefined) u.searchParams.set(k, String(v));
    const headers = { "X-API-Key": apiKey, "User-Agent": `plotweaver-js/${VERSION}` };

    let ws: MinimalSocket & { binaryType?: string };
    let attach: (conn: RealtimeConnection) => void;
    const opened = new Promise<void>((resolve, reject) => {
      attach = (conn) => {
        conn.onOpen = () => {
          conn.onEarlyClose = undefined;
          resolve();
        };
        conn.onEarlyClose = reject;
      };
    });

    let WS: unknown;
    try {
      WS = (await import("ws")).default;
    } catch {
      WS = undefined;
    }
    if (WS) {
      const NodeWS = WS as new (url: string, opts: { headers: Record<string, string>; maxPayload: number }) => MinimalSocket & {
        on(ev: string, cb: (...a: unknown[]) => void): void;
      };
      const s = new NodeWS(u.toString(), { headers, maxPayload: 4 << 20 });
      ws = s;
      const conn = new RealtimeConnection(s, !!opts.includeHeartbeats);
      attach!(conn);
      s.on("open", () => conn.onOpen?.());
      s.on("message", (data: unknown, isBinary: unknown) => {
        if (!isBinary) conn.handle(String(data));
      });
      s.on("close", (code: unknown, reason: unknown) => conn.handleClose(Number(code), String(reason ?? "")));
      s.on("error", (err: unknown) => conn.handleNetworkError(err));
      await opened;
      if (opts.keyterms?.length) conn.configure({ keyterms: opts.keyterms });
      return conn;
    }
    const GlobalWS = (globalThis as unknown as { WebSocket?: new (url: string) => MinimalSocket & Record<string, unknown> }).WebSocket;
    if (!GlobalWS) throw new PlotWeaverError("Real-time transcription needs a WebSocket: install the 'ws' package");
    // WebSockets that cannot send headers (browsers) take the credential in the query string: a client token there, never a key
    u.searchParams.set("api_key", apiKey);
    const s = new GlobalWS(u.toString());
    s.binaryType = "arraybuffer";
    ws = s;
    const conn = new RealtimeConnection(s, !!opts.includeHeartbeats);
    attach!(conn);
    s.onopen = () => conn.onOpen?.();
    s.onmessage = (e: unknown) => {
      const d = (e as { data: unknown }).data;
      if (typeof d === "string") conn.handle(d);
    };
    s.onclose = (e: unknown) => {
      const ev = e as { code: number; reason: string };
      conn.handleClose(ev.code, ev.reason);
    };
    s.onerror = (e: unknown) => conn.handleNetworkError(e);
    await opened;
    if (opts.keyterms?.length) conn.configure({ keyterms: opts.keyterms });
    return conn;
  }

  private onOpen: (() => void) | undefined;
  private onEarlyClose: ((e: unknown) => void) | undefined;

  /** Send raw mono audio as it is captured, in 20 to 100 ms frames. */
  sendAudio(frame: Uint8Array | ArrayBuffer): void {
    this.ws.send(frame instanceof ArrayBuffer ? new Uint8Array(frame) : frame);
  }

  /** Set the word list, domain and format for the sentences that follow. */
  configure(settings: { keyterms?: Keyterm[]; domain?: string; format?: TranscriptFormat }): void {
    this.ws.send(JSON.stringify({ event: "configure", ...settings }));
  }

  /** Finish the current sentence now instead of waiting for the pause. */
  endUtterance(): void {
    this.ws.send(JSON.stringify({ event: "end" }));
  }

  /** Close the stream. */
  close(): void {
    try {
      this.ws.close(1000);
    } catch {
      /* already closed */
    }
  }

  private push(ev?: RealtimeEvent) {
    if (ev) this.queue.push(ev);
    const w = this.waiter;
    this.waiter = undefined;
    w?.();
  }

  private handle(raw: string) {
    let m: Record<string, unknown>;
    try {
      m = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }
    const ev = m as unknown as RealtimeEvent & Record<string, unknown>;
    if (m.event === "error") {
      this.failure = new RealtimeError(
        String(m.detail ?? "The stream stopped"),
        typeof m.status === "number" ? m.status : undefined,
        typeof m.retry_after_s === "number" ? m.retry_after_s : undefined,
      );
      return;
    }
    if (m.event === "closed") {
      this.finished = true;
      this.audioSeconds = typeof m.audio_seconds === "number" ? m.audio_seconds : undefined;
      this.push(this.failure ? undefined : ev);
      return;
    }
    if (m.event === "heartbeat" && !this.includeHeartbeats) return;
    if (m.event === "final") this.finals.push(ev as Final);
    this.push(ev);
  }

  private handleClose(code: number, reason: string) {
    if (this.onEarlyClose) {
      // closed before it opened: refused
      const early = this.onEarlyClose;
      this.onEarlyClose = undefined;
      early(code >= 4000 ? new RealtimeError(reason || "The stream was refused", code - 4000) : new RealtimeError(reason || "Could not open the stream"));
    }
    if (!this.finished) {
      this.finished = true;
      this.failure ??=
        code >= 4000
          ? new RealtimeError(reason || "The stream was refused", code - 4000)
          : new RealtimeError("The connection was cut before the stream finished (network drop): reconnect");
    }
    this.push();
  }

  private handleNetworkError(err: unknown) {
    if (this.onEarlyClose) {
      const early = this.onEarlyClose;
      this.onEarlyClose = undefined;
      const status = /Unexpected server response: (\d+)/.exec(String((err as Error)?.message ?? ""))?.[1];
      early(new RealtimeError(`Could not open the stream: ${(err as Error)?.message ?? err}`, status ? Number(status) : undefined));
    }
  }

  async *[Symbol.asyncIterator](): AsyncIterator<RealtimeEvent> {
    for (;;) {
      const ev = this.queue.shift();
      if (ev) {
        yield ev;
        if (ev.event === "closed") return;
        continue;
      }
      if (this.finished) {
        if (this.failure) throw this.failure;
        return;
      }
      await new Promise<void>((r) => (this.waiter = r));
    }
  }
}
