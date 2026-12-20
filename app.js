import { presets, settings, models, generate } from "./providers.js";
const $ = (s) => document.querySelector(s);
const status = $("small"),
  input = $("textarea"),
  model = $("#model"),
  feed = $("section");
const id = () => crypto.randomUUID();
const now = () => new Date().toISOString();
const blank = () => ({
  id: id(),
  title: "新しい会話",
  nodes: [],
  createdAt: now(),
  updatedAt: now(),
});
let chat = blank(),
  selected = null,
  busy = null,
  prefix,
  history = [];
function element(tag, text, cls) {
  const el = document.createElement(tag);
  el.textContent = text;
  if (cls) el.className = cls;
  return el;
}
function lock(active) {
  for (const el of document.querySelectorAll(
    "aside button,aside select,article button,#model,textarea",
  ))
    el.disabled = active;
  if (graph)
    for (const g of graph.values()) {
      if (g.card && !g.card.parentNode)
        g.card.querySelector("button").disabled = active;
    }
  $("#connect").disabled = active;
  $("#send").disabled = !model.value;
  $("#send").textContent = active ? "停止" : "送信 ↑";
}
function persist() {
  chat.updatedAt = now();
  history = [
    { id: chat.id, title: chat.title },
    ...history.filter((x) => x.id !== chat.id),
  ];
  localStorage.setItem(prefix + chat.id, JSON.stringify(chat));
  localStorage.setItem(prefix + "index", JSON.stringify(history));
}
const W = 312,
  H = 188;
let scale = 1,
  tx = 0,
  ty = 0,
  world,
  graph,
  drag;
