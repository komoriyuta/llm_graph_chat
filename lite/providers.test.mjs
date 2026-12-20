import test from "node:test";
import assert from "node:assert/strict";
import { settings, presets, models, generate } from "./public/providers.js";
const signal = new AbortController().signal;
const connect = (name) => settings(name, presets[name], "fake");
test("refuse unsafe URL and provider substitution", () => {
  for (const url of [
    "http://example.org",
    "https://example.org/?key=secret",
    "https://x:y@example.org",
  ])
    assert.throws(() => settings("custom", url, "fake"));
  assert.throws(() => settings("OpenAI", presets.Gemini, "fake"));
});
test("Claude pagination, auth and streaming", async (t) => {
  const c = connect("Claude (Anthropic)");
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    assert.equal(opts.headers["x-api-key"], "fake");
    if (url.endsWith("/messages"))
      return new Response(
        'data: {"type":"content_block_delta","delta":{"text":"回答"}}\n',
      );
    return Response.json(
      url.includes("after_id=first")
        ? { data: [{ id: "second" }] }
        : { data: [{ id: "first" }], has_more: true, last_id: "first" },
    );
  });
  assert.deepEqual(await models(c, signal), ["first", "second"]);
  assert.deepEqual(
    await Array.fromAsync(generate(c, "first", ["test"], signal)),
    ["回答"],
  );
});
test("OpenCode routes models without trusting arbitrary base URLs", async (t) => {
  const c = connect("OpenCode Go");
  const protocols = [
    "messages",
    "responses",
    "generate-content",
    "chat-completions",
  ];
  const paths = [
    "anthropic/v1/messages",
    "openai/v1/responses",
    "google/v1beta/models/2:streamGenerateContent?alt=sse",
    "openai/v1/chat/completions",
  ];
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    assert.equal(opts.headers.Authorization, "Bearer fake");
    if (url.endsWith("/models"))
      return Response.json({
        data: protocols.map((key, i) => ({
          id: String(i),
          api: { [key]: { base_url: "https://ignored.invalid" } },
        })),
      });
    assert.equal(url, "https://opencode.ai/inference/go/" + paths.shift());
    return new Response("data: [DONE]\n");
  });
  for (const id of await models(c, signal))
    await Array.fromAsync(generate(c, id, ["hi"], signal));
  assert.equal(paths.length, 0);
});
test("OpenAI-compatible messages, streaming and no implicit cookies", async (t) => {
  t.mock.method(globalThis, "fetch", async (url, opts) => {
    assert.equal(opts.credentials, "omit");
    assert.equal(opts.redirect, "error");
    assert.deepEqual(
      JSON.parse(opts.body).messages.map((m) => m.role),
      ["user", "assistant", "user"],
    );
    return new Response(
      'data: {"choices":[{"delta":{"content":"A"}}]}\r\n\r\ndata: [DONE]',
    );
  });
  assert.deepEqual(
    await Array.fromAsync(
      generate(connect("OpenAI"), "model", ["a", "b", "c"], signal),
    ),
    ["A"],
  );
});
