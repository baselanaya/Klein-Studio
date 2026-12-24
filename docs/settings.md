# Editor settings

The editor keeps your accent (ultramarine, teal, azure or violet) and canvas backdrop (dark, black or grey) in
`editor.json` in your config directory: `$XDG_CONFIG_HOME/klein`, else `~/.config/klein`;
`~/Library/Application Support/klein` on macOS; `%APPDATA%\klein` on Windows. `KLEIN_CONFIG_DIR` overrides it.
Pick them with "Settings" in the command palette (`Ctrl K`) or the View menu. No document holds them. The daemon
reads and writes the file for the editor tab only, behind the tab's own checks, and keeps keys it does not know. A
file over 64 kB, or one that is not JSON, gives you the defaults and a notice; the next save keeps it as
`editor.json.bad`.

## Your name

Settings also keeps your name. Your changes carry it, so an agent reading a document's history sees who made
them. It is one plain line of at most 64 characters, "Owner" until you set it; the file keeps `"name": "Sam Lee"`.

## Shortcuts

Settings lists every command with its key. Choose a key's button and press the new key (Escape
cancels); Reset puts one back, Reset all puts every one back. A key another command already has is refused with
that command's name, and so are the browser's own keys (`Ctrl W`, `T`, `N`, `Q`, `R`, `F5` and the rest) and
the keys for moving around (Tab, Escape, Enter, Space, the arrows, Page Up and Down). The file keeps only what you
changed, as `"keys": { "tool-rect": "J", "tool-hand": null }` (`null`: no key); a hand-edited conflict puts
the keys back to the defaults with a notice. Ctrl also means Cmd.

## Layouts

Drag the edge of the layers, the properties or the timeline to resize it; double-click the edge, or
press Enter on it, to fold the panel away and back (a folded timeline keeps its play controls). From the keyboard,
Tab reaches the edges after the panels: the arrows move one 16 px (64 with Shift), Home and End go to the least
and most. Three presets, in Settings or the palette ("Layout: Design", "Motion", "Review"), which you can give
keys: Design is the default; Motion makes the timeline taller and the layers narrower; Review folds the layers
and the timeline and leaves the canvas, the agent lane and narrow properties. The file keeps
`"layout": { "left": { "size": 248, "collapsed": false }, "right": …, "timeline": … }`; a size out of range is
brought within it, and a layout that cannot be read goes back to Design with a notice.
