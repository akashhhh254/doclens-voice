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
    const raw = err instanceof Error ? err.message : String(err);
    sendJson(res, 500, { error: raw || "Failed to synthesize document." });
  }
}
