import { type RequestOptions, type Transport, buildForm, clean, done } from "./core.js";
import { APITimeoutError, PlotWeaverError } from "./errors.js";
import { RealtimeConnection, type RealtimeOptions } from "./realtime.js";
import type {
  ClonedVoice,
  ConsentPrompt,
  DocumentText,
  FileInput,
  Job,
  Keyterm,
  Language,
  TranscriptFormat,
  Transcription,
  Translation,
  UsageSummary,
  Voice,
  VoiceAudio,
} from "./types.js";

function keytermList(k: Keyterm[] | undefined): Keyterm[] | undefined {
  if (k === undefined) return undefined;
  if (!Array.isArray(k)) throw new PlotWeaverError("keyterms must be a list, for example ['Coartem', 'Lonart|lo nat']");
  return k;
}

// --- transcription ---------------------------------------------------------------------------------------

export interface TranscriptionParams {
  /** A recording or video: a path (Node), Blob/File, bytes or `{ name, data }`. */
  file: FileInput;
  /** Only needed for the beta languages (`sw`, `zu`, `am`...); Nigerian languages are detected. */
  language?: string;
  /** Return timed `segments`, cut at pauses. */
  timestamps?: boolean;
  /** Names and specialist words the audio may contain. */
  keyterms?: Keyterm[];
  /** `medical` adds a built-in pack of drug names and prescription short forms. */
  domain?: "medical" | (string & {});
  /** `smart` (default: numbers as digits) or `verbatim` (every word as said). */
  format?: TranscriptFormat;
}

export interface SubtitleParams extends Omit<TranscriptionParams, "timestamps" | "format"> {
  format?: "srt" | "vtt";
}

export class TranscriptionsResource {
  constructor(private readonly t: Transport) {}

  /** Transcribe a recording or video with STORM ASR. */
  async create(params: TranscriptionParams, opts?: RequestOptions): Promise<Transcription> {
    const form = await buildForm(
      {
        language: params.language,
        timestamps: params.timestamps ? "segment" : undefined,
        keyterms: keytermList(params.keyterms),
        domain: params.domain,
        format: params.format,
      },
      { file: { file: params.file, defaultName: "audio" } },
    );
    return this.t.json<Transcription>({ method: "POST", path: "/transcriptions", form }, opts);
  }

  /** Transcribe and return a subtitle file's text (`srt` or `vtt`). */
  async subtitles(params: SubtitleParams, opts?: RequestOptions): Promise<string> {
    const format = params.format ?? "srt";
    if (format !== "srt" && format !== "vtt") throw new PlotWeaverError("format must be 'srt' or 'vtt'");
    const form = await buildForm(
      {
        language: params.language,
        timestamps: "segment",
        response_format: format,
        keyterms: keytermList(params.keyterms),
        domain: params.domain,
      },
      { file: { file: params.file, defaultName: "audio" } },
    );
    const res = await this.t.send({ method: "POST", path: "/transcriptions", form, timeout: 1_800_000 }, opts);
    try {
      return await res.text();
    } finally {
      done(res);
    }
  }

  /**
   * Open a real-time transcription stream for live calls and voice agents (Node, and runtimes with WebSocket).
   * For phone audio use `{ sampleRate: 8000, encoding: "mulaw" }`.
   */
  async realtime(options: RealtimeOptions = {}): Promise<RealtimeConnection> {
    return RealtimeConnection.open(await this.t.credential(), this.t.baseURL, options);
  }
}

// --- translation ------------------------------------------------------------------------------------------

export interface TranslationParams {
  /** Up to 2,000 characters. Send whole sentences. */
  text: string;
  source_language: string;
  target_language: string;
}

export class TranslationsResource {
  constructor(private readonly t: Transport) {}

  /** Translate between English, Yoruba, Hausa, Igbo and Nigerian Pidgin with STORM MT. */
  create(params: TranslationParams, opts?: RequestOptions): Promise<Translation> {
    return this.t.json<Translation>({ method: "POST", path: "/translations", json: params }, opts);
  }
}

