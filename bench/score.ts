// Scores agent benchmark runs (v1-product §4.3) from what bench/runone.sh left in each run folder: stream.jsonl,
// meta.json and the .klein file the brief asked for. No model is called.
//
//   node bench/score.ts <bench dir | run dir>... [--boxes]
//
// A bench dir holds brief<N>-run<K>/ folders. Prints one table row per run, then per brief (a brief passes when
// 2 of 3 runs pass) and per pass (one run of each brief: calls ≤ 170, cost ≤ $10), and writes score.json beside
// the runs, with digest.md: refusals by shape, calls by tool and each run's FRICTION section. --boxes builds brief 1's export with Vite and compares boxes in Chrome (bench/boxes.ts); without it
// that criterion is "not measured" and the run can pass only provisionally (shown as "pass?").
//
// A criterion is true, false or null (not measured). Any call to a tool other than mcp__klein__* fails the run.
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { generate } from "@klein/codegen";
import { type Doc, type Id, type Node, parse } from "@klein/core";
import { searchIcons, stillEnv } from "@klein/host";

export type Call = { name: string; input: Record<string, unknown>; isError: boolean; result: string };
export type Stream = {
  model?: string;
  tools: string[];
  calls: Call[];
  /** Model responses that called tools: one round trip each, however many calls it made at once. */
  rounds: number;
  result?: {
    num_turns?: number;
    total_cost_usd?: number;
    duration_ms?: number;
    is_error?: boolean;
    subtype?: string;
    /** The agent's last message: the brief asks it to end with OUTPUT and FRICTION. */
    result?: string;
  };
};
export type Criterion = { name: string; pass: boolean | null; detail: string };
export type RunScore = {
  dir: string;
  brief: number;
  run: number;
  model: string | null;
  pass: boolean | null;
  cost: number | null;
  turns: number | null;
  rounds: number;
  wall_s: number | null;
  exit: number | null;
  calls: number;
  by_tool: Record<string, number>;
  refusals: number;
  non_klein: string[];
  criteria: Criterion[];
};
export type Ctx = { dir: string; calls: Call[]; doc: Doc | null; boxes: boolean };

const KLEIN = "mcp__klein__";
const DOC_FILE: Record<number, string> = {
  1: "landing.klein",
  2: "app.klein",
  3: "launch.klein",
  4: "system.klein",
  5: "landing.klein",
  6: "landing.klein",
  7: "site.klein",
};

const textOf = (content: unknown): string =>
  typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content
          .map((c: { type?: string; text?: string }) => (c.type === "text" ? (c.text ?? "") : ""))
          .join(" ")
      : "";

/** The tool calls of a `claude -p --output-format stream-json --verbose` transcript, with their results. */
export function readStream(text: string): Stream {
  const out: Stream = { tools: [], calls: [], rounds: 0 };
  const byId = new Map<string, Call>();
  // a response with several tool calls comes as several assistant events with one message id
  const responses = new Set<string>();
  for (const [i, line] of text.split("\n").entries()) {
    // biome-ignore lint/suspicious/noExplicitAny: a transcript line, read field by field
    let e: Record<string, any>;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    if (e.type === "system" && e.subtype === "init") {
      out.model = e.model;
      out.tools = e.tools ?? [];
    } else if (e.type === "assistant") {
      for (const c of e.message?.content ?? [])
        if (c.type === "tool_use") {
          const call: Call = { name: c.name, input: c.input ?? {}, isError: false, result: "" };
          byId.set(c.id, call);
          out.calls.push(call);
          responses.add(String(e.message?.id ?? `line ${i}`));
        }
    } else if (e.type === "user" && Array.isArray(e.message?.content)) {
      for (const c of e.message.content) {
        const call = c.type === "tool_result" ? byId.get(c.tool_use_id) : undefined;
        if (call) Object.assign(call, { isError: c.is_error === true, result: textOf(c.content) });
      }
    } else if (e.type === "result") out.result = e;
  }
  out.rounds = responses.size;
  return out;
}

type Op = {
  op?: string;
  id?: string;
  kind?: string;
  name?: string;
  values?: Record<string, unknown>;
  props?: Record<string, unknown>;
  jsx?: unknown;
  svg?: unknown;
};
const kleinCalls = (calls: Call[], name: string) =>
  calls.filter((c) => c.name === KLEIN + name || c.name === name).filter((c) => !c.isError);

