import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocketServer, type WebSocket } from "ws";
import { PlotWeaver, RealtimeError, type RealtimeEvent } from "../src/index.js";

let server: WebSocketServer | undefined;

afterEach(() => {
  server?.close();
  server = undefined;
});

function start(onConnect: (ws: WebSocket, url: string, key: string | undefined) => void): Promise<string> {
  return new Promise((resolve) => {
    server = new WebSocketServer({ port: 0 }, () => {
      const { port } = server!.address() as AddressInfo;
      resolve(`http://127.0.0.1:${port}/v1`);
    });
    server.on("connection", (ws, req) => onConnect(ws, req.url ?? "", req.headers["x-api-key"] as string | undefined));
  });
}

describe("realtime", () => {
  it("streams events and collects finals", async () => {
    const seen: unknown[] = [];
    const base = await start((ws, url, key) => {
      seen.push({ url, key });
      ws.send(JSON.stringify({ event: "speech_started", utterance_id: 1, start_s: 0.1 }));
      let bytes = 0;
      ws.on("message", (data, isBinary) => {
        if (isBinary) {
          bytes += (data as Buffer).length;
          return;
        }
        const m = JSON.parse(String(data));
        seen.push(m);
        if (m.event === "configure") ws.send(JSON.stringify({ event: "configured", keyterms: m.keyterms.length }));
        if (m.event === "end") {
          ws.send(JSON.stringify({ event: "heartbeat" }));
          ws.send(JSON.stringify({ event: "partial", text: "Ẹ kú", utterance_id: 1 }));
          ws.send(JSON.stringify({ event: "final", text: "Ẹ kú àárọ̀ everyone", utterance_id: 1, start_s: 0.1, end_s: 1, language: "yo", languages: ["yo", "en"] }));
          ws.send(JSON.stringify({ event: "closed", reason: "done", audio_seconds: bytes / 16000 }));
          ws.close(1000);
        }
      });
    });
    const client = new PlotWeaver({ apiKey: "k1", baseURL: base });
    const conn = await client.transcriptions.realtime({ sampleRate: 8000, encoding: "mulaw", keyterms: ["Coartem"] });
    conn.sendAudio(new Uint8Array(8000));
    conn.endUtterance();
    const events: RealtimeEvent[] = [];
    for await (const e of conn) events.push(e);
    expect(events.map((e) => e.event)).toEqual(["speech_started", "configured", "partial", "final", "closed"]);
    expect(conn.finals[0]!.languages).toEqual(["yo", "en"]);
    expect(conn.audioSeconds).toBe(0.5);
    const first = seen[0] as { url: string; key: string };
    expect(first.key).toBe("k1");
    expect(first.url).toContain("sample_rate=8000");
    expect(first.url).toContain("encoding=mulaw");
    expect(seen).toContainEqual({ event: "configure", keyterms: ["Coartem"] });
  });

  it("throws the stream's error with its status", async () => {
    const base = await start((ws) => {
      ws.send(JSON.stringify({ event: "error", status: 502, detail: "speech to text dropped" }));
      ws.send(JSON.stringify({ event: "closed", reason: "error", audio_seconds: 3 }));
      ws.close(4502);
    });
    const conn = await new PlotWeaver({ apiKey: "k", baseURL: base }).transcriptions.realtime();
    const err = await (async () => {
      for await (const _ of conn) {
        /* drain */
      }
    })().catch((e) => e);
    expect(err).toBeInstanceOf(RealtimeError);
    expect(err.status).toBe(502);
    expect(err.reconnectable).toBe(true);
  });

  it("reports a refusal by close code", async () => {
    const base = await start((ws) => ws.close(4401, "Missing or invalid API key"));
    const client = new PlotWeaver({ apiKey: "bad", baseURL: base });
    const err = await (async () => {
      const conn = await client.transcriptions.realtime();
      for await (const _ of conn) {
        /* drain */
      }
    })().catch((e) => e);
    expect(err).toBeInstanceOf(RealtimeError);
    expect(err.status).toBe(401);
    expect(err.reconnectable).toBe(false);
  });
});
