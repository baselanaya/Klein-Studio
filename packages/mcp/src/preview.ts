// The MCP App preview (the `io.modelcontextprotocol/ui` extension): one static page a host shows beside a
// klein_render_image or klein_apply result. It holds no document data; the host posts the call's arguments and
// result to it, and it calls klein_render_image and klein_revert back through the host (JSON-RPC over
// postMessage). Self-contained, since hosts block the network: inline script and style, images as data: URLs.
// Everything from the result is put in the page as text (textContent), never parsed as HTML.

export const UI_EXTENSION = "io.modelcontextprotocol/ui";
export const PREVIEW_URI = "ui://klein/preview";
export const PREVIEW_MIME = "text/html;profile=mcp-app";
/** The tools whose results the preview shows. */
export const PREVIEWED = new Set(["klein_apply", "klein_render_image"]);

const SCRIPT = String.raw`"use strict";
const app = document.getElementById("app");
const pending = new Map();
let next = 1;
let input = {};
const send = (m) => window.parent.postMessage(Object.assign({ jsonrpc: "2.0" }, m), "*");
const request = (method, params) =>
  new Promise((resolve, reject) => {
    const id = next++;
    pending.set(id, { resolve, reject });
    send({ id, method, params });
  });
const el = (tag, text, cls) => {
  const e = document.createElement(tag);
  if (text !== undefined) e.textContent = text;
  if (cls) e.className = cls;
  return e;
};
const textOf = (r) => ((r && r.content) || []).filter((c) => c.type === "text").map((c) => c.text).join("\n");
const dataOf = (r) => {
  if (r && r.structuredContent) return r.structuredContent;
  try {
    return JSON.parse(textOf(r));
  } catch {
    return {};
  }
};
const problemsOf = (r) => {
  try {
    return JSON.parse(textOf(r)).problems.map((p) => p.message).join("; ");
  } catch {
    return textOf(r);
  }
};
// only a PNG, the one image type the tools return
const imagesOf = (r) => ((r && r.content) || []).filter((c) => c.type === "image" && c.mimeType === "image/png" && typeof c.data === "string");
const imageOf = (r) => imagesOf(r)[0];
const figure = (title, image, note) => {
  const f = el("figure");
  f.append(el("figcaption", title));
  const img = el("img");
  img.alt = title;
  img.src = "data:image/png;base64," + image.data;
  f.append(img);
  if (note) f.append(el("p", note, "note"));
  return f;
};

function show(r) {
  app.replaceChildren();
  if (r.isError) {
    app.append(el("h1", "The call failed"), el("p", problemsOf(r)));
    return;
  }
  const s = dataOf(r);
  const change = typeof s.applied === "boolean";
  app.append(el("h1", change ? String(input.label || "Change") : "Render"));
  const facts = ["revision " + s.rev];
  if (change && s.summary)
    facts.push(s.summary.created + " created, " + s.summary.updated + " updated, " + s.summary.moved + " moved, " + s.summary.deleted + " deleted");
  if (change && !s.applied) facts.push("not applied");
  app.append(el("p", facts.join(" · "), "facts"));
  // a list: the pictures in the order of stills
  if (Array.isArray(s.stills)) {
    const at = typeof s.t === "number" ? " at " + s.t + " s" : "";
    imagesOf(r).forEach((picture, i) => app.append(figure(String((s.stills[i] || {}).target) + at, picture)));
    return;
  }
  const image = imageOf(r);
  let shown;
  if (image && Array.isArray(s.times)) shown = figure("Filmstrip", image, s.times.map((t) => t + " s").join(", "));
  else if (image && Array.isArray(s.changed)) shown = figure("Before, after and what changed", image);
  else if (image) shown = figure(change ? "After" : "Still", image);
  if (shown) app.append(shown);
  if (!change || !s.applied || typeof input.doc !== "string" || !(s.rev > 0)) return;
  // the before beside the after, drawn by the server: the result holds only the after.
  // shortcut: compares with the document as it is now; render at a revision if later changes muddle it
  const target = typeof input.render === "string" ? (input.render.startsWith("$") ? s.refs && s.refs[input.render] : input.render) : undefined;
  if (target)
    request("tools/call", { name: "klein_render_image", arguments: { doc: input.doc, target, compare_to: s.rev - 1 } })
      .then((d) => {
        const both = !d.isError && imageOf(d);
        if (both) shown ? shown.replaceWith(figure("Before, after and what changed", both)) : app.append(figure("Before, after and what changed", both));
      })
      .catch(() => {});
  const status = el("p", "", "status");
  status.setAttribute("role", "status");
  const approve = el("button", "Approve");
  const revert = el("button", "Revert");
  const done = (text) => {
    approve.disabled = revert.disabled = true;
    status.textContent = text;
  };
  approve.onclick = () => done("Approved.");
  // undo this transaction only (steps), never a restore to rev - 1, which would also take everyone's later work;
  // and only while it is still this agent's newest, since steps undoes the newest
  revert.onclick = async () => {
    done("Reverting...");
    try {
      const h = await request("tools/call", { name: "klein_get_history", arguments: { doc: input.doc } });
      if (h.isError) {
        status.textContent = "Not reverted: " + problemsOf(h);
        return;
      }
      const newest = ((dataOf(h).entries || []).find((e) => e.mine) || {}).rev;
      if (newest !== s.rev) {
        status.textContent = "Not reverted: this is no longer this agent's newest change. Undo it from the editor's history.";
        return;
      }
      const d = await request("tools/call", { name: "klein_revert", arguments: { doc: input.doc, steps: 1 } });
      const left = (dataOf(d).skipped || []).length;
      status.textContent = d.isError
        ? "Not reverted: " + problemsOf(d)
        : "Reverted." + (left ? " " + left + " later change(s) by others were left as they are." : "");
    } catch (e) {
      status.textContent = "Not reverted: " + e.message;
    }
  };
  const actions = el("div", undefined, "actions");
  actions.append(approve, revert);
  app.append(actions, status);
}

window.addEventListener("message", (e) => {
  const m = e.data;
  if (e.source !== window.parent || !m || m.jsonrpc !== "2.0") return;
  if (m.method === undefined) {
    const p = pending.get(m.id);
    pending.delete(m.id);
    if (p) m.error ? p.reject(new Error(m.error.message)) : p.resolve(m.result);
  } else if (m.method === "ui/notifications/tool-input") input = (m.params && m.params.arguments) || {};
  else if (m.method === "ui/notifications/tool-result") show(m.params || {});
  else if (m.id !== undefined)
    send(m.method === "ui/resource-teardown" || m.method === "ping" ? { id: m.id, result: {} } : { id: m.id, error: { code: -32601, message: "not handled: " + m.method } });
});
new ResizeObserver(() =>
  send({ method: "ui/notifications/size-changed", params: { width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight } }),
).observe(document.documentElement);
request("ui/initialize", { protocolVersion: "2026-01-26", appInfo: { name: "klein-preview", version: "1" }, appCapabilities: {} })
  .then(() => send({ method: "ui/notifications/initialized", params: {} }))
  .catch(() => {});
`;

export const PREVIEW_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Klein preview</title>
<style>
:root { color-scheme: light dark; font: 14px/1.4 system-ui, sans-serif; }
body { margin: 0; padding: 12px; }
h1 { font-size: 15px; margin: 0 0 4px; overflow-wrap: anywhere; }
.facts, .note, .status { margin: 4px 0; opacity: 0.8; }
figure { margin: 8px 0; }
figcaption { font-weight: 600; margin-bottom: 4px; }
img { display: block; max-width: 100%; height: auto; border: 1px solid color-mix(in srgb, currentColor 20%, transparent); }
.actions { display: flex; gap: 8px; margin-top: 8px; }
button { font: inherit; padding: 4px 12px; }
</style>
</head>
<body>
<main id="app"><p>Waiting for the result.</p></main>
<script>
${SCRIPT}</script>
</body>
</html>
`;