/** Ops of the klein_apply calls that applied (not refused, not dry runs). */
const appliedOps = (calls: Call[]) =>
  kleinCalls(calls, "klein_apply")
    .filter((c) => c.input.dry_run !== true)
    .flatMap((c) => (Array.isArray(c.input.ops) ? (c.input.ops as Op[]) : []));

function tree(doc: Doc) {
  const kids = new Map<Id, Node[]>();
  for (const n of doc.nodes.values()) if (n.parent) kids.set(n.parent, [...(kids.get(n.parent) ?? []), n]);
  const ancestors = (id: Id): Node[] => {
    const out: Node[] = [];
    for (let n = doc.nodes.get(id); n?.parent; n = doc.nodes.get(n.parent)) {
      const p = doc.nodes.get(n.parent);
      if (p) out.push(p);
    }
    return out;
  };
  const subtree = (id: Id): Node[] => {
    const n = doc.nodes.get(id);
    return n ? [n, ...(kids.get(id) ?? []).flatMap((k) => subtree(k.id))] : [];
  };
  return { kids, ancestors, subtree };
}

const isPaint = (v: unknown) => Array.isArray(v) && v.length > 0;

/**
 * A spacer: a frame or rect that is there only to take space. It has no children, no fills, strokes or shadows,
 * and is at most 2 px in one axis (the eval's run 2 had 1 × 8 px frames between rows).
 */
export function spacers(doc: Doc): Node[] {
  const { kids } = tree(doc);
  return [...doc.nodes.values()].filter((n) => {
    const p = n.props as Record<string, unknown>;
    const thin = [p.w, p.h].some((v) => typeof v === "number" && v <= 2);
    return (
      (n.kind === "frame" || n.kind === "rect") &&
      thin &&
      !kids.get(n.id)?.length &&
      !isPaint(p.fills) &&
      !isPaint(p.strokes) &&
      !isPaint(p.shadows)
    );
  });
}

const has = (pass: boolean, name: string, detail: string): Criterion => ({ name, pass, detail });

const isIcon = (name: string | undefined) => !!name && searchIcons(name, 1)[0]?.name === name;

async function brief1(x: Ctx): Promise<Criterion[]> {
  const out: Criterion[] = [];
  const sets = appliedOps(x.calls).filter((o) => o.op === "set");
  const overrides = sets.filter(
    (o) =>
      Object.keys(o.props ?? {}).some((k) => k.startsWith("o:")) ||
      // an id <instance>/<node> addresses a node inside that instance
      x.doc?.nodes.get(String(o.id).split("/")[0] as Id)?.kind === "instance",
  ).length;
  out.push(has(overrides <= 30, "override sets ≤ 30", `${overrides} of ${sets.length} sets`));
  // v1-product §6: the rerun draws icons with the set, not ellipses. The icon op makes a path named after its icon,
  // and the file is what counts: a script's icon ops never show in the transcript (M18 brief 1 run 3)
  const icons = appliedOps(x.calls).filter((o) => o.op === "icon").length;
  const nodes = [...(x.doc?.nodes.values() ?? [])];
  const drawn = nodes.filter((n) => n.kind === "path" && isIcon(n.name)).length;
  const dots = nodes.filter((n) => {
    const p = n.props as Record<string, unknown>;
    return n.kind === "ellipse" && [p.w, p.h].every((v) => typeof v === "number" && v <= 48);
  }).length;
  out.push(
    has(
      icons + drawn > 0,
      "icons from the icon op",
      `${icons} icon ops, ${drawn} icon layers; ${dots} ellipses of 48 px or less`,
    ),
  );

  const exports = [
    ...kleinCalls(x.calls, "klein_export"),
    ...kleinCalls(x.calls, "klein_export_code"),
  ].filter((c) => c.name.endsWith("klein_export_code") || ["react", "html"].includes(String(c.input.format)));
  const last = exports.at(-1);
  if (!last || !x.doc) {
    out.push(has(false, "every component has a file", last ? "no landing.klein" : "no code export"));
    out.push({ name: "boxes ≥ 95 % within 1 px", pass: false, detail: "nothing exported" });
    return out;
  }
  const node = String(last.input.target ?? last.input.node) as Id; // klein_export names it target; klein_export_code named it node
  const used = new Set<Id>();
  const { subtree } = tree(x.doc);
  const visit = (id: Id) => {
    for (const n of subtree(id))
      if (n.kind === "instance") {
        const c = n.props.component as Id;
        if (!used.has(c)) {
          used.add(c);
          visit(c);
        }
      }
  };
  visit(node);
  // codegen run again with trace marks each component file with its component's id
  const files = generate(x.doc, node, await stillEnv(`${join(x.dir, DOC_FILE[1] as string)}.assets`, x.doc), {
    trace: true,
  });
  const filed = new Map(
    files.flatMap((f) => {
      const m = /klein = "([^"]+)"/.exec(f.text);
      return f.path.startsWith("components/") && m ? [[m[1] as Id, f.path] as const] : [];
    }),
  );
  const dir = exportDir(x.dir, last);
  const missing = [...used].filter((c) => !filed.has(c) || !existsSync(join(dir, filed.get(c) as string)));
  const name = (id: Id) => x.doc?.nodes.get(id)?.name ?? id;
  out.push(
    has(
      missing.length === 0,
      "every component has a file",
      missing.length ? `no file for ${missing.map(name).join(", ")} in ${dir}` : `${used.size} components`,
    ),
  );
  if (!x.boxes) out.push({ name: "boxes ≥ 95 % within 1 px", pass: null, detail: "not measured (--boxes)" });
  else {
    const { measureBoxes } = await import("./boxes.ts");
    const b = await measureBoxes(join(x.dir, DOC_FILE[1] as string), node);
    const share = b.within_1px / Math.max(1, b.layers);
    out.push(
      has(share >= 0.95, "boxes ≥ 95 % within 1 px", `${(share * 100).toFixed(1)} % of ${b.layers} layers`),
    );
  }
  return out;
}