// --- voices -----------------------------------------------------------------------------------------------

export interface CloneVoiceParams {
  name: string;
  /** The language spoken in the clip. */
  language: string;
  /** 5 to 10 s of one person speaking clearly in a quiet room. */
  file: FileInput;
  /** Exact transcript of the clip. Required for languages outside Nigeria. */
  reference_text?: string;
  description?: string;
  /** From `voices.consentPrompt()`, when the speaker read that sentence as the clip. */
  consent_prompt_id?: string;
  /** You confirm this is your voice or you have the speaker's permission to clone it. */
  rights_confirmed?: boolean;
}

export class VoicesResource {
  constructor(private readonly t: Transport) {}

  /** Voices that can speak `language` (native speakers first), or all; `type` is `builtin` or `cloned`. */
  list(params: { language?: string; type?: "builtin" | "cloned" } = {}, opts?: RequestOptions): Promise<Voice[]> {
    return this.t.json<Voice[]>({ method: "GET", path: "/voices", query: params }, opts);
  }

  get(voiceId: string, opts?: RequestOptions): Promise<Voice> {
    return this.t.json<Voice>({ method: "GET", path: `/voices/${encodeURIComponent(voiceId)}` }, opts);
  }

  /** Create a cloned voice. Use its `id` as `voice_id`. Only clone a voice with the speaker's permission. */
  async clone(params: CloneVoiceParams, opts?: RequestOptions): Promise<ClonedVoice> {
    const form = await buildForm(
      {
        name: params.name,
        language: params.language,
        reference_text: params.reference_text,
        description: params.description,
        consent_prompt_id: params.consent_prompt_id,
        rights_confirmed: params.rights_confirmed || undefined,
      },
      { file: { file: params.file, defaultName: "voice.wav" } },
    );
    return this.t.json<ClonedVoice>({ method: "POST", path: "/voices", form }, opts);
  }

  update(voiceId: string, params: { name?: string; description?: string }, opts?: RequestOptions): Promise<ClonedVoice> {
    return this.t.json<ClonedVoice>(
      { method: "PATCH", path: `/voices/${encodeURIComponent(voiceId)}`, json: clean(params) },
      opts,
    );
  }

  delete(voiceId: string, opts?: RequestOptions): Promise<void> {
    return this.t.empty({ method: "DELETE", path: `/voices/${encodeURIComponent(voiceId)}` }, opts);
  }

  /** A short consent sentence for the speaker to read as the clip (optional, Nigerian languages). */
  consentPrompt(params: { language: string }, opts?: RequestOptions): Promise<ConsentPrompt> {
    return this.t.json<ConsentPrompt>({ method: "GET", path: "/voices/consent", query: params }, opts);
  }

  /** A signed link (valid an hour) to the clip a cloned voice was made from. */
  referenceAudio(voiceId: string, opts?: RequestOptions): Promise<VoiceAudio> {
    return this.t.json<VoiceAudio>({ method: "GET", path: `/voices/${encodeURIComponent(voiceId)}/audio` }, opts);
  }
}

// --- languages --------------------------------------------------------------------------------------------

export class LanguagesResource {
  constructor(private readonly t: Transport) {}

  /** Every language, or those supporting `service` (`tts`, `tts_clone`, `asr`, `translation`). */
  list(params: { service?: "tts" | "tts_clone" | "asr" | "translation" } = {}, opts?: RequestOptions): Promise<Language[]> {
    return this.t.json<Language[]>({ method: "GET", path: "/languages", query: params }, opts);
  }

  get(code: string, opts?: RequestOptions): Promise<Language> {
    return this.t.json<Language>({ method: "GET", path: `/languages/${encodeURIComponent(code)}` }, opts);
  }
}

// --- documents --------------------------------------------------------------------------------------------

export class DocumentsResource {
  constructor(private readonly t: Transport) {}

