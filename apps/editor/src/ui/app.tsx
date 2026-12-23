import type { Env, Id } from "@klein/core";
import { childrenOf, resolveDoc } from "@klein/core";
import type { Renderer } from "@klein/render";
import { fit, type Layout, type Panel, presets } from "@klein/tokens";
import * as Menu from "@radix-ui/react-dropdown-menu";
import type { CanvasKit } from "canvaskit-wasm";
import { Check, ChevronDown, Command, Play, Redo2, Undo2 } from "lucide-react";
import { type CSSProperties, type ReactNode, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { actions, copy, paste, presentedFrame } from "../actions.ts";
import type { Assets } from "../assets.ts";
import { type CanvasView, createCanvas } from "../canvas.ts";
import type { DocChange, DocClient } from "../doc-client.ts";
import { ariaKeysFor, commandOf, keyFor, setKeys } from "../keymap.ts";
import { applyLook } from "../look.ts";
import { agents, touchedBy, undoable } from "../model.ts";
import { type Settings, saveSettings } from "../settings.ts";
import { type Store, useUi } from "../store.ts";
import { ApprovalPrompt } from "./approval.tsx";
import { BranchCompare, BranchPicker } from "./branches.tsx";
import { Inspector } from "./inspector.tsx";
import { Lane, tintStyle } from "./lane.tsx";
import { Layers } from "./layers.tsx";
import { Palette } from "./palette.tsx";
import { Present } from "./present.tsx";
import { SettingsDialog } from "./settings.tsx";
import { Splitter } from "./splitter.tsx";
import { Timeline } from "./timeline.tsx";
import { Tip, tip } from "./tip.tsx";
import { Tools } from "./tools.tsx";

/** The grid's tracks for a layout in this window, as the variables styles.css sizes .ed with. */
const gridOf = (layout: Layout, win: { w: number; h: number }): CSSProperties & Record<string, string> => {
  const s = fit(layout, win.w, win.h);
  return { "--ed-left": `${s.left}px`, "--ed-right": `${s.right}px`, "--ed-timeline": `${s.timeline}px` };
};
const foldedOf = (layout: Layout) =>
  (Object.keys(layout) as Panel[]).filter((k) => layout[k].collapsed).join(" ");

/** Re-renders when the document, its history or the connection changes. */
function useClient(client: DocClient) {
  const version = useRef(0);
  useSyncExternalStore(
    (fn) =>
      client.subscribe(() => {
        version.current++;
        fn();
      }),
    () => version.current,
  );
  return client;
}

const WORKING_MS = 4000; // an agent that changed something this recently is "working"

export function App(props: {
  client: DocClient;
  store: Store;
  ck: CanvasKit;
  renderer: Renderer;
  env: Env;
  assets: Assets;
  settings: Settings;
  /** Said once on opening: the settings file held something that could not be used. */
  notice?: string | undefined;
  /**
   * Set where there is no daemon (the hosted demo): the document lives in this tab only. Shown in the agent lane,
   * and nothing is saved: neither the document nor the settings.
   */
  inTab?: ReactNode;
}) {
  const { store } = props;
  const client = useClient(props.client);
  const doc = client.doc;
  const page = useUi(store, (s) => s.page);
  const zoom = useUi(store, (s) => s.zoom);
  const peek = useUi(store, (s) => s.peek);
  const accepted = useUi(store, (s) => s.accepted);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [canvas, setCanvas] = useState<CanvasView | null>(null);
  const [presenting, setPresenting] = useState<Id | null>(null);
  const [now, setNow] = useState(() => Date.now());
  /** Something the person asked for that could not be done, said once and then put away. */
  const [notice, setNotice] = useState(props.notice ?? "");
  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(""), 6000);
    return () => clearTimeout(t);
  }, [notice]);
  /** What an undo or redo just did, for a screen reader: the canvas cannot say it. */
  const [said, setSaid] = useState("");
  const steps = undoable(props.client.history);
  const travel = async (way: "undo" | "redo") => {
    const before = props.client.history.length;
    const r = await props.client[way]();
    if (!r) return setSaid(`Nothing to ${way}`);
    if (!r.ok) return setNotice(r.message ?? `Could not ${way}`);
    const label = props.client.history.at(-1)?.label ?? "";
    const what = props.client.history.length > before ? label.replace(/^(Undo|Redo): /, "") : "";
    setSaid(`${way === "undo" ? "Undid" : "Redid"} ${what}`.trim());
    if (r.skipped)
      setNotice(
        `${r.skipped} ${r.skipped === 1 ? "change was" : "changes were"} left alone: something else changed since`,
      );
  };
  const travelRef = useRef(travel);
  travelRef.current = travel;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const command = commandOf(e);
      if (command !== "palette" && command !== "undo" && command !== "redo") return;
      const typing = !!(e.target as HTMLElement).closest?.("input, textarea, select, [contenteditable]");
      if (command === "palette") {
        // in a field only with Ctrl: a plain key there is typing
        if (typing && !(e.ctrlKey || e.metaKey)) return;
        e.preventDefault();
        // not over another dialog: an agent's question is answered first
        if (!document.querySelector("dialog:modal")) setPalette((n) => n + 1);
        return;
      }
      // a text field undoes its own typing; behind a modal dialog the document is not what the person is in
      if (typing || document.querySelector("dialog:modal")) return;
      e.preventDefault();
      travelRef.current(command);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  /** 0 while the palette is closed. Each ask is a new number: one that comes before the last close event still opens it. */
  const [palette, setPalette] = useState(0);
  const [settings, setSettings] = useState(props.settings);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const save = (change: Partial<Settings>) =>
    props.inTab ? undefined : void saveSettings(change).then((problem) => problem && setNotice(problem));
  const changeSettings = (change: Partial<Settings>) => {
    const next = { ...settings, ...change };
    setSettings(next);
    applyLook(next);
    setKeys(next.keys);
    canvas?.invalidate();
    save(change);
  };
  /** The window's size: the panels give way to keep the canvas, and get their sizes back when it grows. */
  const [win, setWin] = useState(() => ({ w: innerWidth, h: innerHeight }));
  useEffect(() => {
    const onResize = () => setWin({ w: innerWidth, h: innerHeight });
    addEventListener("resize", onResize);
    return () => removeEventListener("resize", onResize);
  }, []);
  const ed = useRef<HTMLDivElement>(null);
  const layout = settings.layout;
  const sized = fit(layout, win.w, win.h);
  const saveLayout = useRef(0);
  // shortcut: a change in the last 300 ms before the tab closes is not saved; flush on pagehide if it matters
  const changeLayout = (next: Layout) => {
    setSettings((s) => ({ ...s, layout: next }));
    clearTimeout(saveLayout.current);
    saveLayout.current = window.setTimeout(() => save({ layout: next }), 300);
  };
  /** A drag in progress, drawn straight onto the grid: React would redraw every panel for every pixel. */
  const liveLayout = (next: Layout) => {
    const el = ed.current;
    if (!el) return;
    for (const [k, v] of Object.entries(gridOf(next, win))) el.style.setProperty(k, v);
    el.dataset.collapsed = foldedOf(next);
  };
  /** The branches compared side by side, by name: a removed one drops out by itself. */
  const [compared, setCompared] = useState<string[]>([]);
  const shown = compared.filter((n) => client.branches?.some((b) => b.name === n));

  // The canvas is driven straight from the client, not through React: an agent's edit is on screen in the
  // next frame whatever the panels are doing.
  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const report = () => {
      const s = store.get();
      const v = view.viewport();
      props.client.send({
        visible: document.visibilityState === "visible",
        ...(s.page ? { page: s.page } : {}),
        selection: s.selection,
        viewport: [Math.round(v.x), Math.round(v.y), Math.round(v.w), Math.round(v.h)],
      });
    };
    let timer = 0;
    const later = () => {
      clearTimeout(timer);
      timer = window.setTimeout(report, 150); // what the person looks at, not every frame of a pan
    };
    const view = createCanvas(el, {
      ck: props.ck,
      renderer: props.renderer,
      env: props.env,
      store,
      client: props.client,
      assets: props.assets,
      onView: later,
    });
    view.onError = (message) => setNotice(message);
    let shown: Id | null = null;
    let peeked: unknown;
    let drawn: unknown;
    const sync = (change: DocChange) => {
      // looking back at an earlier revision replaces the live document on the canvas, and nothing else
      const peek = store.get().peek?.doc;
      const d = peek ?? props.client.doc;
      if (!d) return;
      const pages = childrenOf(d, d.root).filter((p) => p.kind === "page" || p.kind === "scene");
      let current = store.get().page;
      if (!current || !d.nodes.has(current)) {
        current = pages[0]?.id ?? null;
        store.set({ page: current, selection: [] });
      }
      if (!current) return;
      // a message about something else (a branch, an approval, the settings): the pictures are still right
      const same = shown === current && peeked === peek;
      if (same && d === drawn && !change.tx && !change.ids) return;
      // an agent working on another page takes the view there only if nothing is shown yet
      const touched =
        change.tx || change.ids ? [...(change.tx?.ids ?? []), ...(change.ids ?? [])] : undefined;
      view.setDoc(d, current, same ? touched : undefined);
      shown = current;
      peeked = peek;
      drawn = d;
      // a layer inside an instance (a NodeAddr) lives as long as the instance still shows it
      const live = store.get().selection.filter((id) => (id.includes("/") ? resolveDoc(d) : d).nodes.has(id));
      if (live.length !== store.get().selection.length) store.set({ selection: live });
      if (change.tx?.actor.kind === "agent") {
        const who = agents(props.client.history).find((a) => a.id === change.tx?.actor.id);
        if (who) view.flash(change.tx, who.index, who.mono);
      }
    };
    const offClient = props.client.subscribe(sync);
    const offStore = store.subscribe(() => {
      if (store.get().page !== shown || store.get().peek?.doc !== peeked) sync({});
      later();
    });
    document.addEventListener("visibilitychange", report);
    sync({});
    setCanvas(view);
    (window as unknown as { __klein: unknown }).__klein = view.probe;
    return () => {
      clearTimeout(timer);
      offClient();
      offStore();
      document.removeEventListener("visibilitychange", report);
      view.destroy();
    };
  }, [props.client, props.ck, props.renderer, props.env, props.assets, store]);

  // "working" goes quiet by itself
  const who = agents(client.history);
  const latest = Math.max(0, ...who.map((a) => a.last));
  useEffect(() => {
    const left = latest + WORKING_MS - Date.now();
    if (left <= 0) return;
    const t = setTimeout(() => setNow(Date.now()), left + 20);
    return () => clearTimeout(t);
  }, [latest]);
  const working = who.filter((a) => Math.max(now, Date.now()) - a.last < WORKING_MS);

  useEffect(() => {
    document.title = client.name ? `${client.name} · Klein` : "Klein";
  }, [client.name]);

  const pages = doc ? childrenOf(doc, doc.root).filter((p) => p.kind === "page" || p.kind === "scene") : [];
  const pageNode = pages.find((p) => p.id === page);
  const empty = doc && page ? childrenOf(doc, page).length === 0 : false;
  const status =
    client.status === "gone"
      ? `Not saved: ${client.message}`
      : client.status === "offline"
        ? "Connection lost. Reconnecting"
        : client.status === "connecting"
          ? "Opening"
          : props.inTab
            ? "Kept in this tab only, not saved"
            : `Saved to ${client.name}`;
  const zooms = [0.25, 0.5, 1, 2, 4];
  const ctx = {
    client: props.client,
    store,
    canvas,
    travel,
    onError: setNotice,
    present: setPresenting,
    settings: () => setSettingsOpen(true),
    layout: (p: keyof typeof presets) => changeLayout(presets[p]),
  };
  const selected = useUi(store, (s) => s.selection);
  const presented = doc ? presentedFrame(doc, selected[0] ?? null, page) : null;

  return (
    <div
      ref={ed}
      className={pageNode?.kind === "scene" ? "ed has-timeline" : "ed"}
      style={gridOf(layout, win)}
      data-collapsed={foldedOf(layout)}
    >
      <header className="ed-top">
        <span className="brand" aria-hidden="true" />
        <h1 className="t-strong trunc" style={{ marginLeft: 6, fontSize: "inherit" }}>
          {doc?.nodes.get(doc.root)?.name || client.name.replace(/\.klein$/, "") || "Klein"}
        </h1>
        {pageNode && (
          <>
            <span className="sep" aria-hidden="true">
              /
            </span>
            <span className="trunc">{pageNode.name}</span>
          </>
        )}
        <span className="c-3 t-caption trunc" role="status">
          {status}
        </span>
        <span className="sr-only" aria-live="polite">
          {said}
        </span>
        <div className="right">
          <button
            type="button"
            className="k-iconbtn"
            aria-label="Undo"
            aria-keyshortcuts={ariaKeysFor("undo")}
            {...tip("tip-undo")}
            disabled={!steps.undo || client.status !== "live"}
            onClick={() => travel("undo")}
          >
            <Undo2 className="i" aria-hidden="true" />
          </button>
          <Tip id="tip-undo" keys={keyFor("undo")}>
            Undo
          </Tip>
          <button
            type="button"
            className="k-iconbtn"
            aria-label="Redo"
            aria-keyshortcuts={ariaKeysFor("redo")}
            {...tip("tip-redo")}
            disabled={!steps.redo || client.status !== "live"}
            onClick={() => travel("redo")}
          >
            <Redo2 className="i" aria-hidden="true" />
          </button>
          <Tip id="tip-redo" keys={keyFor("redo")}>
            Redo
          </Tip>
          <button
            type="button"
            className="k-iconbtn"
            aria-label="Commands"
            aria-keyshortcuts={ariaKeysFor("palette")}
            {...tip("tip-commands")}
            onClick={() => setPalette((n) => n + 1)}
          >
            <Command className="i" aria-hidden="true" />
          </button>
          <Tip id="tip-commands" keys={keyFor("palette")}>
            Commands
          </Tip>
          <button
            type="button"
            className="k-iconbtn"
            aria-label="Present"
            {...tip("tip-present")}
            disabled={!presented}
            onClick={() => presented && setPresenting(presented)}
          >
            <Play className="i" aria-hidden="true" />
          </button>
          <Tip id="tip-present">Present: click through the frame's links</Tip>
          <span className="vr" />
          <BranchPicker branches={client.branches ?? []} shown={shown} onShow={setCompared} />
          <Menu.Root>
            <Menu.Trigger
              className="k-btn k-btn--ghost k-btn--sm"
              aria-label={`View, zoom ${Math.round(zoom * 100)}%`}
            >
              <span className="mono">{Math.round(zoom * 100)}%</span>
              <ChevronDown className="i c-3" aria-hidden="true" />
            </Menu.Trigger>
            <Menu.Portal>
              <Menu.Content className="k-menu" align="end" sideOffset={4}>
                <Menu.Item className="k-menu-item" onSelect={() => canvas?.fit()}>
                  Zoom to fit<span className="mono">Shift 1</span>
                </Menu.Item>
                <Menu.Item className="k-menu-item" onSelect={() => canvas?.zoomBy(2)}>
                  Zoom in<span className="mono">+</span>
                </Menu.Item>
                <Menu.Item className="k-menu-item" onSelect={() => canvas?.zoomBy(0.5)}>
                  Zoom out<span className="mono">-</span>
                </Menu.Item>
                <Menu.Separator className="k-menu-sep" />
                {zooms.map((z) => (
                  <Menu.Item key={z} className="k-menu-item" onSelect={() => canvas?.zoomTo(z)}>
                    {z * 100}%
                    {Math.abs(zoom - z) < 0.001 && (
                      <Check className="i" style={{ marginLeft: "auto" }} aria-hidden="true" />
                    )}
                  </Menu.Item>
                ))}
                <Menu.Separator className="k-menu-sep" />
                <Menu.CheckboxItem
                  className="k-menu-item"
                  checked={client.approvals === "ask"}
                  disabled={!!props.inTab}
                  onCheckedChange={(on) => props.client.setApprovals(on ? "ask" : "auto")}
                >
                  Ask before destructive changes
                  <Menu.ItemIndicator style={{ marginLeft: "auto" }}>
                    <Check className="i" aria-hidden="true" />
                  </Menu.ItemIndicator>
                </Menu.CheckboxItem>
                <Menu.Separator className="k-menu-sep" />
                <Menu.Item className="k-menu-item" onSelect={() => setSettingsOpen(true)}>
                  Settings…
                </Menu.Item>
              </Menu.Content>
            </Menu.Portal>
          </Menu.Root>
          {who.length > 0 && <span className="vr" />}
          {who.map((a) => (
            <span key={a.id} className="k-agent" style={{ marginRight: 6, ...tintStyle(a.index) }}>
              <span className="k-agent-mono">{a.mono}</span>
              {a.name}
              <span className="c-3" style={{ fontWeight: 400 }}>
                {working.includes(a) ? "working" : "idle"}
              </span>
            </span>
          ))}
        </div>
      </header>

      <Layers
        client={client}
        store={store}
        canvas={canvas}
        touched={touchedBy(client.history, accepted)}
        agents={who}
      />

      <main className="ed-canvas">
        <Tools store={store} onImage={(file) => canvas?.placeImage(file)} />
        <canvas
          ref={canvasRef}
          tabIndex={0}
          aria-label={`Canvas${pageNode ? `, page ${pageNode.name}` : ""}. Enter selects a layer or types into a text, arrow keys move it, Page Down goes to the next one, Escape leaves. With nothing selected, arrow keys pan.`}
          onKeyDown={(e) => {
            if (e.defaultPrevented) return; // the canvas itself took the key
            const command = commandOf(e.nativeEvent);
            const action = actions(ctx).find((a) => !a.elsewhere && a.id === command);
            if (action) {
              e.preventDefault();
              if (action.enabled) action.run();
            }
          }}
          // the clipboard is the browser's: these arrive from its own keys and menus
          onCopy={(e) => {
            const text = copy(ctx);
            if (!text) return;
            e.clipboardData.setData("text/plain", text);
            e.preventDefault();
          }}
          onPaste={(e) => {
            e.preventDefault();
            paste(ctx, e.clipboardData.getData("text/plain"));
          }}
        />
        {empty && (
          <div className="k-empty">
            <h4>Nothing on this page yet</h4>
            <p>
              Press <kbd className="k-kbd">F</kbd> and drag to draw a frame, drop an image, or ask your agent
              to design something here.
            </p>
          </div>
        )}
        {peek && (
          <output className="ed-peek">
            The document before “{peek.label}”. Nothing can be changed here.
            <button
              type="button"
              className="k-btn k-btn--link k-btn--sm"
              onClick={() => store.set({ peek: null })}
            >
              Back to now
            </button>
          </output>
        )}
        <BranchCompare
          client={client}
          shown={shown}
          page={page}
          renderer={props.renderer}
          env={props.env}
          onClose={() => setCompared([])}
          onNotice={setNotice}
        />
        {notice && client.status === "live" && (
          <div className="ed-notice" role="alert">
            {notice}
          </div>
        )}
        {(client.status === "offline" || client.status === "gone") && (
          <div className="ed-notice" role="alert">
            {client.status === "gone"
              ? `This is the last version Klein could read: ${client.message}.`
              : "Klein stopped answering. This page reconnects by itself; run klein open again if it does not."}
          </div>
        )}
      </main>

      <Inspector client={client} store={store} canvas={canvas} actions={ctx} />
      {settingsOpen && (
        <SettingsDialog
          settings={settings}
          // a layout goes the way a drag's does, so a save still waiting cannot land after it
          onChange={(change) => (change.layout ? changeLayout(change.layout) : changeSettings(change))}
          onClose={() => setSettingsOpen(false)}
        />
      )}
      <Palette open={palette} actions={palette ? actions(ctx) : []} onClose={() => setPalette(0)} />
      {presenting && doc?.nodes.has(presenting) && (
        <Present
          doc={doc}
          start={presenting}
          renderer={props.renderer}
          env={props.env}
          onClose={() => setPresenting(null)}
        />
      )}
      <Lane
        client={client}
        store={store}
        renderer={props.renderer}
        env={props.env}
        onNotice={setNotice}
        note={props.inTab}
      />
      <Timeline
        client={client}
        store={store}
        canvas={canvas}
        renderer={props.renderer}
        env={props.env}
        assets={props.assets}
        onError={setNotice}
      />
      {/* the edges are grid items, so their region draws no box of its own */}
      <section className="ed-edges" aria-label="Panel edges">
        {(["left", "right", ...(pageNode?.kind === "scene" ? ["timeline" as const] : [])] as const).map(
          (p) => (
            <Splitter
              key={p}
              panel={p}
              layout={layout}
              size={sized[p]}
              onLive={liveLayout}
              onChange={changeLayout}
            />
          ),
        )}
      </section>
      <ApprovalPrompt client={client} agents={who} />
    </div>
  );
}