/** Where an export call wrote: the path its answer names, else klein-out/<save_as>. */
function exportDir(dir: string, call: Call): string {
  const path = /"path"\s*:\s*"((?:[^"\\]|\\.)*)"/.exec(call.result)?.[1];
  // the answer's path is relative to the workspace (the run folder)
  return path ? resolve(dir, JSON.parse(`"${path}"`)) : join(dir, "klein-out", String(call.input.save_as));
}

function brief2(x: Ctx): Criterion[] {
  if (!x.doc) return [has(false, "app.klein", "no app.klein")];
  const doc = x.doc;
  const { ancestors, subtree } = tree(doc);
  const nodes = [...doc.nodes.values()];
  const inComponent = (n: Node) =>
    n.props.component === true || ancestors(n.id).some((a) => a.props.component);
  const card = (n: Node | undefined) => !!n && /card/i.test(n.name);
  const cardInstance = (n: Node) => n.kind === "instance" && card(doc.nodes.get(n.props.component as Id));
  // The cards the brief means are on its five 390 × 844 screens. A library's section frames, variant boards and
  // swatches named after cards are not cards (M18 runs 2 and 3), nor is a frame that lays card instances out.
  const screens = new Set(
    nodes.filter((n) => n.kind === "frame" && n.props.w === 390 && n.props.h === 844).map((n) => n.id),
  );
  const onScreen = (n: Node) => !screens.size || ancestors(n.id).some((a) => screens.has(a.id));
  const handmade = nodes.filter(
    (n) =>
      n.kind === "frame" && card(n) && !inComponent(n) && onScreen(n) && !subtree(n.id).some(cardInstance),
  );
  const instances = nodes.filter((n) => cardInstance(n) && onScreen(n));
  // v1-product §4.3: cards with different content are instances that take it through a slot (M12)
  const slotted = instances.filter((n) => nodes.some((k) => k.parent === n.id));
  const gaps = spacers(doc);
  return [
    has(
      handmade.length === 0 && instances.length >= 2,
      "cards are instances",
      `${instances.length} card instances, hand-built: ${handmade.map((n) => n.name).join(", ") || "none"}`,
    ),
    has(
      slotted.length > 0,
      "a card takes its content through a slot",
      slotted.map((n) => n.name).join(", ") || "no card instance has slot children",
    ),
    has(gaps.length === 0, "no spacer frames", gaps.map((n) => `${n.name} (${n.id})`).join(", ") || "none"),
  ];
}

