# Glossary

The words Klein uses, each with one meaning. No implementation detail belongs here.

| Term | Meaning | Not to be confused with |
|---|---|---|
| **Document** | Everything in one `.klein` file: pages, scenes and variables. | A page |
| **Node** | One thing in a document with an identity, a kind, a name, a parent and properties. | A layer (a drawn result) |
| **Kind** | What a node is: page, frame, text, scene, block, and so on. Fixed for the node's life. | |
| **Page** | A canvas holding design nodes. | A frame |
| **Frame** | A rectangular container; the unit a screen is designed in. | Artboard, board |
| **Auto-layout** | A frame arranging its children in a row or column with gap and padding. | |
| **Sizing** | How a node gets its width or height: fixed, hug (fit its content) or fill (take available space). | |
| **Component** | A frame marked reusable. | An instance |
| **Instance** | A node that shows a component and may differ from it through overrides. | A copy |
| **Override** | One property of one node inside an instance set differently from the component. | |
| **NodeAddr** | Where a node is drawn: its id, or for a node inside an instance the ids of the instances it is in, then its own, joined by slashes. | An id |
| **Detach** | Turn an instance into plain layers that no longer follow the component. | Delete |
| **Variable** | A named value (a colour or a number) that properties can be bound to. | Token, style |
| **Binding** | A property of a node that takes its value from a variable; the node keeps a plain value as the fallback. | An override |
| **Variant** | One combination of a component's axis values (size=sm, state=hover), stored as the changes it makes to the component. | A copy of a component |
| **Axis** | A named list of values a component varies along; its first value is the component as drawn. The axis `state` is interaction states; the axis `width` makes a responsive set. | |
| **Component property** | A named part of a component an instance sets directly: a text, whether a layer shows, or which component a nested instance shows. | An override |
| **Slot** | A frame in a component that an instance fills with its own children. | |
| **Responsive set** | A component with a `width` axis: one page whose breakpoints are its variants. | |
| **Collection** | A group of variables with named modes. | |
| **Mode** | One set of values for a collection's variables (light, dark); a frame picks one for everything inside it. | A variant |
| **Alias** | A variable whose value is another variable. | |
| **Style** | A named set of text properties or effects that nodes use and that wins over their own values. | A variable |
| **Run** | A range of a text's characters drawn with another weight, size, colour, font, underline or link. | A line |
| **Advisory** | A lint issue worth a look that is not a failure. | |
| **Scene** | A timed composition with a duration and frame rate; what a video is exported from. | A page |
| **Block** | One animated change: a property of a node goes to a value over a time span with an easing. | Keyframe, track |
| **Rest value** | A property's value in the document with no blocks applied. | |
| **Track** | The blocks on one property of one node, in the order they start. Derived, never stored. | |
| **Playhead** | The time a scene is shown at in the editor. | |
| **Pose** | A value a property has at one time, set by changing the layer with Record on; stored as blocks. | Keyframe |
| **Stagger** | The same entrance on several layers, each starting a little after the one before. | |
| **Stage** | The 3D space of a scene, holding devices and one camera. | Scene |
| **Device** | A 3D object on a stage that shows a frame on its screen. | Mockup |
| **Camera** | The one point of view of a stage: where it is, what it looks at, how wide it sees. Moves with blocks like any property. | Viewport |
| **Render tab** | The daemon's own headless browser tab that paints 3D stills when no visible tab of the person's can. Never counted as the person's. | Editor tab |
| **Op** | One primitive edit: create, set, move or delete. | |
| **Transaction** | An ordered batch of ops by one actor, applied wholly or not at all, undone as one step. | Batch (informal synonym) |
| **Actor** | Who made a transaction: a person or an agent. | |
| **Session** | The single owner of a live document; applies transactions and keeps history. | The editor |
| **Replica** | An editor's read-only copy of a document, kept current by the owner's ordered changes. | A second owner |
| **Gesture** | One continuous action by a person (a drag, a scrub of a field): many previews on screen, then one transaction, so one undo step. | A transaction (what a gesture ends in) |
| **Preview** | What the editor shows for a gesture, or for a change sent and not yet answered, on top of the replica. Never written, never a revision. | A dry run asked for by an agent |
| **Revision** | A number that increases with each committed transaction in a session. | The file format version |
| **Evaluate** | To compute what a page, frame or scene looks like at a time. | Render |
| **Resolved scene** | The result of evaluating: plain drawable data with nothing left to look up. | |
| **Paint** | To turn a resolved scene into pixels. | Evaluate |
| **Still** | One painted image of a node or of a scene at a time. | Screenshot (which includes editor chrome) |
| **Filmstrip** | Several stills of a scene at different times on one image. | |
| **Lint** | Automatic checks on a design: overflow, clipped text, overlap, accessibility. | |
| **Daemon** | The local background process that owns open documents and their files, and connects agents and editors to them. | The MCP server (its front end) |
| **Export directory** | The one folder, inside a workspace root, where exports are written. | |
| **Workspace root** | A folder the daemon is allowed to read and write. | |
| **Agent lane** | The editor strip listing agent transactions for review. | |
| **Chip** | One agent transaction in the lane. It is applied, accepted or reverted. | |
| **Agent cursor** | The pointer and tag on the canvas that show where an agent is working and what it is doing. | Presence |
| **Build-in** | How what an agent made arrives on the canvas: part by part, in document order, in under a second. | |
| **Activity** | What the daemon tells a tab about an agent's tool calls: one began, the last in flight ended, the agent left. | |
| **Accept** | A person marks a chip as reviewed. Changes nothing in the document. | Approval |
| **Revert** | To take back one past transaction, out of order, leaving alone whatever was changed after it. | Undo (the actor's own latest), Restore (the whole document) |
| **Kept** | What a revert left alone because a later transaction wrote it. Listed on the chip. | |
| **Approval** | A person's yes or no to a destructive transaction before it is applied. | Accept (after the fact) |
| **Write stamp** | Who last wrote a cell and in which transaction. Undo and revert restore a cell only if its stamp is still theirs. | |
| **Guide** | A line the canvas draws while a drag is snapped to another layer's edge or centre. | |
| **Lowered op** | An op the daemon turns into core ops before applying (`icon`, `markup`, `boolean`, `outline`, `flatten`). The file never holds it. | |
| **Mask** | A rect, ellipse or path with `mask: true`. It clips the siblings after it and is not drawn. | Clip (a frame's own bounds) |
| **Export set** | One `klein_export` of several targets or scales into one folder (`logo.png`, `logo@2x.png`). | |
| **Markup import** | Building layers from restricted JSX + Tailwind or HTML + inline CSS. The code is read, never run. | |
