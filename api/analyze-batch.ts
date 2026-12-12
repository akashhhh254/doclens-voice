import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";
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
      if (!isTransient || attempt === retries) throw err;
      await new Promise((r) => setTimeout(r, 700 * Math.pow(2, attempt)));
    }
  }
  throw lastErr;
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
    const { docName, pages } = body as {
      docName?: string;
      pages?: Array<{ pageNumber: number; mimeType: string; base64Data: string }>;
    };

    if (!pages || !Array.isArray(pages) || pages.length === 0) {
      sendJson(res, 400, { error: "No page images provided for analysis." });
      return;
    }

    const parts: Array<
      { text: string } | { inlineData: { mimeType: string; data: string } }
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
                title: { type: Type.STRING },
                contentType: { type: Type.STRING },
                summary: { type: Type.STRING },
                keyPoints: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                tables: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      caption: { type: Type.STRING },
                      headers: { type: Type.ARRAY, items: { type: Type.STRING } },
                      rows: {
                        type: Type.ARRAY,
                        items: { type: Type.ARRAY, items: { type: Type.STRING } },
                      },
                    },
                  },
                },
                rawExtractedText: { type: Type.STRING },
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
      return extractAndParseJson<unknown[]>(response.text ?? "[]", "array");
    });

    sendJson(res, 200, { pages: parsed });
  } catch (err: unknown) {
    const raw = err instanceof Error ? err.message : String(err);
    sendJson(res, 500, { error: raw || "Failed to analyze page batch." });
  }
}