function brief3(x: Ctx): Criterion[] {
  const jobs = x.calls.filter((c) => c.name === `${KLEIN}klein_job`).length;
  const scene = (id: unknown) => {
    const n = x.doc?.nodes.get(id as Id);
    return (
      n?.kind === "scene" &&
      [...(x.doc?.nodes.values() ?? [])].some((k) => k.parent === n.id && k.kind === "stage")
    );
  };
  const strips = kleinCalls(x.calls, "klein_render_image").filter(
    (c) =>
      (c.input.frames !== undefined || c.input.times !== undefined) && scene(c.input.target ?? c.input.scene),
  );
  return [
    has(x.calls.length <= 40, "calls ≤ 40", `${x.calls.length}`),
    has(jobs <= 3, "klein_job calls ≤ 3", `${jobs}`),
    has(strips.length > 0, "a filmstrip of a scene with a stage", `${strips.length}`),
  ];
}

function brief4(x: Ctx): Criterion[] {
  const nodes = [...(x.doc?.nodes.values() ?? [])];
  const sets = nodes.filter(
    (n) =>
      n.props.component === true &&
      typeof n.props.axes === "object" &&
      n.props.axes !== null &&
      Object.keys(n.props.axes).length >= 2,
  );
  const variants = has(
    sets.length > 0,
    "a variant set with ≥ 2 axes",
    sets.map((n) => n.name).join(", ") || "none",
  );
  // "every colour and spacing in the components must be bound to variables": solid paints, padding and gap
  const inComponent = (n: Node) => {
    for (let up: Node | undefined = n; up; up = up.parent ? x.doc?.nodes.get(up.parent) : undefined)
      if (up.props.component === true) return true;
    return false;
  };
  let total = 0;
  const unbound: string[] = [];
  for (const n of nodes.filter(inComponent)) {
    const bind = (n.props.bind ?? {}) as Record<string, unknown>;
    const check = (path: string, ...paths: string[]) => {
      total++;
      if (![path, ...paths].some((p) => bind[p])) unbound.push(`${n.name} ${path}`);
    };
    for (const k of ["fills", "strokes"])
      for (const [i, f] of (Array.isArray(n.props[k]) ? (n.props[k] as { kind?: string }[]) : []).entries())
        if (f?.kind === "solid") check(`${k}[${i}]`, `${k}[${i}].color`);
    for (const k of ["padding", "gap"]) {
      const v = n.props[k];
      if (Array.isArray(v))
        for (const [i, s] of v.entries())
          if (s) check(`${k}[${i}]`, k);
          else if (typeof v === "number" && v) check(k);
    }
  }
  const bound = has(
    unbound.length === 0,
    "components bound to variables",
    unbound.length ? `unbound: ${unbound.slice(0, 8).join(", ")}` : `${total} of ${total} bound`,
  );
  // "change the brand colour variable once and confirm with a still": a still after the last colour variable change
  const colour = (id: unknown) => {
    const n = x.doc?.nodes.get(id as Id);
    const values = [n?.props.value, ...Object.values((n?.props.values ?? {}) as object)];
    return n?.kind === "variable" && values.some((v) => typeof v === "string" && v.startsWith("#"));
  };
  const ok = x.calls.map((c, i) => ({ c, i })).filter(({ c }) => !c.isError);
  const changed = ok
    .filter(({ c }) => c.name === `${KLEIN}klein_apply` && c.input.dry_run !== true)
    .filter(({ c }) =>
      ((c.input.ops ?? []) as Op[]).some(
        (o) => o.op === "set" && colour(o.id) && ("value" in (o.props ?? {}) || "values" in (o.props ?? {})),
      ),
    )
    .at(-1)?.i;
  const still = ok.some(
    ({ c, i }) =>
      changed !== undefined &&
      i > changed &&
      (c.name === `${KLEIN}klein_render_image` ||
        (c.name === `${KLEIN}klein_export` && ["png", "svg"].includes(c.input.format as string))),
  );
  return [
    variants,
    bound,
    has(
      still,
      "a still after the brand change",
      changed === undefined ? "no colour variable was changed" : still ? "yes" : "no still after it",
    ),
  ];
}

