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

export default function handler(
  _req: IncomingMessage,
  res: ServerResponse
) {
  const hasApiKey = Boolean(
    normalizeEnvKey(process.env.GEMINI_API_KEY) ||
      normalizeEnvKey(process.env.GOOGLE_API_KEY) ||
      normalizeEnvKey(process.env.API_KEY) ||
      normalizeEnvKey(process.env.GOOGLE_GENERATIVE_AI_API_KEY) ||
      normalizeEnvKey(process.env.VITE_GEMINI_API_KEY) ||
      normalizeEnvKey(process.env.GEMINI_KEY)
  );
  res.statusCode = 200;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(JSON.stringify({ ok: true, hasApiKey }));
}
