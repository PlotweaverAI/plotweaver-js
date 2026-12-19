/** Built-in TTS engines you can pin with `model`. Normally the API picks the right one. */
export type SpeechModel = "storm-v1" | "storm-gust" | "storm-v3" | "storm-ensemble" | (string & {});
/** `quality` (default for whole files) or `speed` (default for streaming: first audio in about 0.1 s). */
export type SpeechMode = "quality" | "speed";
/** A term to listen for: `"Coartem"`, `"Lonart|lo nat"` or `{ term: "Lonart", sounds_like: ["lo nat"] }`. */
export type Keyterm = string | { term: string; sounds_like?: string[] };
/** `smart` (default: numbers, money and dates as digits) or `verbatim` (every word as said). */
export type TranscriptFormat = "smart" | "verbatim";

/** A file to upload: a Blob or File, raw bytes, `{ name, data }`, or (in Node) a path on disk. */
export type FileInput =
  | Blob
  | Uint8Array
  | ArrayBuffer
  | string
  | { name: string; data: Blob | Uint8Array | ArrayBuffer };

export interface Language {
  code: string;
  name: string;
  services: string[];
  tts_models: string[];
  default_tts_model: string | null;
  default_voice_id: string | null;
  [key: string]: unknown;
}

export interface VoiceSample {
  language: string;
  url: string;
  version?: string | null;
}

export interface Voice {
  voice_id: string;
  name: string;
  type: "builtin" | "cloned" | (string & {});
  model: string;
  gender?: string | null;
  native_languages: string[];
  languages: string[];
  is_native?: boolean | null;
  cross_lingual?: boolean | null;
  recommended?: boolean | null;
  sample_url?: string | null;
  samples: VoiceSample[];
  description?: string | null;
  consent_verified?: boolean | null;
  date_created?: string | null;
  [key: string]: unknown;
}

export interface ClonedVoice {
  /** Use as `voice_id` when generating speech. */
  id: string;
  name: string;
  description: string | null;
  language: string;
  model: string;
  reference_text: string | null;
  size_bytes: number;
  consent_verified: boolean;
  rights_confirmed: boolean;
  date_created: string;
  [key: string]: unknown;
}

export interface VoiceAudio {
  url: string;
  expires_in: number;
}

export interface ConsentPrompt {
  prompt_id: string;
  language: string;
  text: string;
  expires_in: number;
}

export interface KeytermFound {
  term: string;
  start_s: number;
  end_s: number;
  confidence: number;
  source: string;
}

export interface TranscriptChange {
  from: string;
  to: string;
  step: "spotter" | "snap" | "format" | (string & {});
  [key: string]: unknown;
}

export interface TranscriptionSegment {
  start: number;
  end: number;
  text: string;
  language: string | null;
  languages: string[];
  raw_text?: string | null;
}

export interface Transcription {
  request_id: string;
  language: string | null;
  /** The main language heard: `yo`, `ha`, `ig`, `pcm` or `en`. */
  detected_language: string | null;
  /** Every language heard, in order. More than one means code-switched speech. */
  languages_detected: string[];
  text: string;
  audio_duration_s: number | null;
  model: string;
  segments?: TranscriptionSegment[] | null;
  raw_text?: string | null;
  keyterms_found?: KeytermFound[] | null;
  changes?: TranscriptChange[] | null;
  [key: string]: unknown;
}

export interface Translation {
  request_id: string;
  source_language: string;
  target_language: string;
  translated_text: string;
  model: string;
  [key: string]: unknown;
}

export interface DocumentText {
  title: string | null;
  text: string;
  characters: number;
  words: number;
  source: "url" | "pdf" | "docx" | "text";
  pages: number | null;
  truncated: boolean;
  warning: string | null;
}

export interface JobFile {
  url: string;
  download_url?: string;
}

/** A background job: a dub or a voice isolation. Poll until `status` is `done` or `failed`. */
export interface Job {
  id: string;
  status: string;
  error?: string | null;
  files?: Record<string, JobFile> | null;
  lines?: DubLine[] | null;
  [key: string]: unknown;
}

export interface DubLine {
  index: number;
  start: number;
  end: number;
  source_text: string;
  text: string;
  status: string;
  version: number;
  versions: number;
  fit?: string;
  [key: string]: unknown;
}

export type UsageSummary = Record<string, unknown>;

/** One message from the real-time stream. */
export type RealtimeEvent =
  | { event: "speech_started"; utterance_id: number; start_s: number }
  | { event: "partial"; text: string; utterance_id: number }
  | {
      event: "final";
      text: string;
      utterance_id: number;
      start_s: number;
      end_s: number;
      language: string | null;
      languages: string[];
      raw_text?: string;
      keyterms_found?: KeytermFound[];
      changes?: TranscriptChange[];
    }
  | { event: "configured"; keyterms: number; domain?: string | null; format?: string | null }
  | { event: "heartbeat" }
  | { event: "closed"; reason: "done" | "error" | (string & {}); audio_seconds: number };
