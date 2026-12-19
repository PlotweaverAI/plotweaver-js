# Reference

Every method of the PlotWeaver JavaScript and TypeScript library. All methods return promises.

Every method also takes an optional last argument, `{ signal, timeout }`, to cancel the request or change its timeout (milliseconds).

File arguments (`file`, `reference_audio`) take a path (Node), a `Blob` or `File`, a `Uint8Array`, an `ArrayBuffer`, or `{ name, data }`.

## Client

```ts
import { PlotWeaver } from "plotweaver";

const client = new PlotWeaver({ apiKey, baseURL, timeout, maxRetries, fetch, defaultHeaders });
```

| Option | Default | |
|---|---|---|
| `apiKey` | `PLOTWEAVER_API_KEY` | Your `pw_prod_...` key. Keep it on your server. |
| `baseURL` | `https://api.plotweaver.app/v1` | Or `PLOTWEAVER_BASE_URL`. |
| `timeout` | `120000` | Milliseconds per request. |
| `maxRetries` | `2` | Retries for busy engines (429, 502, 503, 504) and network errors. |
| `fetch` | global `fetch` | Your own fetch (tests, proxies, older runtimes). |
| `defaultHeaders` | | Extra headers on every request. |
| `token` | | A short-lived client token, or a function returning one, for apps and browsers (see Tokens). Used instead of `apiKey`. |
| `dangerouslyAllowBrowser` | `false` | Only behind your own proxy that adds the key on the server. |

## Speech

### `client.speech.create(params) -> Speech`

Generate speech as a WAV file.

| Parameter | Type | |
|---|---|---|
| `text` | `string` | Required. |
| `language` | `string` | Required. A code (`yo`, `ha`, `ig`, `pcm`, `en`, `sw`...) or a name. |
| `voice_id` | `string` | A built-in voice (`aderonke`, `maryam`, `chinwe`...) or one of your cloned voices. Omitted: the language's default voice. |
| `model` | `string` | `storm-v1`, `storm-gust`, `storm-v3` or `storm-ensemble`. Normally the API picks. |
| `mode` | `string` | `quality` or `speed`. |
| `fast` | `boolean` | Skip quality retries for lower latency. |
| `normalize` | `boolean` | Write numbers, money and dates as words first. Default `true`. |

`Speech` has `data` (WAV bytes), `duration`, `model`, `voice`, `language`, `characters`, `crossLingual`, `overflow`, `requestId`, `blob()` and `save(path)` (Node).

### `client.speech.stream(params) -> SpeechStream`

The same parameters as `create`. Streams 24 kHz 16-bit mono PCM as it is generated, for the Nigerian languages. Iterate over it with `for await`, or call `readAll()`, `toWav()` or `cancel()`.

### `client.speech.clone(params) -> Speech`

Speak in a voice cloned from a short clip, for this one request only.

| Parameter | Type | |
|---|---|---|
| `text` | `string` | Required. |
| `language` | `string` | Required. |
| `reference_audio` | file | Required. 4 to 10 seconds of the voice. Only with the speaker's permission. |
| `reference_text` | `string` | Exact transcript of the clip. Required for languages outside Nigeria. |
| `model`, `fast`, `normalize` | | As in `create`. |

## Voices

### `client.voices.list({ language, type }) -> Voice[]`

Voices that can speak `language` (native speakers first), or all. `type` is `builtin` or `cloned`.

### `client.voices.get(voiceId) -> Voice`

### `client.voices.clone(params) -> ClonedVoice`

Create a saved voice from 5 to 10 seconds of one person speaking clearly. Speak with it through `voice_id`.

| Parameter | Type | |
|---|---|---|
| `name` | `string` | Required. |
| `language` | `string` | Required. The language spoken in the clip. |
| `file` | file | Required. |
| `reference_text` | `string` | Exact transcript. Required for languages outside Nigeria. |
| `description` | `string` | |
| `consent_prompt_id` | `string` | From `consentPrompt()`, when the speaker read that sentence as the clip. |
| `rights_confirmed` | `boolean` | You confirm this is your voice or you have the speaker's permission. |

### `client.voices.update(voiceId, { name, description }) -> ClonedVoice`

### `client.voices.delete(voiceId) -> void`

### `client.voices.consentPrompt({ language }) -> ConsentPrompt`

A short consent sentence for the speaker to read as the clip (Nigerian languages).

### `client.voices.referenceAudio(voiceId) -> VoiceAudio`

A signed link, valid for an hour, to the clip a cloned voice was made from.

## Transcriptions

### `client.transcriptions.create(params) -> Transcription`

Transcribe a recording or video.

