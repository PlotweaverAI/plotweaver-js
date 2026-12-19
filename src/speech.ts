import { type RequestOptions, type Transport, buildForm, clean, done } from "./core.js";
import type { FileInput, SpeechMode, SpeechModel } from "./types.js";

export const PCM_SAMPLE_RATE = 24000;

export interface SpeechParams {
  text: string;
  /** A code (`yo`, `ha`, `ig`, `pcm`, `en`, `sw`...) or a name. */
  language: string;
  /** A built-in voice (`aderonke`, `maryam`, `chinwe`...) or one of your cloned voices. Omitted: the language's default voice. */
  voice_id?: string;
  /** Pin an engine. Normally the API picks the right one. */
  model?: SpeechModel;
  /** `quality` or `speed`. */
  mode?: SpeechMode;
  /** Skip quality retries for lower latency. */
  fast?: boolean;
  /** Write numbers, money and dates as words before speaking. Default true. */
  normalize?: boolean;
}

export interface CloneSpeechParams {
  text: string;
  language: string;
  /** 4 to 10 seconds of the voice to clone. Only with the speaker's permission. */
  reference_audio: FileInput;
  /** Exact transcript of the clip. Required for languages outside Nigeria. */
  reference_text?: string;
  model?: SpeechModel;
  fast?: boolean;
  normalize?: boolean;
}

/** Generated speech: WAV bytes plus what the API reported about them. */
export class Speech {
  readonly data: Uint8Array;
  readonly requestId: string | undefined;
  readonly model: string | undefined;
  readonly voice: string | undefined;
  readonly language: string | undefined;
  readonly characters: number | undefined;
  readonly crossLingual: boolean;
  readonly overflow: boolean;
  readonly contentType: string;

  constructor(data: Uint8Array, headers: Headers) {
    this.data = data;
    this.requestId = headers.get("x-request-id") ?? undefined;
    this.model = headers.get("x-model") ?? undefined;
    this.voice = headers.get("x-voice") ?? undefined;
    this.language = headers.get("x-language") ?? undefined;
    const c = headers.get("x-characters");
    this.characters = c && /^\d+$/.test(c) ? Number(c) : undefined;
    this.crossLingual = headers.get("x-cross-lingual") === "true";
    this.overflow = headers.get("x-overflow") === "true";
    this.contentType = headers.get("content-type") ?? "audio/wav";
  }

  /** Length in seconds, read from the WAV header. */
  get duration(): number | undefined {
    return wavDuration(this.data);
  }

  /** The audio as a Blob, ready for `URL.createObjectURL` or an upload. */
  blob(): Blob {
    return new Blob([new Uint8Array(this.data)], { type: this.contentType });
  }

  /** Save to a file (Node). The audio is WAV. */
  async save(path: string): Promise<void> {
    const { writeFile } = await import("node:fs/promises");
    await writeFile(path, this.data);
  }
}

/**
 * Raw speech as it is generated: signed 16-bit little-endian PCM, mono, 24 kHz.
 *
 * ```ts
 * const stream = await client.speech.stream({ text: "Bawo ni", language: "yo" });
 * for await (const chunk of stream) player.write(chunk);
 * ```
 */
export class SpeechStream implements AsyncIterable<Uint8Array> {
  readonly sampleRate = PCM_SAMPLE_RATE;
  readonly channels = 1;
  readonly model: string | undefined;
  readonly voice: string | undefined;
  readonly requestId: string | undefined;
  private readonly res: Response;
  private used = false;

  constructor(res: Response) {
    this.res = res;
    this.model = res.headers.get("x-model") ?? undefined;
    this.voice = res.headers.get("x-voice") ?? undefined;
    this.requestId = res.headers.get("x-request-id") ?? undefined;
  }

  async *[Symbol.asyncIterator](): AsyncIterator<Uint8Array> {
    if (this.used) throw new Error("A speech stream can only be read once");
    this.used = true;
    const reader = this.res.body?.getReader();
    if (!reader) return;
    try {
      for (;;) {
        const { done: end, value } = await reader.read();
        if (end) break;
        if (value?.length) yield value;
      }
    } finally {
      reader.releaseLock();
      done(this.res);
    }
  }

