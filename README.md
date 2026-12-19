# PlotWeaver JavaScript and TypeScript library

<p align="center"><img src="https://raw.githubusercontent.com/PlotweaverAI/plotweaver-js/main/assets/banner.png" alt="PlotWeaver JavaScript and TypeScript library" width="100%"></p>

[![npm](https://img.shields.io/npm/v/plotweaver?style=flat&labelColor=001F22&color=C5FF00)](https://www.npmjs.com/package/plotweaver)
[![Node](https://img.shields.io/node/v/plotweaver?style=flat&labelColor=001F22&color=C5FF00)](https://www.npmjs.com/package/plotweaver)
[![License](https://img.shields.io/badge/license-Apache%202.0-C5FF00?labelColor=001F22)](https://github.com/PlotweaverAI/plotweaver-js/blob/main/LICENSE)
[![X](https://img.shields.io/badge/X-plotweaverapp-C5FF00?labelColor=001F22)](https://x.com/plotweaverapp)

The official JavaScript and TypeScript library for the [PlotWeaver](https://www.plotweaver.app) API: speech AI for African languages.

Text to speech, voice cloning, speech to text (files and real time), translation and dubbing in Yorùbá, Hausa, Igbo, Nigerian Pidgin, Nigerian English and many more African languages.

Full guide and reference: **[www.plotweaver.app/docs/sdks/javascript](https://www.plotweaver.app/docs/sdks/javascript)**

## Install

```bash
npm install plotweaver
```

Node 18 or newer. Also runs in Bun, Deno and edge runtimes. Fully typed.

## Get an API key

Create a key in the [PlotWeaver app](https://app.plotweaver.app) under **API Keys**, then set it in your environment:

```bash
export PLOTWEAVER_API_KEY="pw_prod_..."
```

Keep the key on your server. Never ship it in a mobile app or a browser bundle: call PlotWeaver from your backend instead. The client refuses to start in a browser unless you pass `dangerouslyAllowBrowser: true` behind your own proxy.

## Models

You rarely need to choose a model: send a language and, if you like, a voice, and the API picks the right one. Pin one with `model` when you need to.

| Model | ID | Best for |
|---|---|---|
| STORM v1.5 | `storm-v1` | Built-in voices for Yorùbá, Hausa, Igbo, Nigerian Pidgin and Nigerian English |
| STORM Gust 1.0 | `storm-gust` | Voice cloning and the fastest streaming in the five Nigerian languages, for voice agents and calls |
| STORM Ensemble 3.0 | `storm-ensemble` | Built-in voices for 57 African languages outside Nigeria |
| STORM v3 | `storm-v3` | 70 African languages, with a preset or cloned voice |
| STORM ASR 2.0 | | Speech to text for the five Nigerian languages and speech that mixes them |
| STORM ASR 3.0 (beta) | | Speech to text for 20 more African languages, such as Swahili, Zulu and Amharic |
| STORM MT 2.0 | | Translation in all 20 directions between `en`, `yo`, `ha`, `ig` and `pcm` |

## Text to speech

```ts
import { PlotWeaver } from "plotweaver";

const client = new PlotWeaver(); // reads PLOTWEAVER_API_KEY

const speech = await client.speech.create({
  text: "Ẹ kú àárọ̀, ẹ káàbọ̀ sí PlotWeaver.",
  language: "yo",
  voice_id: "aderonke",
});
await speech.save("welcome.wav");
console.log(speech.model, speech.voice, speech.duration);
```

`language` is a code (`yo`, `ha`, `ig`, `pcm`, `en`, `sw`, ...) or a name. Leave out `voice_id` for the language's default voice. Numbers, money and dates are written out as words for you (`₦5,000` is read "five thousand naira").

`speech.data` holds the WAV bytes and `speech.blob()` gives a Blob, for an HTTP response or an upload.

### Streaming

For voice agents and live calls, stream audio as it is generated. The first audio arrives in about 0.1 seconds.

```ts
const stream = await client.speech.stream({ text: "How far, wetin you wan order today?", language: "pcm" });
for await (const chunk of stream) {
  player.write(chunk); // 24 kHz, 16-bit, mono PCM
}
```

`await stream.toWav()` returns the whole stream as a playable WAV file, and `stream.cancel()` stops it when the caller interrupts. For live calls, send one sentence per request, so an interruption costs only that sentence.

## Voices

```ts
const voices = await client.voices.list({ language: "ha" });
for (const v of voices) console.log(v.voice_id, v.name, v.gender, v.sample_url);
```

Every built-in voice speaks all five Nigerian languages, and native speakers of the language you ask for come first.

### Clone a voice

Only clone a voice with the speaker's permission.

```ts
const voice = await client.voices.clone({
  name: "Narrator",
  language: "yo",
  file: "my_voice.wav", // 5 to 10 seconds of one person, clear, in a quiet room
  rights_confirmed: true,
});
const me = await client.speech.create({ text: "Mo ti dé.", language: "yo", voice_id: voice.id });
```

Files can be a path (Node), a `Blob` or `File`, a `Uint8Array`, an `ArrayBuffer` or `{ name, data }`.

## Speech to text

```ts
const result = await client.transcriptions.create({ file: "call.wav" });
console.log(result.text);
console.log(result.detected_language, result.languages_detected); // "yo", ["yo", "en"]
```

You don't need to say the language: STORM ASR hears Yorùbá, Hausa, Igbo, Pidgin, Nigerian English and code-mixed speech. Numbers, amounts and dates come back as digits (`₦20,000`, `250 mg`); pass `format: "verbatim"` for every word as said.

Timed pieces and subtitles:

```ts
const timed = await client.transcriptions.create({ file: "interview.mp4", timestamps: true });
for (const seg of timed.segments ?? []) console.log(seg.start, seg.text, seg.language);

const srt = await client.transcriptions.subtitles({ file: "interview.mp4", format: "srt" });
```

Names, brands and specialist words:

```ts
const rx = await client.transcriptions.create({
  file: "prescription.wav",
  keyterms: ["Coartem", "Lonart|lo nat", "Emzor paracetamol"],
  domain: "medical",
});
console.log(rx.text); // "Tab Coartem 4 tablets BD for 3 days."
console.log(rx.changes); // every word that was changed, and why
```

### Real time

Stream a caller's audio as they speak. You get `partial` text about every 0.4 seconds and a `final` sentence when they pause.

```ts
import { RealtimeError } from "plotweaver";

const conn = await client.transcriptions.realtime({ sampleRate: 16000 });
mic.on("data", (frame) => conn.sendAudio(frame)); // 20 to 100 ms of 16-bit PCM each

try {
  for await (const event of conn) {
    if (event.event === "speech_started") agent.stopSpeaking();
    if (event.event === "final") console.log(event.text, event.languages);
  }
} catch (err) {
  if (err instanceof RealtimeError && err.reconnectable) {
    // open a new stream and resend the audio after the last final
  }
  throw err;
}
```

For phone audio from a telephony provider, use `{ sampleRate: 8000, encoding: "mulaw" }`.

## Translation

```ts
const t = await client.translations.create({
  text: "How are you doing today?",
  source_language: "en",
  target_language: "ha",
});
console.log(t.translated_text); // "Yaya kake yau?"
```

Any pair of `en`, `yo`, `ha`, `ig` and `pcm`, up to 2,000 characters. Send whole sentences, and have a fluent speaker check important text.

## Dubbing

```ts
let job = await client.dubbing.create({
  file: "sermon.mp4",
  target_language: "en",
  voice: "clone", // the speaker's own voice
  rights_confirmed: true, // you have the right to use the speaker's voice
});
job = await client.dubbing.wait(job); // a 10 minute video takes a few minutes
const video = await client.dubbing.download(job, "video.mp4");
```

Fix a line afterwards with `client.dubbing.correctLine(job.id, 3, { text: "..." })`.

## Tokens for mobile and web apps

Your API key stays on your server. When an app or web page needs to call PlotWeaver directly, mint a short-lived token on your server:

```ts
// on your server
const { token } = await client.tokens.create({ scopes: ["speech", "transcription"], ttl_seconds: 600 });
```

and use it in the app or browser. Pass a function and the library fetches a new token from your backend shortly before the old one expires:

```ts
// in the browser or app
const client = new PlotWeaver({
  token: async () => (await fetch("/api/plotweaver-token")).json().then((r) => r.token),
});
const speech = await client.speech.create({ text: "Ẹ kú àárọ̀", language: "yo" });
```

A token works only for its scopes (`speech`, `transcription`, `translation`, `documents`, `voice_cloning`), for up to an hour, and is billed to the key that minted it. Revoking the key stops all of its tokens.

## More

| | |
|---|---|
| `client.voiceIsolation` | Keep only the voice in a recording or video |
| `client.documents.text({ url })` | Get the readable text of a web page, PDF or Word file, ready to speak |
| `client.languages.list({ service: "asr" })` | The languages each service supports |
| `client.usage.summary()` | Your usage and cost for a date range |

## Errors

Every API error is a subclass of `APIError`, with `status`, `code`, `requestId` and `retryAfter`:

```ts
import { APIError, PaymentRequiredError, RateLimitError } from "plotweaver";

try {
  await client.speech.create({ text: "...", language: "yo" });
} catch (err) {
  if (err instanceof RateLimitError) console.log("Wait", err.retryAfter, "seconds");
  else if (err instanceof PaymentRequiredError) console.log("Choose a plan or top up under Billing");
  else if (err instanceof APIError) console.log(err.status, err.code, err.message, err.requestId);
  else throw err;
}
```

| Error | Status |
|---|---|
| `BadRequestError` | 400 |
| `AuthenticationError` | 401 |
| `PaymentRequiredError` | 402 |
| `PermissionDeniedError` | 403 |
| `NotFoundError` | 404 |
| `RequestTooLargeError` | 413 |
| `UnprocessableEntityError` | 422 |
| `RateLimitError` | 429 |
| `InternalServerError` | 5xx |
| `APIConnectionError`, `APITimeoutError` | no answer |

Busy engines (429, 502, 503, 504) and network errors are retried twice with backoff, honouring `Retry-After`. A 429 because the month's minutes are used up is not retried. Set `maxRetries` and `timeout` (default 120 000 ms) on the client, and pass `{ signal }` to cancel any call:

```ts
const client = new PlotWeaver({ maxRetries: 4, timeout: 60_000 });
await client.speech.create({ text: "Sannu", language: "ha" }, { signal: AbortSignal.timeout(10_000) });
```

## Links

- [Reference](https://github.com/PlotweaverAI/plotweaver-js/blob/main/reference.md): every method and parameter
- [API documentation](https://github.com/PlotweaverAI/Plotweaver-api-docs)
- [Interactive API reference](https://api.plotweaver.app/docs)
- [Pricing](https://www.plotweaver.app/pricing)
- [PlotWeaver app](https://app.plotweaver.app)

## Contributing

Issues and pull requests are welcome. For anything larger than a small fix, open an issue first so we can agree on the approach. Run the tests before you send a change:

```bash
npm install && npm test
```

## Support

Write to [info@plotweaver.app](mailto:info@plotweaver.app) and include the request id from the error or response you are asking about. Report security issues to the same address.

## License

Apache 2.0
