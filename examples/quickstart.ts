// Speak, transcribe and translate in a few lines. Run with PLOTWEAVER_API_KEY set: npx tsx examples/quickstart.ts
import { PlotWeaver } from "plotweaver";

const client = new PlotWeaver();

const speech = await client.speech.create({ text: "Ẹ kú àárọ̀, ẹ káàbọ̀ sí PlotWeaver.", language: "yo" });
await speech.save("welcome.wav");
console.log(`Saved welcome.wav (${speech.duration?.toFixed(1)} s, voice ${speech.voice})`);

const heard = await client.transcriptions.create({ file: "welcome.wav" });
console.log("Heard:", heard.text, heard.languages_detected);

const english = await client.translations.create({ text: heard.text, source_language: "yo", target_language: "en" });
console.log("In English:", english.translated_text);
