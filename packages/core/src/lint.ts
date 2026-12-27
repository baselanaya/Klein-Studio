import { type A11yCode, a11y, hides, inFlow, opaque } from "./a11y.ts";
import { type BrandCode, brandCheck, brandOf, brandOfValue } from "./brand.ts";
import { drawnOf, evaluate } from "./evaluate.ts";
import { childrenOf } from "./index-derived.ts";
import { MAX_EXPORT_SECONDS } from "./limits.ts";
import { tracksOf } from "./motion.ts";
import { orphansOf, resolveDoc } from "./resolve.ts";
import type { Env, Rect, ResolvedLayer } from "./scene.ts";
import { type Brand, DEFAULTS } from "./schema.ts";
import { outOfPicture } from "./stage.ts";
import type { Doc, Id, Node } from "./types.ts";

export type LintCode =
  | "overflow"
  | "clipped-text"
  | "overlap"
  | "missing-font"
  | "missing-asset"
  | "orphan"
  | "export-limit"
  | "spacer"
  | "framing"
  | "ragged-edge"
  | A11yCode
  | BrandCode;
/** `advisory`: worth a look, not a failure (a 44 px target, text under 12 px, no reduced-motion scene). */
export type LintIssue = { code: LintCode; id: Id; message: string; rect: Rect; advisory?: true };

const SLACK = 0.5; // pixels; below this a difference is rounding, not a mistake
const px = (n: number) => `${Math.round(n * 10) / 10}px`;
const SHOWN = 0.01; // an opacity at or below this is not seen
const MOMENTS = 64; // at most this many times of a scene are compared
const CELL = 256; // pixels: the side of a cell of the grid that texts are found by
/** A layer on screen at a moment: `box`, what of it is judged; `flows`, an auto layout places it; `at`, paint order. */
type Seen = { l: ResolvedLayer; box: Rect; flows: boolean; at: number };

/** The scene a node is in, if it is in one. */
function sceneOf(doc: Doc, id: Id): Node | undefined {
  let n = doc.nodes.get(id);
  while (n && n.kind !== "scene") n = n.parent === null ? undefined : doc.nodes.get(n.parent);
  return n;
}

/**
 * The times at which a scene is compared: its start and end, every block's start and end, and the midpoints
 * between them, so each stretch in which nothing starts or stops is seen once in its middle.
 */
function momentsOf(doc: Doc, scene: Node, duration: number): number[] {
  const edges = new Set([0, duration]);
  const walk = (id: Id) => {
    for (const n of childrenOf(doc, id)) {
      if (n.kind === "block")
        for (const t of [n.props.t0, n.props.t1])
          if (typeof t === "number" && t >= 0 && t <= duration) edges.add(t);
      walk(n.id);
    }
  };
  walk(scene.id);
  const sorted = [...edges].sort((a, b) => a - b);
  const all = sorted.flatMap((t, i) => (i ? [((sorted[i - 1] as number) + t) / 2, t] : [t]));
  if (all.length <= MOMENTS) return all;
  // shortcut: an evenly spread subset when a scene has very many block edges; sample by visibility windows if
  // a real scene ever misses an overlap this way
  return Array.from(
    { length: MOMENTS },
    (_, i) => all[Math.round((i * (all.length - 1)) / (MOMENTS - 1))] as number,
  );
}

/**
 * What a text layer's lines need, by the layer. Evaluate hands back the same layer object, from the same measurer,
 * while nothing about it changed (M11 Task 1), so a board's texts are not measured again on every check.
 */
const needsOf = new WeakMap<ResolvedLayer, { h: number; widest: number }>();

/**
 * Automatic checks on a page or a design node. One issue per node per code, in paint order. Advisory ones (worth
 * a look, not a failure) only when asked for. A layer inside an
 * instance is reported by its NodeAddr, which `set` accepts.
 */
