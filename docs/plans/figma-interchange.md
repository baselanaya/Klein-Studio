# Figma Interchange Implementation Plan

**Goal:** a person moving from Figma brings their work into Klein, and can take Klein work back. Three routes:
Figma's REST API into a `.klein` document (`klein import figma`); the plugin's JSON export of a selection, page or
file, read by the same translator; and the plugin's import of a `.klein` file (or `klein export figma`'s JSON),
which rebuilds Figma layers. The M13 SVG route keeps working.

**Architecture:**

- **One file shape.** Everything that crosses is Figma's REST file JSON (`GET /v1/files/:key?geometry=paths`),
  with two optional fields: `variables` (the `variables/local` answer's `meta`) and `images` (base64 by image
  ref). The plugin writes that shape from the Plugin API, `klein export figma` writes it from a Klein document, and
  `fromFigma` reads it from any of the three. A `generator` field says which wrote it.
- **The translator is pure.** `fromFigma(file, {nodes, images, variables, fonts})` returns a whole Klein document
  and a list of warnings, one line per kind with a count; `toFigma(kleinJson, {node, boxes, images})` returns a
  file and warnings. Neither touches the network or the disk. A whole document (not ops) lets override paths name
  ids that are already known; the result goes through `parse()` like any file.
- **The client is small and strict.** `figmaClient` uses Node's `fetch` with the token in `X-Figma-Token`, only to
  `https://api.figma.com`. It times out, retries 429 and 5xx (at most 3 times, waiting `Retry-After` up to 60 s),
  refuses redirects, and caps every answer (file JSON 192 MiB, other JSON 16 MiB, each image 32 MiB, all images 512
  MiB, at most 500 images). Images are fetched only from URLs in the images endpoint's answer, for the refs the
  layers use, without the token, https only.
- **The plugin** (`plugins/figma`, never published) reads with `getMainComponentAsync`, `getStyleByIdAsync`, the
  local variables API and `getStyledTextSegments`, and builds with `createComponent`, `combineAsVariants`,
  `createInstance`, the variables API and `createNodeFromSvg` for paths. Its translators (`serialize.ts`,
  `build.ts`) are pure and take a fake of the Plugin API in tests. It has no network access.
