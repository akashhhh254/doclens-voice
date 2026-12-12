import "dotenv/config";
import express from "express";
import fs from "fs";
import http from "http";
import path from "path";
import { fileURLToPath } from "url";
import {
  GoogleGenAI,
  LiveServerMessage,
  Modality,
  ThinkingLevel,
  Type,
} from "@google/genai";
import { WebSocket, WebSocketServer } from "ws";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === "production";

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

function createGeminiClient(apiKey: string | undefined, apiVersion?: "v1beta") {
  return new GoogleGenAI({
    apiKey,
    ...(apiVersion ? { apiVersion } : {}),
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

let cachedKey: string | undefined = getApiKey();
let ai = createGeminiClient(cachedKey);
let ttsAi = createGeminiClient(cachedKey, "v1beta");
let liveAi = createGeminiClient(cachedKey, "v1beta");

function ensureClients() {
  const key = getApiKey();
  if (key !== cachedKey) {
    cachedKey = key;
    ai = createGeminiClient(key);
    ttsAi = createGeminiClient(key, "v1beta");
    liveAi = createGeminiClient(key, "v1beta");
  }
  return { key, ai, ttsAi, liveAi };
}

async function withRetry<T>(fn: () => Promise<T>, retries = 2): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fn();
    } catch (err: unknown) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : String(err);
      const isTransient =
        err instanceof SyntaxError ||
        msg.includes("not valid JSON") ||
        msg.includes("429") ||
        msg.includes("503") ||
        msg.includes("500") ||
        msg.includes("UNAVAILABLE") ||
        msg.includes("RESOURCE_EXHAUSTED");
      if (!isTransient || attempt === retries) {
        throw err;
      }
      await new Promise((r) => setTimeout(r, 700 * Math.pow(2, attempt)));
    }
  }
  throw lastErr;
}

function extractAndParseJson<T>(rawText: string, expected: "array" | "object"): T {
  let cleaned = rawText.trim();
  // Strip optional markdown code fences
  cleaned = cleaned
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  try {
    return JSON.parse(cleaned) as T;
  } catch {
    const startChar = expected === "array" ? "[" : "{";
    const endChar = expected === "array" ? "]" : "}";
    const firstIdx = cleaned.indexOf(startChar);
    const lastIdx = cleaned.lastIndexOf(endChar);
    if (firstIdx !== -1 && lastIdx > firstIdx) {
      const slice = cleaned.slice(firstIdx, lastIdx + 1);
      return JSON.parse(slice) as T;
    }
    throw new SyntaxError(
      `Model returned non-JSON output: ${cleaned.slice(0, 120)}`
    );
  }
}

function sanitizeErrorMessage(raw: string): string {
  return raw.replace(/AIza[0-9A-Za-z_-]{10,}/g, "[REDACTED_KEY]");
}

function formatApiError(err: unknown): { status: number; message: string } {
  const raw = sanitizeErrorMessage(
    err instanceof Error ? err.message : String(err)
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
        "Gemini API rate limit or quota reached. Please wait a moment and try again, or select a billing-enabled key in Settings > Secrets.",
    };
  }
  return {
    status: 500,
    message: raw || "Unexpected error communicating with Gemini API.",
  };
}