export function lint(
  input: Doc,
  target: Id,
  env: Env,
  opts: { advisory?: boolean; a11yUpTo?: number } = {},
): readonly LintIssue[] {
  const doc = resolveDoc(input);
  const first = evaluate(doc, target, 0, env);
  const { layers } = first;
  const issues: LintIssue[] = [];
  const seen = new Set<string>();
  const report = (l: ResolvedLayer, code: LintCode, message: string) => {
    if (seen.has(`${l.addr} ${code}`)) return;
    seen.add(`${l.addr} ${code}`);
    issues.push({ code, id: l.addr as Id, message, rect: l.rect });
  };
  const name = (id: Id) => JSON.stringify(doc.nodes.get(id)?.name ?? id);
  const rules = brandOf(input);

  const scene = sceneOf(doc, target);
  const duration = scene ? ({ ...DEFAULTS.scene, ...scene.props } as { duration: number }).duration : 0;
  if (scene?.id === target && duration > MAX_EXPORT_SECONDS)
    issues.push({
      code: "export-limit",
      id: target,
      message: `it lasts ${duration} s and a video export takes at most ${MAX_EXPORT_SECONDS} s`,
      rect: { x: 0, y: 0, w: first.size.w, h: first.size.h },
    });
  // in a scene, overflow and overlap are judged between layers seen at the same moment (eval friction 12), each
  // where it rests: one a block is moving, or that is in something a block is moving, is on its way (M19)
  const tracks = scene ? tracksOf(doc, scene.id) : [];
  // the film's framing: how much of each device the camera leaves out, and moments the picture shows nothing
  const framed = scene?.id === target ? new Map<string, [number, number, boolean][]>() : undefined;
  const empty: number[] = [];
  const cutText = new Map<string, number[]>();
  for (const t of scene ? momentsOf(doc, scene, duration) : [0]) {
    const at = t === 0 ? first : evaluate(doc, target, t, env);
    const now = at.layers;
    if (framed && at.stage) {
      const outs = outOfPicture(at.stage, first.size.w / first.size.h);
      for (const { addr, out, spans } of outs)
        framed.set(addr, [...(framed.get(addr) ?? []), [t, out, spans]]);
      if (outs.every((o) => o.out > 0.98) && !now.some((l) => l.opacity > SHOWN)) empty.push(t);
    }
    const moving = new Set<string>();
    for (const { target: on, blocks } of tracks)
      for (const b of blocks) {
        const span = { ...DEFAULTS.block, ...b.props } as { t0: number; t1: number };
        if (span.t0 < t && t < span.t1) moving.add(on);
      }
    const rests = (id: Id) => {
      if (!moving.size) return true;
      for (let n = doc.nodes.get(id); n; n = n.parent ? doc.nodes.get(n.parent) : undefined)
        if (moving.has(n.id)) return false;
      return true;
    };
    placement(now, (l) => (!scene || l.opacity > SHOWN) && rests(l.addr as Id));
    // a text the scene's edge cuts while it rests: a headline half out of the picture
    if (framed)
      for (const l of now) {
        const r = l.rect;
        const { w, h } = first.size;
        const inside = r.x >= -SLACK && r.y >= -SLACK && r.x + r.w <= w + SLACK && r.y + r.h <= h + SLACK;
        const gone = r.x >= w || r.y >= h || r.x + r.w <= 0 || r.y + r.h <= 0;
        if (l.text && l.opacity > SHOWN && !inside && !gone && rests(l.addr as Id))
          cutText.set(l.addr, [...(cutText.get(l.addr) ?? []), t]);
      }
  }

  if (framed && opts.advisory) {
    const whole = { x: 0, y: 0, w: first.size.w, h: first.size.h };
    const sec = (t: number) => Math.round(t * 10) / 10;
    const span = (ts: number[]) => `${sec(ts[0] as number)}–${sec(ts.at(-1) as number)} s`;
    for (const [addr, outs] of framed) {
      // slipping off an edge for a second or more reads as a mistake; a close-up (it spans the picture) is meant
      const off = outs.filter(([, out, spans]) => out > 0.1 && out <= 0.98 && !spans);
      const cut = off.map(([t]) => t);
      if (cut.length && (cut.at(-1) as number) - (cut[0] as number) >= 1) {
        const most = Math.round(100 * Math.max(...off.map(([, out]) => out)));
        issues.push({
          code: "framing",
          id: addr as Id,
          advisory: true,
          message: `the camera leaves up to ${most}% of it out of the picture at ${span(cut)}; frame it whole (suggest_camera) or close in until it fills the picture`,
          rect: whole,
        });
      }
    }
    for (const [addr, ts] of cutText)
      issues.push({
        code: "framing",
        id: addr as Id,
        advisory: true,
        message: `the edge of the picture cuts this text at ${span(ts)}`,
        rect: whole,
      });
    if (empty.length)
      issues.push({
        code: "framing",
        id: target,
        advisory: true,
        message: `the picture shows nothing at ${span(empty)}: no device in view and no layer`,
        rect: whole,
      });
  }

  /**
   * Overflow and overlap among the layers on screen together that `judged` takes. On a page, what an auto layout
   * places is judged whole: a clip that hides it there is a mistake or a scroll. Any other layer is judged by the
   * part of it its clips leave, and not at all where they cut it all away (M19: a highlight's text before it opens).
   */
  function placement(now: readonly ResolvedLayer[], judged: (l: ResolvedLayer) => boolean) {
    const on: Seen[] = [];
    const bySource = new Map<string, ResolvedLayer>();
    now.forEach((l, at) => {
      if (!judged(l)) return;
      bySource.set(l.addr, l);
      const flows = inFlow(doc, l.addr as Id);
      const box = flows && !scene ? l.rect : drawnOf(l);
      if (box) on.push({ l, box, flows, at });
    });
    /** The layer of the nearest frame above `id`, no higher than the target. */
    const frameOf = (id: Id): ResolvedLayer | undefined => {
      for (let n = doc.nodes.get(id); n && n.id !== target && n.parent; ) {
        n = doc.nodes.get(n.parent);
        if (n?.kind === "frame") return bySource.get(n.id);
      }
      return;
    };
    // texts placed so far, by the 256 px cells of a grid their bounds touch, so each text is held only against its
    // neighbours (eval friction 3: every text against every other is 12 million checks on a board of 5,000)
    const cells = new Map<string, number[]>();
    const texts: Seen[] = [];
    const cellsOf = (r: Rect) => {
      const keys: string[] = [];
      const [x0, x1] = [Math.floor(r.x / CELL), Math.floor((r.x + r.w) / CELL)];
      const [y0, y1] = [Math.floor(r.y / CELL), Math.floor((r.y + r.h) / CELL)];
      // a text larger than the grid is many cells; past 64 of them, one cell for all such texts is cheaper
      if ((x1 - x0 + 1) * (y1 - y0 + 1) > 64) return ["big"];
      for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) keys.push(`${x} ${y}`);
      return keys;
    };
    const meet = (o: Rect, l: Rect): Rect | undefined => {
      const x = Math.max(o.x, l.x);
      const y = Math.max(o.y, l.y);
      const w = Math.min(o.x + o.w, l.x + l.w) - x;
      const h = Math.min(o.y + o.h, l.y + l.h) - y;
      return w > SLACK && h > SLACK ? { x, y, w, h } : undefined;
    };
    // the layers that can hide what is under them, in paint order: found once, when a first overlap needs them
    let covers: { l: ResolvedLayer; at: number }[] | undefined;
    const covered = (r: Rect, after: number) => {
      covers ??= now.flatMap((l, at) => (opaque(l) ? [{ l, at }] : []));
      return covers.some((c) => c.at > after && hides(c.l, r));
    };
    for (const one of on) {
      const { l, box } = one;
      const frame = frameOf(l.addr as Id);
      if (frame) {
        // what an auto layout places must fit, clipped or not; what is placed by hand may bleed out under a clip
        const a = one.flows ? l.rect : box;
        const b = frame.rect;
        const over = Math.max(b.x - a.x, b.y - a.y, a.x + a.w - (b.x + b.w), a.y + a.h - (b.y + b.h));
        if (over > SLACK)
          report(l, "overflow", `reaches ${px(over)} outside its frame ${name(frame.source)}`);
      }
      if (!l.text) continue;
      // the earliest text it overlaps where no opaque layer painted after that text hides where they meet, as when
      // every earlier text was checked in order; a big text meets them all
      const mine = cellsOf(box);
      const near =
        mine[0] === "big" ? [...cells.values()] : [...mine, "big"].map((key) => cells.get(key) ?? []);
      const hits = near.flatMap((list) =>
        list.flatMap((i) => {
          const both = meet((texts[i] as Seen).box, box);
          return both ? [{ i, both }] : [];
        }),
      );
      let first: Seen | undefined;
      for (const { i, both } of hits.sort((a, b) => a.i - b.i)) {
        const under = texts[i] as Seen;
        if (covered(both, under.at)) continue;
        first = under;
        break;
      }
      if (first) report(l, "overlap", `overlaps the text ${name(first.l.source)}`);
      texts.push(one);
      for (const key of mine) {
        const list = cells.get(key);
        if (list) list.push(texts.length - 1);
        else cells.set(key, [texts.length - 1]);
      }
    }
  }

  const orphans = new Map<string, string[]>();
  for (const o of orphansOf(doc)) orphans.set(o.id, [...(orphans.get(o.id) ?? []), o.message]);
  for (const l of layers) {
    const lost = orphans.get(l.addr);
    if (lost) report(l, "orphan", lost.join("; "));
    if (l.text) {
      let needs = needsOf.get(l);
      if (!needs) {
        const m = env.text.measure(l.text, l.size.w);
        needs = { h: m.h, widest: Math.max(0, ...m.lines.map((line) => line.w)) };
        needsOf.set(l, needs);
      }
      const { widest } = needs;
      if (needs.h > l.size.h + SLACK)
        report(l, "clipped-text", `its lines need ${px(needs.h)} of height and the box is ${px(l.size.h)}`);
      else if (widest > l.size.w + SLACK)
        report(l, "clipped-text", `a line is ${px(widest)} wide and the box is ${px(l.size.w)}`);
      if (!env.text.families.includes(l.text.font))
        report(
          l,
          "missing-font",
          `font "${l.text.font}" is not bundled; ${env.text.families[0]} is drawn instead`,
        );
    }
    if (l.kind === "rect" && !l.style.fills.length && !l.style.strokes.length && !l.style.shadows.length) {
      const n = doc.nodes.get(l.addr as Id);
      const parent = n?.parent ? doc.nodes.get(n.parent) : undefined;
      const flow = parent?.kind === "frame" && ["row", "column"].includes(String(parent.props.layout));
      // advisory, yet reported on apply too: the agent that adds a spacer is the one to hear of it (M12 brief 2).
      // An empty frame with an auto layout of its own is a cell or a container to fill (M19: a rota's empty days)
      const cell = (n?.props.layout ?? "none") !== "none";
      if (n?.kind === "frame" && flow && !cell && !n.props.absolute && !childrenOf(doc, n.id).length)
        if (!seen.has(`${l.addr} spacer`)) {
          seen.add(`${l.addr} spacer`);
          issues.push({
            code: "spacer",
            id: l.addr as Id,
            message: `an empty frame in the auto layout of ${name(parent.id)} only takes space`,
            rect: l.rect,
            advisory: true,
          });
        }
    }
    for (const paint of [...l.style.fills, ...l.style.strokes])
      if (paint.kind === "image" && !env.assets.size(paint.asset)) {
        report(l, "missing-asset", `no usable image asset ${paint.asset.slice(0, 12)}… beside the file`);
        break;
      }
  }
  const checked = layers.length <= (opts.a11yUpTo ?? Number.POSITIVE_INFINITY);
  const brand = rules ? brandOfLayers(input, rules, doc, target, layers) : [];
  const ends = rules && scene ? brandAtEnds(input, rules, doc, scene.id, target, env, layers, checked) : [];
  for (const b of [...brand, ...ends])
    if (!seen.has(`${b.id} ${b.code}`)) {
      seen.add(`${b.id} ${b.code}`);
      issues.push(b);
    }
  const whole = { x: 0, y: 0, w: first.size.w, h: first.size.h };
  for (const a of checked ? a11y(input, doc, target, layers, first.background, rules?.contrast) : []) {
    if (a.advisory && !opts.advisory) continue;
    const at = a.layer ?? layers.find((l) => l.addr === a.id);
    const key = `${at?.addr ?? a.id} ${a.code}`;
    if (seen.has(key)) continue;
    seen.add(key);
    issues.push({
      code: a.code,
      id: (at?.addr ?? a.id) as Id,
      message: a.message,
      rect: at?.rect ?? whole,
      ...(a.advisory ? { advisory: true as const } : {}),
    });
  }
  if (opts.advisory && !scene) issues.push(...raggedEdges(doc, target, layers));
  // a code a node lists in intended is its design, not a mistake (M19); a component's mark holds for its instances
  const kept = issues.filter((i) => {
    const meant = doc.nodes.get(i.id)?.props.intended;
    return !(Array.isArray(meant) && meant.includes(i.code));
  });
  // in paint order, as before; the scene's own issue first
  if (kept.length < 2) return kept;
  const order = new Map(layers.map((l, i) => [l.addr, i]));
  return kept.sort((a, b) => (order.get(a.id) ?? -1) - (order.get(b.id) ?? -1));
}

