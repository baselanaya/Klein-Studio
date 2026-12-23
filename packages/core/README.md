# @klein-studio/core

The document model of [Klein Studio](https://github.com/baselanaya/Klein-Studio): read, check, edit and write
`.klein` files from TypeScript or JavaScript, in Node or the browser. Types are included.

```sh
npm install @klein-studio/core
```

## Example

```ts
import { emptyDoc, openSession, parse, serialize } from "@klein-studio/core";

const doc = emptyDoc("Hello");
const page = [...doc.nodes.values()].find((n) => n.kind === "page");
if (!page) throw new Error("a new document has a page");

// every edit is a transaction of ops, which commits whole or not at all
const session = openSession(doc);
const result = session.apply({
  actor: { kind: "agent", id: "example" },
  label: "Add a card",
  ops: [
    { op: "create", ref: "$card", kind: "frame", name: "Card", at: { parent: page.id }, props: { w: 320, h: 200 } },
    { op: "create", kind: "text", name: "Title", at: { parent: "$card" } },
  ],
});
if (!result.ok) throw new Error(JSON.stringify(result.problems));

// a .klein file is this text; parse checks it as the CLI does
const file = serialize(session.doc);
const back = parse(JSON.parse(file));
console.log(back.ok ? `${back.doc.nodes.size} nodes` : back.problems);
```

The CLI, the MCP server and the editor are in the `klein-studio` package. The file format is described in the
repository's `docs/`. Licence: MIT.
