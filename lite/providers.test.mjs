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

test("effort is omitted by default and uses each protocol's request field", async (t) => {
  const bodies = [];
  t.mock.method(globalThis, "fetch", async (url, options) => {
    bodies.push(JSON.parse(options.body));
    return new Response("data: [DONE]\n");
  });
  const send = (c, id, level) =>
    Array.fromAsync(generate(c, id, ["質問"], signal, level));
  const openai = connect("OpenAI");
  await send(openai, "gpt-5");
  await send(openai, "gpt-4o", "high");
  await send(openai, "gpt-5", "low");
  await send(connect("Claude (Anthropic)"), "claude-sonnet-4-6", "high");
  const router = connect("OpenRouter");
  router.efforts.set("example", ["medium"]);
  await send(router, "example", "medium");
  const oc = connect("OpenCode");
  oc.routes.set("test", "generate-content");
  oc.efforts.set("test", ["low", "high"]);
  await send(oc, "test", "low");
  await send(oc, "test", "medium");
  oc.routes.set("test", "responses");
  await send(oc, "test", "high");
  assert.equal(bodies[0].reasoning_effort, undefined);
  assert.equal(bodies[1].reasoning_effort, undefined);
  assert.equal(bodies[2].reasoning_effort, "low");
  assert.deepEqual(bodies[3].output_config, { effort: "high" });
  assert.deepEqual(bodies[4].reasoning, { effort: "medium" });
  assert.equal(bodies[5].generationConfig.thinkingConfig.thinkingLevel, "LOW");
  assert.equal(bodies[6].generationConfig, undefined);
  assert.deepEqual(bodies[7].reasoning, { effort: "high" });
});

test("OpenCode relay restricts origin and destination and streams the response", async (t) => {
  const { relay } = await import("./relay.mjs");
  const { createServer } = await import("node:http");
  let calls = 0,
    origin;
  const server = createServer((req, res) =>
    relay(req, res, origin, async (url, opts) => {
      calls++;
      assert.equal(
        url,
        "https://opencode.ai/inference/go/openai/v1/chat/completions",
      );
      assert.equal(opts.headers["x-opencode-session"], "conversation-1");
      assert.equal(opts.headers.authorization, "Bearer fake");
      assert.equal(opts.headers.cookie, undefined);
      assert.equal(opts.redirect, "error");
      return new Response("data: [DONE]\n", {
        headers: { "Content-Type": "text/event-stream" },
      });
    }),
  );
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  origin = "http://127.0.0.1:" + server.address().port;
  const path = "/opencode/inference/go/openai/v1/chat/completions";
  const send = (p, from = origin) =>
    fetch(origin + p, {
      method: "POST",
      headers: {
        origin: from,
        authorization: "Bearer fake",
        "x-opencode-session": "conversation-1",
        cookie: "private=1",
      },
      body: "{}",
    });
  assert.equal((await send(path, "https://example.org")).status, 403);
  assert.equal((await send("/opencode/other")).status, 404);
  assert.equal(await (await send(path)).text(), "data: [DONE]\n");
  assert.equal(calls, 1);
});