/**
 * Only the brand issues of a page or a design node (none without rules): what an apply compares before and after,
 * at a fraction of a whole lint. Contrast is checked as lint checks it, up to `a11yUpTo` layers.
 */
export function brandLint(
  input: Doc,
  target: Id,
  env: Env,
  opts: { a11yUpTo?: number } = {},
): readonly LintIssue[] {
  const rules = brandOf(input);
  if (!rules) return [];
  const doc = resolveDoc(input);
  const { layers, background } = evaluate(doc, target, 0, env);
  const out = [...brandOfLayers(input, rules, doc, target, layers)];
  const checked = layers.length <= (opts.a11yUpTo ?? Number.POSITIVE_INFINITY);
  if (rules.contrast && checked)
    for (const a of a11y(input, doc, target, layers, background, rules.contrast))
      if (a.code === "brand-contrast" && a.layer)
        out.push({ code: a.code, id: a.layer.addr as Id, message: a.message, rect: a.layer.rect });
  const scene = sceneOf(doc, target);
  if (!scene) return out;
  const seen = new Set(out.map((i) => `${i.id} ${i.code}`));
  for (const i of brandAtEnds(input, rules, doc, scene.id, target, env, layers, checked))
    if (!seen.has(`${i.id} ${i.code}`)) {
      seen.add(`${i.id} ${i.code}`);
      out.push(i);
    }
  return out;
}