| Parameter | Type | |
|---|---|---|
| `file` | file | Required. |
| `language` | `string` | Only needed for the beta languages (`sw`, `zu`, `am`...). The Nigerian languages and mixed speech are detected. |
| `timestamps` | `boolean` | Return timed `segments`, cut at pauses. |
| `keyterms` | `Keyterm[]` | Names and specialist words the audio may contain, for example `["Coartem", "Lonart\|lo nat"]`, or `{ term, sounds_like }` objects. |
| `domain` | `string` | `medical` adds a built-in pack of drug names and prescription short forms. |
| `format` | `string` | `smart` (default, numbers as digits) or `verbatim` (every word as said). |

### `client.transcriptions.subtitles({ file, format, language, keyterms, domain }) -> string`

Transcribe and return the text of an `srt` (default) or `vtt` subtitle file.

### `client.transcriptions.realtime(options) -> RealtimeConnection`

A live transcription stream for calls and voice agents.

| Option | Default | |
|---|---|---|
| `sampleRate` | `16000` | 8000 to 48000. |
| `encoding` | `pcm_s16le` | Or `mulaw` for 8-bit phone audio. |
| `endpointMs` | `700` | How long a pause ends a sentence (200 to 5000). |
| `language`, `domain`, `format`, `keyterms` | | As in `create`. |
| `includeHeartbeats` | `false` | Also yield `heartbeat` events. |

The connection has `sendAudio(frame)`, `configure({ keyterms, domain, format })`, `endUtterance()`, `close()` and `audioSeconds`. Iterate over it with `for await` for events: `speech_started`, `partial`, `final`, `configured` and `closed`.

## Translations

### `client.translations.create({ text, source_language, target_language }) -> Translation`

Translate up to 2,000 characters between `en`, `yo`, `ha`, `ig` and `pcm`. Send whole sentences.

## Documents

### `client.documents.text({ file, url }) -> DocumentText`

The readable text of a web page, PDF, Word or text file, ready to speak. Not billed.

## Dubbing

### `client.dubbing.create(params) -> Job`

Start a dub of a video or recording (up to 10 minutes and 500 MB, one main speaker).

| Parameter | Type | |
|---|---|---|
| `file` | file | Required. |
| `target_language` | `string` | Required. `yo`, `ha`, `ig`, `pcm` or `en`. |
| `source_language` | `string` | The language spoken now, or `auto` (default). |
| `voice` | `string` | `clone` (default, the speaker's own voice) or a voice id. |
| `rights_confirmed` | `boolean` | Needed with `clone`: you have the right to use the speaker's voice. |
| `background` | `string` | `auto`, `keep` or `drop`. |
| `notify` | `boolean` | Email the account owner when the dub is ready or fails. |
| `title` | `string` | |

### `client.dubbing.correctLine(jobId, index, { text } | { source_text })`

Change one line: `text` is the new line as it should be spoken, `source_text` is the corrected original, translated again.

### `client.dubbing.regenerateLine(jobId, index)`

Voice a line again.

### `client.dubbing.useTake(jobId, index, version)`

Choose which take of a line the dub uses.

## Voice isolation

### `client.voiceIsolation.create({ file, title, notify }) -> Job`

Keep only the voice in a recording or video: music, traffic and crowds are removed.

## Jobs

`client.dubbing` and `client.voiceIsolation` share these methods.

| Method | |
|---|---|
| `get(jobId) -> Job` | The job's current state. |
| `list() -> Job[]` | Your jobs from the last 24 hours. |
| `delete(jobId) -> void` | |
| `wait(job, { pollInterval, maxWait }) -> Job` | Check until the job is `done` or `failed` (milliseconds; defaults 5000 and one hour). |
| `fileURL(job, name) -> string` | A signed link to one of a finished job's `files`. |
| `download(job, name) -> Uint8Array` | Download one of a finished job's `files` (for example `video.mp4`). |

## Languages

### `client.languages.list({ service }) -> Language[]`

Every language, or those supporting `service`: `tts`, `tts_clone`, `asr` or `translation`.

### `client.languages.get(code) -> Language`

## Usage

### `client.usage.summary({ start, end }) -> UsageSummary`

Usage totals and breakdowns between `start` and `end` (`YYYY-MM-DD`, default the last 30 days).

## Tokens

### `client.tokens.create({ scopes, ttl_seconds }) -> ClientToken`

A short-lived token for a mobile or web app. Call it on your server, with your API key. `scopes` is any of `speech`, `transcription`, `translation`, `documents`, `voice_cloning` (default the first three); `ttl_seconds` is 60 to 3600 (default 900). `ClientToken` has `token`, `expires_at`, `expires_in` and `scopes`.

In the app, create the client with `new PlotWeaver({ token })`: a token string, or a function that returns a fresh token from your backend. A function is called again shortly before each token expires, and once more if a request is refused as expired.

## Errors

See [Errors](README.md#errors) in the README.
