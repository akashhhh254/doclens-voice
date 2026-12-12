import { GoogleGenAI } from "@google/genai";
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
  return { status: 500, message: raw || "Chat failed." };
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

    const body = await readBody(req);
    const {
      question,
      languagePreference = "auto",
      history = [],
      documentContext = "",
      visualPages = [],
    } = body as {
      question: string;
      languagePreference?: "auto" | "en" | "hi";
      history?: Array<{ role: "user" | "assistant"; text: string }>;
      documentContext?: string;
      visualPages?: Array<{
        docName: string;
        pageNumber: number;
        mimeType: string;
        base64Data: string;
      }>;
    };

    if (!question?.trim()) {
      sendJson(res, 400, { error: "Question cannot be empty." });
      return;
    }

    const langDirective =
      languagePreference === "hi"
        ? "Always reply in clear Hindi (Devanagari script) unless the user explicitly requests English."
        : languagePreference === "en"
        ? "Always reply in clear English unless the user explicitly asks in Hindi."
        : "Reply in the same language as the user's question (English, Hindi in Devanagari, or Hinglish).";

    const systemInstruction = `You are DocLens Voice, an accurate multimodal document Q&A assistant.
Strict Grounding Rules:
1. Answer ONLY from the uploaded document context and attached page images.
2. Always cite exact page numbers (and document name when multiple documents exist), formatted like [Page 2] or [Invoice.pdf · Page 2].
3. If the user asks about something NOT present in the uploaded documents, explicitly and clearly state that the information is not found in the uploaded document(s) (do NOT speculate or bring in unverified external facts).
4. Format tables, bullet lists, and key figures cleanly in Markdown.
5. ${langDirective}`;

    const parts: Array<
      { text: string } | { inlineData: { mimeType: string; data: string } }
    > = [];

    parts.push({
      text: `=== UPLOADED DOCUMENT KNOWLEDGE ===\n${documentContext || "No document context available."}`,
    });

    if (visualPages.length > 0) {
      parts.push({
        text: "=== ATTACHED PAGE IMAGES FOR DIRECT VISUAL INSPECTION ===",
      });
      for (const vp of visualPages.slice(0, 6)) {
        parts.push({ text: `[${vp.docName} · Page ${vp.pageNumber}]` });
        parts.push({
          inlineData: {
            mimeType: vp.mimeType || "image/jpeg",
            data: vp.base64Data,
          },
        });
      }
    }

    if (history.length > 0) {
      const recentHistory = history
        .slice(-10)
        .map((m) => `${m.role === "user" ? "User" : "Assistant"}: ${m.text}`)
        .join("\n\n");
      parts.push({ text: `=== RECENT CONVERSATION ===\n${recentHistory}` });
    }

    parts.push({ text: `=== CURRENT USER QUESTION ===\n${question}` });

    res.statusCode = 200;
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache");
    res.setHeader("Connection", "keep-alive");

    const stream = await ai.models.generateContentStream({
      model: "gemini-4-hydrogen",
      contents: { parts },
      config: { systemInstruction },
    });

    for await (const chunk of stream) {
      const text = chunk.text;
      if (text) {
        res.write(`data: ${JSON.stringify({ delta: text })}\n\n`);
      }
    }

    res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
    res.end();
  } catch (err: unknown) {
    const { status, message } = formatApiError(err);
    if (!res.headersSent) {
      sendJson(res, status, { error: message });
    } else {
      res.write(`data: ${JSON.stringify({ error: message })}\n\n`);
      res.end();
    }
  }
}