/** What a block's property can take off brand. Not the grid: it reads a node's own x, y, w and h, as laid out. */
const BLOCK_CODES: Readonly<Record<string, readonly BrandCode[]>> = {
  fills: ["brand-colour", "brand-contrast"],
  strokes: ["brand-colour"],
  runs: ["brand-colour", "brand-type", "brand-contrast"],
  size: ["brand-type", "brand-contrast"],
  weight: ["brand-type", "brand-contrast"],
  // a text hidden at t = 0 is first drawn when one of these ends
  visible: ["brand-contrast"],
  opacity: ["brand-contrast"],
};
const NOWHERE: Rect = { x: 0, y: 0, w: 0, h: 0 };
const under = (doc: Doc, id: Id, target: Id) => {
  for (let n = doc.nodes.get(id); n; n = n.parent ? doc.nodes.get(n.parent) : undefined)
    if (n.id === target) return true;
  return false;
};
const BEFORE = 1e-6; // seconds: just before a later block takes a track over, its value is this block's end
const atEnds = new WeakMap<Doc, Map<string, readonly LintIssue[]>>();
/**
 * The brand issues a scene's blocks bring, past what t = 0 shows. Colour and type are read from each block's own
 * `from` and `to`, so no later block on the track hides one, an end past the scene's duration counts, and a layer
 * on a frame a device shows is read too (only for the scene itself, as `target`). A tween between two ends on
 * brand is on brand, though halfway it is a blend. Contrast needs what is under a text, so it is read at the
 * moments the block's own ends are drawn, for the block's target only.
 * shortcut: a block on a background, or on a device's screen, is not read for the contrast of the texts over it;
 * read every text at a colour block's ends if a brand ever needs that
 */
