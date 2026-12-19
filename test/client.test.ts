import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  BadRequestError,
  PaymentRequiredError,
  PlotWeaver,
  PlotWeaverError,
  RateLimitError,
  UnprocessableEntityError,
  pcmToWav,
} from "../src/index.js";

const BASE = "https://api.test/v1";

type Handler = (req: Request) => Response | Promise<Response>;

function make(handler: Handler, extra: Record<string, unknown> = {}) {
  const seen: Request[] = [];
  const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input as string, init);
    seen.push(req.clone());
    return handler(req);
  });
  const client = new PlotWeaver({ apiKey: "pw_test", baseURL: BASE, fetch: fetchFn as typeof fetch, ...extra });
  return { client, seen, fetchFn };
}

const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

const wav = pcmToWav(new Uint8Array(24000), 24000) as Uint8Array<ArrayBuffer>; // 0.5 s

describe("client", () => {
  it("needs a key", () => {
    const old = process.env.PLOTWEAVER_API_KEY;
    delete process.env.PLOTWEAVER_API_KEY;
    expect(() => new PlotWeaver()).toThrow(/No API key/);
    process.env.PLOTWEAVER_API_KEY = "pw_env";
    expect(new PlotWeaver().baseURL).toBe("https://api.plotweaver.app/v1");
    if (old === undefined) delete process.env.PLOTWEAVER_API_KEY;
    else process.env.PLOTWEAVER_API_KEY = old;
  });

  it("creates speech and reads the headers", async () => {
    const { client, seen } = make(
      () =>
        new Response(wav, {
          headers: { "content-type": "audio/wav", "x-model": "storm-v1", "x-voice": "aderonke", "x-language": "yo", "x-characters": "12", "x-request-id": "r1" },
        }),
    );
    const s = await client.speech.create({ text: "Ẹ kú àárọ̀", language: "yo", voice_id: "aderonke" });
    const req = seen[0]!;
    expect(req.url).toBe(`${BASE}/speech`);
    expect(req.headers.get("x-api-key")).toBe("pw_test");
    expect(await req.json()).toEqual({ text: "Ẹ kú àárọ̀", language: "yo", voice_id: "aderonke" });
    expect([s.model, s.voice, s.language, s.characters, s.requestId]).toEqual(["storm-v1", "aderonke", "yo", 12, "r1"]);
    expect(s.duration).toBeCloseTo(0.5);
    const dir = mkdtempSync(join(tmpdir(), "pw-"));
    await s.save(join(dir, "a.wav"));
    expect(readFileSync(join(dir, "a.wav")).length).toBe(wav.length);
  });

  it("sends options only when set", async () => {
    const { client, seen } = make(() => new Response(wav));
    await client.speech.create({ text: "x", language: "ha", mode: "speed", fast: true, normalize: false, model: "storm-gust" });
    expect(await seen[0]!.json()).toEqual({ text: "x", language: "ha", mode: "speed", fast: true, normalize: false, model: "storm-gust" });
  });

  it("maps errors with code and request id", async () => {
    const { client } = make(() => json(402, { detail: { code: "billing_setup_required", message: "Choose a plan" } }, { "x-request-id": "r9" }));
    const err = await client.translations.create({ text: "Hi", source_language: "en", target_language: "yo" }).catch((e) => e);
    expect(err).toBeInstanceOf(PaymentRequiredError);
    expect([err.status, err.code, err.requestId]).toEqual([402, "billing_setup_required", "r9"]);
    expect(err.message).toContain("Choose a plan");
  });

  it("explains validation errors", async () => {
    const { client } = make(() => json(422, { detail: [{ loc: ["body", "text"], msg: "too long" }] }));
    await expect(client.translations.create({ text: "x", source_language: "en", target_language: "yo" })).rejects.toThrow(
      UnprocessableEntityError,
    );
  });

  it("retries a busy engine then succeeds", async () => {
    let n = 0;
    const { client, fetchFn } = make(() =>
      ++n < 3
        ? json(503, { detail: "busy" }, { "retry-after": "0" })
        : json(200, { source_language: "en", target_language: "ha", translated_text: "Sannu", request_id: "x", model: "storm-mt-2.0" }),
    );
    const t = await client.translations.create({ text: "Hello", source_language: "en", target_language: "ha" });
    expect(t.translated_text).toBe("Sannu");
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it("does not retry when the month's minutes are used up", async () => {
    const { client, fetchFn } = make(() => json(429, { detail: { code: "usage_limit_reached", message: "used up" } }, { "retry-after": "0" }));
    const err = await client.speech.create({ text: "x", language: "yo" }).catch((e) => e);
    expect(err).toBeInstanceOf(RateLimitError);
    expect(err.code).toBe("usage_limit_reached");
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("uploads files from a path, bytes, Blob and {name, data}", async () => {
    const forms: FormData[] = [];
    const { client } = make(async (req) => {
      forms.push(await req.formData());
      return json(200, { text: "Ẹ kú àárọ̀", detected_language: "yo", languages_detected: ["yo", "en"] });
    });
    const dir = mkdtempSync(join(tmpdir(), "pw-"));
    const p = join(dir, "call.wav");
    writeFileSync(p, wav);
    const r = await client.transcriptions.create({ file: p, timestamps: true, keyterms: ["Coartem", "Lonart|lo nat"], domain: "medical" });
    expect(r.languages_detected).toEqual(["yo", "en"]);
    const f0 = forms[0]!;
    expect((f0.get("file") as File).name).toBe("call.wav");
    expect((f0.get("file") as File).size).toBe(wav.length);
    expect(f0.get("timestamps")).toBe("segment");
    expect(JSON.parse(String(f0.get("keyterms")))).toEqual(["Coartem", "Lonart|lo nat"]);
    await client.transcriptions.create({ file: wav });
    expect((forms[1]!.get("file") as File).name).toBe("audio");
    // Node 18 has no global File; node:buffer exports it there.
    const FileCtor: typeof File = (globalThis as { File?: typeof File }).File ?? ((await import("node:buffer")).File as unknown as typeof File);
    await client.transcriptions.create({ file: new FileCtor([wav], "x.mp3") });
    expect((forms[2]!.get("file") as File).name).toBe("x.mp3");
    await client.transcriptions.create({ file: { name: "clip.ogg", data: wav } });
    expect((forms[3]!.get("file") as File).name).toBe("clip.ogg");
    await expect(client.transcriptions.create({ file: wav, keyterms: "Coartem" as never })).rejects.toThrow(PlotWeaverError);
  });

  it("streams speech", async () => {
    const pcm = new Uint8Array(9600).fill(7);
    const { client } = make(
      () =>
        new Response(
          new ReadableStream({
            start(c) {
              c.enqueue(pcm.slice(0, 4800));
              c.enqueue(pcm.slice(4800));
              c.close();
            },
          }),
          { headers: { "x-model": "storm-gust", "x-voice": "tola" } },
        ),
    );
    const stream = await client.speech.stream({ text: "Bawo ni", language: "yo" });
    expect([stream.model, stream.voice]).toEqual(["storm-gust", "tola"]);
    const chunks: Uint8Array[] = [];
    for await (const c of stream) chunks.push(c);
    expect(chunks.reduce((a, c) => a + c.length, 0)).toBe(9600);
    const again = await client.speech.stream({ text: "Bawo ni", language: "yo" });
    const w = await again.toWav();
    expect(w.length).toBe(9644);
  });

  it("throws before any audio when a stream is refused", async () => {
    const { client } = make(() => json(400, { detail: "Streaming is for the five Nigerian languages" }));
    await expect(client.speech.stream({ text: "Habari", language: "sw" })).rejects.toThrow(BadRequestError);
  });

  it("requires rights for a dub in the speaker's own voice", async () => {
    const { client, fetchFn } = make(() => json(202, { id: "j", status: "queued" }));
    await expect(client.dubbing.create({ file: wav, target_language: "yo" })).rejects.toThrow(/rights_confirmed/);
    expect(fetchFn).not.toHaveBeenCalled();
    const job = await client.dubbing.create({ file: wav, target_language: "yo", rights_confirmed: true });
    expect(job.status).toBe("queued");
  });

  it("never sends the key to storage links", async () => {
    const { client, seen } = make(() => new Response("bytes"));
    const job = {
      id: "j",
      status: "done",
      files: {
        "video.mp4": { url: "/v1/dubbing/j/files/video.mp4?sig=1" },
        "audio.mp3": { url: "https://storage.example.com/a.mp3?X-Amz-Signature=1" },
      },
    };
    await client.dubbing.download(job, "video.mp4");
    await client.dubbing.download(job, "audio.mp3");
    expect(seen[0]!.url).toBe("https://api.test/v1/dubbing/j/files/video.mp4?sig=1");
    expect(seen[0]!.headers.get("x-api-key")).toBe("pw_test");
    expect(seen[1]!.url).toMatch(/^https:\/\/storage\.example\.com\//);
    expect(seen[1]!.headers.get("x-api-key")).toBeNull();
    expect(() => client.dubbing.fileURL(job, "x.srt")).toThrow(/no file 'x.srt'/);
  });

  it("lists voices with a query", async () => {
    const { client, seen } = make(() => json(200, [{ voice_id: "chinwe", name: "Chinwe", type: "builtin", model: "storm-v1", languages: ["ig"], native_languages: ["ig"], samples: [] }]));
    const v = await client.voices.list({ language: "ig" });
    expect(new URL(seen[0]!.url).searchParams.get("language")).toBe("ig");
    expect(v[0]!.voice_id).toBe("chinwe");
  });

  it("refuses to run in a browser by default", () => {
    (globalThis as { document?: unknown }).document = {};
    try {
      expect(() => new PlotWeaver({ apiKey: "k" })).toThrow(/browser/);
      expect(() => new PlotWeaver({ apiKey: "k", dangerouslyAllowBrowser: true })).not.toThrow();
    } finally {
      delete (globalThis as { document?: unknown }).document;
    }
  });
});