  /** The readable text of a web page, PDF, Word or text file, ready to speak. Not billed. */
  async text(params: { file?: FileInput; url?: string }, opts?: RequestOptions): Promise<DocumentText> {
    if ((params.file === undefined) === (params.url === undefined)) {
      throw new PlotWeaverError("Send either file or url, not both");
    }
    const form = await buildForm(
      { url: params.url },
      { file: params.file === undefined ? undefined : { file: params.file, defaultName: "document" } },
    );
    return this.t.json<DocumentText>({ method: "POST", path: "/documents/text", form }, opts);
  }
}

// --- background jobs --------------------------------------------------------------------------------------

export interface WaitOptions extends RequestOptions {
  /** Milliseconds between checks. Default 5000. */
  pollInterval?: number;
  /** Give up after this many milliseconds. Default one hour. */
  maxWait?: number;
}

abstract class JobsResource {
  protected abstract readonly kind: string;
  constructor(protected readonly t: Transport) {}

  get(jobId: string, opts?: RequestOptions): Promise<Job> {
    return this.t.json<Job>({ method: "GET", path: `/${this.kind}/${encodeURIComponent(jobId)}` }, opts);
  }

  /** Your jobs from the last 24 hours. */
  list(opts?: RequestOptions): Promise<Job[]> {
    return this.t.json<Job[]>({ method: "GET", path: `/${this.kind}` }, opts);
  }

  delete(jobId: string, opts?: RequestOptions): Promise<void> {
    return this.t.empty({ method: "DELETE", path: `/${this.kind}/${encodeURIComponent(jobId)}` }, opts);
  }

  /** Poll until the job is `done` or `failed` and return it. */
  async wait(job: string | Job, opts: WaitOptions = {}): Promise<Job> {
    const id = typeof job === "string" ? job : job.id;
    const interval = opts.pollInterval ?? 5000;
    const deadline = Date.now() + (opts.maxWait ?? 3_600_000);
    for (;;) {
      const j = await this.get(id, opts);
      if (j.status === "done" || j.status === "failed") return j;
      if (Date.now() > deadline) throw new APITimeoutError(`Job ${id} still ${j.status} after waiting`);
      await new Promise((r) => setTimeout(r, interval));
    }
  }

  /** An absolute link to one of a finished job's `files` (for example `video.mp4`). Links are signed. */
  fileURL(job: Job, name: string): string {
    const files = job.files ?? {};
    const f = files[name];
    if (!f) {
      const have = Object.keys(files).sort().join(", ") || "none yet";
      throw new PlotWeaverError(`Job ${job.id} has no file '${name}' (files: ${have})`);
    }
    const link = f.download_url || f.url;
    return link.startsWith("/") ? new URL(this.t.baseURL).origin + link : link;
  }

  /** Download one of a finished job's files. Signed storage links are fetched without your API key. */
  async download(job: Job, name: string, opts?: RequestOptions): Promise<Uint8Array> {
    const url = this.fileURL(job, name);
    const ours = new URL(url).host === new URL(this.t.baseURL).host;
    const res = await this.t.fetch(url, {
      headers: ours ? { "X-API-Key": await this.t.credential() } : {},
      signal: opts?.signal ?? null,
    });
    if (!res.ok) throw new PlotWeaverError(`Download of ${name} failed with HTTP ${res.status}`);
    return new Uint8Array(await res.arrayBuffer());
  }
}

export interface DubbingParams {
  /** A video or recording, up to 10 minutes and 500 MB, with one main speaker. */
  file: FileInput;
  target_language: "yo" | "ha" | "ig" | "pcm" | "en" | (string & {});
  /** The language spoken now, or `auto` (default). */
  source_language?: string;
  /** `clone` (default: the speaker's own voice, needs `rights_confirmed`) or a voice id. */
  voice?: string;
  /** You confirm you have the right to use the speaker's voice. */
  rights_confirmed?: boolean;
  background?: "auto" | "keep" | "drop";
  /** Email the account owner when the dub is ready or fails. */
  notify?: boolean;
  title?: string;
}