function brandAtEnds(
  input: Doc,
  rules: Brand,
  doc: Doc,
  scene: Id,
  target: Id,
  env: Env,
  layers: readonly ResolvedLayer[],
  contrast: boolean,
): readonly LintIssue[] {
  const key = `${target} ${contrast}`;
  const known = atEnds.get(input)?.get(key);
  if (known) return known;
  const value = brandOfValue(rules);
  const rest = new Map<string, ResolvedLayer>();
  for (const l of layers) rest.set(l.addr, l);
  const out: LintIssue[] = [];
  const seen = new Set<string>();
  const add = (code: BrandCode, id: string, rect: Rect, message: string) => {
    if (seen.has(`${id} ${code}`)) return;
    seen.add(`${id} ${code}`);
    out.push({ code, id: id as Id, message, rect });
  };
  const when = new Map<number, Set<string>>(); // contrast: the texts to read at each moment
  for (const { target: on, prop, blocks } of tracksOf(doc, scene)) {
    const codes = BLOCK_CODES[prop];
    const l = rest.get(on);
    // a layer not drawn at t = 0 is still read if it is under `target`
    if (!codes || (!l && target !== scene && !under(doc, on, target))) continue;
    const text = doc.nodes.get(on)?.kind === "text";
    blocks.forEach((b, i) => {
      const p = { ...DEFAULTS.block, ...b.props } as { t0: number; t1: number; from?: unknown; to?: unknown };
      for (const end of ["from", "to"] as const)
        if (p[end] !== undefined)
          for (const f of value(prop, p[end], text))
            add(f.code, on, l?.rect ?? NOWHERE, `${end} of block ${JSON.stringify(b.name)}: ${f.message}`);
      if (!contrast || !rules.contrast || !text || !codes.includes("brand-contrast")) return;
      const next = blocks[i + 1];
      const t0 = next === undefined ? undefined : ({ ...DEFAULTS.block, ...next.props } as { t0: number }).t0;
      const ends = [
        ...(p.from !== undefined && (t0 === undefined || t0 > p.t0) ? [p.t0] : []),
        t0 === undefined || t0 > p.t1 ? p.t1 : t0 - BEFORE,
      ];
      for (const t of ends) if (t >= p.t0) when.set(t, (when.get(t) ?? new Set()).add(on));
    });
  }
  for (const [t, ons] of when) {
    const now = evaluate(doc, target, t, env);
    for (const a of a11y(input, doc, target, now.layers, now.background, rules.contrast))
      if (a.code === "brand-contrast" && a.layer && ons.has(a.layer.addr))
        add(a.code, a.layer.addr, a.layer.rect, `at ${Math.round(t * 1000) / 1000} s: ${a.message}`);
  }
  atEnds.set(input, (atEnds.get(input) ?? new Map<string, readonly LintIssue[]>()).set(key, out));
  return out;
}