- **No `.fig`.** Klein never reads or writes the `.fig` binary format in any form ([decisions.md](../decisions.md)
  #3; landscape §7.1). The plugin uses only Figma's public Plugin API; the import uses only the public REST API.

**Spec:** [v1-product.md](v1-product.md) §6; [m13-vector-interchange.md](m13-vector-interchange.md) (the SVG
route, the hint format); [../risks.md](../risks.md) R9 (the name is used only as the source format's name: no
logos, no look-alike UI); [../mcp.md](../mcp.md) §4 (the tools/list budget).

## Global Constraints

- `tools/list` does not grow: no tool, no argument. Agents reach the import through the CLI.
- The token comes from `FIGMA_TOKEN` only, never from an argument. It is never written to a file, a log, an error
  or a URL. Error text from Figma has the token replaced with `[token]` before it is shown.
- The file is untrusted: depth, node count, string lengths, numbers and path data are checked; keys such as
  `__proto__` reach nothing; control characters are taken out of strings (tab and line breaks stay in text); a
  prop core's `oddValue` would refuse is dropped with a warning; warnings are printed on one line each.
- No new dependency. The REST types are written by hand (`packages/host/src/figma/rest.ts`).

## File Structure

```
packages/host/src/figma/rest.ts        the REST subset Klein reads, as types
packages/host/src/figma/from-figma.ts  Figma file JSON → Klein document (pure)
packages/host/src/figma/to-figma.ts    Klein document → Figma file JSON (pure; also bundled in the plugin)
packages/host/src/figma/client.ts      the REST client: header token, timeouts, 429, caps; figmaKey(link)
packages/host/src/figma/import.ts      importFromApi, importFromJson: fetch, keep images as assets, translate
packages/host/src/figma/export.ts      exportToFigma: layout boxes and inline images for toFigma
packages/mcp/src/cli.ts                klein import figma, klein export figma
plugins/figma/serialize.ts             Plugin API nodes → the REST shape (pure)
plugins/figma/build.ts                 the REST shape → Plugin API calls (pure over an Api interface)
plugins/figma/code.ts, ui.html         the plugin: SVG export, JSON export, import
scripts/make-figma-fixtures.ts         writes fixtures/figma/*.json with its own auto layout
fixtures/figma/                        landing, components, typography, vectors, images, variables
```

## What maps

| Figma | Klein |
|---|---|
| Pages, frames, sections, groups | pages, frames, groups (a group's origin is the top left of what it holds) |
| Auto layout | `layout` row or column, `gap`, `padding`, `mainAlign`, `crossAlign`, `wrap`, hug, fill and fixed sizes, min and max, absolute children |
| Constraints (outside auto layout) | `constraints` |
| Rectangles, ellipses, lines | rect, ellipse, line; arcs, stars, polygons, vectors and booleans as paths from `fillGeometry`/`strokeGeometry` |
| Solid, linear and radial fills; image fills | `fills` solid, linear, radial (in the unit box), image (fill, fit, crop; the image becomes an asset) |
| Strokes | `strokes`, `strokeWidth`, `strokeWidths` per side, caps, joins, dashes |
| Corner radius | `radius` |
| Drop shadows, layer blur | `shadows`, `blur` |
| Opacity, blend modes, masks | `opacity`, `blend`, `mask` |
| Rotation | `rotation` about the centre (Figma turns about the top left; the place is converted) |
| Text | `content`, size, weight, italic, line height, letter spacing, alignment, auto width and height, and runs for mixed styles (weight, size, colour, italic, underline, links) |
| Fonts | kept when Klein bundles the family (Hanken Grotesk, Commit Mono); others are drawn in Hanken Grotesk, warned per family with a count |
| Components, component sets | a component frame; a set becomes one component with `axes` and `variants` (each variant as layer differences from the default) |
| Component properties | `properties` text, boolean and swap |
| Instances and overrides | instances with `variant`, `properties` and `o:<path>:<prop>` overrides, nested instances included |
| Fill styles | variables in a "Color styles" collection, bound to the fill |
| Text and effect styles | `style` nodes; layers point at them with `textStyle` and `effectStyle` |
| Variables with modes, aliases | collections with `modes`, variables with `values` per mode and `{alias}`; bindings in `bind`; a frame's explicit mode as `mode` |
| Prototype links (click or hover, go to a frame) | `link` with its transition (dissolve, slide, push, move in or out) |

Back to Figma, the plugin builds the same list the other way. Scenes, motion blocks, sound, video and the 3D stage
are left out with a warning.

## Limits

What Klein cannot hold is warned about, never silent:

- **Left out:** inner shadows, background blurs, shadow spread, layout grids, angular and diamond gradients (drawn
  in their first colour), elliptical radial gradients (drawn as circles), strikethrough, paragraph spacing and
  indent, text case (written into the characters on import), justified text (left), vertical text alignment (top),
  slices, stickies, widgets, connectors and other FigJam layers, prototype actions other than going to a frame, and
  triggers other than click and hover.
- **Approximated:** booleans become flat paths; per-corner radii use the largest; strokes inside or outside a shape
  are drawn centred (rects and frames keep inside strokes); masks of frames, groups or texts are hidden; blend
  modes on a single fill, on groups, linear burn and linear dodge draw normal; tiled image fills draw as cover;
  boolean variables are left out; a frame with different modes per collection uses the first.
- **Instances** of components outside the chosen nodes are detached into frames.
- **Back to Figma:** text and effect styles are applied as plain values; prototype links are not rebuilt;
  booleans come back as groups of paths; a font Figma lacks is drawn in Inter.
- **Variables through the REST API** need an Enterprise plan: without it the import says so, keeps each bound
  value as a plain value, and the plugin's export carries them on every plan.

## Verification

- `packages/host/test/figma-translate.test.ts`: every mapped property, the warnings, hostile input (depth bombs,
  more than 50,000 nodes, wrong types, 1e300, long and non-path `d`, `__proto__` and `constructor` keys, control
  characters, 32-character name collisions), `figmaKey`, and `toFigma`'s caps (8 axes of 32 values in under 2 s).
- `packages/host/test/figma-client.test.ts`: a fake API on 127.0.0.1. The token goes only in the header of API
  calls, never in a URL, a log, an error, the document or its assets; 429 waits `Retry-After`; timeouts, caps and
  redirects are refused; only the images endpoint's URLs are fetched; the variables 403 is a warning.
- `packages/host/test/figma-fixtures.test.ts`: each of the six fixtures imports with exactly its warnings, passes
  `klein_check`, renders each top-level frame, and lays out within 1 px of the fixture's Figma boxes. That is the
  visual check: the boxes come from the fixture generator's own layout, not Klein's.
- `packages/host/test/figma-roundtrip.test.ts`: Klein → Figma's shape → Klein keeps every node, name and prop on
  each fixture.
- `plugins/figma/interchange.test.ts`: the plugin's gradient transform both ways, its export into Klein, and its
  import through a fake Plugin API (component sets, instance properties, text overrides, variables and modes).
- `packages/mcp/test/cli.test.ts`: both commands, the missing-token message, no file written over.

## Deviations

Recorded 2026-12-23.

- **Not run against Figma.** No Figma account was used. The REST client was tested against a fake server, and the
  plugin against a fake of the Plugin API, both written from Figma's public documentation. The fixtures are
  generated, not exported from Figma. What still needs a real account is listed in the hand-off.
- **The MCP route is the CLI.** `klein import figma` writes a `.klein` file an agent then opens; no tool or
  argument was added, so `tools/list` is unchanged at 14,857 bytes (4,953 tokens). A tool argument would also have
  needed the token in the daemon's environment.
- **The visual check is layout boxes**, not pixels against Figma's renderer, which is not available here.
- **Security review fixes**, made before hand-off: name dedupe with a growing counter (a 32-character name looped
  forever), control characters out of every string from the file, warnings on one line, `toFigma` capping variant
  combinations while it builds them and refusing more than 8 axes.
- **Fixtures use Inter** (as Figma files usually do), so most imports carry the font warning.
