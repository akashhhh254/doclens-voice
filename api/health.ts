import type { IncomingMessage, ServerResponse } from "http";

export default function handler(
  _req: IncomingMessage,
  res: ServerResponse & { status: (code: number) => any; json: (body: any) => void }
) {
  res.statusCode = 200;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.end(
    JSON.stringify({
      ok: true,
      hasApiKey: Boolean(process.env.GEMINI_API_KEY),
    })
  );
}
