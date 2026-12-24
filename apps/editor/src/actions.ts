import { childrenOf, type Doc, detachOps, type Id, type Op, type Place, staggerOps } from "@klein/core";
import { type Preset, presets } from "@klein/tokens";
import type { CanvasView } from "./canvas.ts";
import { copyData, pasteOps } from "./clipboard.ts";
import type { DocClient, Edit } from "./doc-client.ts";
import { keyFor } from "./keymap.ts";
import { type Align, alignOps, distributeOps, duplicateOps, outermost, wrapOps } from "./manip.ts";
import { chips } from "./model.ts";
import { splitLinesOps } from "./motion.ts";
import type { Store, Tool } from "./store.ts";
import { pushOps } from "./system.ts";

/**
 * Everything the person can ask for by name: the command palette lists these, the canvas runs them from their
 * keys, and the panels' buttons call the same ones. One list, so the three never disagree.
 */
export type Action = {
  id: string;
  title: string;
  /** More words the palette finds it by, beside its title. */
  words?: string;
  group: "Edit" | "Arrange" | "Tools" | "View" | "Review";
  /** The first of its keys, as shown: "Ctrl+D", "Shift+A", "Alt+W", "V". Ctrl also means Cmd. */
  keys?: string;
  /** The key is listened for somewhere else (the canvas, the window): it is shown here, not run from here. */
  elsewhere?: true;
  enabled: boolean;
  run(): void;
};
export type ActionContext = {
  client: DocClient;
  store: Store;
  canvas: CanvasView | null;
  travel(way: "undo" | "redo"): void;
  onError(message: string): void;
  /** Shows a frame in Present, its prototype links live. */
  present(frame: Id): void;
  /** Opens the person's settings: accent and backdrop. "keys": at the list of shortcuts. */
  settings(at?: "keys"): void;
  /** Puts the panels as one of the layout presets has them. */
  layout(preset: Preset): void;
  /** A guest let in by `klein share` (M20): what only the owner may do is not offered. */
  guest?: boolean;
};

/** The owner's alone (M20): an export, the approvals setting, and an image, which is a file sent to the daemon. */
const OWNERS: ReadonlySet<string> = new Set(["export", "approvals", "tool-image"]);

const SHAPES: ReadonlySet<string> = new Set(["rect", "ellipse", "line", "path"]);
const TOOLS: readonly (readonly [Tool, string])[] = [
  ["move", "Move"],
  ["frame", "Frame"],
  ["rect", "Rectangle"],
  ["ellipse", "Ellipse"],
  ["line", "Line"],
  ["pen", "Pen"],
  ["text", "Text"],
  ["image", "Image"],
  ["hand", "Hand"],
];
const ALIGN: readonly (readonly [Align, string])[] = [
  ["left", "Align left"],
  ["centerX", "Align horizontal centres"],
  ["right", "Align right"],
  ["top", "Align top"],
  ["centerY", "Align vertical centres"],
  ["bottom", "Align bottom"],
];

/** What Present starts on: the frame on a page that holds the selection, else the page's first frame. */
export function presentedFrame(doc: Doc, selected: Id | null, page: Id | null): Id | null {
  for (let n = selected ? doc.nodes.get(selected) : undefined; n; n = doc.nodes.get(n.parent as Id))
    if (n.kind === "frame" && doc.nodes.get(n.parent as Id)?.kind === "page") return n.id;
  if (!page || doc.nodes.get(page)?.kind !== "page") return null;
  return childrenOf(doc, page).find((n) => n.kind === "frame")?.id ?? null;
}

/** Where pasted layers go: into the one selected frame, else beside the selection, else onto the page. */
function pastePlace(ctx: ActionContext): Place | null {
  const { doc } = ctx.client;
  const { selection, page } = ctx.store.get();
  if (!doc || !page) return null;
  const first = selection.length === 1 ? doc.nodes.get(selection[0] as Id) : undefined;
  if (first?.kind === "frame") return { parent: first.id };
  const beside = selection[0] ? doc.nodes.get(selection[0]) : undefined;
  return { parent: beside?.parent ?? page };
}

