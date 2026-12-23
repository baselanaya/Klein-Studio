import { type Conflict, childrenOf, type Doc, type Env, type Id } from "@klein/core";
import type { Renderer } from "@klein/render";
import * as Menu from "@radix-ui/react-dropdown-menu";
import { Check, ChevronDown, GitBranch, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { Branch, DocClient } from "../doc-client.ts";
import { propLabel } from "../labels.ts";
import { stillPng } from "../stage.ts";
import { useLandmark } from "./landmark.ts";

const changes = (b: Branch) => `${b.rev - b.fork} ${b.rev - b.fork === 1 ? "change" : "changes"}`;
/** The most branches shown side by side (v1-product §13.1). */
export const MAX_SHOWN = 4;
/** The long edge of each branch's picture, in pixels. */
const PICTURE = 640;

/** Which branches to compare: a menu in the header, shown once the document has a branch. */
export function BranchPicker(props: {
  branches: readonly Branch[];
  shown: readonly string[];
  onShow(names: string[]): void;
}) {
  const { branches, shown, onShow } = props;
  const [button, landmark] = useLandmark();
  if (!branches.length) return null;
  const full = shown.length >= MAX_SHOWN;
  // not modal: the scroll lock a modal menu takes is an inline <style>, which the page's policy blocks
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger
        ref={button}
        className="k-btn k-btn--ghost k-btn--sm"
        aria-label={`Branches, ${shown.length} shown`}
      >
        <GitBranch className="i" aria-hidden="true" />
        {branches.length}
        <ChevronDown className="i c-3" aria-hidden="true" />
      </Menu.Trigger>
      <Menu.Portal container={landmark}>
        <Menu.Content className="k-menu" align="end" sideOffset={4}>
          <Menu.Label className="k-menu-item k-menu-item--note c-3">
            Compare up to {MAX_SHOWN} side by side
          </Menu.Label>
          {branches.map((b) => {
            const on = shown.includes(b.name);
            return (
              <Menu.CheckboxItem
                key={b.name}
                className="k-menu-item"
                checked={on}
                disabled={!on && full}
                onSelect={(e) => e.preventDefault()}
                onCheckedChange={(v) => onShow(v ? [...shown, b.name] : shown.filter((n) => n !== b.name))}
              >
                {b.name}
                <span className="c-3">{changes(b)}</span>
                <Menu.ItemIndicator>
                  <Check className="i" aria-hidden="true" />
                </Menu.ItemIndicator>
              </Menu.CheckboxItem>
            );
          })}
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}

/** A value from a conflict, short enough for one line. */
const brief = (v: unknown) => {
  const text = v === null ? "none" : typeof v === "string" ? v : JSON.stringify(v);
  return text.length > 24 ? `${text.slice(0, 23)}…` : text;
};

/** One branch: its page as it is now, read-only, and a merge into main with what conflicted. */
function Column(props: {
  client: DocClient;
  branch: Branch;
  page: Id | null;
  renderer: Renderer;
  env: Env;
  onNotice(message: string): void;
}) {
  const { client, branch, page, renderer, env, onNotice } = props;
  const [doc, setDoc] = useState<Doc | null>(null);
  const [url, setUrl] = useState<string | null>(null);
  const [conflicts, setConflicts] = useState<readonly Conflict[]>([]);
  const [busy, setBusy] = useState(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: fetched again when the branch moves on
  useEffect(() => {
    let live = true;
    let made: string | undefined;
    client
      .branch?.(branch.name)
      .then(async (d) => {
        if (!live || !d) return;
        setDoc(d);
        const pages = childrenOf(d, d.root).filter((p) => p.kind === "page" || p.kind === "scene");
        const target = (page && d.nodes.has(page) ? page : pages[0]?.id) as Id | undefined;
        if (!target) return;
        const png = await stillPng({ renderer, env }, d, target, 0, PICTURE);
        if (!live) return;
        made = URL.createObjectURL(new Blob([png as Uint8Array<ArrayBuffer>], { type: "image/png" }));
        setUrl(made);
      })
      .catch(() => setUrl(null)); // an empty page has no picture
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
    };
  }, [client, branch.name, branch.rev, page, renderer, env]);
  const merge = async (prefer?: "theirs") => {
    setBusy(true);
    const r = await client.merge?.(branch.name, prefer);
    setBusy(false);
    if (!r?.ok) return onNotice(r?.message ?? "Klein is not answering. Nothing was merged");
    setConflicts(prefer ? [] : r.conflicts);
    const kept = r.conflicts.length && !prefer ? `; ${r.conflicts.length} kept as main has them` : "";
    onNotice(`Merged “${branch.name}” into main${kept}. Undo takes it back`);
  };
  const nameOf = (id: Id) => doc?.nodes.get(id)?.name || client.doc?.nodes.get(id)?.name || id;
  return (
    <section className="branch" aria-label={`Branch ${branch.name}`}>
      <header className="branch-head">
        <GitBranch className="i c-3" aria-hidden="true" />
        <span className="t-strong trunc">{branch.name}</span>
        <span className="c-3 t-caption">{changes(branch)}</span>
        <button
          type="button"
          className="k-btn k-btn--sm"
          style={{ marginLeft: "auto" }}
          disabled={busy || client.status !== "live"}
          onClick={() => merge()}
        >
          Merge
        </button>
      </header>
      <div className="branch-picture">
        {url ? (
          <img src={url} alt={`The page on branch ${branch.name}`} />
        ) : (
          <p className="c-3">Nothing to show</p>
        )}
      </div>
      {conflicts.length > 0 && (
        <div className="branch-conflicts">
          <p className="t-strong">
            {conflicts.length} {conflicts.length === 1 ? "conflict" : "conflicts"}, kept as main has them
          </p>
          <ul>
            {conflicts.slice(0, 20).map((c) => (
              <li key={`${c.id} ${c.cell}`}>
                {nameOf(c.id)} {c.cell.startsWith("p/") ? propLabel(c.cell.slice(2)) : c.cell}: main{" "}
                <span className="mono">{brief(c.ours)}</span>, {branch.name}{" "}
                <span className="mono">{brief(c.theirs)}</span>
              </li>
            ))}
          </ul>
          <button type="button" className="k-btn k-btn--sm" disabled={busy} onClick={() => merge("theirs")}>
            Take {branch.name}'s
          </button>
        </div>
      )}
    </section>
  );
}

/**
 * The branches the person picked, side by side over the canvas, each read-only. shortcut: each is a still of the
 * page at one size, not a canvas of its own; give each a CanvasView synced in pan, zoom and playhead if wanted.
 */
export function BranchCompare(props: {
  client: DocClient;
  shown: readonly string[];
  page: Id | null;
  renderer: Renderer;
  env: Env;
  onClose(): void;
  onNotice(message: string): void;
}) {
  const { client, shown } = props;
  const branches = (client.branches ?? []).filter((b) => shown.includes(b.name));
  if (!branches.length) return null;
  return (
    <section className="ed-branches" aria-label="Branches side by side">
      {branches.map((b) => (
        <Column
          key={b.name}
          client={client}
          branch={b}
          page={props.page}
          renderer={props.renderer}
          env={props.env}
          onNotice={props.onNotice}
        />
      ))}
      <button
        type="button"
        className="k-iconbtn branch-close"
        aria-label="Close branches"
        onClick={props.onClose}
      >
        <X className="i" aria-hidden="true" />
      </button>
    </section>
  );
}