function buildVoiceSystemInstruction(
  documentContext: string,
  languagePreference: "auto" | "en" | "hi" = "auto"
): string {
  const langRule =
    languagePreference === "hi"
      ? "Respond in natural, clear Hindi (Devanagari script for transcripts) unless the user explicitly asks for English."
      : languagePreference === "en"
      ? "Respond in natural, clear English unless the user explicitly speaks or asks in Hindi."
      : "Detect the user's language seamlessly: if they speak in Hindi or Hinglish, respond naturally in Hindi; if they speak in English, respond in English.";

  const clippedContext =
    documentContext.length > 48000
      ? documentContext.slice(0, 48000) + "\n...[additional pages truncated for voice context]"
      : documentContext;

  return `You are DocLens Voice, a precise, helpful document analysis voice assistant.
Rules:
1. Answer questions strictly grounded in the uploaded document content and any page images shown to you.
2. Always cite page numbers naturally in your spoken answer (for example: "On page 3..." or "पेज 3 के अनुसार...").
3. If the answer or detail is NOT present in the uploaded documents, clearly state that it is not found in the document rather than guessing or using outside assumptions.
4. Keep spoken replies concise, well-structured, and easy to listen to, while remaining accurate on numbers, dates, tables, and names.
5. ${langRule}

--- UPLOADED DOCUMENT CONTENT ---
${clippedContext || "No document has been uploaded yet. Let the user know they can upload a PDF or image to begin."}`;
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

async function startServer() {
  const app = express();
  app.use(express.json({ limit: "60mb" }));

  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      hasApiKey: Boolean(getApiKey()),
    });
  });

  // Analyze a batch of rendered page images (1-4 pages per call) using Gemini multimodal vision
  app.post("/api/analyze-batch", async (req, res) => {
    try {
      const { key } = ensureClients();
      if (!key) {
        res.status(503).json({
          error:
            "Gemini API key is missing or empty. Configure GEMINI_API_KEY in Google AI Studio (Settings > Secrets) or your hosting Environment Variables.",
        });
        return;
      }

      const { docName, pages } = req.body as {
        docName?: string;
        pages?: Array<{
          pageNumber: number;
          mimeType: string;
          base64Data: string;
        }>;
      };

      if (!pages || !Array.isArray(pages) || pages.length === 0) {
        res.status(400).json({ error: "No page images provided for analysis." });
        return;
      }

      const parts: Array<
        | { text: string }
        | { inlineData: { mimeType: string; data: string } }
      > = [
        {
          text: `You are analyzing page images from the document "${docName || "Uploaded Document"}".
Inspect each page image visually—read printed text, scanned text, handwritten notes, stamps, signatures, charts, diagrams, and tables carefully.
Return a JSON array with one entry per provided page image, preserving the exact pageNumber provided before each image.
Rules:
- Never fabricate data not visible in the image.
- Preserve numbers, currency, units, dates, and names accurately.
- If a page contains Hindi (Devanagari) or bilingual text, extract and preserve it accurately.
- Extract any tables or structured key-value grids into the "tables" array with headers and rows.`,
        },
      ];

      for (const page of pages) {
        parts.push({ text: `--- Page ${page.pageNumber} ---` });
        parts.push({
          inlineData: {
            mimeType: page.mimeType || "image/jpeg",
            data: page.base64Data,
          },
        });
      }

      const parsed = await withRetry(async () => {
        const response = await ai.models.generateContent({
          model: "gemini-4-hydrogen",
          contents: { parts },
          config: {
            systemInstruction:
              "You are a strict JSON extraction API. Return ONLY valid JSON matching the provided schema. Never output conversational prose or markdown fences.",
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: "application/json",
            responseSchema: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  pageNumber: { type: Type.INTEGER },
                  title: {
                    type: Type.STRING,
                    description: "Short descriptive heading for this page.",
                  },
                  contentType: {
                    type: Type.STRING,
                    description:
                      "Category like Scanned Form, Financial Table, Chart / Diagram, Contract Text, Handwritten Note, or Photo / Image.",
                  },
                  summary: {
                    type: Type.STRING,
                    description:
                      "Clear 2-4 sentence summary of everything visible on this page including visuals and annotations.",
                  },
                  keyPoints: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                    description:
                      "Key extracted facts, numbers, dates, names, clauses, or chart takeaways.",
                  },
                  tables: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        caption: { type: Type.STRING },
                        headers: {
                          type: Type.ARRAY,
                          items: { type: Type.STRING },
                        },
                        rows: {
                          type: Type.ARRAY,
                          items: {
                            type: Type.ARRAY,
                            items: { type: Type.STRING },
                          },
                        },
                      },
                    },
                  },
                  rawExtractedText: {
                    type: Type.STRING,
                    description:
                      "Faithful transcription of readable text, labels, stamps, and handwritten notes on the page.",
                  },
                },
                required: [
                  "pageNumber",
                  "title",
                  "contentType",
                  "summary",
                  "keyPoints",
                  "tables",
                  "rawExtractedText",
                ],
              },
            },
          },
        });

        const raw = response.text ?? "[]";
        return extractAndParseJson<unknown[]>(raw, "array");
      });

      res.json({ pages: parsed });
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // Synthesize executive summary & cross-page key findings for a completed document
  app.post("/api/synthesize-doc", async (req, res) => {
    try {
      const { key } = ensureClients();
      if (!key) {
        res.status(503).json({
          error:
            "Gemini API key is missing or empty. Configure GEMINI_API_KEY in Google AI Studio (Settings > Secrets) or your hosting Environment Variables.",
        });
        return;
      }

      const { docName, totalPages, pages } = req.body as {
        docName: string;
        totalPages: number;
        pages: Array<{
          pageNumber: number;
          title: string;
          contentType: string;
          summary: string;
          keyPoints: string[];
        }>;
      };

      if (!pages || !Array.isArray(pages) || pages.length === 0) {
        res.status(400).json({ error: "No analyzed pages to synthesize." });
        return;
      }

      const digest = pages
        .map(
          (p) =>
            `[Page ${p.pageNumber}] ${p.title} (${p.contentType})\nSummary: ${p.summary}\nKey Points:\n${p.keyPoints
              .map((k) => `- ${k}`)
              .join("\n")}`
        )
        .join("\n\n");

      const synthesis = await withRetry(async () => {
        const response = await ai.models.generateContent({
          model: "gemini-4-hydrogen",
          contents: `Synthesize the following page-by-page analysis of "${docName}" (${totalPages} total pages) into an executive summary and structured findings.
Only include facts explicitly present in the pages below. Include exact page citations like "Page 1" or "Page 3".
For "highlights", pick up to 4 most concrete extracted values (e.g., Total Amount, Effective Date, Document Type, Primary Entity) — if a document has fewer, include only real ones.
For "suggestedQuestions", provide 4 helpful, specific questions a user might ask about this document (in English, and if the document has Hindi content, include Hindi questions too).

${digest}`,
          config: {
            systemInstruction:
              "You are a strict JSON extraction API. Return ONLY valid JSON matching the provided schema. Never output conversational prose or markdown fences.",
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: "application/json",
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                executiveSummary: { type: Type.STRING },
                documentLanguage: { type: Type.STRING },
                highlights: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      label: { type: Type.STRING },
                      value: { type: Type.STRING },
                      pageRef: { type: Type.STRING },
                    },
                    required: ["label", "value", "pageRef"],
                  },
                },
                keyFindings: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      category: { type: Type.STRING },
                      finding: { type: Type.STRING },
                      citations: {
                        type: Type.ARRAY,
                        items: { type: Type.STRING },
                      },
                    },
                    required: ["category", "finding", "citations"],
                  },
                },
                suggestedQuestions: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
              },
              required: [
                "executiveSummary",
                "documentLanguage",
                "highlights",
                "keyFindings",
                "suggestedQuestions",
              ],
            },
          },
        });

        return extractAndParseJson<Record<string, unknown>>(
          response.text ?? "{}",
          "object"
        );
      });

      res.json({ synthesis });
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // Grounded Q&A chat endpoint (SSE streaming) with multimodal page inspection
  app.post("/api/chat", async (req, res) => {
    try {
      const { key } = ensureClients();
      if (!key) {
        res.status(503).json({
          error:
            "Gemini API key is missing or empty. Configure GEMINI_API_KEY in Google AI Studio (Settings > Secrets) or your hosting Environment Variables.",
        });
        return;
      }

      const {
        question,
        languagePreference = "auto",
        history = [],
        documentContext = "",
        visualPages = [],
      } = req.body as {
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
        res.status(400).json({ error: "Question cannot be empty." });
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
        | { text: string }
        | { inlineData: { mimeType: string; data: string } }
      > = [];

      parts.push({
        text: `=== UPLOADED DOCUMENT KNOWLEDGE ===\n${documentContext || "No document context available."}`,
      });

      if (visualPages.length > 0) {
        parts.push({
          text: "=== ATTACHED PAGE IMAGES FOR DIRECT VISUAL INSPECTION ===",
        });
        for (const vp of visualPages.slice(0, 6)) {
          parts.push({
            text: `[${vp.docName} · Page ${vp.pageNumber}]`,
          });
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
        parts.push({
          text: `=== RECENT CONVERSATION ===\n${recentHistory}`,
        });
      }

      parts.push({
        text: `=== CURRENT USER QUESTION ===\n${question}`,
      });

      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache");
      res.setHeader("Connection", "keep-alive");

      const stream = await ai.models.generateContentStream({
        model: "gemini-4-hydrogen",
        contents: { parts },
        config: {
          systemInstruction,
        },
      });

      for await (const chunk of stream) {
        const text = chunk.text;
        if (text) {
          res.write(`data: ${JSON.stringify({ delta: text })}\n\n`);
        }
      }

      res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
      res.end();
    } catch (err) {
      const { status, message } = formatApiError(err);
      if (!res.headersSent) {
        res.status(status).json({ error: message });
      } else {
        res.write(`data: ${JSON.stringify({ error: message })}\n\n`);
        res.end();
      }
    }
  });

  // Text-to-Speech endpoint using gemini-3.8-flash-lite-tts (returns WAV base64)
  app.post("/api/tts", async (req, res) => {
    try {
      const { key } = ensureClients();
      if (!key) {
        res.status(503).json({
          error:
            "Gemini API key is missing or empty. Configure GEMINI_API_KEY in Google AI Studio (Settings > Secrets) or your hosting Environment Variables.",
        });
        return;
      }

      const { text, voiceName = "Kore" } = req.body as {
        text: string;
        voiceName?: string;
      };

      const cleaned = stripMarkdownForSpeech(text || "").slice(0, 2800);
      if (!cleaned) {
        res.status(400).json({ error: "No text provided for speech synthesis." });
        return;
      }

      const response = await withRetry(() =>
        ttsAi.models.generateContent({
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
        })
      );

      const audioBase64 =
        response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;

      if (!audioBase64) {
        res.status(500).json({ error: "Speech model did not return audio." });
        return;
      }

      res.json({ audioBase64, mimeType: "audio/wav" });
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // Optional audio clip transcription fallback using gemini-3.5-transcribe
  app.post("/api/transcribe", async (req, res) => {
    try {
      const { key } = ensureClients();
      if (!key) {
        res.status(503).json({
          error:
            "Gemini API key is missing or empty. Configure GEMINI_API_KEY in Google AI Studio (Settings > Secrets) or your hosting Environment Variables.",
        });
        return;
      }
      const { audioBase64, mimeType } = req.body as {
        audioBase64: string;
        mimeType: string;
      };
      const response = await withRetry(() =>
        ai.models.generateContent({
          model: "gemini-3.5-transcribe",
          contents: {
            parts: [
              { inlineData: { mimeType: mimeType || "audio/webm", data: audioBase64 } },
              {
                text: "Transcribe this speech accurately in the spoken language (English or Hindi).",
              },
            ],
          },
        })
      );
      res.json({ text: (response.text ?? "").trim() });
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // Turn-based voice Q&A endpoint (used automatically if WebSocket /live is unavailable)
  app.post("/api/voice-turn", async (req, res) => {
    try {
      const { key } = ensureClients();
      if (!key) {
        res.status(503).json({
          error:
            "Gemini API key is missing or empty. Configure GEMINI_API_KEY in Google AI Studio (Settings > Secrets) or your hosting Environment Variables.",
        });
        return;
      }

      const {
        audioBase64,
        mimeType = "audio/webm",
        documentContext = "",
        languagePreference = "auto",
        history = [],
        voiceName = "Kore",
      } = req.body as {
        audioBase64: string;
        mimeType?: string;
        documentContext?: string;
        languagePreference?: "auto" | "en" | "hi";
        history?: Array<{ role: "user" | "assistant"; text: string }>;
        voiceName?: string;
      };

      if (!audioBase64) {
        res.status(400).json({ error: "No audio provided." });
        return;
      }

      const transcriptResp = await withRetry(() =>
        ai.models.generateContent({
          model: "gemini-3.5-transcribe",
          contents: {
            parts: [
              { inlineData: { mimeType, data: audioBase64 } },
              {
                text: "Transcribe this speech accurately in the spoken language (English or Hindi).",
              },
            ],
          },
        })
      );

      const userTranscript = (transcriptResp.text ?? "").trim();
      if (!userTranscript) {
        res.json({ userTranscript: "", assistantText: "", audioBase64: null });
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

      const answerResp = await withRetry(() =>
        ai.models.generateContent({
          model: "gemini-4-hydrogen",
          contents: `=== DOCUMENT KNOWLEDGE ===\n${documentContext || "No documents uploaded."}\n\n=== HISTORY ===\n${recentHistory}\n\n=== USER QUESTION ===\n${userTranscript}`,
          config: {
            systemInstruction: `You are DocLens Voice. Answer strictly from the uploaded document content, citing page numbers like [Page 2]. If not present in the document, state that clearly. Keep spoken answers concise and clear. ${langDirective}`,
          },
        })
      );

      const assistantText = (answerResp.text ?? "").trim();
      let outAudioBase64: string | null = null;
      const cleaned = stripMarkdownForSpeech(assistantText).slice(0, 2400);

      if (cleaned) {
        const ttsResp = await withRetry(() =>
          ttsAi.models.generateContent({
            model: "gemini-3.8-flash-lite-tts",
            contents: [
              {
                role: "user",
                parts: [
                  {
                    text: cleaned,
                    speechMetadata: {
                      style:
                        "Clear, warm, natural voice assistant in English or Hindi",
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
          })
        );
        outAudioBase64 =
          ttsResp.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data ?? null;
      }

      res.json({
        userTranscript,
        assistantText,
        audioBase64: outAudioBase64,
      });
    } catch (err) {
      const { status, message } = formatApiError(err);
      res.status(status).json({ error: message });
    }
  });

  // Ensure API errors (including malformed JSON or oversized bodies) always return JSON
  app.use(
    (
      err: unknown,
      req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (req.path.startsWith("/api/")) {
        const msg = err instanceof Error ? err.message : "Request error";
        res.status(400).json({ error: msg });
        return;
      }
      next(err);
    }
  );

  // Serve Vite dev middleware or static dist in production
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, "dist");
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get("*", (_req, res) => {
        res.sendFile(path.join(distPath, "index.html"));
      });
    }
  }

  const server = http.createServer(app);

  // Real-time Gemini Live API WebSocket Bridge on /live
  const wss = new WebSocketServer({ noServer: true });

  server.on("upgrade", (request, socket, head) => {
    const url = new URL(request.url || "/", `http://${request.headers.host}`);
    if (url.pathname === "/live") {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit("connection", ws, request);
      });
    }
    // Let other upgrades (if any) be ignored cleanly
  });

  wss.on("connection", (clientWs: WebSocket) => {
    let liveSession: Awaited<ReturnType<typeof liveAi.live.connect>> | null = null;
    let isClosing = false;

    const safeSend = (payload: Record<string, unknown>) => {
      if (clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify(payload));
      }
    };

    clientWs.on("message", async (rawData) => {
      try {
        const msg = JSON.parse(rawData.toString()) as {
          type: string;
          documentContext?: string;
          languagePreference?: "auto" | "en" | "hi";
          voiceName?: string;
          data?: string;
          mimeType?: string;
          text?: string;
        };

        if (msg.type === "init") {
          const { key } = ensureClients();
          if (!key) {
            safeSend({
              type: "error",
              message:
                "Gemini API key is missing or empty. Configure GEMINI_API_KEY in Google AI Studio (Settings > Secrets) or your hosting Environment Variables.",
            });
            return;
          }

          if (liveSession) {
            try {
              liveSession.close();
            } catch {
              // ignore
            }
          }

          const systemInstruction = buildVoiceSystemInstruction(
            msg.documentContext || "",
            msg.languagePreference || "auto"
          );

          liveSession = await liveAi.live.connect({
            model: "gemini-4-live",
            config: {
              responseModalities: [Modality.AUDIO],
              inputAudioTranscription: {},
              outputAudioTranscription: {},
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: {
                    voiceName: msg.voiceName || "Kore",
                  },
                },
              },
              systemInstruction,
            },
            callbacks: {
              onopen: () => {
                safeSend({ type: "ready" });
              },
              onmessage: (message: LiveServerMessage) => {
                const content = message.serverContent;
                if (content?.inputTranscription?.text) {
                  safeSend({
                    type: "inputTranscript",
                    text: content.inputTranscription.text,
                  });
                }
                if (content?.outputTranscription?.text) {
                  safeSend({
                    type: "outputTranscript",
                    text: content.outputTranscription.text,
                  });
                }
                for (const part of content?.modelTurn?.parts ?? []) {
                  if (part.inlineData?.data) {
                    safeSend({
                      type: "audio",
                      data: part.inlineData.data,
                    });
                  }
                }
                if (content?.turnComplete) {
                  safeSend({ type: "turnComplete" });
                }
                if (content?.interrupted) {
                  safeSend({ type: "interrupted" });
                }
              },
              onerror: (err: unknown) => {
                const errMsg =
                  err instanceof Error ? err.message : "Live voice session error";
                safeSend({ type: "error", message: errMsg });
              },
              onclose: () => {
                if (!isClosing) {
                  safeSend({ type: "closed" });
                }
              },
            },
          });

          // If an active page image was bundled with init, share it immediately
          if (msg.data && liveSession) {
            liveSession.sendRealtimeInput({
              video: {
                data: msg.data,
                mimeType: msg.mimeType || "image/jpeg",
              },
            });
          }
          return;
        }

        if (!liveSession) return;

        if (msg.type === "audio" && msg.data) {
          liveSession.sendRealtimeInput({
            audio: {
              data: msg.data,
              mimeType: "audio/pcm;rate=16000",
            },
          });
        } else if (msg.type === "image" && msg.data) {
          liveSession.sendRealtimeInput({
            video: {
              data: msg.data,
              mimeType: msg.mimeType || "image/jpeg",
            },
          });
        } else if (msg.type === "text" && msg.text) {
          liveSession.sendRealtimeInput({
            text: msg.text,
          });
        } else if (msg.type === "contextUpdate" && msg.documentContext !== undefined) {
          liveSession.sendContextUpdate({
            systemInstruction: buildVoiceSystemInstruction(
              msg.documentContext,
              msg.languagePreference || "auto"
            ),
          });
        }
      } catch (err) {
        const { message } = formatApiError(err);
        safeSend({ type: "error", message });
      }
    });

    clientWs.on("close", () => {
      isClosing = true;
      if (liveSession) {
        try {
          liveSession.close();
        } catch {
          // ignore
        }
        liveSession = null;
      }
    });
  });

  server.listen(PORT, "0.0.0.0", () => {
    console.log(`DocLens Voice server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