const LANDING = resolve(import.meta.dirname, "../docs/evaluation/samples/run1-landing.klein");
/** The colour variables of a file that some text and some surface are bound to, by name. */
export function twoRoles(path: string): string[] {
  const nodes = JSON.parse(readFileSync(path, "utf8")).nodes as Node[];
  const roles = new Map<string, Set<string>>();
  for (const n of nodes)
    for (const [p, v] of Object.entries((n.props?.bind ?? {}) as Record<string, string | null>))
      if (v && p.startsWith("fills"))
        roles.set(v, (roles.get(v) ?? new Set()).add(n.kind === "text" ? "text" : "surface"));
  return nodes.filter((n) => roles.get(n.id)?.size === 2).map((n) => n.name);
}

function brief5(x: Ctx): Criterion[] {
  const out: Criterion[] = [];
  // theme ops: variables and collections made, M18's mode and bind ops, and the sets that bind, give mode values or
  // pick a mode
  const sent = appliedOps(x.calls);
  // a mode given numbers only is a layout, as every M19 run gave the 390 px page of item 2: not the theme
  const given = new Map<unknown, unknown[]>();
  for (const o of sent) {
    if (o.op === "mode") given.set(o.name, [...(given.get(o.name) ?? []), ...Object.values(o.values ?? {})]);
    const values = o.op === "set" ? o.props?.values : undefined;
    if (values && typeof values === "object")
      for (const [m, v] of Object.entries(values)) given.set(m, [...(given.get(m) ?? []), v]);
  }
  const layout = new Set(
    [...given].filter(([, vs]) => vs.every((v) => typeof v === "number")).map(([m]) => m),
  );
  const themed = (k: string, v: unknown) =>
    k === "mode"
      ? !layout.has(v)
      : k === "values"
        ? Object.keys(v ?? {}).some((m) => !layout.has(m))
        : ["bind", "modes"].includes(k);
  const ops = sent.filter(
    (o) =>
      (o.op === "mode" && !layout.has(o.name)) ||
      o.op === "bind" ||
      (o.op === "create" && (o.kind === "variable" || o.kind === "collection")) ||
      (o.op === "set" && Object.entries(o.props ?? {}).some(([k, v]) => themed(k, v))),
  ).length;
  // shortcut: what a script emits reaches the file but not the transcript, so its ops are named, not counted
  const scripts = sent.filter((o) => o.op === "script").length;
  const unseen = scripts ? `, and ${scripts} script${scripts === 1 ? "" : "s"} whose ops are not seen` : "";
  const moded = [...(x.doc?.nodes.values() ?? [])].some((n) => typeof n.props.mode === "string");
  // a variable that colours both text and surfaces has no one dark value: splitting it is a variable and a bind move
  const limit = 20 + 2 * twoRoles(LANDING).length;
  out.push(
    has(
      moded && ops <= limit,
      `dark theme through a mode in ≤ ${limit} ops`,
      `mode set: ${moded}; ${ops} ops${unseen}`,
    ),
  );
  return [...out, realPage(x.doc, "the promo animates the real page")];
}

/** A device shows a frame that is not inside a scene (the page itself, not a copy), and blocks animate it. */
function realPage(doc: Doc | null, name: string): Criterion {
  if (!doc) return has(false, name, "no landing.klein");
  const { ancestors, subtree } = tree(doc);
  const nodes = [...doc.nodes.values()];
  const screens = nodes.filter((n) => n.kind === "device" && typeof n.props.screen === "string");
  const real = screens
    .map((d) => doc.nodes.get(d.props.screen as Id))
    .filter((f): f is Node => !!f && !ancestors(f.id).some((a) => a.kind === "scene"));
  const shown = new Set(real.flatMap((f) => subtree(f.id).map((n) => n.id as string)));
  // a block target may be an id or (M14) an address through the device: any segment on the page counts
  const animated = nodes.filter(
    (b) =>
      b.kind === "block" &&
      String(b.props.target ?? "")
        .split("/")
        .some((s) => shown.has(s)),
  );
  return has(
    real.length > 0 && animated.length > 0,
    name,
    !screens.length
      ? "no device shows a frame"
      : !real.length
        ? "the device shows a copy inside the scene"
        : `${animated.length} blocks animate the page on the device`,
  );
}

