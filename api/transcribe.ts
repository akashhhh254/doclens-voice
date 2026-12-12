import { GoogleGenAI } from "@google/genai";
import type { IncomingMessage, ServerResponse } from "http";

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      "User-Agent": "aistudio-build",
    },
  },
});

function sendJson(res: ServerResponse, status: number, payload: unknown) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify(payload));
}

async function readBody(req: IncomingMessage & { body?: unknown }): Promise<any> {
  if (req.body !== undefined) {
    return typeof req.body === "string" ? JSON.parse(req.body) : req.body;
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  return raw ? JSON.parse(raw) : {};
}

export default async function handler(
  req: IncomingMessage & { body?: unknown; method?: string },
  res: ServerResponse
) {
  if (req.method !== "POST") {
    sendJson(res, 405, { error: "Method not allowed" });
    return;
  }

  try {
    if (!process.env.GEMINI_API_KEY) {
      sendJson(res, 500, {
        error: "GEMINI_API_KEY is missing. Configure it in Settings > Secrets or environment variables.",
      });
      return;
    }

    const body = await readBody(req);
    const { audioBase64, mimeType } = body as {
      audioBase64: string;
      mimeType?: string;
    };

    if (!audioBase64) {
      sendJson(res, 400, { error: "No audio provided." });
      return;
    }

    const response = await ai.models.generateContent({
      model: "gemini-3.5-transcribe",
      contents: {
        parts: [
          { inlineData: { mimeType: mimeType || "audio/webm", data: audioBase64 } },
          {
            text: "Transcribe this speech accurately in the spoken language (English or Hindi).",
          },
        ],
      },
    });

    sendJson(res, 200, { text: (response.text ?? "").trim() });
  } catch (err: unknown) {
    const raw = err instanceof Error ? err.message : String(err);
    sendJson(res, 500, { error: raw || "Transcription failed." });
  }
}
