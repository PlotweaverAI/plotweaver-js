import { type ClientOptions, Transport } from "./core.js";
import {
  DocumentsResource,
  DubbingResource,
  LanguagesResource,
  TokensResource,
  TranscriptionsResource,
  TranslationsResource,
  UsageResource,
  VoiceIsolationResource,
  VoicesResource,
} from "./resources.js";
import { SpeechResource } from "./speech.js";

/**
 * The PlotWeaver API client.
 *
 * ```ts
 * import { PlotWeaver } from "plotweaver";
 *
 * const client = new PlotWeaver(); // reads PLOTWEAVER_API_KEY
 * const speech = await client.speech.create({ text: "Ẹ kú àárọ̀", language: "yo" });
 * await speech.save("hello.wav");
 * ```
 *
 * Keep your API key on your server: never ship it in a mobile app or a browser bundle. In an app,
 * use a short-lived token from your server: `new PlotWeaver({ token: () => fetchTokenFromMyServer() })`.
 */
export class PlotWeaver {
  /** Text to speech: whole files, streaming and one-off cloning. */
  readonly speech: SpeechResource;
  /** Speech to text: files, subtitles and real time. */
  readonly transcriptions: TranscriptionsResource;
  /** Translation between English, Yoruba, Hausa, Igbo and Nigerian Pidgin. */
  readonly translations: TranslationsResource;
  /** Built-in and cloned voices. */
  readonly voices: VoicesResource;
  readonly languages: LanguagesResource;
  /** The readable text of web pages and documents. */
  readonly documents: DocumentsResource;
  /** Dub a video or recording into another language. */
  readonly dubbing: DubbingResource;
  /** Keep only the voice in a recording or video. */
  readonly voiceIsolation: VoiceIsolationResource;
  readonly usage: UsageResource;
  /** Short-lived tokens for mobile and web apps (call on your server). */
  readonly tokens: TokensResource;

  private readonly transport: Transport;

  constructor(options: ClientOptions = {}) {
    this.transport = new Transport(options);
    this.speech = new SpeechResource(this.transport);
    this.transcriptions = new TranscriptionsResource(this.transport);
    this.translations = new TranslationsResource(this.transport);
    this.voices = new VoicesResource(this.transport);
    this.languages = new LanguagesResource(this.transport);
    this.documents = new DocumentsResource(this.transport);
    this.dubbing = new DubbingResource(this.transport);
    this.voiceIsolation = new VoiceIsolationResource(this.transport);
    this.usage = new UsageResource(this.transport);
    this.tokens = new TokensResource(this.transport);
  }

  get baseURL(): string {
    return this.transport.baseURL;
  }
}