export class DubbingResource extends JobsResource {
  protected readonly kind = "dubbing";

  /** Start a dub. Returns the job: use `wait()`, then `download()`. */
  async create(params: DubbingParams, opts?: RequestOptions): Promise<Job> {
    const voice = params.voice ?? "clone";
    if (voice === "clone" && !params.rights_confirmed) {
      throw new PlotWeaverError(
        "Dubbing in the speaker's own voice needs rights_confirmed: true (you have the right to use the " +
          "speaker's voice). Or pass voice: '<voice id>' to use one of ours.",
      );
    }
    const { file, ...fields } = params;
    const form = await buildForm(fields, { file: { file, defaultName: "media" } });
    return this.t.json<Job>({ method: "POST", path: "/dubbing", form, timeout: 900_000 }, opts);
  }

  /** Change a line: `text` (the new language, voiced as written) or `source_text` (the corrected original). */
  correctLine(jobId: string, index: number, change: { text: string } | { source_text: string }, opts?: RequestOptions) {
    return this.t.json<Record<string, unknown>>(
      { method: "PATCH", path: `/dubbing/${encodeURIComponent(jobId)}/lines/${index}`, json: change },
      opts,
    );
  }

  /** Voice a line again (a new take). */
  regenerateLine(jobId: string, index: number, opts?: RequestOptions) {
    return this.t.json<Record<string, unknown>>(
      { method: "POST", path: `/dubbing/${encodeURIComponent(jobId)}/lines/${index}/regenerate` },
      opts,
    );
  }

  /** Go back to an earlier take of a line. */
  useTake(jobId: string, index: number, version: number, opts?: RequestOptions) {
    return this.t.json<Record<string, unknown>>(
      { method: "POST", path: `/dubbing/${encodeURIComponent(jobId)}/lines/${index}/use`, json: { version } },
      opts,
    );
  }
}

export class VoiceIsolationResource extends JobsResource {
  protected readonly kind = "voice-isolation";

  /** Keep only the voice in a recording or video. Returns the job: use `wait()`, then `download()`. */
  async create(params: { file: FileInput; title?: string; notify?: boolean }, opts?: RequestOptions): Promise<Job> {
    const { file, ...fields } = params;
    const form = await buildForm(fields, { file: { file, defaultName: "media" } });
    return this.t.json<Job>({ method: "POST", path: "/voice-isolation", form, timeout: 900_000 }, opts);
  }
}

// --- usage ------------------------------------------------------------------------------------------------

export class UsageResource {
  constructor(private readonly t: Transport) {}

  /** Usage totals and breakdowns between `start` and `end` (`YYYY-MM-DD`, default the last 30 days). */
  summary(params: { start?: string; end?: string } = {}, opts?: RequestOptions): Promise<UsageSummary> {
    return this.t.json<UsageSummary>({ method: "GET", path: "/usage/summary", query: params }, opts);
  }
}

// --- client tokens ---------------------------------------------------------------------------------------

export type TokenScope = "speech" | "transcription" | "translation" | "documents" | "voice_cloning";

export interface TokenParams {
  /** What the token may do. Default `speech`, `transcription`, `translation`. */
  scopes?: TokenScope[];
  /** How long it lasts, 60 to 3600 seconds. Default 900. */
  ttl_seconds?: number;
}

export interface ClientToken {
  /** Give this to your app: `new PlotWeaver({ token })`. */
  token: string;
  expires_at: string;
  expires_in: number;
  scopes: TokenScope[];
}

export class TokensResource {
  constructor(private readonly t: Transport) {}

  /**
   * Mint a short-lived token for a mobile or web app. Call this on your server, with your API key;
   * the token works only for its scopes, expires, and is billed to this key.
   */
  async create(params: TokenParams = {}, opts?: RequestOptions): Promise<ClientToken> {
    return this.t.json<ClientToken>({ method: "POST", path: "/tokens", json: params }, opts);
  }
}