function brief6(x: Ctx): Criterion[] {
  const jobs = x.calls.filter((c) => c.name === `${KLEIN}klein_job`).length;
  const imported = kleinCalls(x.calls, "klein_import_asset").some((c) =>
    /music\.wav$/i.test(String(c.input.path)),
  );
  const music = [...(x.doc?.nodes.values() ?? [])].filter(
    (n) => n.kind === "audio" && typeof n.props.asset === "string" && Number(n.props.fadeOut) > 0,
  );
  const mp4 = kleinCalls(x.calls, "klein_export")
    .filter((c) => c.input.format === "mp4")
    .at(-1);
  const file = mp4 && exportDir(x.dir, mp4);
  let streams = "";
  try {
    streams =
      file && existsSync(file)
        ? execFileSync(
            "ffprobe",
            ["-v", "error", "-show_entries", "stream=codec_type", "-of", "csv=p=0", file],
            {
              encoding: "utf8",
            },
          )
        : "";
  } catch {}
  return [
    realPage(x.doc, "the video animates the real page"),
    has(
      imported && music.length > 0,
      "the music imported and faded out",
      `${music.length} audio with a fade-out`,
    ),
    has(
      /video/.test(streams) && /audio/.test(streams),
      "an MP4 with sound",
      file ? streams.trim().replace(/\n/g, ", ") || "no file" : "no mp4 export",
    ),
    has(jobs <= 3, "klein_job calls ≤ 3", `${jobs}`),
  ];
}

function brief7(x: Ctx): Criterion[] {
  const ops = appliedOps(x.calls);
  const svgs = kleinCalls(x.calls, "klein_import_asset").filter((c) => /\.svg$/i.test(String(c.input.path)));
  const placed = ops.filter((o) => o.op === "markup" && typeof o.svg === "string").length;
  const jsx = ops.filter((o) => o.op === "markup" && typeof o.jsx === "string").length;
  const html = kleinCalls(x.calls, "klein_export").filter((c) => c.input.format === "html");
  const last = html.at(-1);
  const dir = last && exportDir(x.dir, last);
  const pages = dir && existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".html")) : [];
  return [
    has(
      !!x.doc && svgs.length > 0 && placed > 0,
      "the SVG logo imported and placed",
      x.doc ? `${svgs.length} SVG imports, ${placed} markup svg ops` : "no site.klein",
    ),
    has(jsx > 0, "the hero from JSX", `${jsx} markup jsx ops`),
    has(
      pages.length > 0,
      "an HTML export",
      last ? `${pages.join(", ") || "no .html"} in ${dir}` : "no html export",
    ),
  ];
}

const CHECKS: Record<number, (x: Ctx) => Criterion[] | Promise<Criterion[]>> = {
  1: brief1,
  2: brief2,
  3: brief3,
  4: brief4,
  5: brief5,
  6: brief6,
  7: brief7,
};

export const verdict = (cs: Criterion[]): boolean | null =>
  cs.some((c) => c.pass === false) ? false : cs.some((c) => c.pass === null) ? null : true;

