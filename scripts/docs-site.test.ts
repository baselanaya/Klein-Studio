// The docs site's generator and its link check (scripts/docs-site.ts): the Markdown the docs use, a link check that
// fails on each kind of broken link, and a whole build whose pages list every tool, resource and skill the server
// has, with no broken link.
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TOOLS, TOPICS } from "@klein/host";
import { SKILLS } from "../packages/mcp/src/skills.ts";
import { buildSite, checkLinks, markdown, slug } from "./docs-site.ts";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "klein-site-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

test("Markdown: headings with GitHub's anchors, tables, nested lists, code, links", () => {
  const ids = new Set<string>();
  const html = markdown(
    [
      "## 4.6 File `format`",
      "",
      "| A | B |",
      "|---|--:|",
      "| `x \\| y` | [two](mcp.md#5-tools) |",
      "",
      "- one",
      "  goes on",
      "  - inner",
      "- **two** and *three*",
      "",
      "```json",
      '{"a": "<b>"}',
      "```",
      "",
      "## 4.6 File format",
    ].join("\n"),
    { link: (h) => h.replace(".md", ".html"), ids },
  );
  expect(html).toContain('<h2 id="46-file-format">4.6 File <code>format</code></h2>');
  expect(html).toContain('<h2 id="46-file-format-1">');
  expect(html).toContain('<th style="text-align:right">B</th>');
  expect(html).toContain(
    '<td><code>x | y</code></td><td style="text-align:right"><a href="mcp.html#5-tools">two</a></td>',
  );
  expect(html).toContain(
    "<ul><li>one goes on\n<ul><li>inner</li></ul></li><li><strong>two</strong> and <em>three</em></li></ul>",
  );
  expect(html).toContain(
    '<pre><code class="language-json">{&quot;a&quot;: &quot;&lt;b&gt;&quot;}</code></pre>',
  );
  expect(slug("Klein: MCP server", new Set())).toBe("klein-mcp-server");
});

test("the link check fails on a missing page, a missing anchor, a link out of the site and a malformed URL", () => {
  const page = (body: string) => `<!doctype html><html><body><h2 id="here">Here</h2>${body}</body></html>`;
  mkdirSync(join(dir, "docs"));
  writeFileSync(
    join(dir, "docs/a.html"),
    page('<a href="#here">ok</a><a href="b.html#there">ok</a><a href="https://example.com/x">ok</a>'),
  );
  writeFileSync(
    join(dir, "docs/b.html"),
    page('<p id="there"></p><a href="./">ok, a folder with an index</a>'),
  );
  writeFileSync(join(dir, "docs/index.html"), page(""));
  expect(checkLinks(dir)).toEqual([]);
  writeFileSync(
    join(dir, "docs/c.html"),
    page(
      '<a href="gone.html">1</a><a href="a.html#nowhere">2</a><a href="../../x.html">3</a><a href="https//x">4</a><a href="http:">5</a><img src="pic.png">',
    ),
  );
  expect(checkLinks(dir)).toEqual([
    "docs/c.html: gone.html is not on the site",
    "docs/c.html: a.html#nowhere names no heading there",
    "docs/c.html: ../../x.html leaves the site",
    "docs/c.html: https//x is not on the site",
    "docs/c.html: http: is not a well-formed http, https or mailto URL",
    "docs/c.html: pic.png is not on the site",
  ]);
});

test("the site lists every tool, resource topic and skill of the server, and no link on it is broken", async () => {
  mkdirSync(join(dir, "demo"));
  writeFileSync(join(dir, "demo/index.html"), "<!doctype html><title>demo</title>"); // built by vite, not here
  await buildSite(dir);
  expect(checkLinks(dir)).toEqual([]);
  const read = (f: string) => readFileSync(join(dir, "docs", f), "utf8");
  for (const tool of Object.keys(TOOLS)) expect(read("tools.html")).toContain(`<h2 id="${tool}">`);
  for (const topic of Object.keys(TOPICS)) expect(read("resources.html")).toContain(`klein://docs/${topic}`);
  for (const skill of SKILLS) expect(read("skills.html")).toContain(`<h2 id="${skill}">`);
  expect(read("format.html")).toContain('<h3 id="kind-frame">');
  // project notes stay in the repository
  expect(read("mcp.html")).toContain(
    "https://github.com/baselanaya/Klein-Studio/blob/main/docs/plans/v1-product.md",
  );
});