/** Clipboard text arriving at the canvas: Klein's own layers, or words that become a text layer. */
export function paste(ctx: ActionContext, text: string): void {
  const at = pastePlace(ctx);
  const { doc } = ctx.client;
  if (!at || !doc || !text || ctx.store.get().peek) return;
  const layers = pasteOps(text, at);
  if (layers) {
    const name = layers.refs.length === 1 ? (layers.ops[0] as { name?: string }).name : undefined;
    run(ctx, `Paste ${name ?? `${layers.refs.length} layers`}`, layers.ops, layers.refs);
    return;
  }
  const view = ctx.canvas?.viewport();
  const onPage = at.parent === ctx.store.get().page && view;
  const words = text.slice(0, 20_000);
  run(
    ctx,
    "Paste text",
    [
      {
        op: "create",
        ref: "$new",
        kind: "text",
        name: words.trim().split("\n")[0]?.slice(0, 32) || "Text",
        at,
        props: {
          content: words,
          ...(onPage ? { x: Math.round(view.x + view.w / 2), y: Math.round(view.y + view.h / 2) } : {}),
        },
      },
    ],
    ["$new"],
  );
}

/** The selection as clipboard text, or "" when there is none. */
export const copy = (ctx: ActionContext): string => {
  const { doc } = ctx.client;
  const { selection } = ctx.store.get();
  return doc && selection.length ? copyData(doc, selection) : "";
};

/** One change by the person; what it made, by these refs, becomes the selection. */
function run(ctx: ActionContext, label: string, ops: Op[], select: readonly string[] = []): void {
  if (!ops.length) return;
  ctx.client.apply(label, ops).then((r: Edit) => {
    if (!r.ok) return ctx.onError(r.message ?? "That could not be done");
    const made = select.flatMap((ref) => r.refs?.[ref] ?? []);
    if (made.length) ctx.store.set({ selection: made, tool: "move" });
  });
}

/** Another page or scene shown: nothing of the one left stays selected or playing. */
export const goTo = (page: Id) => ({
  page,
  selection: [],
  block: null,
  t: 0,
  playing: false,
  exporting: 0,
});

