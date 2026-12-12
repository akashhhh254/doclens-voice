import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";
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
  return { status: 500, message: raw || "Failed to synthesize document." };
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

function extractAndParseJson<T>(rawText: string, expected: "array" | "object"): T {
  const cleaned = rawText
    .trim()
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
      return JSON.parse(cleaned.slice(firstIdx, lastIdx + 1)) as T;
    }
    throw new SyntaxError(`Model returned non-JSON output: ${cleaned.slice(0, 120)}`);
  }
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
    const { docName, totalPages, pages } = body as {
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
      sendJson(res, 400, { error: "No analyzed pages to synthesize." });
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

    const synthesis = extractAndParseJson<Record<string, unknown>>(
      response.text ?? "{}",
      "object"
    );
    sendJson(res, 200, { synthesis });
  } catch (err: unknown) {
    const { status, message } = formatApiError(err);
    sendJson(res, status, { error: message });
  }
}