let current, frame, viewWidth, viewHeight;
function createCard(g) {
  const n = g.n;
  const card = (g.card = element("article", ""));
  const title = element("div", n.userInput, "question");
  const answer = element("div", n.llmOutput || "生成中…", "answer");
  const branch = element("button", "＋ ここから分岐");
  branch.disabled = !!busy;
  branch.onclick = () => choose(g, true);
  const actions = element("div", "", "actions");
  actions.append(branch);
  if (n.model) {
    const badge = element(
      "span",
      [n.provider, n.model].filter(Boolean).join(" · "),
    );
    badge.title = badge.textContent;
    actions.append(badge);
  }
  card.append(title, answer, actions);
  card.onpointerdown = (e) => {
    if (e.button !== 0 || e.target.closest("button")) return;
    choose(g);
    if (scale < 0.28) center(g);
    else if (e.target === title) startDrag(e, g);
  };

  card.classList.toggle("current", g === current);
  card.style.transform = "translate(" + g.x + "px," + g.y + "px)";
  return card;
}
function transform() {
  if (!frame) frame = requestAnimationFrame(paint);
}
function paint() {
  frame = 0;
  if (!graph) return;
  const pad = 120;
  const left = (-tx - pad) / scale,
    right = (viewWidth - tx + pad) / scale;
  const top = (-ty - pad) / scale,
    bottom = (viewHeight - ty + pad) / scale;
  const svg = world.firstChild;
  const overview = scale < 0.28;
  world.classList.toggle("overview", overview);
  for (const g of graph.values()) {
    const visible =
      g.x + W >= left && g.x <= right && g.y + H >= top && g.y <= bottom;
    if (visible && !g.card?.parentNode) {
      world.append(g.card || createCard(g));
    } else if (!visible && g.card?.parentNode) {
      g.card.remove();
    }
    if (!g.parent) continue;
    // Include the control points so crossing curves survive offscreen endpoints.
    const visibleEdge =
      g.right >= left && g.left <= right && g.bottom >= top && g.top <= bottom;
    if (visibleEdge && !g.edge.parentNode) svg.append(g.edge);
    else if (!visibleEdge && g.edge.parentNode) g.edge.remove();
  }

  world.style.transform =
    "translate(" + tx + "px," + ty + "px) scale(" + scale + ")";
  const percent = Math.round(scale * 100) + "%";
  if ($("#percent").textContent !== percent)
    $("#percent").textContent = percent;
}
function fit() {
  if (!graph?.size || !feed.clientHeight) return;
  viewWidth = feed.clientWidth;
  viewHeight = feed.clientHeight;
  let left = Infinity,
    top = Infinity,
    right = -Infinity,
    bottom = -Infinity;
  for (const { x, y } of graph.values()) {
    left = Math.min(left, x);
    right = Math.max(right, x + W);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y + H);
  }
  scale = Math.min(
    1,
    (feed.clientWidth - 32) / (right - left),
    Math.max(50, feed.clientHeight - 84) / (bottom - top),
  );
  tx = (feed.clientWidth - (left + right) * scale) / 2;
  ty = (feed.clientHeight - 46 - (top + bottom) * scale) / 2;
  transform();
}
function zoom(f, x = feed.clientWidth / 2, y = feed.clientHeight / 2) {
  const next = Math.min(2, Math.max(Math.min(scale, 0.001), scale * f));
  tx = x + ((tx - x) * next) / scale;
  ty = y + ((ty - y) * next) / scale;
  scale = next;
  transform();
}
function center(g) {
  scale = Math.max(scale, Math.min(1, (feed.clientWidth - 24) / W));
  tx = feed.clientWidth / 2 - (g.x + W / 2) * scale;
  ty = (feed.clientHeight - 46) / 2 - (g.y + H / 2) * scale;
  transform();
}
function arrange() {
  // Allocate a separate column to each leaf, then center parents over their children.
  const order = [...graph.values()].filter((g) => !g.parent);
  for (const g of order) {
    g.y = g.parent ? g.parent.y + 256 : 0;
    order.push(...g.children);
  }
  let col = 0;
  for (const g of order.reverse()) {
    g.x = g.children.length
      ? (g.children[0].x + g.children.at(-1).x) / 2
      : col-- * (W + 44);
  }
}
function draw(g) {
  if (g.card) g.card.style.transform = "translate(" + g.x + "px," + g.y + "px)";
  if (!g.parent) return;
  const x = g.parent.x + W / 2,
    y = g.parent.y + H,
    a = g.x + W / 2,
    b = g.y;
  const bend = Math.max(38, Math.abs(b - y) / 2);
  g.left = Math.min(x, a);
  g.right = Math.max(x, a);
  g.top = Math.min(y, b - bend);
  g.bottom = Math.max(b, y + bend);
  g.edge.setAttribute(
    "d",
    "M" +
      x +
      " " +
      y +
      " C" +
      x +
      " " +
      (y + bend) +
      " " +
      a +
      " " +
      (b - bend) +
      " " +
      a +
      " " +
      b,
  );
}
function saveLayout() {
  for (const g of graph.values()) g.n.position = { dx: g.x, dy: g.y };
  chat.manualLayout = true;
  if (history.some((h) => h.id === chat.id) && !busy) {
    try {
      persist();
    } catch {
      status.textContent = "配置を保存できませんでした";
    }
  }
}
function highlight(node) {
  const next = graph.get(node.id);
  if (current === next) return;
  current?.card?.classList.remove("current");
  current?.row.classList.remove("active");
  for (let g = current; g?.parent; g = g.parent)
    g.edge.classList.remove("route");
  current = next;
  current.card?.classList.add("current");
  current.row.classList.add("active");
  for (let g = current; g?.parent; g = g.parent) g.edge.classList.add("route");
}
function choose(g, focus = false) {
  if (busy) return;
  selected = g.n;
  highlight(selected);
  status.textContent = "分岐元　" + selected.userInput.slice(0, 36);
  if (focus) input.focus();
}
function showGraph(node, branches) {
  feed.classList.add("canvas");
  world = element("div", "", "world");
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  world.append(svg);
  graph = new Map(
    chat.nodes.map((n) => [
      n.id,
      { n, children: [], row: branches.get(n.id).row },
    ]),
  );
  for (const g of graph.values()) {
    const n = g.n;
    g.parent = graph.get(n.parentId);
    if (g.parent) {
      g.parent.children.push(g);
      g.edge = document.createElementNS(svg.namespaceURI, "path");
    }
    g.row.onclick = () => {
      choose(g);
      document.body.classList.remove("toggle");
      center(g);
    };
  }
  feed.append(world);
  arrange();
  for (const g of graph.values()) {
    const p = g.n.position;
    if (
      chat.manualLayout &&
      Number.isFinite(p?.dx) &&
      Number.isFinite(p.dy) &&
      g.n.llmOutput
    ) {
      g.x = p.dx;
      g.y = p.dy;
    }
  }
  for (const g of graph.values()) draw(g);
  if (chat.manualLayout && busy) {
    const g = graph.get(node.id);
    if (g.parent) {
      g.x = g.parent.x;
      g.y = g.parent.y + 256;
    }
    while (
      [...graph.values()].some(
        (t) =>
          t !== g &&
          Math.abs(t.x - g.x) < W + 16 &&
          Math.abs(t.y - g.y) < H + 16,
      )
    )
      g.x += W + 44;
    draw(g);
    saveLayout();
  }
  highlight(node);
  fit();
  if (scale < 0.65 && (busy || graph.size > 6)) center(graph.get(node.id));
}
function startDrag(e, g) {
  drag = { g, x: e.clientX, y: e.clientY, id: e.pointerId };
  feed.setPointerCapture(e.pointerId);
}
feed.onpointerdown = (e) => {
  if (graph && e.button === 0 && !e.target.closest("article")) startDrag(e);
};
feed.onpointermove = (e) => {
  if (!drag || drag.id !== e.pointerId) return;
  const dx = e.clientX - drag.x,
    dy = e.clientY - drag.y;
  drag.x = e.clientX;
  drag.y = e.clientY;
  const g = drag.g;
  if (g) {
    g.x += dx / scale;
    g.y += dy / scale;
    if (!g.pending) {
      g.pending = requestAnimationFrame(() => {
        g.pending = 0;
        draw(g);
        g.children.forEach(draw);
        if (!drag) transform();
      });
    }
  } else {
    tx += dx;
    ty += dy;
    transform();
  }
};
feed.onlostpointercapture = (e) => {
  if (drag?.id !== e.pointerId) return;
  if (drag.g) {
    saveLayout();
    transform();
  }
  drag = null;
};
feed.addEventListener(
  "wheel",
  (e) => {
    if (!graph) return;
    const area = e.target.closest(".answer,.question");
    if (area && area.scrollHeight > area.clientHeight && !e.ctrlKey) return;
    e.preventDefault();
    const r = feed.getBoundingClientRect();
    zoom(Math.exp(-e.deltaY * 0.0018), e.clientX - r.left, e.clientY - r.top);
  },
  { passive: false },
);
$("#plus").onclick = () => zoom(1.2);
$("#minus").onclick = () => zoom(1 / 1.2);
$("#fit").onclick = fit;
$("#layout").onclick = () => {
  arrange();
  for (const g of graph.values()) draw(g);
  chat.manualLayout = false;
  for (const g of graph.values()) g.n.position = { dx: g.x, dy: g.y };
  if (!busy && history.some((h) => h.id === chat.id)) persist();
  fit();
};
new ResizeObserver(() => {
  if (!graph || !feed.clientHeight) return;
  if (viewWidth === feed.clientWidth && viewHeight === feed.clientHeight)
    return;
  if (graph.size <= 6) return fit();
  tx += (feed.clientWidth - viewWidth) / 2;
  ty += (feed.clientHeight - viewHeight) / 2;
  viewWidth = feed.clientWidth;
  viewHeight = feed.clientHeight;
  transform();
}).observe(feed);

