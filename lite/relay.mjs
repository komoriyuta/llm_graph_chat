import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

// Never accept arbitrary destinations, browser cookies or forwarded headers.
const inference =
  /^\/inference\/(?:go\/)?(?:openai\/v1\/(?:chat\/completions|responses)|anthropic\/v1\/messages|google\/v1beta\/models\/[a-zA-Z0-9._-]+:streamGenerateContent\?alt=sse)$/;
export async function relay(req, res, origin, request = fetch) {
  const reject = (code) => {
    res.writeHead(code, { "Cache-Control": "no-store" });
    res.end();
  };
  const path = req.url.slice("/opencode".length);
  const session = req.headers["x-opencode-session"];
  const authorization = req.headers.authorization;
  if (
    req.method !== "POST" ||
    req.headers.origin !== origin ||
    req.headers.host !== new URL(origin).host
  )
    return reject(403);
  if (!inference.test(path)) return reject(404);
  if (
    !/^Bearer \S+$/.test(authorization || "") ||
    !session ||
    !/^[a-zA-Z0-9_-]{1,128}$/.test(session)
  )
    return reject(400);
  const abort = new AbortController();
  res.on("close", () => abort.abort());
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      if ((size += chunk.length) > 4194304) return reject(413);
      chunks.push(chunk);
    }
    const upstream = await request("https://opencode.ai" + path, {
      method: "POST",
      redirect: "error",
      headers: {
        authorization,
        "Content-Type": "application/json",
        "User-Agent": "GraphChat/1.0",
        "x-opencode-session": session,
        ...(path.endsWith("/messages")
          ? { "anthropic-version": "2023-06-01" }
          : {}),
      },
      body: Buffer.concat(chunks),
      signal: AbortSignal.any([abort.signal, AbortSignal.timeout(180000)]),
    });
    if (!upstream.ok) return reject(upstream.status);
    res.writeHead(200, {
      "Cache-Control": "no-store",
      "Content-Type": upstream.headers
        .get("content-type")
        ?.includes("application/json")
        ? "application/json"
        : "text/event-stream",
      "X-Content-Type-Options": "nosniff",
    });
    await pipeline(Readable.fromWeb(upstream.body), res);
  } catch {
    if (!res.headersSent) reject(502);
    else res.destroy();
  }
}