export function actions(ctx: ActionContext): Action[] {
  const { client, store, canvas } = ctx;
  const { doc } = client;
  const state = store.get();
  const live = client.status === "live" && !state.peek && !!doc;
  const chosen = doc ? outermost(doc, state.selection) : [];
  /** A frame on a page, alone in the selection: what "Show on a phone" puts on a phone's screen. */
  const only = chosen.length === 1 && doc ? doc.nodes.get(chosen[0] as Id) : undefined;
  const pushed = doc && only?.kind === "instance" ? pushOps(doc, only) : [];
  /** The selected rects, ellipses, lines and paths: what booleans, outline and flatten take. */
  const shapes = chosen.filter((id) => SHAPES.has(doc?.nodes.get(id)?.kind ?? "page"));
  const presented = doc ? presentedFrame(doc, chosen[0] ?? null, state.page) : null;
  const pages = doc ? childrenOf(doc, doc.root).filter((p) => p.kind === "page" || p.kind === "scene") : [];
  const scene =
    pages.find((p) => p.id === state.page && p.kind === "scene") ?? pages.find((p) => p.kind === "scene");
  const shownOnPhone =
    only?.kind === "frame" && doc?.nodes.get(only.parent as Id)?.kind === "page" ? only : null;
  /** What "Stagger in" would bring in: a text's lines, one layer's children, or the selected layers. */
  const staggered = ((): { ops: Op[]; targets: (Id | `$${string}`)[] } | null => {
    if (!doc || !state.page || doc.nodes.get(state.page)?.kind !== "scene") return null;
    const one = chosen.length === 1 ? (chosen[0] as Id) : null;
    const split = one ? splitLinesOps(doc, one) : null;
    if (split) return { ops: split.ops, targets: split.lines };
    const targets = one ? childrenOf(doc, one).map((n) => n.id) : chosen;
    return targets.length > 1 ? { ops: [], targets } : null;
  })();
  const nodes = chosen.flatMap((id) => doc?.nodes.get(id) ?? []);
  const name = nodes.length === 1 ? (nodes[0]?.name ?? "layer") : `${nodes.length} layers`;
  const some = live && nodes.length > 0;
  const parent = nodes[0]?.parent ?? null;
  const siblings = nodes.every((n) => n.parent === parent);
  const items = () => canvas?.items(chosen) ?? [];
  const frame =
    parent && doc?.nodes.get(parent)?.kind === "frame" ? canvas?.layerOf(parent)?.rect : undefined;
  const waiting = chips(client.history, state.accepted).filter((c) => c.state === "applied");
  const frameName = () => {
    let most = 0;
    for (const n of doc?.nodes.values() ?? []) {
      const m = /^Frame (\d+)$/.exec(n.name);
      if (m) most = Math.max(most, Number(m[1]));
    }
    return `Frame ${most + 1}`;
  };

  const list: Action[] = [
    {
      id: "undo",
      title: "Undo",
      group: "Edit",
      elsewhere: true,
      enabled: live,
      run: () => ctx.travel("undo"),
    },
    {
      id: "redo",
      title: "Redo",
      group: "Edit",
      elsewhere: true,
      enabled: live,
      run: () => ctx.travel("redo"),
    },
    {
      id: "new-scene",
      title: "New scene",
      group: "Edit",
      enabled: live,
      run: () => {
        if (!doc) return;
        const n = childrenOf(doc, doc.root).filter((s) => s.kind === "scene").length + 1;
        client
          .apply("New scene", [
            { op: "create", ref: "$scene", kind: "scene", name: `Scene ${n}`, at: { parent: doc.root } },
          ])
          .then((r) => {
            const made = r.refs?.$scene;
            if (made) store.set({ page: made, selection: [], block: null, t: 0, playing: false });
            else ctx.onError(r.message ?? "The scene could not be made");
          });
      },
    },
    {
      id: "show-on-phone",
      title: "Show on a phone",
      group: "Edit",
      enabled: live && shownOnPhone !== null,
      run: () => {
        if (!doc || !shownOnPhone) return;
        const n = childrenOf(doc, doc.root).filter((s) => s.kind === "scene").length + 1;
        const ops: Op[] = [
          {
            op: "create",
            ref: "$scene",
            kind: "scene",
            name: `${shownOnPhone.name} on a phone`.slice(0, 60) || `Scene ${n}`,
            at: { parent: doc.root },
            props: { background: "#0E0F12" },
          },
          { op: "create", ref: "$stage", kind: "stage", name: "Stage", at: { parent: "$scene" } },
          {
            op: "create",
            ref: "$camera",
            kind: "camera",
            name: "Camera",
            at: { parent: "$stage" },
            props: { position: [0, 0, 62] },
          },
          {
            op: "create",
            kind: "device",
            name: "Phone",
            at: { parent: "$stage" },
            props: { model: "phone", screen: shownOnPhone.id },
          },
        ];
        client.apply("Show on a phone", ops).then((r) => {
          const scene = r.refs?.$scene;
          const camera = r.refs?.$camera;
          if (scene && camera)
            store.set({ page: scene, selection: [camera], block: null, t: 0, playing: false });
          else ctx.onError(r.message ?? "The scene could not be made");
        });
      },
    },
    {
      id: "stagger",
      title: "Stagger in",
      group: "Edit",
      enabled: live && staggered !== null,
      run: () => {
        if (!doc || !state.page || !staggered) return;
        const ops = [...staggered.ops, ...staggerOps(doc, state.page, staggered.targets, state.t)];
        run(ctx, `Stagger in ${staggered.targets.length} layers`, ops, []);
      },
    },
    {
      id: "duplicate",
      title: "Duplicate",
      group: "Edit",
      enabled: some,
      run: () => {
        const d = duplicateOps(nodes.flatMap((n) => (n.parent ? { id: n.id, parent: n.parent } : [])));
        run(ctx, `Duplicate ${name}`, d.ops, d.refs);
      },
    },
    {
      id: "cut",
      title: "Cut",
      group: "Edit",
      enabled: some,
      // browsers send no cut event where nothing can be typed, so this one writes the clipboard itself;
      // nothing is deleted unless the copy got there
      run: () =>
        navigator.clipboard.writeText(copy(ctx)).then(
          () =>
            run(
              ctx,
              `Cut ${name}`,
              nodes.map((n) => ({ op: "delete", id: n.id })),
            ),
          () => ctx.onError("The browser did not let Klein use the clipboard, so nothing was cut"),
        ),
    },
    {
      id: "delete",
      title: "Delete",
      group: "Edit",
      elsewhere: true,
      enabled: some,
      run: () =>
        run(
          ctx,
          `Delete ${name}`,
          nodes.map((n) => ({ op: "delete", id: n.id })),
        ),
    },
    {
      id: "select-all",
      title: "Select all on this page",
      group: "Edit",
      elsewhere: true,
      enabled: !!doc && !!state.page,
      run: () => doc && state.page && store.set({ selection: childrenOf(doc, state.page).map((n) => n.id) }),
    },
    {
      id: "edit-text",
      title: "Edit text",
      group: "Edit",
      keys: "Enter",
      elsewhere: true,
      enabled: live && nodes.length === 1 && nodes[0]?.kind === "text",
      run: () => nodes[0] && canvas?.editText(nodes[0].id, { all: true }),
    },
    ...ALIGN.map(
      ([how, title]): Action => ({
        id: `align-${how}`,
        title,
        group: "Arrange",
        // several line up with each other; one lines up with the frame it is in
        enabled: some && (nodes.length > 1 || !!frame),
        run: () => run(ctx, title, alignOps(items(), how, frame)),
      }),
    ),
    ...(["x", "y"] as const).map(
      (axis): Action => ({
        id: `distribute-${axis}`,
        title: axis === "x" ? "Distribute horizontally" : "Distribute vertically",
        group: "Arrange",
        enabled: live && nodes.length > 2,
        run: () =>
          run(
            ctx,
            axis === "x" ? "Distribute horizontally" : "Distribute vertically",
            distributeOps(items(), axis),
          ),
      }),
    ),
    {
      id: "wrap",
      title: "Add auto layout",
      group: "Arrange",
      enabled: some && siblings && !!parent,
      run: () => {
        const first = parent && doc ? childrenOf(doc, parent).find((n) => chosen.includes(n.id)) : undefined;
        if (!parent || !first) return;
        run(ctx, "Add auto layout", wrapOps(items(), { parent, before: first.id }, frameName()), ["$new"]);
      },
    },
    ...TOOLS.map(
      ([tool, title]): Action => ({
        id: `tool-${tool}`,
        title: `${title} tool`,
        group: "Tools",
        enabled: !state.peek,
        run: () => store.set({ tool }),
      }),
    ),
    {
      id: "present",
      title: "Present",
      group: "View",
      enabled: !!presented,
      run: () => presented && ctx.present(presented),
    },
    {
      id: "settings",
      title: "Settings…",
      words: "preferences accent backdrop layout",
      group: "View",
      enabled: true,
      run: () => ctx.settings(),
    },
    {
      id: "shortcuts",
      title: "Keyboard shortcuts",
      words: "help keys",
      group: "View",
      elsewhere: true, // the window hears it (app.tsx), so it works from a panel too
      enabled: true,
      run: () => ctx.settings("keys"),
    },
    {
      id: "export",
      title: "Export…",
      words: "video mp4 gif film render",
      group: "View",
      // a scene is what the dialog exports: the one shown, or else the document's first
      enabled: !!scene && !state.peek,
      run: () =>
        scene &&
        store.set({
          ...(scene.id === state.page ? {} : goTo(scene.id)),
          exporting: store.get().exporting + 1,
        }),
    },
    ...pages
      .filter((p) => p.id !== state.page)
      .map(
        (p): Action => ({
          id: `page-${p.id}`,
          title: `Go to page ${p.name}`,
          words: p.kind === "scene" ? "scene" : "",
          group: "View",
          enabled: true,
          run: () => store.set(goTo(p.id)),
        }),
      ),
    ...(Object.keys(presets) as Preset[]).map(
      (p): Action => ({
        id: `layout-${p}`,
        title: `Layout: ${p[0]?.toUpperCase()}${p.slice(1)}`,
        group: "View",
        enabled: true,
        run: () => ctx.layout(p),
      }),
    ),
    {
      id: "zoom-fit",
      title: "Zoom to fit",
      group: "View",
      enabled: !!canvas,
      run: () => canvas?.fit(),
    },
    {
      id: "zoom-selection",
      title: "Zoom to selection",
      group: "View",
      enabled: !!canvas && state.selection.length > 0,
      run: () => canvas?.reveal(state.selection, true),
    },
    {
      id: "zoom-100",
      title: "Zoom to 100%",
      group: "View",
      enabled: !!canvas,
      run: () => canvas?.zoomTo(1),
    },
    {
      id: "zoom-in",
      title: "Zoom in",
      group: "View",
      enabled: !!canvas,
      run: () => canvas?.zoomBy(1.25),
    },
    {
      id: "zoom-out",
      title: "Zoom out",
      group: "View",
      enabled: !!canvas,
      run: () => canvas?.zoomBy(0.8),
    },
    {
      id: "make-component",
      title: "Create component",
      group: "Edit",
      enabled: live && only?.kind === "frame" && only.props.component !== true,
      run: () =>
        only &&
        run(ctx, `Make ${only.name} a component`, [{ op: "set", id: only.id, props: { component: true } }]),
    },
    {
      id: "create-instance",
      title: "Create instance",
      group: "Edit",
      enabled: live && only?.kind === "frame" && only.props.component === true && !!only.parent,
      run: () => {
        if (!only?.parent) return;
        const box = canvas?.layerOf(only.id)?.rect;
        const x = (Number(only.props.x) || 0) + (box?.w ?? (Number(only.props.w) || 0)) + 40;
        const at = { parent: only.parent, after: only.id };
        const props = { component: only.id, x, y: Number(only.props.y) || 0 };
        run(
          ctx,
          `Place ${only.name}`,
          [{ op: "create", ref: "$i", kind: "instance", name: only.name, at, props }],
          ["$i"],
        );
      },
    },
    {
      id: "go-to-component",
      title: "Go to component",
      group: "Edit",
      enabled: !!doc && only?.kind === "instance" && doc.nodes.has(only.props.component as Id),
      run: () => {
        const c = doc?.nodes.get(only?.props.component as Id);
        if (!doc || !c) return;
        let pageId: Id | null = c.id;
        while (pageId && doc.nodes.get(pageId)?.parent !== doc.root)
          pageId = doc.nodes.get(pageId)?.parent ?? null;
        store.set({ ...(pageId ? { page: pageId } : {}), selection: [c.id] });
      },
    },
    {
      id: "reset-overrides",
      title: "Reset overrides",
      group: "Edit",
      enabled: live && only?.kind === "instance" && Object.keys(only.props).some((k) => k.startsWith("o:")),
      run: () => {
        if (!only) return;
        const props = Object.fromEntries(
          Object.keys(only.props)
            .filter((k) => k.startsWith("o:"))
            .map((k) => [k, null]),
        );
        run(ctx, `Reset ${only.name}`, [{ op: "set", id: only.id, props }]);
      },
    },
    ...(["union", "subtract", "intersect", "exclude"] as const).map(
      (operation): Action => ({
        id: `boolean-${operation}`,
        title: operation[0]?.toUpperCase() + operation.slice(1),
        group: "Arrange",
        enabled: live && shapes.length > 1 && shapes.length === chosen.length && siblings,
        run: () =>
          run(
            ctx,
            `${operation[0]?.toUpperCase()}${operation.slice(1)} shapes`,
            // the daemon lowers it (host/lower-path.ts); this tab's own session does not know the op
            [{ op: "boolean", ids: chosen, operation, ref: "$new" } as unknown as Op],
            ["$new"],
          ),
      }),
    ),
    {
      id: "outline-stroke",
      title: "Outline stroke",
      group: "Arrange",
      enabled: live && shapes.length === 1 && chosen.length === 1,
      run: () =>
        only &&
        run(
          ctx,
          `Outline ${only.name}`,
          [{ op: "outline", id: only.id, ref: "$new" } as unknown as Op],
          ["$new"],
        ),
    },
    {
      id: "flatten",
      title: "Flatten",
      group: "Arrange",
      enabled:
        live &&
        chosen.length === 1 &&
        (shapes.length === 1 ||
          (only?.kind === "group" && !!doc && childrenOf(doc, only.id).every((c) => SHAPES.has(c.kind)))),
      run: () =>
        only &&
        run(
          ctx,
          `Flatten ${only.name}`,
          [{ op: "flatten", id: only.id, ref: "$new" } as unknown as Op],
          ["$new"],
        ),
    },
    {
      id: "push-overrides",
      title:
        pushed[0]?.op === "set" && pushed[0].id.includes("@")
          ? "Push overrides to variant"
          : "Push overrides to component",
      group: "Edit",
      enabled: live && pushed.length > 0,
      run: () => only && run(ctx, `Push ${only.name}'s overrides`, pushed),
    },
    {
      id: "detach-instance",
      title: "Detach instance",
      group: "Edit",
      enabled: live && only?.kind === "instance",
      run: () => doc && only && run(ctx, `Detach ${only.name}`, detachOps(doc, only.id), ["$detach0"]),
    },
    {
      id: "accept-all",
      title: "Accept all agent changes",
      group: "Review",
      enabled: waiting.length > 0,
      run: () => store.set({ accepted: new Set([...state.accepted, ...waiting.map((c) => c.rev)]) }),
    },
    {
      id: "approvals",
      title:
        client.approvals === "ask"
          ? "Stop asking before destructive changes"
          : "Ask before destructive changes",
      group: "Review",
      enabled: client.status === "live",
      run: () => client.setApprovals(client.approvals === "ask" ? "auto" : "ask"),
    },
  ];
  // the person's keys, not the defaults (keymap.ts); Enter for "Edit text" is the canvas's own and stays
  return list
    .filter((a) => !(ctx.guest && OWNERS.has(a.id)))
    .map((a) => {
      const keys = a.keys ?? keyFor(a.id);
      return keys ? { ...a, keys } : a;
    });
}
