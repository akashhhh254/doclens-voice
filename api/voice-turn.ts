import { GoogleGenAI, Type } from "@google/genai";
import type { IncomingMessage, ServerResponse } from "http";

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      "User-Agent": "aistudio-build",
    },
  },
});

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

    // 1. Transcribe spoken English/Hindi question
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

    // 2. Grounded answer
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

    // 3. Spoken WAV audio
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
    const raw = err instanceof Error ? err.message : String(err);
    sendJson(res, 500, { error: raw || "Voice turn failed." });
  }
}
