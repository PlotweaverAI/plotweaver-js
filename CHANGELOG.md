# Changelog

## 0.2.0

Client tokens for mobile and web apps: `client.tokens.create()` on your server, and `new PlotWeaver({ token })` in the app or browser, with a token string or a function that fetches fresh tokens (refreshed before expiry and once after a refused request). Tokens are allowed in browsers; API keys still are not.

## 0.1.2

Documentation: README banner. No code changes.

## 0.1.1

Documentation: a models table, a full method reference (reference.md), contributing and support sections, and badges. No code changes.

## 0.1.0

First release: speech (whole file, streaming, one-off cloning), transcription (files, subtitles, real time), translation, voices, languages, documents, dubbing, voice isolation and usage. ESM and CommonJS, fully typed.
