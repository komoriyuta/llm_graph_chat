export const localRelay = globalThis.location?.hostname === "127.0.0.1";
export const presets = {
  "Claude (Anthropic)": "https://api.anthropic.com/v1",
  OpenAI: "https://api.openai.com/v1",
  OpenRouter: "https://openrouter.ai/api/v1",
  Gemini: "https://generativelanguage.googleapis.com/v1beta/openai",
  OpenCode: "https://opencode.ai/inference/v1",
  "OpenCode Go": "https://opencode.ai/inference/go/v1",
  "ANTS Platform": "",
  "xAI (Grok)": "https://api.x.ai/v1",
  "Together AI": "https://api.together.ai/v1",
  "Fireworks AI": "https://api.fireworks.ai/inference/v1",
  Groq: "https://api.groq.com/openai/v1",
  DeepSeek: "https://api.deepseek.com/v1",
  Mistral: "https://api.mistral.ai/v1",
  "Hugging Face": "https://router.huggingface.co/v1",
  Ollama: "http://127.0.0.1:11434/v1",
  "LM Studio": "http://127.0.0.1:1234/v1",
  "カスタム（OpenAI互換）": "",
};
export function settings(name, base, key, listing = false) {
  let url;
  try {
    url = new URL(base);
  } catch {
    throw Error("ベースURLを入力してください。");
  }
  const loopback = ["localhost", "127.0.0.1"].includes(url.hostname);
  if (
    (url.protocol !== "https:" && !(loopback && url.protocol === "http:")) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw Error(
      "HTTPSのベースURLを指定してください。HTTPはローカルのみ使えます。",
    );
  if (presets[name] && url.href !== presets[name])
    throw Error("接続先を確認してください。");
  if (
    presets[name] &&
    !loopback &&
    !key &&
    !(listing && (name.startsWith("OpenCode") || name === "OpenRouter"))
  )
    throw Error("APIキーを入力してください。");
  return {
    name,
    claude: name === "Claude (Anthropic)",
    oc: name.startsWith("OpenCode"),
    routes: new Map(),
    efforts: new Map(),
    base: url.href.replace(/\/+$/, ""),
    key,
  };
}
async function call(c, path, signal, body) {
  const headers = {};
  if (c.claude) {
    headers["x-api-key"] = c.key;
    headers["anthropic-version"] = "2023-06-01";
    headers["anthropic-dangerous-direct-browser-access"] = "true";
  } else if (c.key) headers.Authorization = "Bearer " + c.key;
  if (body) headers["Content-Type"] = "application/json";
  let endpoint = c.base + path;
  if (body && c.oc) {
    headers["x-opencode-session"] = c.session;
    if (localRelay)
      endpoint = "/opencode" + endpoint.slice("https://opencode.ai".length);
  }
  let r;
  try {
    r = await fetch(endpoint, {
      method: body ? "POST" : "GET",
      headers,
      signal,
      body: body && JSON.stringify(body),
      credentials: "omit",
      referrerPolicy: "no-referrer",
      redirect: "error",
      cache: "no-store",
    });
  } catch (err) {
    if (signal.aborted) throw Error("接続を中断しました。");
    if (body && c.oc)
      throw Error(
        localRelay
          ? "ローカルサーバーの接続を確認してください。"
          : c.name +
              " はブラウザから直接送信できません。ローカル版でお試しください。",
      );
    throw Error(
      "接続できません。URL、通信環境、接続先のCORS設定を確認してください。",
    );
  }
  if (!r.ok)
    throw Error(
      {
        401: "APIキーを確認してください。",
        403: "アクセス権限がありません。",
        402: "残高を確認してください。",
        429: "利用上限に達しました。",
      }[r.status] ||
        "APIエラー " + r.status + "。URLとモデルの対応状況を確認してください。",
    );
  return r;
}
export async function models(c, signal) {
  const ids = new Set(),
    seen = new Set();
  let path = c.claude ? "/models?limit=100" : "/models";
  while (path) {
    if (seen.has(path)) throw Error("ページの取得に失敗しました。");
    seen.add(path);
    const r = await call(c, path, signal);
    const { data, has_more, last_id } = await r.json();
    if (!Array.isArray(data))
      throw Error("一覧の形式が非対応です。モデルIDを直接入力できます。");
    for (const m of data) {
      if (
        typeof m?.id !== "string" ||
        !m.id.trim() ||
        m.capabilities?.completion_chat === false
      )
        continue;
      const outputs = m.architecture?.output_modalities ?? m.modalities?.output;
      if (Array.isArray(outputs) && !outputs.includes("text")) continue;
      if (c.oc) {
        const protocol = [
          "chat-completions",
          "messages",
          "responses",
          "generate-content",
        ].find((k) => m.api?.[k]);
        if (!protocol) continue;
        c.routes.set(m.id, protocol);
      }
      const info = m.capabilities?.reasoning;
      const levels = info?.effort;
      const flags = m.capabilities?.effort;
      if (info?.supported === false || flags?.supported === false)
        c.efforts.set(m.id, []);
      else if (Array.isArray(levels))
        c.efforts.set(
          m.id,
          levels.filter((x) => known.includes(x)),
        );
      else if (flags?.supported) {
        const choices = known.filter((x) => flags[x]?.supported);
        if (choices.length) c.efforts.set(m.id, choices);
      } else if (
        c.name === "OpenRouter" &&
        Array.isArray(m.supported_parameters)
      ) {
        c.efforts.set(
          m.id,
          m.supported_parameters.includes("reasoning") ? standard : [],
        );
      }
      ids.add(m.id);
    }
    path =
      c.claude && has_more && last_id
        ? "/models?limit=100&after_id=" + encodeURIComponent(last_id)
        : null;
  }
  return [...ids].sort((a, b) => a.localeCompare(b, "en", { numeric: true }));
}
const standard = ["low", "medium", "high"];
const known = ["none", "minimal", ...standard, "xhigh", "max"];
export function effortLevels(c, id) {
  if (!c || !id) return [];
  if (c.efforts.has(id)) return c.efforts.get(id);
  if (c.oc) return [];
  if (c.claude) {
    if (/^claude-(opus-4-[56789]|sonnet-4-6|sonnet-5|opus-5)/.test(id))
      return standard;
    return [];
  }
  if (c.name === "Gemini" && /^gemini-(2\.5|3|4)/.test(id))
    return /^gemini-3-pro/.test(id) ? ["low", "high"] : standard;
  if (/^gpt-5/.test(id) && !/(chat|pro|codex|image|audio)/.test(id))
    return standard;
  if (/^(o[134](-|$)|gpt-oss-|openai\/gpt-oss-)/.test(id)) return standard;
  if (c.name === "カスタム（OpenAI互換）") return standard;
  return [];
}
export async function* generate(
  c,
  model,
  history,
  signal,
  effort = "",
  session = crypto.randomUUID(),
) {
  const messages = history.map((content, i) => ({
    role: i % 2 ? "assistant" : "user",
    content,
  }));
  const protocol = c.claude
    ? "messages"
    : c.oc
      ? c.routes.get(model)
      : "chat-completions";
  if (!protocol) throw Error("OpenCodeの一覧からモデルを選んでください。");
  let path = "/chat/completions",
    body = { model, messages, stream: true };
  if (protocol === "messages") {
    path = "/messages";
    body.max_tokens = 4096;
  } else if (protocol === "responses") {
    path = "/responses";
    body = { model, input: messages, store: false, stream: true };
  } else if (protocol === "generate-content") {
    path =
      "/models/" + encodeURIComponent(model) + ":streamGenerateContent?alt=sse";
    body = {
      contents: history.map((text, i) => ({
        role: i % 2 ? "model" : "user",
        parts: [{ text }],
      })),
    };
  }
  if (effort && effortLevels(c, model).includes(effort)) {
    if (protocol === "messages") body.output_config = { effort };
    else if (protocol === "generate-content")
      body.generationConfig = {
        thinkingConfig: { thinkingLevel: effort.toUpperCase() },
      };
    else if (protocol === "responses" || c.name === "OpenRouter")
      body.reasoning = { effort };
    else body.reasoning_effort = effort;
  }
  if (c.oc) {
    const route =
      protocol === "messages"
        ? "anthropic/v1"
        : protocol === "generate-content"
          ? "google/v1beta"
          : "openai/v1";
    c = { ...c, session, base: c.base.slice(0, -2) + route };
  }
  const r = await call(c, path, signal, body);
  if (r.headers.get("content-type")?.includes("application/json")) {
    const text = (await r.json()).choices?.[0]?.message?.content;
    if (typeof text === "string") yield text;
    return;
  }
  let rest = "";
  const reader = r.body.pipeThrough(new TextDecoderStream()).getReader();
  try {
    while (true) {
      const { value, done } = await reader.read();
      const lines = (rest + (done ? "\n" : value)).split("\n");
      rest = lines.pop();
      for (const line of lines) {
        if (!line.startsWith("data:")) continue;
        const chunk = line.slice(5).trim();
        if (chunk === "[DONE]") return;
        if (!chunk) continue;
        const data = JSON.parse(chunk);
        if (data.error) throw Error("回答の生成中にエラーが発生しました。");
        const text =
          data.type === "content_block_delta"
            ? data.delta?.text
            : data.type === "response.output_text.delta"
              ? data.delta
              : (data.candidates?.[0]?.content?.parts
                  ?.filter((p) => !p.thought)
                  .map((p) => p.text)
                  .join("") ?? data.choices?.[0]?.delta?.content);
        if (typeof text === "string") yield text;
      }
      if (done) return;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}
