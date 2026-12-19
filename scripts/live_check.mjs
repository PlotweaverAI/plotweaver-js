// Smoke test against the live API. Run after `npm run build`: PLOTWEAVER_API_KEY=... node scripts/live_check.mjs
import { PlotWeaver, AuthenticationError } from "../dist/index.js";

const c = new PlotWeaver();
let ok = 0, bad = 0;
const sp = {};
async function check(name, fn) {
  const t = Date.now();
  try { const r = await fn(); ok++; console.log(`PASS ${name} (${((Date.now() - t) / 1000).toFixed(1)}s)`, r); }
  catch (e) { bad++; console.log(`FAIL ${name}: ${e?.name}: ${e?.message}`); }
}
await check("languages", async () => `${(await c.languages.list()).length} languages`);
await check("voices", async () => (await c.voices.list({ language: "ha" })).slice(0, 4).map((v) => v.voice_id));
await check("speech.create", async () => { const s = await c.speech.create({ text: "Sannu, yaya kake?", language: "ha" }); sp.wav = s.data; return `${s.duration?.toFixed(1)}s voice=${s.voice} model=${s.model}`; });
await check("speech.stream", async () => { const st = await c.speech.stream({ text: "Nnọọ, kedụ?", language: "ig" }); sp.pcm = await st.readAll(); return `${(sp.pcm.length / 48000).toFixed(1)}s model=${st.model}`; });
await check("transcriptions.create", async () => { const r = await c.transcriptions.create({ file: { name: "a.wav", data: sp.wav } }); return `${JSON.stringify(r.text)} ${r.languages_detected}`; });
await check("translations.create", async () => (await c.translations.create({ text: "Good morning, welcome.", source_language: "en", target_language: "ha" })).translated_text);
await check("bad key", async () => { try { await new PlotWeaver({ apiKey: "pw_prod_invalid" }).voices.list(); return "no error?"; } catch (e) { if (e instanceof AuthenticationError) return `AuthenticationError ${e.status}`; throw e; } });
await check("transcriptions.realtime", async () => {
  const conn = await c.transcriptions.realtime({ sampleRate: 24000 });
  const pcm = new Uint8Array(sp.pcm.length + 48000); pcm.set(sp.pcm);
  (async () => { for (let i = 0; i < pcm.length; i += 4800) { conn.sendAudio(pcm.slice(i, i + 4800)); await new Promise((r) => setTimeout(r, 100)); } conn.endUtterance(); })();
  const seen = [];
  for await (const ev of conn) { seen.push(ev.event); if (ev.event === "final") { conn.close(); return `${JSON.stringify(ev.text)} ${ev.languages} events=${seen}`; } }
  return `no final, events=${seen}`;
});
console.log(`\nJS SDK: ${ok} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
