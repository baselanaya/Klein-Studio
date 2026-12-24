// Resources and prompts: what a client can read or offer the person without a tool call. The reference texts and
// schemas are served here, in the front end; only a document's outline goes to the daemon.
import { PROPS } from "@klein/core";
import { schemaOf, searchIcons, TOPICS, type ToolProblem, type ToolResult } from "@klein/host";
import { type McpServer, ResourceTemplate, type ServerContext } from "@modelcontextprotocol/server";
import { z } from "zod";

type Call = (name: string, args: unknown, client: string) => Promise<unknown>;

export const outlineUri = (doc: string) => `klein://doc/${encodeURIComponent(doc)}/outline`;

const json = (uri: string, value: unknown) => ({
  contents: [{ uri, mimeType: "application/json", text: JSON.stringify(value) }],
});
const ask = (text: string) => ({
  messages: [{ role: "user" as const, content: { type: "text" as const, text } }],
});

export function registerSurface(
  server: McpServer,
  o: { call: Call; client: (ctx: ServerContext) => string; tools: () => unknown },
): void {
  for (const [topic, text] of Object.entries(TOPICS))
    server.registerResource(
      `docs-${topic}`,
      `klein://docs/${topic}`,
      { title: text.slice(2, text.indexOf("\n")), mimeType: "text/markdown" },
      (uri) => ({ contents: [{ uri: uri.href, mimeType: "text/markdown", text }] }),
    );
  server.registerResource(
    "document-schema",
    "klein://schema/document.json",
    { title: "Every node kind: properties, defaults, children", mimeType: "application/json" },
    (uri) => json(uri.href, schemaOf(Object.keys(PROPS))),
  );
  server.registerResource(
    "tools-schema",
    "klein://schema/tools.json",
    { title: "Every tool with its input and output schemas", mimeType: "application/json" },
    (uri) => json(uri.href, o.tools()),
  );
  // not listed: listing would start the daemon whenever a client opens the session
  server.registerResource(
    "outline",
    new ResourceTemplate("klein://doc/{path}/outline", { list: undefined }),
    { title: "A document's outline (path: the .klein path, URL-encoded)", mimeType: "application/json" },
    async (uri, vars, ctx) => {
      const doc = decodeURIComponent(String(vars.path));
      const r = (await o.call("klein_get_outline", { doc }, o.client(ctx))) as
        | ToolResult
        | { problems: ToolProblem[] };
      if ("problems" in r) throw new Error(r.problems.map((p) => p.message).join("; "));
      return json(uri.href, r.structured);
    },
  );

  // not listed: it is a search; the icons topic says how to use it
  server.registerResource(
    "icons",
    new ResourceTemplate("klein://icons{?q}", { list: undefined }),
    { title: "Lucide icons whose name or tags match q, best first", mimeType: "application/json" },
    (uri) => {
      const q = uri.searchParams.get("q") ?? "";
      return json(uri.href, { q: q.slice(0, 64), icons: searchIcons(q, 30) });
    },
  );

  const doc = z.string().describe("The .klein path, e.g. design/app.klein");
  server.registerPrompt(
    "design_screen",
    {
      title: "Design a screen",
      description: "Build a screen in a document from a brief, looking at it and fixing it as it goes",
      argsSchema: z.object({ doc, brief: z.string().describe("What the screen is for and what it shows") }),
    },
    ({ doc, brief }) =>
      ask(`Design a screen in ${doc}: ${brief}

1. klein_get_outline to see what is there, and klein_get_schema { kinds: ["frame", "text"], topic: "ops" }.
2. One klein_apply that builds the screen: a frame on a page (390 wide for a phone), nested auto-layout frames inside, text that wraps where it should. Reuse the document's components and variables where it has them.
3. Read the issues the apply returns and fix them.
4. klein_render_image of the screen; look at it as a designer would (alignment, spacing rhythm, hierarchy, contrast) and fix what looks wrong.
5. klein_check, then say what you built.`),
  );
  server.registerPrompt(
    "make_launch_video",
    {
      title: "Make a launch video",
      description: "A short device video of a screen: scene, stage, camera moves, export",
      argsSchema: z.object({
        doc,
        screen: z.string().describe("The id or name of the frame to show"),
        seconds: z.string().optional().describe("Length, default 6"),
      }),
    },
    ({ doc, screen, seconds }) =>
      ask(`Make a launch video in ${doc} of the screen ${screen}, ${seconds ?? "6"} seconds.

1. Read klein://docs/motion, klein://docs/devices and klein://docs/camera (or klein_get_schema with those topics).
2. One klein_apply: a scene (1920 × 1080, 60 fps) with a stage, a camera and a phone device whose screen is the frame; blocks for an entrance and one or two camera moves.
3. klein_render_image { target: <scene>, suggest_camera: true } for the camera poses; set the camera and its blocks from them, not by hand.
4. klein_render_image { target: <scene>, frames: 8 } and look at the filmstrip: is the device framed, does the motion read? Fix and look again.
5. klein_export { format: "mp4", target: <scene>, save_as: "launch.mp4", wait_seconds: 45 }; if its state is not done, klein_job { id, wait_seconds: 45 } until it is. Say where the file is.`),
  );
  server.registerPrompt(
    "review_design",
    {
      title: "Review a design",
      description: "A design review of a document or one frame, changing nothing",
      argsSchema: z.object({
        doc,
        target: z.string().optional().describe("A frame or page id; default all"),
      }),
    },
    ({ doc, target }) =>
      ask(`Review the design of ${target ? `${target} in ` : ""}${doc}. Change nothing.

1. klein_get_outline, klein_check, and klein_render_image of each screen.
2. klein_get_nodes { resolved: true } where values matter: colours, type sizes, spacing.
3. Report findings, most important first: each with the node id, what is wrong, why it matters, and the change you would make (as ops). Cover hierarchy, alignment, spacing, contrast, consistency with the document's components and variables, and lint issues.`),
  );
  server.registerPrompt(
    "theme_document",
    {
      title: "Theme a document",
      description: "Put a document's colours and radii on variables, then apply a theme",
      argsSchema: z.object({ doc, theme: z.string().describe("The look, e.g. dark, warm, high contrast") }),
    },
    ({ doc, theme }) =>
      ask(`Theme ${doc}: ${theme}.

1. Read klein://docs/variables. klein_find_nodes { where: { kind: "variable" } } for the variables there are.
2. Where colours are plain values, create one variable per colour and then {"op":"bind","within":<the frame>} in the same klein_apply: it binds every use. Radii: bind values can be "name:<variable name>".
   Where one variable plays two roles (a text colour and a fill), create a variable for one role and {"op":"bind","within":<the page>,"from":<the variable>,"to":<the new one>,"kind":"text"} in the same klein_apply: it moves that role's bindings.
3. Give the variables their theme values in one op: {"op":"mode","name":<the theme>,"values":{<variable>:<value>}}, and set mode on the frame that should show it. To change the document's own look, set each variable's value.
4. klein_render_image { target: <a screen>, compare_to: <the rev before> } to see what changed, and klein_get_nodes { resolved: true } to check values. Fix contrast where the theme broke it.`),
  );
}