  /** Wait for the whole stream and return all the PCM. */
  async readAll(): Promise<Uint8Array> {
    const parts: Uint8Array[] = [];
    let size = 0;
    for await (const c of this) {
      parts.push(c);
      size += c.length;
    }
    const out = new Uint8Array(size);
    let o = 0;
    for (const p of parts) {
      out.set(p, o);
      o += p.length;
    }
    return out;
  }

  /** Wait for the whole stream and return it as a playable WAV file. */
  async toWav(): Promise<Uint8Array> {
    return pcmToWav(await this.readAll(), PCM_SAMPLE_RATE);
  }

  /** Stop receiving audio (for example when the caller interrupts). The whole text is still billed. */
  async cancel(): Promise<void> {
    await this.res.body?.cancel().catch(() => undefined);
    done(this.res);
  }
}

/** Wrap 16-bit mono PCM in a WAV header. */
export function pcmToWav(pcm: Uint8Array, sampleRate = PCM_SAMPLE_RATE): Uint8Array {
  const out = new Uint8Array(44 + pcm.length);
  const v = new DataView(out.buffer);
  const str = (o: number, s: string) => {
    for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i));
  };
  str(0, "RIFF");
  v.setUint32(4, 36 + pcm.length, true);
  str(8, "WAVE");
  str(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, "data");
  v.setUint32(40, pcm.length, true);
  out.set(pcm, 44);
  return out;
}

function wavDuration(d: Uint8Array): number | undefined {
  if (d.length < 44) return undefined;
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const tag = (o: number) => String.fromCharCode(d[o]!, d[o + 1]!, d[o + 2]!, d[o + 3]!);
  if (tag(0) !== "RIFF" || tag(8) !== "WAVE") return undefined;
  let byteRate = 0;
  for (let o = 12; o + 8 <= d.length; ) {
    const id = tag(o);
    const size = v.getUint32(o + 4, true);
    if (id === "fmt ") byteRate = v.getUint32(o + 16, true);
    if (id === "data") return byteRate ? Math.min(size, d.length - o - 8) / byteRate : undefined;
    o += 8 + size + (size % 2);
  }
  return undefined;
}

function body(p: SpeechParams): Record<string, unknown> {
  return clean({
    text: p.text,
    language: p.language,
    voice_id: p.voice_id,
    model: p.model,
    mode: p.mode,
    fast: p.fast || undefined,
    normalize: p.normalize === false ? false : undefined,
  });
}

export class SpeechResource {
  constructor(private readonly t: Transport) {}

  /** Generate speech as a WAV file. */
  async create(params: SpeechParams, opts?: RequestOptions): Promise<Speech> {
    const res = await this.t.send({ method: "POST", path: "/speech", json: body(params) }, opts);
    try {
      return new Speech(new Uint8Array(await res.arrayBuffer()), res.headers);
    } finally {
      done(res);
    }
  }

  /**
   * Stream speech as it is generated (Nigerian languages). First audio arrives in about 0.1 s on the default
   * `speed` mode. For live calls send one sentence per request.
   */
  async stream(params: SpeechParams, opts?: RequestOptions): Promise<SpeechStream> {
    const res = await this.t.send({ method: "POST", path: "/speech/stream", json: body(params) }, opts);
    return new SpeechStream(res);
  }

  /** Speak in a voice cloned from a short clip, for this one request (the voice is not saved). */
  async clone(params: CloneSpeechParams, opts?: RequestOptions): Promise<Speech> {
    const form = await buildForm(
      {
        text: params.text,
        language: params.language,
        reference_text: params.reference_text,
        model: params.model,
        fast: params.fast || undefined,
        normalize: params.normalize === false ? false : undefined,
      },
      { reference_audio: { file: params.reference_audio, defaultName: "reference.wav" } },
    );
    const res = await this.t.send({ method: "POST", path: "/speech/clone", form }, opts);
    try {
      return new Speech(new Uint8Array(await res.arrayBuffer()), res.headers);
    } finally {
      done(res);
    }
  }
}
