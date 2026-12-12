import { GoogleGenAI } from "@google/genai";
import type { IncomingMessage, ServerResponse } from "http";

const ttsAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: "v1beta",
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

function stripMarkdownForSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!\[.*?\]\(.*?\)/g, "")
    .replace(/\[([^\]]+)\]\([^\)]+\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[*_~>]/g, "")
    .replace(/\|/g, ", ")
    .replace(/\s+/g, " ")
    .trim();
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
    const { text, voiceName = "Kore" } = body as {
      text: string;
      voiceName?: string;
    };

    const cleaned = stripMarkdownForSpeech(text || "").slice(0, 2800);
    if (!cleaned) {
      sendJson(res, 400, { error: "No text provided for speech synthesis." });
      return;
    }

    const response = await ttsAi.models.generateContent({
      model: "gemini-3.8-flash-lite-tts",
      contents: [
        {
          role: "user",
          parts: [
            {
              text: cleaned,
              speechMetadata: {
                style:
                  "Clear, articulate, warm assistant reading document insights naturally in English or Hindi",
              },
            },
          ],
        },
      ],
      config: {
        responseModalities: ["AUDIO"],
        speechConfig: {
          voiceConfig: {
            prebuiltVoiceConfig: { voiceName },
          },
        },
      },
    });

    const audioBase64 =
      response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;

    if (!audioBase64) {
      sendJson(res, 500, { error: "Speech model did not return audio." });
      return;
    }

    sendJson(res, 200, { audioBase64, mimeType: "audio/wav" });
  } catch (err: unknown) {
    const raw = err instanceof Error ? err.message : String(err);
    sendJson(res, 500, { error: raw || "TTS failed." });
  }
}
