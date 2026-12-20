import { relay } from "./relay.mjs";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
const types = {
  "index.html": "text/html",
  "app.js": "text/javascript",
  "providers.js": "text/javascript",
  "style.css": "text/css",
  "flutter_service_worker.js": "text/javascript",
};
createServer(async (req, res) => {
  const origin = "http://127.0.0.1:" + req.socket.localPort;
  if (req.headers.host !== new URL(origin).host) {
    res.writeHead(403);
    res.end();
    return;
  }
  if (req.url.startsWith("/opencode/")) return relay(req, res, origin);
  const path = new URL(req.url, "http://127.0.0.1").pathname;
  const file = path === "/" ? "index.html" : path.slice(1);
  if (!Object.hasOwn(types, file)) {
    res.writeHead(404);
    res.end();
    return;
  }
  try {
    const bytes = await readFile(new URL("./public/" + file, import.meta.url));
    res.writeHead(200, {
      "Content-Type": types[file] + "; charset=utf-8",
      "Cache-Control": "no-store",
    });
    res.end(bytes);
  } catch {
    res.writeHead(500);
    res.end();
  }
}).listen(Number(process.env.PORT || 8787), "127.0.0.1");
