// The docs site (`npm run docs:site`): static pages in target/site/docs from the guides in docs/ and from the MCP
// server itself. The tools, resources, prompts and skills are listed by a `klein mcp` server made in this process,
// so the reference cannot drift from what an agent is offered. Then every link on the site is checked: an internal
// link must reach a file there, and its #anchor a heading on that page; an external one must be a well-formed URL
// (no network). Plans, audits and research are project notes: they are not on the site, and a link to one goes to
// the repository on GitHub, as does a link to source code.
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, posix, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import { loadSkills } from "@modelcontextprotocol/server/ext/skills/node";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import pkg from "../packages/mcp/package.json" with { type: "json" };
import { createServer, MODES } from "../packages/mcp/src/server.ts";
import { SKILLS_DIR } from "../packages/mcp/src/skills.ts";

const ROOT = resolve(import.meta.dirname, "..");
const REPO = pkg.homepage.replace(/#.*$/, "");

/** The guides, by their path in the repository, and the page each becomes. */
const GUIDES: [source: string, page: string, title: string, about: string][] = [
  ["README.md", "readme.html", "Overview", "What Klein Studio is, the quick start and the commands"],
  ["docs/mcp.md", "mcp.html", "MCP server", "Transports, every tool with its arguments, safety and personas"],
  [
    "docs/architecture.md",
    "architecture.html",
    "Architecture",
    "The packages, the document model, export, budgets",
  ],
  ["docs/settings.md", "settings.html", "Settings", "The editor's settings file: look, shortcuts, layouts"],
  ["docs/devices.md", "devices.html", "Devices", "Using bought 3D device models in place of Klein's own"],
  [
    "docs/security/README.md",
    "security.html",
    "Security",
    "Every limit an agent, a tab and a network client is held to",
  ],
  [
    "docs/security/script-op.md",
    "script-op.html",
    "The script op",
    "What the sandbox allows and what was tried against it",
  ],
  ["GLOSSARY.md", "glossary.html", "Glossary", "One meaning for each word"],
  ["CHANGELOG.md", "changelog.html", "Release notes", "What changed in each release"],
];
/** The pages made from the server and the schema. */
const REFERENCE: [page: string, title: string, about: string][] = [
  ["format.html", "File format", "The .klein file and every node kind with its properties"],
  ["tools.html", "Tools", "Every MCP tool, its arguments and its answer"],
  ["resources.html", "Resources and prompts", "Every MCP resource, resource template and prompt"],
  ["skills.html", "Skills", "The Klein skills for agents, in full"],
];
const PAGES = new Map(GUIDES.map(([source, page]) => [source, page]));

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** A heading's anchor as GitHub makes it, so links written for GitHub work here; repeats get -1, -2. */
export function slug(text: string, used: Set<string>): string {
  const base = text
    .toLowerCase()
    .trim()
    .replace(/[^\p{L}\p{N}\s_-]/gu, "")
    .replace(/\s/g, "-");
  let id = base;
  for (let n = 1; used.has(id); n++) id = `${base}-${n}`;
  used.add(id);
  return id;
}

export type Md = {
  /** What a link or image path in the source becomes. */
  link(href: string): string;
  /** The anchors on the page so far. */
  ids: Set<string>;
  /** Added to every heading's level, to nest a document under a page's own headings. */
  shift?: number;
};
const plain = (md: string) => md.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1").replace(/[`*]/g, "");

function inline(md: string, o: Md): string {
  const held: string[] = [];
  const hold = (html: string) => `\uE000${held.push(html) - 1}\uE001`; // private-use marks: never in the docs
  const image = (src: string, alt: string) =>
    hold(`<img src="${esc(o.link(src))}" alt="${esc(alt)}" loading="lazy">`);
  let s = md
    .replace(/(`+)(.+?)\1/g, (_, _ticks, code: string) => hold(`<code>${esc(code.trim())}</code>`))
    .replace(/<img\s([^>]*)>/g, (_, a: string) =>
      image(/src="([^"]*)"/.exec(a)?.[1] ?? "", /alt="([^"]*)"/.exec(a)?.[1] ?? ""),
    )
    .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt: string, src: string) => image(src, alt))
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, text: string, href: string) =>
      hold(`<a href="${esc(o.link(href))}">${inline(text, o)}</a>`),
    );
  s = esc(s)
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^\w*])\*([^*\s][^*]*?)\*(?!\w)/g, "$1<em>$2</em>");
  while (s.includes("\uE000")) s = s.replace(/\uE000(\d+)\uE001/g, (_, n: string) => held[Number(n)] ?? "");
  return s;
}

const ITEM = /^(\s*)([-*+]|\d+[.)])(\s+)(.*)$/;
const indent = (l: string) => l.length - l.trimStart().length;
const blank = (l: string | undefined) => l !== undefined && l.trim() === "";
const cells = (l: string) =>
  l
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split(/(?<!\\)\|/)
    .map((c) => c.trim().replace(/\\\|/g, "|"));

/**
 * The Markdown the docs are written in, as HTML: headings, paragraphs, lists, tables, fenced code, quotes and
 * inline code, links, images, bold and italic. shortcut: no reference links, HTML blocks (except `<img>`) or
 * setext headings, since no page uses them; add them here if one does.
 */
export function markdown(src: string, o: Md): string {
  const lines = src.replace(/\r/g, "").split("\n");
  const out: string[] = [];
  const para: string[] = [];
  const flush = () => {
    if (para.length) out.push(`<p>${inline(para.join(" "), o)}</p>`);
    para.length = 0;
  };
  for (let i = 0; i < lines.length; ) {
    const line = lines[i] as string;
    const code = /^(\s*)(`{3,}|~{3,})\s*(\S*)/.exec(line);
    const heading = /^(#{1,6})\s+(.*?)\s*#*$/.exec(line);
    const first = ITEM.exec(line);
    if (blank(line)) {
      flush();
      i++;
    } else if (code) {
      flush();
      const [, lead = "", fence = "", lang] = code;
      const body: string[] = [];
      for (i++; i < lines.length && !(lines[i] as string).trimStart().startsWith(fence); i++)
        body.push((lines[i] as string).slice(Math.min(lead.length, indent(lines[i] as string))));
      i++;
      out.push(
        `<pre><code${lang ? ` class="language-${esc(lang)}"` : ""}>${esc(body.join("\n"))}</code></pre>`,
      );
    } else if (heading) {
      flush();
      const level = Math.min(6, (heading[1] as string).length + (o.shift ?? 0));
      const text = heading[2] as string;
      out.push(`<h${level} id="${slug(plain(text), o.ids)}">${inline(text, o)}</h${level}>`);
      i++;
    } else if (line.trimStart().startsWith("|") && /^\s*\|?\s*:?-+:?\s*\|/.test(lines[i + 1] ?? "")) {
      flush();
      const align = cells(lines[i + 1] as string).map((c) =>
        c.startsWith(":") && c.endsWith(":") ? "center" : c.endsWith(":") ? "right" : "",
      );
      const row = (l: string, tag: string) =>
        `<tr>${cells(l)
          .map(
            (c, k) => `<${tag}${align[k] ? ` style="text-align:${align[k]}"` : ""}>${inline(c, o)}</${tag}>`,
          )
          .join("")}</tr>`;
      const body: string[] = [];
      for (i += 2; i < lines.length && (lines[i] as string).trimStart().startsWith("|"); i++)
        body.push(row(lines[i] as string, "td"));
      out.push(
        `<div class="table"><table><thead>${row(line, "th")}</thead><tbody>${body.join("")}</tbody></table></div>`,
      );
    } else if (/^\s*>/.test(line)) {
      flush();
      const quoted: string[] = [];
      for (; i < lines.length && /^\s*>/.test(lines[i] as string); i++)
        quoted.push((lines[i] as string).replace(/^\s*> ?/, ""));
      out.push(`<blockquote>${markdown(quoted.join("\n"), o)}</blockquote>`);
    } else if (first) {
      flush();
      const base = (first[1] as string).length;
      const ordered = /\d/.test(first[2] as string);
      const start = ordered ? Number.parseInt(first[2] as string, 10) : 1;
      const items: string[][] = [];
      let content = 0;
      while (i < lines.length) {
        const l = lines[i] as string;
        const item = ITEM.exec(l);
        if (item && (item[1] as string).length === base) {
          items.push([item[4] as string]);
          content = base + (item[2] as string).length + (item[3] as string).length;
        } else if (blank(l)) {
          const next = lines.slice(i + 1).find((x) => !blank(x));
          const goesOn = next !== undefined && (indent(next) > base || ITEM.exec(next)?.[1]?.length === base);
          if (!goesOn) break;
          items.at(-1)?.push("");
        } else if (indent(l) > base) items.at(-1)?.push(l.slice(Math.min(content, indent(l))));
        else if (!item && !/^(#|`{3}|\|)/.test(l.trim()) && !blank(lines[i - 1]))
          items.at(-1)?.push(l.trim()); // a lazy continuation of the item's paragraph
        else break;
        i++;
      }
      const tag = ordered ? "ol" : "ul";
      const lis = items.map((body) => {
        const html = markdown(body.join("\n"), o);
        // a tight item is its text, not a paragraph
        return `<li>${body.includes("") ? html : html.replace(/^<p>([\s\S]*?)<\/p>/, "$1")}</li>`;
      });
      out.push(`<${tag}${ordered && start !== 1 ? ` start="${start}"` : ""}>${lis.join("")}</${tag}>`);
    } else if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) {
      flush();
      out.push("<hr>");
      i++;
    } else {
      para.push(line.trim());
      i++;
    }
  }
  flush();
  return out.join("\n");
}

/** What a link in a guide at `from` becomes on the site. Images are copied in; other files go to GitHub. */
const linker =
  (from: string, out: string) =>
  (href: string): string => {
    if (/^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith("#")) return href;
    const at = href.indexOf("#");
    const [path, hash] = at < 0 ? [href, ""] : [href.slice(0, at), href.slice(at)];
    const target = posix.normalize(posix.join(posix.dirname(from), decodeURIComponent(path)));
    const page = PAGES.get(target);
    if (page) return page + hash;
    const file = join(ROOT, target);
    if (target.startsWith("..") || !existsSync(file)) return href; // as written: the link check reports it
    if (/\.(png|jpe?g|webp|gif|svg)$/i.test(target)) {
      const name = `media/${target.replace(/\//g, "-")}`;
      mkdirSync(join(out, "media"), { recursive: true });
      cpSync(file, join(out, name));
      return name;
    }
    return `${REPO}/${statSync(file).isDirectory() ? "tree" : "blob"}/main/${target}${hash}`;
  };

type Schema = {
  type?: string | string[];
  enum?: unknown[];
  const?: unknown;
  anyOf?: Schema[];
  oneOf?: Schema[];
  items?: Schema;
  properties?: Record<string, Schema>;
  required?: string[];
  description?: string;
  minimum?: number;
  maximum?: number;
  $ref?: string;
  $defs?: Record<string, Schema>;
};
/** A schema in a few words: `number (0 to 1)`, `"row" | "column"`, `list of string`. */
export function typeOf(s: Schema | undefined, defs: Record<string, Schema> = {}, depth = 0): string {
  if (!s || depth > 4) return "any";
  if (s.$ref) return typeOf(defs[s.$ref.replace(/^#\/\$defs\//, "")], defs, depth + 1);
  if (s.enum) return s.enum.map((v) => JSON.stringify(v)).join(" | ");
  if (s.const !== undefined) return JSON.stringify(s.const);
  const any = s.anyOf ?? s.oneOf;
  if (any) return [...new Set(any.map((x) => typeOf(x, defs, depth + 1)))].join(" or ");
  const t = Array.isArray(s.type) ? s.type.join(" or ") : s.type;
  if (t === "array") return `list of ${typeOf(s.items, defs, depth + 1)}`;
  if (t === "object" && s.properties) {
    const keys = Object.keys(s.properties);
    return `{ ${keys.slice(0, 6).join(", ")}${keys.length > 6 ? ", ..." : ""} }`;
  }
  const range =
    s.minimum !== undefined && s.maximum !== undefined
      ? ` (${s.minimum} to ${s.maximum})`
      : s.minimum !== undefined
        ? ` (${s.minimum} or more)`
        : s.maximum !== undefined
          ? ` (up to ${s.maximum})`
          : "";
  return `${t ?? "any"}${range}`;
}
/** An object schema's properties as a table. */
function fields(s: Schema | undefined, defs: Record<string, Schema> = {}): string {
  const props = Object.entries(s?.properties ?? {});
  if (!props.length) return "<p>None.</p>";
  const rows = props.map(
    ([name, p]) =>
      `<tr><td><code>${esc(name)}</code>${s?.required?.includes(name) ? ' <span class="req">required</span>' : ""}</td><td>${esc(typeOf(p, defs))}</td><td>${esc(p.description ?? "")}</td></tr>`,
  );
  return `<div class="table"><table><thead><tr><th>Name</th><th>Type</th><th>About</th></tr></thead><tbody>${rows.join("")}</tbody></table></div>`;
}

type Tool = {
  name: string;
  title?: string;
  description?: string;
  inputSchema: Schema;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean };
};
type Listed = { uri: string; name: string; title?: string; description?: string; mimeType?: string };

/** What a `klein mcp` server offers, asked of one made in this process. It has no daemon, and none is needed. */
async function surface() {
  const skills = await loadSkills(SKILLS_DIR, { strict: true });
  const [a, b] = InMemoryTransport.createLinkedPair();
  const noDaemon = async () => ({
    problems: [{ code: "no-daemon", message: "the docs build has no daemon" }],
  });
  serveStdio(() => createServer(noDaemon, pkg.version, "all", skills), { transport: b });
  const client = new Client({ name: "klein-docs-site", version: pkg.version });
  await client.connect(a);
  const text = async (uri: string) =>
    ((await client.readResource({ uri })).contents[0] as { text?: string } | undefined)?.text ?? "";
  const tools = (await client.listTools()).tools as Tool[];
  const resources = (await client.listResources()).resources as Listed[];
  const templates = (await client.listResourceTemplates()).resourceTemplates as (Listed & {
    uriTemplate: string;
  })[];
  const prompts = (await client.listPrompts()).prompts as {
    name: string;
    title?: string;
    description?: string;
    arguments?: { name: string; description?: string; required?: boolean }[];
  }[];
  const texts = new Map<string, string>();
  for (const r of resources) if (!r.uri.startsWith("ui://")) texts.set(r.uri, await text(r.uri));
  await client.close();
  return { tools, resources, templates, prompts, texts };
}

const NAV: [group: string, pages: [page: string, title: string][]][] = [
  [
    "Start",
    [
      ["index.html", "Docs home"],
      ...GUIDES.filter(([s]) => s === "README.md" || s === "GLOSSARY.md" || s === "CHANGELOG.md").map(
        ([, p, t]): [string, string] => [p, t],
      ),
    ],
  ],
  ["Reference", REFERENCE.map(([p, t]): [string, string] => [p, t])],
  ["Guides", GUIDES.filter(([s]) => s.startsWith("docs/")).map(([, p, t]): [string, string] => [p, t])],
];
function page(file: string, title: string, body: string): string {
  const nav = NAV.map(
    ([group, list]) =>
      `<h2>${group}</h2><ul>${list
        .map(([p, t]) => `<li><a href="${p}"${p === file ? ' aria-current="page"' : ""}>${esc(t)}</a></li>`)
        .join("")}</ul>`,
  ).join("");
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<title>${esc(title)} · Klein Studio docs</title>
<link rel="stylesheet" href="tokens.css">
<link rel="stylesheet" href="site.css">
</head>
<body>
<a class="skip" href="#main">Skip to the content</a>
<nav class="side" aria-label="Docs"><a class="home" href="index.html"><span class="tile" aria-hidden="true"></span>Klein Studio</a>${nav}<p><a href="../demo/">Try the demo</a></p></nav>
<main id="main">
${body}
<footer>Generated from <a href="${REPO}/tree/main/docs">docs/</a> and the MCP server of klein-studio ${esc(pkg.version)} by <code>scripts/docs-site.ts</code>.</footer>
</main>
</body>
</html>
`;
}

const fonts = ["HankenGrotesk.ttf", "CommitMono-400.otf"];
/** Writes the site's landing page and every docs page into `site`. */
export async function buildSite(site: string): Promise<void> {
  const out = join(site, "docs");
  rmSync(out, { recursive: true, force: true });
  mkdirSync(join(out, "schema"), { recursive: true });
  const write = (file: string, title: string, body: string) =>
    writeFileSync(join(out, file), page(file, title, body));
  const fresh = () => new Set(["main"]);

  // the editor's own tokens and fonts
  cpSync(join(ROOT, "packages/tokens/dist/tokens.css"), join(out, "tokens.css"));
  for (const f of fonts) cpSync(join(ROOT, "packages/render/fonts", f), join(out, f));
  cpSync(join(import.meta.dirname, "docs-site.css"), join(out, "site.css"));

  for (const [source, file, title] of GUIDES) {
    const body = markdown(readFileSync(join(ROOT, source), "utf8"), {
      link: linker(source, out),
      ids: fresh(),
    });
    write(file, title, body);
  }

  const { tools, resources, templates, prompts, texts } = await surface();
  const ids = fresh();
  const head = (level: number, text: string, html = esc(text)) =>
    `<h${level} id="${slug(text, ids)}">${html}</h${level}>`;
  const prose = (md: string, shift = 0) => markdown(md, { link: (h) => h, ids, shift });
  const modes = (name: string) =>
    Object.entries(MODES)
      .filter(([, list]) => (list as readonly string[]).includes(name))
      .map(([m]) => m);

  // the tools
  const schemas = JSON.parse(texts.get("klein://schema/tools.json") ?? "[]") as (Tool & {
    outputSchema?: Schema;
  })[];
  writeFileSync(join(out, "schema/tools.json"), texts.get("klein://schema/tools.json") ?? "[]");
  const toolBody = [
    '<h1 id="tools">Tools</h1>',
    `<p>The ${tools.length} tools of <code>klein mcp</code>, in the order <code>tools/list</code> gives them. The arguments and answers are the server's own schemas, also served as <a href="schema/tools.json"><code>klein://schema/tools.json</code></a>. <code>klein mcp --tools &lt;mode&gt;</code> offers fewer; each tool says which modes have it.</p>`,
    `<ul class="index">${tools.map((t) => `<li><a href="#${t.name}"><code>${t.name}</code></a> ${esc(t.title ?? "")}</li>`).join("")}</ul>`,
    ...tools.map((t) => {
      const hints = [
        t.annotations?.readOnlyHint ? "reads only" : undefined,
        t.annotations?.destructiveHint ? "can delete" : undefined,
        t.annotations?.idempotentHint ? "idempotent" : undefined,
      ].filter(Boolean);
      const output = schemas.find((s) => s.name === t.name)?.outputSchema;
      return [
        head(2, t.name, `<code>${t.name}</code>`),
        `<p class="lede">${esc(t.title ?? "")}</p>`,
        prose(t.description ?? ""),
        `<p class="meta">Modes: ${modes(t.name).join(", ")}${hints.length ? `. ${hints.join(", ")}` : ""}.</p>`,
        head(3, `${t.name} arguments`, "Arguments"),
        fields(t.inputSchema, t.inputSchema.$defs),
        head(3, `${t.name} answer`, "Answer"),
        fields(output, output?.$defs),
      ].join("\n");
    }),
  ].join("\n");
  write("tools.html", "Tools", toolBody);

  // the resources, their templates and the prompts
  ids.clear();
  ids.add("main");
  const resourceBody = [
    head(1, "Resources and prompts"),
    `<p>What a client can read or offer the person without a tool call: the ${resources.length} resources <code>resources/list</code> gives, the templates and the prompts. The reference topics are shown in full; they are the same text as <code>klein_get_schema { topic }</code>.</p>`,
    head(2, "Resources"),
    `<div class="table"><table><thead><tr><th>URI</th><th>Title</th><th>Type</th></tr></thead><tbody>${resources
      .map(
        (r) =>
          `<tr><td><a href="#${slug(r.name, new Set())}"><code>${esc(r.uri)}</code></a></td><td>${esc(r.title ?? r.description ?? "")}</td><td>${esc(r.mimeType ?? "")}</td></tr>`,
      )
      .join("")}</tbody></table></div>`,
    ...resources.map((r) => {
      const text = texts.get(r.uri) ?? "";
      const what = r.uri.startsWith("klein://docs/")
        ? prose(text.replace(/^# .*\n/, ""), 2)
        : r.uri === "klein://schema/document.json"
          ? `<p>Every node kind with its properties, defaults and allowed children: listed on <a href="format.html#every-node-kind">File format</a>, and <a href="schema/document.json">as JSON</a>.</p>`
          : r.uri === "klein://schema/tools.json"
            ? `<p>Every tool with its input and output schemas: listed on <a href="tools.html">Tools</a>, and <a href="schema/tools.json">as JSON</a>.</p>`
            : r.uri.startsWith("skill://")
              ? `<p>${esc(r.description ?? "")} In full on <a href="skills.html#${r.name}">Skills</a>.</p>`
              : `<p>An MCP App (<code>${esc(r.mimeType ?? "")}</code>): the page a host that supports MCP Apps shows beside <code>klein_render_image</code> and <code>klein_apply</code>.</p>`;
      return `${head(3, r.name, `<code>${esc(r.uri)}</code>`)}<p class="lede">${esc(r.title ?? r.name)}</p>${what}`;
    }),
    head(2, "Resource templates"),
    `<div class="table"><table><thead><tr><th>Template</th><th>Title</th></tr></thead><tbody>${templates
      .map((t) => `<tr><td><code>${esc(t.uriTemplate)}</code></td><td>${esc(t.title ?? t.name)}</td></tr>`)
      .join("")}</tbody></table></div>`,
    head(2, "Prompts"),
    ...prompts.map(
      (p) =>
        `${head(3, p.name, `<code>${p.name}</code>`)}<p class="lede">${esc(p.title ?? "")}</p><p>${esc(p.description ?? "")}</p>${fields(
          {
            properties: Object.fromEntries(
              (p.arguments ?? []).map((a) => [a.name, { type: "string", description: a.description ?? "" }]),
            ),
            required: (p.arguments ?? []).filter((a) => a.required).map((a) => a.name),
          },
        )}`,
    ),
  ].join("\n");
  write("resources.html", "Resources and prompts", resourceBody);
  writeFileSync(join(out, "schema/document.json"), texts.get("klein://schema/document.json") ?? "{}");

  // the skills, each SKILL.md as the server serves it
  ids.clear();
  ids.add("main");
  const skillList = resources.filter((r) => r.uri.startsWith("skill://"));
  const skillBody = [
    head(1, "Skills"),
    `<p>The ${skillList.length} Klein skills, as <code>klein mcp</code> serves them over the Skills extension and as <code>skill://&lt;name&gt;/SKILL.md</code> resources. <code>klein skill install</code> copies them for Claude Code.</p>`,
    ...skillList.map((r) => {
      const body = (texts.get(r.uri) ?? "").replace(/^---\n[\s\S]*?\n---\n/, "");
      return `${head(2, r.name, `<code>${r.name}</code>`)}<p class="lede">${esc(r.description ?? "")}</p>${prose(body, 2)}`;
    }),
  ].join("\n");
  write("skills.html", "Skills", skillBody);

  // the file format: the README's section, then every kind from the schema
  ids.clear();
  ids.add("main");
  const readme = readFileSync(join(ROOT, "README.md"), "utf8");
  const section = /\n## The file format\n([\s\S]*?)\n## /.exec(readme)?.[1] ?? "";
  const schema = JSON.parse(texts.get("klein://schema/document.json") ?? "{}") as {
    kinds: {
      kind: string;
      props: Record<string, Schema>;
      defaults: Record<string, unknown>;
      allowed_children: string[];
    }[];
    $defs?: Record<string, Schema>;
  };
  const formatBody = [
    head(1, "File format"),
    markdown(section, { link: linker("README.md", out), ids }),
    head(2, "Every node kind"),
    `<p>From the document schema the server serves (<a href="schema/document.json"><code>klein://schema/document.json</code></a>): each kind, the kinds it may hold, and its properties with their defaults.</p>`,
    `<ul class="index">${schema.kinds.map((k) => `<li><a href="#kind-${k.kind}"><code>${k.kind}</code></a></li>`).join("")}</ul>`,
    ...schema.kinds.map((k) => {
      const rows = Object.entries(k.props).map(
        ([name, p]) =>
          `<tr><td><code>${esc(name)}</code></td><td>${esc(typeOf(p, schema.$defs))}</td><td>${name in k.defaults ? `<code>${esc(JSON.stringify(k.defaults[name]))}</code>` : ""}</td></tr>`,
      );
      return [
        head(3, `kind ${k.kind}`, `<code>${k.kind}</code>`),
        `<p>Holds: ${k.allowed_children.length ? k.allowed_children.map((c) => `<a href="#kind-${c}"><code>${c}</code></a>`).join(", ") : "nothing"}.</p>`,
        rows.length
          ? `<div class="table"><table><thead><tr><th>Property</th><th>Type</th><th>Default</th></tr></thead><tbody>${rows.join("")}</tbody></table></div>`
          : "<p>No properties.</p>",
      ].join("\n");
    }),
  ].join("\n");
  write("format.html", "File format", formatBody);

  const card = ([p, t, about]: [string, string, string]) =>
    `<li><a href="${p}">${esc(t)}</a><span>${esc(about)}</span></li>`;
  write(
    "index.html",
    "Docs",
    [
      '<h1 id="klein-studio-docs">Klein Studio docs</h1>',
      '<p class="lede">A design tool agents can drive: UI and motion in plain <code>.klein</code> files, edited by people in the browser and by agents over MCP.</p>',
      '<h2 id="reference">Reference</h2>',
      `<ul class="cards">${REFERENCE.map(card).join("")}</ul>`,
      '<h2 id="guides">Guides</h2>',
      `<ul class="cards">${GUIDES.map(([, p, t, about]) => card([p, t, about])).join("")}</ul>`,
      '<h2 id="project-notes">Project notes</h2>',
      `<p>The plans, audits, research and decisions behind Klein Studio are a record of how it was built, not a guide to using it, so they are not on this site. They are in the repository: <a href="${REPO}/blob/main/docs/README.md">docs/README.md</a> lists them.</p>`,
    ].join("\n"),
  );

  writeFileSync(
    join(site, "index.html"),
    `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="dark">
<title>Klein Studio</title>
<link rel="stylesheet" href="docs/tokens.css">
<link rel="stylesheet" href="docs/site.css">
</head>
<body class="landing">
<main id="main">
<h1 id="klein-studio"><span class="tile" aria-hidden="true"></span>Klein Studio</h1>
<p class="lede">A design tool agents can drive: UI and motion in plain .klein files.</p>
<ul class="cards">
<li><a href="demo/">Try the editor</a><span>A sample opens in this tab. Nothing is sent anywhere, and it works offline after the first visit.</span></li>
<li><a href="docs/">Read the docs</a><span>The file format, every MCP tool, resource and skill, and the guides.</span></li>
<li><a href="${REPO}">Source on GitHub</a><span>MIT licensed. <code>npx klein-studio open</code> runs it on your computer.</span></li>
</ul>
</main>
</body>
</html>
`,
  );
}

const walk = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)],
  );
/**
 * Every href and src on every page under `site`: a relative one must reach a file under `site` and its #anchor an
 * id on that page; an external one must be an http, https or mailto URL. Answers one line per broken link.
 */
export function checkLinks(site: string): string[] {
  const root = resolve(site);
  const idsOf = new Map<string, Set<string>>();
  const ids = (file: string) => {
    let s = idsOf.get(file);
    if (!s) {
      s = new Set([...readFileSync(file, "utf8").matchAll(/\sid="([^"]+)"/g)].map((m) => m[1] as string));
      idsOf.set(file, s);
    }
    return s;
  };
  const problems: string[] = [];
  for (const file of walk(root).filter((f) => f.endsWith(".html"))) {
    const here = relative(root, file).split(sep).join("/");
    for (const [, raw = ""] of readFileSync(file, "utf8").matchAll(/\s(?:href|src)="([^"]*)"/g)) {
      const link = raw.replace(/&amp;/g, "&").replace(/&quot;/g, '"');
      if (/^(data|blob):/.test(link)) continue;
      if (/^[a-z][a-z0-9+.-]*:/i.test(link)) {
        let ok = false;
        try {
          const u = new URL(link);
          ok =
            u.protocol === "mailto:"
              ? u.pathname.includes("@")
              : /^https?:$/.test(u.protocol) && !!u.hostname;
        } catch {}
        if (!ok) problems.push(`${here}: ${link} is not a well-formed http, https or mailto URL`);
        continue;
      }
      const at = link.indexOf("#");
      const [path, hash] = at < 0 ? [link, ""] : [link.slice(0, at), decodeURIComponent(link.slice(at + 1))];
      let target = path ? resolve(dirname(file), decodeURIComponent(path.replace(/\?.*$/, ""))) : file;
      const inside = relative(root, target);
      if (inside.startsWith("..") || isAbsolute(inside)) {
        problems.push(`${here}: ${link} leaves the site`);
        continue;
      }
      if (existsSync(target) && statSync(target).isDirectory()) target = join(target, "index.html");
      if (!existsSync(target)) problems.push(`${here}: ${link} is not on the site`);
      else if (hash && target.endsWith(".html") && !ids(target).has(hash))
        problems.push(`${here}: ${link} names no heading there`);
    }
  }
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const site = join(ROOT, "target/site");
  await buildSite(site);
  const problems = checkLinks(site);
  if (problems.length) {
    console.error(`${problems.length} broken links:\n${problems.join("\n")}`);
    if (!existsSync(join(site, "demo/index.html")))
      console.error("The demo is not built: run npm run build:site.");
    process.exit(1);
  }
  console.log(`docs site: ${walk(join(site, "docs")).length} files in target/site/docs, every link checked`);
}