/**
 * Colour, type and grid issues, by document and target. A document never changes, and an apply reads the one it
 * made twice (what it adds, then its lint), and the next apply reads it as its before.
 */
const ofLayers = new WeakMap<Doc, Map<Id, readonly LintIssue[]>>();
/**
 * The last pass on each target, by rules: evaluate hands back the same layer object for a node that did not
 * change, so a layer at the same place keeps its answer (on a board of 50,000, checking every layer is 8 ms).
 * The grid rule also reads the parent (auto layout places x and y), so its node must be the same object too.
 */
const lastPass = new WeakMap<
  Brand,
  Map<Id, { layers: readonly ResolvedLayer[]; ups: readonly unknown[]; found: readonly Answer[] }>
>();
/** One layer's brand issues. */
type Answer = ReturnType<ReturnType<typeof brandCheck>>;
function brandOfLayers(
  input: Doc,
  rules: Brand,
  doc: Doc,
  target: Id,
  layers: readonly ResolvedLayer[],
): readonly LintIssue[] {
  const known = ofLayers.get(input)?.get(target);
  if (known) return known;
  const brand = brandCheck(rules);
  const passes = lastPass.get(rules) ?? new Map();
  lastPass.set(rules, passes);
  const last = passes.get(target);
  const found: Answer[] = [];
  const ups: unknown[] = [];
  const out: LintIssue[] = [];
  layers.forEach((l, i) => {
    const parent = doc.nodes.get(l.addr as Id)?.parent;
    const up = parent ? doc.nodes.get(parent) : undefined;
    ups.push(up);
    const f = last?.layers[i] === l && last.ups[i] === up ? (last.found[i] as Answer) : brand(doc, l);
    found.push(f);
    for (const b of f) out.push({ ...b, id: l.addr as Id, rect: l.rect });
  });
  passes.set(target, { layers, ups, found });
  ofLayers.set(input, (ofLayers.get(input) ?? new Map<Id, readonly LintIssue[]>()).set(target, out));
  return out;
}