function render(node = null) {
  selected = node;
  const list = $("#sessions");
  list.replaceChildren(...history.map((x) => new Option(x.title, x.id)));
  if (!chat.nodes.length) list.add(new Option(chat.title, chat.id));
  if (![...list.options].some((o) => o.value === chat.id))
    list.add(new Option(chat.title, chat.id));
  list.value = chat.id;

  const branches = new Map();
  $("nav").replaceChildren();
  for (const n of chat.nodes) {
    const row = element(
      "button",
      "⑂  " + n.userInput,
      n === node ? "active" : "",
    );
    row.title = n.userInput;

    const children = element("div", "");
    branches.set(n.id, { row, children });
  }
  for (const n of chat.nodes) {
    const { row, children } = branches.get(n.id);
    const parent = branches.get(n.parentId)?.children || $("nav");
    parent.append(row, children);
  }
  feed.replaceChildren();
  graph = null;
  current = null;
  drag = null;
  feed.classList.remove("canvas");
  $("#tools").hidden = !node;
  if (!node)
    feed.append(
      element("h1", "どこから始めますか？"),
      element("p", "回答から別の質問に分岐できます。"),
    );
  if (!node) {
    const demo = element("button", "分岐のサンプルを見る");
    demo.onclick = () => {
      const sample = blank();
      sample.title = "サンプル · 京都の旅";
      const root = id(),
        left = id(),
        right = id();
      sample.rootNodeId = root;
      sample.nodes = [
        [
          root,
          null,
          "京都で半日過ごすなら？",
          "朝の鴨川を歩いてから、出町柳を起点に散策するのがおすすめです。",
          [left, right],
        ],
        [
          left,
          root,
          "静かな場所を歩きたい",
          "下鴨神社の糺の森へ。木陰の参道をゆっくり歩けます。",
          [],
        ],
        [
          right,
          root,
          "雨の日なら？",
          "京阪で七条駅まで移動し、京都国立博物館で展示を楽しむコースはいかがですか。",
          [],
        ],
      ].map(([id, parentId, userInput, llmOutput, childrenIds]) => ({
        id,
        parentId,
        userInput,
        llmOutput,
        childrenIds,
        position: { dx: 0, dy: 0 },
        timestamp: now(),
        isCollapsed: false,
      }));
      openChat(sample);
    };
    feed.append(demo);
  }
  if (node) showGraph(node, branches);
  if (matchMedia("(max-width:720px)").matches)
    document.body.classList.remove("toggle");

  status.textContent = node ? "返信先　" + node.userInput.slice(0, 36) : "";
  if (!model.value && model.selectedOptions[0]?.text === "未接続")
    status.textContent =
      "右上の「API 接続」からプロバイダーとモデルを選んでください。";
  lock(!!busy);
}
function openChat(next) {
  chat = next;
  input.value = "";
  render(chat.nodes.at(-1));
}
$("#menu").onclick = () => document.body.classList.toggle("toggle");
$("#fresh").onclick = () => openChat(blank());
$("#sessions").onchange = (e) =>
  openChat(JSON.parse(localStorage.getItem(prefix + e.target.value)));
