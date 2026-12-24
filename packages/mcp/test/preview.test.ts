// The MCP App preview from a host's side: a client that declares the MCP Apps extension sees the preview on
// klein_render_image and klein_apply and can read it; one that does not sees the tools as before. The daemon is a
// fake. e2e/preview.spec.ts runs the page itself in Chrome.
import { PERSONAS, tokens } from "@klein/host";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { createServer, MODES, type Mode } from "../src/server.ts";

const UI = { "io.modelcontextprotocol/ui": { mimeTypes: ["text/html;profile=mcp-app"] } };
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
const call = async (name: string) =>
  name === "klein_apply"
    ? {
        structured: {
          rev: 4,
          applied: true,
          refs: {},
          summary: { created: 1, updated: 0, moved: 0, deleted: 0 },
          changes: [],
          changes_truncated: false,
          issues: [],
        },
        images: [{ data: PNG, mimeType: "image/png" }],
      }
    : { structured: { width: 1, height: 1, rev: 4 }, images: [{ data: PNG, mimeType: "image/png" }] };

async function connect(o: { ui?: boolean; legacy?: boolean; mode?: Mode; persona?: string } = {}) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  serveStdio(() => createServer(call, "0", o.mode, undefined, o.persona ? PERSONAS[o.persona] : undefined), {
    transport: b,
  });
  const client = new Client(
    { name: "host", version: "1" },
    {
      ...(o.legacy ? {} : { versionNegotiation: { mode: { pin: "2026-07-28" } } }),
      ...(o.ui ? { capabilities: { extensions: UI } } : {}),
    },
  );
  await client.connect(a);
  return client;
}
const uri = (t: { _meta?: Record<string, unknown> | undefined }) =>
  (t._meta?.ui as { resourceUri?: string } | undefined)?.resourceUri;

test.each([false, true])(
  "a client that declares MCP Apps sees the preview on two tools (legacy %s)",
  async (legacy) => {
    const host = await connect({ ui: true, legacy });
    const { tools } = await host.listTools();
    expect(tools.filter((t) => t._meta).map((t) => [t.name, uri(t)])).toEqual([
      ["klein_apply", "ui://klein/preview"],
      ["klein_render_image", "ui://klein/preview"],
    ]);
    const read = await host.readResource({ uri: "ui://klein/preview" });
    const page = read.contents[0] as { mimeType: string; text: string };
    expect(page.mimeType).toBe("text/html;profile=mcp-app");
    expect(page.text).toMatch(/^<!doctype html>/i);
    // self-contained: hosts block the network, so nothing may be fetched, and no document data is baked in
    expect(page.text).not.toMatch(/https?:\/\/|\/\/[a-z0-9.-]+\.[a-z]|innerHTML|import\(|fetch\(/i);
    expect(page.text).not.toMatch(/\b(src|href)\s*=\s*["']?(?!data:)[a-z/]/i);
    await host.close();
  },
);

test("a client without the extension sees the tools and the answers exactly as before", async () => {
  const plain = await connect();
  const host = await connect({ ui: true });
  const before = (await plain.listTools()).tools;
  expect(before.some((t) => t._meta)).toBe(false);
  const withUi = (await host.listTools()).tools.map(({ _meta, ...t }) => t);
  expect(withUi).toEqual(before);
  // the text and image fallbacks are the same for both
  for (const name of ["klein_apply", "klein_render_image"]) {
    const args = { doc: "a.klein", target: "p", label: "x", ops: [{ op: "delete", id: "n" }] };
    const a = await plain.callTool({ name, arguments: args });
    const b = await host.callTool({ name, arguments: args });
    expect(b).toEqual(a);
    expect((a.content as { type: string }[]).map((c) => c.type)).toEqual(["image", "text"]);
  }
  await plain.close();
  await host.close();
});

test("tools/list with the preview stays under 5,000 tokens in every mode and persona", async () => {
  const sizes: string[] = [];
  for (const mode of Object.keys(MODES) as Mode[])
    for (const persona of Object.keys(PERSONAS)) {
      const host = await connect({ ui: true, mode, persona });
      const { tools } = await host.listTools();
      sizes.push(`${mode}/${persona} ${tokens(JSON.stringify(tools))}`);
      expect(tokens(JSON.stringify(tools)), `${mode}/${persona}`).toBeLessThan(5000);
      await host.close();
    }
  console.log(`tools/list with the MCP App preview, tokens: ${sizes.join(", ")}`);
});