/**
 * A centred column whose left-aligned texts start at three or more places: children of different widths, each
 * centred, so the reading edge zigzags (the production benchmark's Journal page). Centred text is a centred
 * composition, not this; nor is a column whose children share a left edge.
 */
function raggedEdges(doc: Doc, target: Id, layers: readonly ResolvedLayer[]): LintIssue[] {
  const byAddr = new Map(layers.map((l) => [l.addr, l]));
  const out: LintIssue[] = [];
  const leftOf = (id: Id): number | undefined => {
    let left: number | undefined;
    const stack = [id];
    for (let at = stack.pop(); at; at = stack.pop()) {
      const n = doc.nodes.get(at);
      const l = byAddr.get(at);
      if (n?.kind === "text" && l?.text && (n.props.align ?? "left") === "left")
        left = Math.min(left ?? l.rect.x, l.rect.x);
      stack.push(...childrenOf(doc, at).map((c) => c.id));
    }
    return left;
  };
  const walk = (id: Id) => {
    const n = doc.nodes.get(id);
    if (!n) return;
    const kids = childrenOf(doc, id);
    if (
      n.kind === "frame" &&
      n.props.layout === "column" &&
      n.props.crossAlign === "center" &&
      kids.length >= 3
    ) {
      const lefts: number[] = [];
      for (const k of kids) {
        const x = leftOf(k.id);
        if (x !== undefined && !lefts.some((v) => Math.abs(v - x) <= 2)) lefts.push(x);
      }
      const box = byAddr.get(id)?.rect ?? layers.find((l) => l.addr === kids[0]?.id)?.rect;
      if (lefts.length >= 3 && box)
        out.push({
          code: "ragged-edge",
          id,
          advisory: true,
          message: `its left-aligned texts start at ${lefts.length} places (${lefts
            .sort((a, b) => a - b)
            .map((x) => `${Math.round(x)}px`)
            .join(", ")}): give them one width, or start-align the column (crossAlign start)`,
          rect: box,
        });
    }
    for (const k of kids) walk(k.id);
  };
  walk(target);
  return out;
}