$("#save").onclick = () => {
  const a = element("a", "");
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify(chat)], { type: "application/json" }),
  );
  a.download = "graph-chat.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
};
$("#load").onclick = () => $("#file").click();
$("#file").onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  e.target.value = "";
  try {
    if (file.size > 5000000) throw Error();
    const raw = JSON.parse(await file.text());
    const chats = raw.sessions ?? [raw];
    for (const c of chats) {
      if (typeof c.title !== "string" || !Array.isArray(c.nodes)) throw Error();
      const map = new Map(c.nodes.map((n) => [n.id, n]));
      if (map.size !== c.nodes.length) throw Error();
      const seen = new Set();
      for (const n of c.nodes) {
        if (
          !n.id ||
          typeof n.id !== "string" ||
          typeof n.userInput !== "string" ||
          typeof n.llmOutput !== "string"
        )
          throw Error();
        const path = new Set();
        for (let t = n; t && !seen.has(t.id); t = map.get(t.parentId)) {
          if (path.has(t.id) || (t.parentId != null && !map.has(t.parentId)))
            throw Error();
          path.add(t.id);
        }
        path.forEach((k) => seen.add(k));
      }
      chat = { ...blank(), ...c, id: id() };
      persist();
      openChat(chat);
    }
  } catch {
    status.textContent =
      "読み込みに失敗しました。形式と保存容量をご確認ください。";
  }
};
input.onkeydown = (e) => {
  if (
    e.key === "Enter" &&
    (e.ctrlKey || e.metaKey) &&
    !e.isComposing &&
    !busy &&
    model.value
  ) {
    e.preventDefault();
    $("form").requestSubmit();
  }
};
$("form").onsubmit = async (e) => {
  e.preventDefault();
  if (busy) return busy.abort();
  const prompt = input.value.trim();
  if (!prompt || !model.value) return;
  const parent = selected,
    messages = [prompt];
  const map = new Map(chat.nodes.map((n) => [n.id, n]));
  for (let n = parent; n; n = map.get(n.parentId)) {
    if (n.llmOutput.trim()) messages.push(n.llmOutput, n.userInput);
  }
  const n = {
    id: id(),
    parentId: parent?.id ?? null,
    userInput: prompt,
    llmOutput: "",
    childrenIds: [],
    position: { dx: 0, dy: 0 },
    timestamp: now(),
    isCollapsed: false,
    model: model.value,
    provider: connection.name,
  };
  busy = new AbortController();
  chat.nodes.push(n);
  input.value = "";
  render(n);
  const target = graph.get(n.id);
  const output = (target.card || createCard(target)).querySelector(".answer");
  let update;
  function flush() {
    update = 0;
    const follow =
      output.scrollHeight - output.scrollTop - output.clientHeight < 80;
    output.textContent = n.llmOutput;
    if (follow) output.scrollTop = output.scrollHeight;
  }
  status.textContent = "回答を生成中…";
  let error = "";
  try {
    for await (const delta of generate(
      connection,
      n.model,
      messages.reverse(),
      busy.signal,
    )) {
      n.llmOutput += delta;
      if (!update) update = requestAnimationFrame(flush);
    }
    if (!n.llmOutput) throw Error("回答がありません");
  } catch (err) {
    error = busy.signal.aborted ? "生成を停止しました" : err.message;
  }
  if (update) {
    cancelAnimationFrame(update);
    flush();
  }
  busy = null;
  if (n.llmOutput) {
    if (parent) (parent.childrenIds ??= []).push(n.id);
    else {
      chat.title = prompt.slice(0, 32);
      chat.rootNodeId = n.id;
    }
    try {
      persist();
    } catch {
      error = "保存容量が不足しています。JSONを書き出してください。";
    }
    $("#sessions").selectedOptions[0].text = chat.title;
    lock(false);
    status.textContent = "返信先　" + n.userInput.slice(0, 36);
  } else {
    chat.nodes.pop();
    render(parent);
    input.value = prompt;
  }
  if (error) status.textContent = error;
  input.focus();
};
const dialog = $("dialog"),
  provider = $("#provider"),
  base = $("#base"),
  key = $("#key"),
  choice = $("#choice"),
  notice = $("#notice");
