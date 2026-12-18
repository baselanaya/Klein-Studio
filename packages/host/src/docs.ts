// The reference an agent reads once rather than in every tool description: MCP resources
// klein://docs/<topic>, and klein_get_schema topic: <topic> for clients that do not read resources.

export const NOTES = [
  'Sizes: w and h are a number, "hug" (fit the content) or "fill" (take the space the parent has).',
  'Auto-layout: a frame with layout "row" or "column" arranges its children using gap, padding [top, right, bottom, left], mainAlign and crossAlign; x and y of its children are ignored. To stretch a child across, give it "fill" on that axis.',
  'In a frame with layout "none", children sit at their x, y.',
  'Text is "hug" by default and then stays on one line. To wrap it, set w to a number or "fill" and keep h "hug".',
  "Colours are #RRGGBB or #RRGGBBAA. fills and strokes are lists of paints; the whole list is one value.",
  "A screen is a frame placed directly on a page. Build it from nested auto-layout frames rather than absolute positions.",
  "Setting a property to null resets it to its default.",
];

export const MOTION_NOTES = [
  "A scene is a child of the document with w, h, duration (seconds), fps and background. It holds layers, as a page does, and blocks.",
  "A block animates one property of one layer of its scene: { target, prop, from?, to, t0, t1, ease }, times in seconds. Without from it starts from the value the property has at t0. After t1 the value stays at to. A block that starts later on the same property takes over at its t0; blocks never blend.",
  'ease is "linear", { cubic: [x1, y1, x2, y2] } or { spring: { bounce } } with bounce 0 (no overshoot) to 0.8.',
  "Numbers, colours and paint lists of the same shape are interpolated; anything else switches at t0.",
  "In an auto-layout frame a child's x and y are ignored at rest, and a block on them moves the child by its value minus the rest value: from 24 to 0 on y slides it up into place.",
  "An entrance: opacity from 0 to 1 and y from 24 to 0 over 0.5 s with { spring: { bounce: 0 } }. A stagger: the same for each item, each starting 0.06 s after the one before, all in one klein_apply.",
  "Look at motion with klein_render_image frames (a filmstrip) or t.",
];

export const SYSTEM_NOTES = [
  "A component is a frame with component: true. An instance (kind instance, component: <frame id>) shows it; a frame property set on the instance itself wins over the component's.",
  'Inside an instance a node is addressed "<instance id>/<node id>" ("<instance id>/<nested instance id>/<node id>" deeper). A set with that id overrides those properties in that instance only; null takes an override away. A change to the component reaches every instance, and overrides survive it.',
  'A variable is a child of the document with value: a colour or a number. Bind it on a node with bind: { "fills[0].color": "<variable id>", "radius": "<variable id>" }, where a value is an id, a $ref made earlier in the same call, or "name:<variable name>"; changing its value changes every bound node. The plain value stays, as the fallback. On an instance, or a node inside one, bind merges per path over its component: { "radius": null } drops one inherited binding, {} drops them all.',
  "klein_export format react writes a frame as React and Tailwind: auto-layout as flex, variables as CSS variables, components as React components.",
];

const lines = (...l: string[]) => `${l.join("\n")}\n`;

export const TOPICS = {
  ops: lines(
    "# Ops (klein_apply)",
    "One call is one atomic, undoable transaction: if any op fails, nothing is applied and every problem comes back with its op_index and a hint.",
    '- create: {"op":"create","ref":"$card","kind":"frame","name":"Card","at":{"parent":"<id or $ref>"},"props":{...}}',
    '- set: {"op":"set","id":"<id or $ref>","name":"New name","props":{"gap":12,"x":null}}; null resets a property to its default',
    '- move: {"op":"move","id":"<id>","at":{"parent":"<id>","after":"<sibling id>"}}',
    '- copy: {"op":"copy","id":"<id>","ref":"$copy","at":{"parent":"<id>"}} duplicates the subtree',
    '- delete: {"op":"delete","id":"<id>"}',
    '"at" places a node last by default; "after": null is first; "before" or "after" names a sibling. A $ref names a node created earlier in the same call, and refs maps each to its id in the answer.',
    "Build a screen in one call or a few: a frame on a page, nested auto-layout frames inside. render: true returns a picture of what changed. Read the issues each apply returns and fix them.",
    "",
    ...NOTES.map((n) => `- ${n}`),
  ),
  motion: lines("# Motion", ...MOTION_NOTES.map((n) => `- ${n}`)),
  components: lines("# Components and instances", ...SYSTEM_NOTES.slice(0, 2).map((n) => `- ${n}`)),
  variables: lines(
    "# Variables",
    `- ${SYSTEM_NOTES[2]}`,
    "- Theme a document by changing variable values: every bound node follows. klein_get_nodes resolved: true reads the values as drawn.",
  ),
  export: lines(
    "# Export (klein_export)",
    "Files go to klein-out/ in the workspace; save_as names the file or folder there.",
    "- png, svg: a still of a node, frame or page (svg: 2D only). scale multiplies the size.",
    "- react: a frame as React and Tailwind: auto-layout as flex, variables as CSS variables, components as React components. The folder save_as is replaced whole.",
    "- mp4: a scene as H.264 (codec: hevc or av1 where the encoder has them), as a job. png-seq: a folder of frame-00000.png ..., as a job, needs no encoder.",
    "- A job: klein_job { id, wait_seconds: 25 } answers when it ends; cancel: true stops it and leaves no file. Clients with MCP Tasks get the export as a task.",
    "- klein_render_image only looks: it writes nothing.",
  ),
  camera: lines(
    "# Camera",
    "A scene with a stage shows devices in 3D. The stage holds one camera: position [x, y, z], lookAt [x, y, z], fov (vertical degrees, 10 to 100), focus and aperture (depth of field; aperture 0 is all sharp).",
    "- Do not do the camera maths by hand: klein_render_image { target: <scene>, suggest_camera: true } returns cameras for the views front, hero-left, hero-right, top-down and close-up, framing the devices (a device as target frames only it). A number in place of true is the part of the frame height to fill (default 0.8).",
    '- Put a pose in an op: {"op":"set","id":"<camera id>","props":{ ...cameras["hero-left"] }}, or animate position and lookAt with blocks for a camera move.',
    "- Check a move with klein_render_image frames (a filmstrip of the scene).",
  ),
  devices: lines(
    "# Devices",
    'A device is a child of a scene\'s stage: model "phone", "tablet" or "laptop"; screen, the id of a frame it shows (live, animated with the scene); position and rotation ([x, y, z], degrees); finish "graphite", "silver" or "sand".',
    "- The device is built around its screen: the screen keeps the frame's aspect, within what the model allows.",
    "- asset names a bought model from assets/devices where the workspace has one; the procedural model stands in where it is missing.",
    "- Animate rotation and position with blocks, as any property. Frame the device with suggest_camera (klein://docs/camera).",
  ),
} as const;
export type Topic = keyof typeof TOPICS;
