import { GoogleGenAI, Type } from "@google/genai";
import type { IncomingMessage, ServerResponse } from "http";

const PLACEHOLDER_KEYS = new Set([
  "MY_GEMINI_API_KEY",
  "YOUR_GEMINI_API_KEY",
  "YOUR_API_KEY",
  "GEMINI_API_KEY",
  "REPLACE_ME",
]);

function normalizeEnvKey(raw?: string): string | undefined {
  if (!raw) return undefined;
  let cleaned = raw.trim();
  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith("'") && cleaned.endsWith("'"))
  ) {
    cleaned = cleaned.slice(1, -1).trim();
  }
  if (!cleaned || PLACEHOLDER_KEYS.has(cleaned.toUpperCase())) {
    return undefined;
  }
  return cleaned;
}

function getApiKey(): string | undefined {
  return (
    normalizeEnvKey(process.env.GEMINI_API_KEY) ||
    normalizeEnvKey(process.env.GOOGLE_API_KEY) ||
    normalizeEnvKey(process.env.API_KEY) ||
    normalizeEnvKey(process.env.GOOGLE_GENERATIVE_AI_API_KEY) ||
    normalizeEnvKey(process.env.VITE_GEMINI_API_KEY) ||
    normalizeEnvKey(process.env.GEMINI_KEY)
  );
}

function formatApiError(err: unknown): { status: number; message: string } {
  const raw = (err instanceof Error ? err.message : String(err)).replace(
    /AIza[0-9A-Za-z_-]{10,}/g,
    "[REDACTED_KEY]"
  );
  if (!getApiKey()) {
    return {
      status: 503,
      message:
        "Gemini API key is missing or empty. Configure GEMINI_API_KEY in Google AI Studio (Settings > Secrets) or your hosting Environment Variables.",
    };
  }
  if (
    raw.includes("API_KEY_INVALID") ||
    raw.includes("API key not valid") ||
    raw.includes("PERMISSION_DENIED") ||
    raw.includes("403")
  ) {
    return {
      status: 403,
      message:
        "Gemini API key was rejected or lacks permission. Please verify GEMINI_API_KEY in Settings > Secrets or your Environment Variables.",
    };
  }
  if (raw.includes("RESOURCE_EXHAUSTED") || raw.includes("429")) {
    return {
      status: 429,
      message:
        "Gemini API rate limit or quota reached. Please wait a moment and try again, or select a billing-enabled key.",
    };
  }
  return { status: 500, message: raw || "Voice turn failed." };
}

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
    const apiKey = getApiKey();
    if (!apiKey) {
      sendJson(res, 503, {
        error:
          "Gemini API key is missing or empty. Configure GEMINI_API_KEY in Google AI Studio (Settings > Secrets) or your hosting Environment Variables.",
      });
      return;
    }

    const ai = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { "User-Agent": "aistudio-build" } },
    });

    const ttsAi = new GoogleGenAI({
      apiKey,
      apiVersion: "v1beta",
      httpOptions: { headers: { "User-Agent": "aistudio-build" } },
    });

    const body = await readBody(req);
    const {
      audioBase64,
      mimeType = "audio/webm",
      documentContext = "",
      languagePreference = "auto",
      history = [],
      voiceName = "Kore",
    } = body as {
      audioBase64: string;
      mimeType?: string;
      documentContext?: string;
      languagePreference?: "auto" | "en" | "hi";
      history?: Array<{ role: "user" | "assistant"; text: string }>;
      voiceName?: string;
    };

    if (!audioBase64) {
      sendJson(res, 400, { error: "No audio provided." });
      return;
    }

    const transcriptResp = await ai.models.generateContent({
      model: "gemini-3.5-transcribe",
      contents: {
        parts: [
          { inlineData: { mimeType, data: audioBase64 } },
          {
            text: "Transcribe this speech accurately in the spoken language (English or Hindi).",
          },
        ],
      },
    });
    const userTranscript = (transcriptResp.text ?? "").trim();
    if (!userTranscript) {
      sendJson(res, 200, {
        userTranscript: "",
        assistantText: "",
        audioBase64: null,
      });
      return;
    }

    const langDirective =
      languagePreference === "hi"
        ? "Always reply in clear Hindi (Devanagari script)."
        : languagePreference === "en"
        ? "Always reply in clear English."
        : "Reply in the same language as the user's question (English or Hindi).";

    const recentHistory = history
      .slice(-8)
      .map((m) => `${m.role === "user" ? "User" : "Assistant"}: ${m.text}`)
      .join("\n\n");

    const answerResp = await ai.models.generateContent({
      model: "gemini-4-hydrogen",
      contents: `=== DOCUMENT KNOWLEDGE ===\n${documentContext || "No documents uploaded."}\n\n=== HISTORY ===\n${recentHistory}\n\n=== USER QUESTION ===\n${userTranscript}`,
      config: {
        systemInstruction: `You are DocLens Voice. Answer strictly from the uploaded document content, citing page numbers like [Page 2]. If not present in the document, state that clearly. Keep spoken answers concise and clear. ${langDirective}`,
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            answer: { type: Type.STRING },
          },
          required: ["answer"],
        },
      },
    });

    let assistantText = "";
    try {
      const parsed = JSON.parse((answerResp.text ?? "{}").trim()) as {
        answer?: string;
      };
      assistantText = (parsed.answer ?? "").trim();
    } catch {
      assistantText = (answerResp.text ?? "").trim();
    }

    let outAudioBase64: string | null = null;
    const cleaned = stripMarkdownForSpeech(assistantText).slice(0, 2400);
    if (cleaned) {
      const ttsResp = await ttsAi.models.generateContent({
        model: "gemini-3.8-flash-lite-tts",
        contents: [
          {
            role: "user",
            parts: [
              {
                text: cleaned,
                speechMetadata: {
                  style: "Clear, warm, natural voice assistant in English or Hindi",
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
      outAudioBase64 =
        ttsResp.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data ?? null;
    }

    sendJson(res, 200, {
      userTranscript,
      assistantText,
      audioBase64: outAudioBase64,
    });
  } catch (err: unknown) {
    const { status, message } = formatApiError(err);
    sendJson(res, status, { error: message });
  }
}