export async function scoreRun(dir: string, opts: { boxes?: boolean } = {}): Promise<RunScore> {
  const meta = existsSync(join(dir, "meta.json"))
    ? JSON.parse(readFileSync(join(dir, "meta.json"), "utf8"))
    : {};
  const m = /brief(\d)-run(\d+)/.exec(basename(dir));
  const brief = Number(meta.brief ?? m?.[1]);
  const run = Number(meta.run ?? m?.[2]);
  const s = readStream(
    existsSync(join(dir, "stream.jsonl")) ? readFileSync(join(dir, "stream.jsonl"), "utf8") : "",
  );
  const file = join(dir, DOC_FILE[brief] ?? "");
  let doc: Doc | null = null;
  if (existsSync(file)) {
    const parsed = parse(JSON.parse(readFileSync(file, "utf8")));
    if (parsed.ok) doc = parsed.doc;
  }
  const by_tool: Record<string, number> = {};
  for (const c of s.calls) {
    const n = c.name.replace(KLEIN, "");
    by_tool[n] = (by_tool[n] ?? 0) + 1;
  }
  const non_klein = s.calls.filter((c) => !c.name.startsWith(KLEIN)).map((c) => c.name);
  const loose = s.tools.filter((t) => !t.startsWith(KLEIN));
  const check = CHECKS[brief];
  const criteria: Criterion[] = [
    has(
      non_klein.length === 0,
      "sealed",
      non_klein.length
        ? `called ${non_klein.join(", ")}`
        : loose.length
          ? `offered ${loose.join(", ")}`
          : "klein only",
    ),
    has(
      !!s.result && !s.result.is_error,
      "finished",
      s.result ? String(s.result.subtype) : "no result event",
    ),
    ...(check
      ? await check({ dir, calls: s.calls, doc, boxes: !!opts.boxes })
      : [has(false, "brief", `unknown brief ${brief}`)]),
  ];
  return {
    dir,
    brief,
    run,
    model: s.model ?? null,
    pass: verdict(criteria),
    cost: s.result?.total_cost_usd ?? null,
    turns: s.result?.num_turns ?? null,
    rounds: s.rounds,
    wall_s: meta.wall_s ?? null,
    exit: meta.exit ?? null,
    calls: s.calls.length,
    by_tool,
    refusals: s.calls.filter((c) => c.isError).length,
    non_klein,
    criteria,
  };
}

/**
 * Per brief (2 of 3 runs pass) and per pass (run K of the eval's five briefs, 1 to 5: calls ≤ 170, cost ≤ $10;
 * the limits were set on those five, so briefs 6 and 7 are judged as briefs only).
 */
export function aggregate(runs: RunScore[]) {
  const briefs = [...new Set(runs.map((r) => r.brief))].sort().map((brief) => {
    const rs = runs.filter((r) => r.brief === brief);
    const passed = rs.filter((r) => r.pass === true).length;
    return { brief, runs: rs.length, passed, pass: passed * 3 >= rs.length * 2 };
  });
  const passes = [...new Set(runs.map((r) => r.run))].sort().map((run) => {
    const rs = runs.filter((r) => r.run === run && r.brief <= 5);
    const calls = rs.reduce((a, r) => a + r.calls, 0);
    const rounds = rs.reduce((a, r) => a + r.rounds, 0);
    const cost = +rs.reduce((a, r) => a + (r.cost ?? 0), 0).toFixed(2);
    const whole = rs.length === 5;
    return { run, briefs: rs.length, calls, rounds, cost, pass: whole ? calls <= 170 && cost <= 10 : null };
  });
  return {
    briefs,
    passes,
    pass:
      [1, 2, 3, 4, 5].every((b) => briefs.some((x) => x.brief === b)) &&
      briefs.every((b) => b.pass) &&
      passes.every((p) => p.pass),
  };
}

/** A refusal with its names, ids and numbers taken out, so the same mistake in two runs reads the same. */
export function shape(text: string): string {
  let p: { code?: string; path?: string; message?: string } | undefined;
  try {
    p = JSON.parse(text).problems?.[0];
  } catch {}
  const said = p
    ? `${p.code} ${p.path}: ${p.message}`
    : `client: ${text.replace(/<[^>]+>/g, "").slice(0, 100)}`;
  return said
    .replace(/"[^"]*"/g, "…")
    .replace(/\d+/g, "N")
    .replace(/\s+/g, " ")
    .trim();
}

const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\s+/g, " ");

/**
 * What a benchmark's runs ran into, for the next milestone's fix list: refusals grouped by shape, calls by tool per
 * brief, and each run's FRICTION section as the agent wrote it.
 */