const connections = new Map();
let connection, pending, draft;
function clearDraft() {
  pending?.abort();
  pending = null;
  draft = null;
  $("#catalog").replaceChildren();
  choice.value = "";
  notice.textContent = "";
  $("#fetchModels").disabled = false;
}
function catalog(ids) {
  $("#catalog").replaceChildren(...ids.map((x) => new Option(x, x)));
}
function switchProvider() {
  clearDraft();
  const name = provider.value;
  const saved = connections.get(name);
  key.value = "";
  key.placeholder = saved?.key
    ? "設定済み（変更する場合は入力）"
    : "このタブのメモリだけに保持";
  base.readOnly = !!presets[name];
  base.value = saved?.base || presets[name] || "";
  base.placeholder =
    name === "ANTS Platform"
      ? "https://ご自身のゲートウェイ/v1"
      : "https://example.com/v1";
  $("#forget").disabled = !saved;
  if (saved) {
    draft = saved;
    choice.value = saved.model;
    catalog(saved.ids);
  }
  if (name.startsWith("OpenCode") || name === "OpenRouter")
    notice.textContent =
      "公開モデルはキーなしで確認できます。送信にはキーが必要です。";
  if (name === "ANTS Platform")
    notice.textContent =
      "ANTS Platformの管理画面にあるGateway URLを指定してください。";
}
function read(listing = false) {
  if (!provider.value) throw Error("プロバイダーを選択してください。");
  const saved = connections.get(provider.value);
  const existing = saved?.base === base.value ? saved.key : "";
  return settings(
    provider.value,
    base.value,
    key.value.trim() || existing,
    listing,
  );
}
provider.add(new Option("プロバイダーを選択", ""));
for (const name of Object.keys(presets)) provider.add(new Option(name, name));
provider.onchange = switchProvider;
base.oninput = () => {
  key.value = "";
  clearDraft();
};
key.oninput = clearDraft;
$("#connect").onclick = () => {
  provider.value =
    connection?.name || localStorage.getItem(prefix + "provider") || "";
  switchProvider();
  dialog.showModal();
};
$("#close").onclick = () => dialog.close();
dialog.onclose = () => {
  key.value = "";
  clearDraft();
};
$("#fetchModels").onclick = async () => {
  clearDraft();
  const controller = (pending = new AbortController());
  try {
    const c = read(true);
    $("#fetchModels").disabled = true;
    notice.textContent = "モデルを取得中…";
    const ids = await models(
      c,
      AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]),
    );
    if (controller.signal.aborted) return;
    c.ids = ids;
    draft = c;
    catalog(ids);
    const saved =
      connections.get(c.name)?.model ||
      localStorage.getItem(prefix + "model:" + c.name);
    choice.value = ids.includes(saved) ? saved : "";
    notice.textContent =
      ids.length +
      "件を取得しました。対応するチャットモデルを選択してください。";
    choice.focus();
    choice.select();
  } catch (err) {
    if (!controller.signal.aborted) notice.textContent = err.message;
  } finally {
    if (pending === controller) $("#fetchModels").disabled = false;
  }
};
function activate(c) {
  connection = c;
  model.replaceChildren(
    ...(c ? c.ids.map((x) => new Option(x, x)) : [new Option("未接続", "")]),
  );
  if (c) {
    model.value = c.model;
    localStorage.setItem(prefix + "provider", c.name);
    localStorage.setItem(prefix + "model:" + c.name, c.model);
  }
  $("#connect").textContent = c?.name || "API 接続";
  status.textContent = c
    ? c.name + " に選択した枝の会話を送信します。"
    : "右上の「API 接続」から接続してください。";
  lock(false);
}
$("#apply").onclick = () => {
  try {
    const c = draft || read();
    if (!c.key) read();
    const value = choice.value.trim();
    if (!value) throw Error("モデルIDを選択または入力してください。");
    if (c.oc && !c.routes.has(value))
      throw Error("モデル一覧を取得して選択してください。");
    c.model = value;
    c.ids = [...new Set([value, ...(c.ids || [])])];
    connections.set(c.name, c);
    activate(c);
    dialog.close();
  } catch (err) {
    notice.textContent = err.message;
  }
};
model.onchange = () => {
  connection.model = model.value;
  localStorage.setItem(prefix + "model:" + connection.name, model.value);
};
$("#forget").onclick = () => {
  const name = provider.value;
  connections.delete(name);
  localStorage.removeItem(prefix + "model:" + name);
  if (connection?.name === name) {
    activate(null);
    localStorage.removeItem(prefix + "provider");
  }
  switchProvider();
  notice.textContent = "このタブから接続情報を削除しました。";
};
prefix = "graph:local:";
history = JSON.parse(localStorage.getItem(prefix + "index") || "[]");
openChat(
  history.length
    ? JSON.parse(localStorage.getItem(prefix + history[0].id))
    : blank(),
);
activate(null);
