export { PlotWeaver } from "./client.js";
export type { ClientOptions, RequestOptions } from "./core.js";
export {
  APIConnectionError,
  APIError,
  APITimeoutError,
  AuthenticationError,
  BadRequestError,
  InternalServerError,
  NotFoundError,
  PaymentRequiredError,
  PermissionDeniedError,
  PlotWeaverError,
  RateLimitError,
  RealtimeError,
  RequestTooLargeError,
  UnprocessableEntityError,
} from "./errors.js";
export { RealtimeConnection, type RealtimeOptions } from "./realtime.js";
export type {
  ClientToken,
  CloneVoiceParams,
  DubbingParams,
  SubtitleParams,
  TokenParams,
  TokenScope,
  TranscriptionParams,
  TranslationParams,
  WaitOptions,
} from "./resources.js";
export { PCM_SAMPLE_RATE, Speech, SpeechStream, pcmToWav, type CloneSpeechParams, type SpeechParams } from "./speech.js";
export type * from "./types.js";
export { VERSION } from "./version.js";