export function digest(runs: RunScore[]): string {
  const streams = runs.map((r) => {
    const file = join(r.dir, "stream.jsonl");
    return { r, s: readStream(existsSync(file) ? readFileSync(file, "utf8") : "") };
  });
  const refusals = new Map<string, { runs: string[]; example: string }>();
  for (const { r, s } of streams)
    for (const c of s.calls.filter((c) => c.isError)) {
      const key = `${c.name.replace(KLEIN, "")} ${shape(c.result)}`;
      const seen = refusals.get(key) ?? { runs: [], example: c.result.slice(0, 300) };
      seen.runs.push(`${r.brief}.${r.run}`);
      refusals.set(key, seen);
    }
  const tools = new Map<number, Record<string, number>>();
  for (const r of runs) {
    const t = tools.get(r.brief) ?? {};
    for (const [name, n] of Object.entries(r.by_tool)) t[name] = (t[name] ?? 0) + n;
    tools.set(r.brief, t);
  }
  return [
    "# Benchmark digest",
    "",
    "## Refusals by shape",
    "",
    "| Count | Runs (brief.run) | Tool and shape | First answer |",
    "|---|---|---|---|",
    ...[...refusals]
      .sort((a, b) => b[1].runs.length - a[1].runs.length)
      .map(([key, v]) => `| ${v.runs.length} | ${v.runs.join(", ")} | ${cell(key)} | ${cell(v.example)} |`),
    "",
    "## Calls by tool, summed over each brief's runs",
    "",
    ...[...tools]
      .sort((a, b) => a[0] - b[0])
      .map(
        ([brief, t]) =>
          `- Brief ${brief}: ${Object.entries(t)
            .sort((a, b) => b[1] - a[1])
            .map(([name, n]) => `${name} ${n}`)
            .join(", ")}`,
      ),
    "",
    "## Friction, as each run reported it",
    ...streams.flatMap(({ r, s }) => {
      const text = s.result?.result ?? "";
      const at = text.indexOf("FRICTION");
      return [
        "",
        `### Brief ${r.brief}, run ${r.run}`,
        "",
        at < 0 ? "(no FRICTION section)" : text.slice(at),
      ];
    }),
    "",
  ].join("\n");
}

const mark = (p: boolean | null) => (p === true ? "pass" : p === false ? "FAIL" : "pass?");

export function table(runs: RunScore[]): string {
  const rows = runs.map(
    (r) =>
      `| ${r.brief} | ${r.run} | ${mark(r.pass)} | ${r.cost?.toFixed(2) ?? "-"} | ${r.turns ?? "-"} | ${r.wall_s ?? "-"} | ${r.calls} | ${r.rounds} | ${r.refusals} | ${r.non_klein.length} | ${r.criteria
        .filter((c) => c.pass !== true)
        .map((c) => `${c.name}: ${c.detail}`)
        .join("; ")} |`,
  );
  return [
    "| Brief | Run | Result | Cost $ | Turns | Wall s | Calls | Rounds | Refused | Non-Klein | Failing or unmeasured |",
    "|---|---|---|---|---|---|---|---|---|---|---|",
    ...rows,
  ].join("\n");
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const boxes = args.includes("--boxes");
  const roots = args.filter((a) => !a.startsWith("--"));
  if (!roots.length) {
    console.error("usage: node bench/score.ts <bench dir | run dir>... [--boxes]");
    process.exit(2);
  }
  const dirs = roots.flatMap((r) =>
    existsSync(join(r, "stream.jsonl"))
      ? [r]
      : readdirSync(r)
          .filter((d) => /^brief\d-run\d+$/.test(d))
          .sort()
          .map((d) => join(r, d)),
  );
  const runs: RunScore[] = [];
  for (const d of dirs) runs.push(await scoreRun(d, { boxes }));
  const agg = aggregate(runs);
  console.log(table(runs));
  console.log(
    `\n${agg.briefs.map((b) => `brief ${b.brief}: ${b.passed}/${b.runs} ${b.pass ? "pass" : "FAIL"}`).join(", ")}`,
  );
  for (const p of agg.passes)
    console.log(
      `pass ${p.run}: ${p.briefs} briefs, ${p.calls} calls in ${p.rounds} rounds, $${p.cost} ${p.pass === null ? "(not judged: needs briefs 1 to 5)" : mark(p.pass)}`,
    );
  // milestones compare only on one model: M18's run took a newer one when the alias `opus` moved
  const models = [...new Set(runs.map((r) => r.model ?? "unknown"))];
  console.log(`model: ${models.join(", ")}${models.length > 1 ? " (MIXED: these runs do not compare)" : ""}`);
  console.log(`benchmark: ${agg.pass ? "pass" : "FAIL"}`);
  writeFileSync(join(roots[0] as string, "score.json"), JSON.stringify({ runs, ...agg }, null, 2));
  writeFileSync(join(roots[0] as string, "digest.md"), digest(runs));
  console.log(`refusals, calls by tool and friction: ${join(roots[0] as string, "digest.md")}`);
}
