// Klein Studio design tokens: the single source of truth.
// Plain data, no dependencies. The editor chrome reads the generated CSS (dist/tokens.css);
// the CanvasKit overlay (selection, guides, playhead) imports these values directly.
// Spec and rationale: docs/design-system.md

export type Hex = `#${string}`;
export type ThemeName = "light" | "dark";

/** `#RRGGBB` + opacity -> `#RRGGBBAA`. */
export const alpha = (hex: Hex, a: number): Hex =>
  `${hex.slice(0, 7)}${Math.round(a * 255)
    .toString(16)
    .padStart(2, "0")
    .toUpperCase()}` as Hex;

// ---------------------------------------------------------------------------------------------
// Primitives. Never used directly by components; semantic tokens below point at them.
// ---------------------------------------------------------------------------------------------

export const primitives = {
  white: "#FFFFFF",
  black: "#000000",
  // One neutral ramp, tinted slightly toward ultramarine. 50 = Chalk, 850 = Graphite, 950 = Ink.
  neutral: {
    25: "#FAFBFC",
    50: "#F6F7F9",
    100: "#EEF0F3",
    150: "#E4E7EC",
    200: "#D8DCE3",
    300: "#C2C7D0",
    350: "#B0B6C1",
    400: "#A3A9B5",
    450: "#7F8693",
    500: "#747B88",
    550: "#636A77",
    600: "#565C68",
    650: "#4A505C",
    700: "#424753",
    750: "#343842",
    800: "#2B2E36",
    850: "#23262D",
    900: "#1B1D23",
    950: "#14161A",
  },
  // 700 = International Klein Blue as given in the brief; 400 = its dark-theme partner.
  ultramarine: {
    50: "#EEF2FF",
    100: "#DDE5FF",
    200: "#BCCBFF",
    300: "#8AA2FF",
    400: "#5B7CFF",
    500: "#3358F0",
    600: "#1A3FD0",
    700: "#002FA7",
    800: "#002480",
    900: "#001A5C",
  },
  // 500 = Rose from the brief.
  rose: {
    50: "#FFF0F5",
    100: "#FFDCE8",
    200: "#FBB8CF",
    300: "#F58FB2",
    400: "#EC6694",
    500: "#E0447C",
    600: "#C42D65",
    700: "#A21F50",
    800: "#7A173D",
    900: "#4F1029",
  },
  // 500 = Gold from the brief. 600/700 exist because 500 cannot draw a line or set text on Chalk.
  gold: {
    50: "#FBF6E3",
    100: "#F5EABD",
    200: "#EBD88A",
    300: "#DFC458",
    400: "#D4B23A",
    500: "#C9A227",
    600: "#A07E12",
    700: "#7A5F0A",
    800: "#5A4608",
    900: "#3D2F06",
  },
  // Status hues sit away from the three role hues: vermilion (not rose), orange (not gold), green.
  red: { 300: "#FF8A75", 400: "#F0604C", 600: "#C4291C", 700: "#A82015" },
  orange: { 300: "#F5A35C", 400: "#E58A3A", 600: "#B4530A", 700: "#94440A" },
  green: { 300: "#5ACB95", 400: "#3FB67C", 600: "#1B7F4B", 700: "#17713F" },
  // Extra agent tints. All stay in the rose/magenta arc so "pink means agent" holds for any agent.
  agent: {
    fuchsia: { 300: "#E58AD3", 400: "#D45CBB", 600: "#B93A9E", 700: "#8F2478" },
    mulberry: { 300: "#F2A0BC", 400: "#E77FA3", 600: "#96285A", 700: "#7A1F49" },
    orchid: { 300: "#CFA0F0", 400: "#BE7BE6", 600: "#A64FCF", 700: "#7D34A3" },
  },
} as const;

const p = primitives;
const n = p.neutral;

// ---------------------------------------------------------------------------------------------
// Semantic colour. Light and dark share one shape; the self-check enforces it.
// ---------------------------------------------------------------------------------------------

interface Role {
  /** Fill for the role's strongest element (primary button, chip dot, block). */
  solid: Hex;
  solidHover: Hex;
  solidPressed: Hex;
  /** Text/icon on `solid`. */
  onSolid: Hex;
  /** The role colour as text or an icon on a surface (4.5:1). */
  text: Hex;
  /** The role colour as a line or a mark on a surface (3:1). */
  mark: Hex;
  /** Translucent wash over any surface: selected row, chip background. */
  tint: Hex;
  tintStrong: Hex;
}

interface Status {
  solid: Hex;
  onSolid: Hex;
  text: Hex;
  tint: Hex;
}

export interface AgentTint {
  name: string;
  /** Dot, chip edge, canvas outline (3:1 on panel and canvas). */
  mark: Hex;
  /** Monogram text on `mark`. */
  onMark: Hex;
  /** Label text (4.5:1 on panel and on its own tint). */
  text: Hex;
  tint: Hex;
}

export interface ColorScheme {
  surface: {
    /** The pasteboard behind frames. */
    canvas: Hex;
    /** Panels, top bar, agent lane, timeline sheet. */
    panel: Hex;
    /** Wells inside a panel: timeline tracks, segmented-control trough, code. */
    sunken: Hex;
    /** Fields and other controls that sit on a panel. */
    raised: Hex;
    /** Popovers, menus, dialogs, command palette, toasts. */
    overlay: Hex;
    /** Tooltips. */
    inverse: Hex;
    /** Behind a modal dialog. */
    scrim: Hex;
  };
  border: {
    /** Decorative hairline between regions. No contrast requirement. */
    subtle: Hex;
    /** Hairline around overlays and resting buttons. */
    default: Hex;
    /** The boundary that identifies a control (field, toggle, checkbox, slider track): 3:1. */
    control: Hex;
  };
  text: {
    primary: Hex;
    secondary: Hex;
    tertiary: Hex;
    /** Exempt from contrast by WCAG; never the only cue. */
    disabled: Hex;
    /** On `surface.inverse`. */
    inverse: Hex;
  };
  state: {
    hover: Hex;
    pressed: Hex;
    /** Selection in a panel that does not have focus. */
    selectedInactive: Hex;
  };
  /** Ultramarine: you. Selection, handles, focus, the primary action. */
  user: Role;
  /** Rose: agents. Presence and transactions. */
  agent: Role;
  /** Gold: time. Playhead, blocks, keyframes, animated-property marks. */
  time: Role;
  danger: Status;
  warning: Status;
  success: Status;
  focus: { ring: Hex };
  /** Agent 1 is `agent` itself; these cover agents 2..4. See `agentTint`. */
  agentTints: readonly AgentTint[];
  /** Drawn by CanvasKit, not CSS. */
  canvas: {
    selectionStroke: Hex;
    /** 1px line outside the selection stroke so it survives on any artwork. */
    selectionHalo: Hex;
    handleFill: Hex;
    handleStroke: Hex;
    marqueeFill: Hex;
    marqueeStroke: Hex;
    /** Smart guides and snap lines. */
    guideSnap: Hex;
    /** Persistent ruler guides. */
    guideRuler: Hex;
    measureFill: Hex;
    measureText: Hex;
    agentEditStroke: Hex;
    agentEditFill: Hex;
    agentEditLabelFill: Hex;
    agentEditLabelText: Hex;
    frameLabel: Hex;
    playhead: Hex;
    keyframeFill: Hex;
    keyframeSelected: Hex;
    blockFill: Hex;
    blockBorder: Hex;
    blockText: Hex;
    /** Inset ring on a selected block. Ultramarine 700 in both themes: it is measured against gold, not the track. */
    blockSelectedStroke: Hex;
    animatedMark: Hex;
    checkerA: Hex;
    checkerB: Hex;
    pixelGrid: Hex;
    rulerText: Hex;
    rulerTick: Hex;
  };
}

const light: ColorScheme = {
  surface: {
    canvas: n[150],
    panel: n[50],
    sunken: n[100],
    raised: p.white,
    overlay: p.white,
    inverse: n[950],
    scrim: alpha(n[950], 0.4),
  },
  border: { subtle: n[150], default: n[200], control: n[450] },
  text: { primary: n[950], secondary: n[650], tertiary: n[550], disabled: n[400], inverse: n[50] },
  state: { hover: alpha(n[950], 0.06), pressed: alpha(n[950], 0.1), selectedInactive: alpha(n[950], 0.08) },
  user: {
    solid: p.ultramarine[700],
    solidHover: p.ultramarine[800],
    solidPressed: p.ultramarine[900],
    onSolid: p.white,
    text: p.ultramarine[700],
    mark: p.ultramarine[700],
    tint: alpha(p.ultramarine[700], 0.1),
    tintStrong: alpha(p.ultramarine[700], 0.18),
  },
  agent: {
    solid: p.rose[500],
    solidHover: p.rose[600],
    solidPressed: p.rose[700],
    onSolid: n[950],
    text: p.rose[700],
    mark: p.rose[500],
    tint: alpha(p.rose[500], 0.1),
    tintStrong: alpha(p.rose[500], 0.18),
  },
  time: {
    solid: p.gold[500],
    solidHover: p.gold[400],
    solidPressed: p.gold[600],
    onSolid: n[950],
    text: p.gold[700],
    mark: p.gold[600],
    tint: alpha(p.gold[500], 0.16),
    tintStrong: alpha(p.gold[500], 0.28),
  },
  danger: { solid: p.red[600], onSolid: p.white, text: p.red[700], tint: alpha(p.red[600], 0.1) },
  warning: { solid: p.orange[600], onSolid: p.white, text: p.orange[700], tint: alpha(p.orange[600], 0.1) },
  success: { solid: p.green[600], onSolid: p.white, text: p.green[700], tint: alpha(p.green[600], 0.1) },
  focus: { ring: p.ultramarine[700] },
  agentTints: [
    {
      name: "fuchsia",
      mark: p.agent.fuchsia[600],
      onMark: p.white,
      text: p.agent.fuchsia[700],
      tint: alpha(p.agent.fuchsia[600], 0.1),
    },
    {
      name: "mulberry",
      mark: p.agent.mulberry[600],
      onMark: p.white,
      text: p.agent.mulberry[700],
      tint: alpha(p.agent.mulberry[600], 0.1),
    },
    {
      name: "orchid",
      mark: p.agent.orchid[600],
      onMark: p.white,
      text: p.agent.orchid[700],
      tint: alpha(p.agent.orchid[600], 0.1),
    },
  ],
  canvas: {
    selectionStroke: p.ultramarine[700],
    selectionHalo: alpha(p.white, 0.7),
    handleFill: p.white,
    handleStroke: p.ultramarine[700],
    marqueeFill: alpha(p.ultramarine[700], 0.08),
    marqueeStroke: p.ultramarine[700],
    guideSnap: p.ultramarine[700],
    guideRuler: alpha(p.ultramarine[700], 0.55),
    measureFill: p.ultramarine[700],
    measureText: p.white,
    agentEditStroke: p.rose[500],
    agentEditFill: alpha(p.rose[500], 0.08),
    agentEditLabelFill: p.rose[500],
    agentEditLabelText: n[950],
    frameLabel: n[650],
    playhead: p.gold[600],
    keyframeFill: p.gold[600],
    keyframeSelected: p.ultramarine[700],
    blockFill: p.gold[500],
    blockBorder: p.gold[600],
    blockText: n[950],
    blockSelectedStroke: p.ultramarine[700],
    animatedMark: p.gold[600],
    checkerA: p.white,
    checkerB: n[150],
    pixelGrid: alpha(n[950], 0.1),
    rulerText: n[550],
    rulerTick: n[300],
  },
};

const dark: ColorScheme = {
  surface: {
    canvas: n[950],
    panel: n[850],
    sunken: n[900],
    raised: n[800],
    overlay: n[800],
    inverse: n[100],
    scrim: alpha(p.black, 0.55),
  },
  border: { subtle: n[750], default: n[700], control: n[500] },
  text: { primary: n[100], secondary: n[350], tertiary: n[400], disabled: n[600], inverse: n[950] },
  state: {
    hover: alpha(p.white, 0.07),
    pressed: alpha(p.white, 0.12),
    selectedInactive: alpha(p.white, 0.1),
  },
  user: {
    solid: p.ultramarine[400],
    solidHover: p.ultramarine[300],
    solidPressed: p.ultramarine[200],
    onSolid: n[950],
    text: p.ultramarine[300],
    mark: p.ultramarine[400],
    tint: alpha(p.ultramarine[400], 0.2),
    tintStrong: alpha(p.ultramarine[400], 0.32),
  },
  agent: {
    solid: p.rose[500],
    solidHover: p.rose[400],
    solidPressed: p.rose[600],
    onSolid: n[950],
    text: p.rose[300],
    mark: p.rose[500],
    tint: alpha(p.rose[500], 0.18),
    tintStrong: alpha(p.rose[500], 0.3),
  },
  time: {
    solid: p.gold[500],
    solidHover: p.gold[400],
    solidPressed: p.gold[600],
    onSolid: n[950],
    text: p.gold[300],
    mark: p.gold[500],
    tint: alpha(p.gold[500], 0.16),
    tintStrong: alpha(p.gold[500], 0.28),
  },
  danger: { solid: p.red[400], onSolid: n[950], text: p.red[300], tint: alpha(p.red[400], 0.16) },
  warning: { solid: p.orange[400], onSolid: n[950], text: p.orange[300], tint: alpha(p.orange[400], 0.16) },
  success: { solid: p.green[400], onSolid: n[950], text: p.green[300], tint: alpha(p.green[400], 0.16) },
  focus: { ring: p.ultramarine[400] },
  agentTints: [
    {
      name: "fuchsia",
      mark: p.agent.fuchsia[400],
      onMark: n[950],
      text: p.agent.fuchsia[300],
      tint: alpha(p.agent.fuchsia[400], 0.18),
    },
    {
      name: "mulberry",
      mark: p.agent.mulberry[400],
      onMark: n[950],
      text: p.agent.mulberry[300],
      tint: alpha(p.agent.mulberry[400], 0.18),
    },
    {
      name: "orchid",
      mark: p.agent.orchid[400],
      onMark: n[950],
      text: p.agent.orchid[300],
      tint: alpha(p.agent.orchid[400], 0.18),
    },
  ],
  canvas: {
    selectionStroke: p.ultramarine[400],
    selectionHalo: alpha(n[950], 0.7),
    handleFill: p.white,
    handleStroke: p.ultramarine[400],
    marqueeFill: alpha(p.ultramarine[400], 0.14),
    marqueeStroke: p.ultramarine[400],
    guideSnap: p.ultramarine[400],
    guideRuler: alpha(p.ultramarine[400], 0.55),
    measureFill: p.ultramarine[400],
    measureText: n[950],
    agentEditStroke: p.rose[500],
    agentEditFill: alpha(p.rose[500], 0.1),
    agentEditLabelFill: p.rose[500],
    agentEditLabelText: n[950],
    frameLabel: n[350],
    playhead: p.gold[500],
    keyframeFill: p.gold[500],
    keyframeSelected: p.ultramarine[400],
    blockFill: p.gold[500],
    blockBorder: p.gold[300],
    blockText: n[950],
    blockSelectedStroke: p.ultramarine[700],
    animatedMark: p.gold[500],
    checkerA: n[800],
    checkerB: n[850],
    pixelGrid: alpha(p.white, 0.1),
    rulerText: n[400],
    rulerTick: n[650],
  },
};

export const themes: Record<ThemeName, ColorScheme> = { light, dark };

/**
 * Tint for the Nth connected agent (0-based). Agent 0 is Rose itself. Four tints, then they
 * repeat: colour never identifies an agent on its own, the two-letter monogram does.
 */
export function agentTint(index: number, theme: ThemeName): AgentTint {
  const t = themes[theme];
  const all: AgentTint[] = [
    { name: "rose", mark: t.agent.mark, onMark: t.agent.onSolid, text: t.agent.text, tint: t.agent.tint },
    ...t.agentTints,
  ];
  return all[((index % all.length) + all.length) % all.length] as AgentTint; // index is reduced mod length, never out of range
}

// ---------------------------------------------------------------------------------------------
// Canvas metrics (CSS px at zoom-independent size; multiply by devicePixelRatio when drawing).
// ---------------------------------------------------------------------------------------------

export const canvasMetrics = {
  selectionStrokeWidth: 1.5,
  selectionHaloWidth: 1,
  hoverStrokeWidth: 2,
  handleSize: 8,
  handleRadius: 1.5,
  handleStrokeWidth: 1.5,
  /** Invisible padding around a handle: 8 + 2*8 = a 24px target. */
  handleHitSlop: 8,
  rotateZone: 12,
  guideWidth: 1,
  guideTick: 4,
  snapThreshold: 6,
  measureLabelHeight: 16,
  measureLabelRadius: 3,
  agentEditStrokeWidth: 1.5,
  /** The rose wash holds, then fades. */
  agentEditHoldMs: 600,
  agentEditFadeMs: 900,
  frameLabelGap: 6,
  playheadWidth: 1,
  playheadHeadWidth: 11,
  playheadHeadHeight: 14,
  keyframeSize: 10,
  blockHeight: 20,
  blockRadius: 4,
  checkerSize: 8,
  /** The pixel grid appears at this zoom and above. */
  pixelGridMinZoom: 8,
} as const;

// ---------------------------------------------------------------------------------------------
// Typography
// ---------------------------------------------------------------------------------------------

export const fontFamily = {
  ui: "'Hanken Grotesk', system-ui, -apple-system, 'Segoe UI', sans-serif",
  mono: "'Commit Mono', ui-monospace, 'SF Mono', Menlo, Consolas, monospace",
  display: "'Bricolage Grotesque', 'Hanken Grotesk', system-ui, sans-serif",
} as const;

export interface TextStyle {
  family: keyof typeof fontFamily;
  /** px */
  size: number;
  /** px */
  line: number;
  weight: number;
  /** em. Size-specific: positive when small, negative when large. */
  tracking: number;
}

export const textStyles = {
  // Interface
  caption: { family: "ui", size: 11, line: 16, weight: 500, tracking: 0.01 },
  body: { family: "ui", size: 12, line: 16, weight: 400, tracking: 0.005 },
  bodyStrong: { family: "ui", size: 12, line: 16, weight: 600, tracking: 0.005 },
  label: { family: "ui", size: 13, line: 20, weight: 400, tracking: 0 },
  labelStrong: { family: "ui", size: 13, line: 20, weight: 600, tracking: 0 },
  title: { family: "ui", size: 15, line: 20, weight: 600, tracking: -0.005 },
  heading: { family: "ui", size: 18, line: 24, weight: 600, tracking: -0.01 },
  // Numbers and code: always tabular
  numeric: { family: "mono", size: 11, line: 16, weight: 400, tracking: 0 },
  code: { family: "mono", size: 12, line: 20, weight: 400, tracking: 0 },
  // Display: empty states and the site only
  displaySm: { family: "display", size: 22, line: 28, weight: 600, tracking: -0.015 },
  displayMd: { family: "display", size: 32, line: 36, weight: 600, tracking: -0.022 },
  displayLg: { family: "display", size: 48, line: 52, weight: 600, tracking: -0.03 },
} as const satisfies Record<string, TextStyle>;

// ---------------------------------------------------------------------------------------------
// Space, size, shape
// ---------------------------------------------------------------------------------------------

/** 4px grid with a 2px half step for nudges inside small controls. Key = px / 4. */
export const space = {
  0: 0,
  0.5: 2,
  1: 4,
  1.5: 6,
  2: 8,
  3: 12,
  4: 16,
  5: 20,
  6: 24,
  8: 32,
  10: 40,
  12: 48,
  16: 64,
} as const;

export const size = {
  /** Control heights. `sm` is the inspector default, `md` toolbars and buttons, `lg` dialogs. */
  controlSm: 24,
  controlMd: 28,
  controlLg: 32,
  /** WCAG 2.5.8 minimum; nothing interactive is smaller in either axis. */
  hitMin: 24,
  /** Applied under `(pointer: coarse)`. */
  hitCoarse: 40,
  icon: 16,
  iconSm: 12,
  iconLg: 20,
  rowTree: 28,
  rowMenu: 28,
  topBar: 40,
  toolbar: 40,
  panelHeader: 36,
  panelWidth: 248,
  panelMin: 200,
  panelMax: 400,
  agentLane: 40,
  timelineTrack: 28,
  timelineRuler: 24,
  treeIndent: 16,
} as const;

/** Nested radii add up: outer = inner + the padding between them. */
export const radius = { xs: 2, sm: 4, md: 6, lg: 8, xl: 12, full: 9999 } as const;

export const borderWidth = { hairline: 1, strong: 1.5, focus: 2 } as const;

export const focusRing = { width: 2, offset: 1 } as const;

export interface ShadowLayer {
  x: number;
  y: number;
  blur: number;
  spread: number;
  color: Hex;
}

/** Shadows are neutral, never tinted. In dark, the hairline does the work and the shadow only grounds it. */
export const shadows: Record<ThemeName, Record<"sm" | "md" | "lg", ShadowLayer[]>> = {
  light: {
    sm: [{ x: 0, y: 1, blur: 2, spread: 0, color: alpha(n[950], 0.08) }],
    md: [
      { x: 0, y: 0, blur: 0, spread: 1, color: alpha(n[950], 0.08) },
      { x: 0, y: 4, blur: 12, spread: -2, color: alpha(n[950], 0.12) },
    ],
    lg: [
      { x: 0, y: 0, blur: 0, spread: 1, color: alpha(n[950], 0.08) },
      { x: 0, y: 16, blur: 40, spread: -8, color: alpha(n[950], 0.22) },
    ],
  },
  dark: {
    sm: [{ x: 0, y: 1, blur: 2, spread: 0, color: alpha(p.black, 0.3) }],
    md: [
      { x: 0, y: 0, blur: 0, spread: 1, color: alpha(p.white, 0.09) },
      { x: 0, y: 6, blur: 16, spread: -2, color: alpha(p.black, 0.5) },
    ],
    lg: [
      { x: 0, y: 0, blur: 0, spread: 1, color: alpha(p.white, 0.09) },
      { x: 0, y: 20, blur: 48, spread: -8, color: alpha(p.black, 0.65) },
    ],
  },
};

/**
 * Overlays use the browser top layer (popover, dialog), so these only order things that stay in
 * the page flow, and give Radix portals one agreed order.
 */
export const zIndex = {
  canvas: 0,
  canvasOverlay: 10,
  panel: 100,
  sheet: 200,
  floatingToolbar: 300,
  popover: 1000,
  menu: 1100,
  dialog: 1200,
  commandPalette: 1300,
  toast: 1400,
  tooltip: 1500,
  drag: 1600,
} as const;

// ---------------------------------------------------------------------------------------------
// Motion
// ---------------------------------------------------------------------------------------------

export interface Spring {
  /** Seconds to reach the target, Apple's "response". Not a duration: a spring has none. */
  response: number;
  /** 1 = critically damped, no overshoot. Below 1 overshoots. */
  dampingRatio: number;
  /** For Motion's `{ type: 'spring', bounce, visualDuration }`. */
  bounce: number;
  /** For Motion's `{ type: 'spring', stiffness, damping, mass }`. Mass is always 1. */
  stiffness: number;
  damping: number;
  mass: 1;
}

/** Converts Apple's two designer parameters to the physics triplet. */
export function spring(response: number, dampingRatio: number): Spring {
  const omega = (2 * Math.PI) / response;
  const round = (v: number) => Math.round(v * 10) / 10;
  return {
    response,
    dampingRatio,
    bounce: Math.round((1 - dampingRatio) * 100) / 100,
    stiffness: round(omega * omega),
    damping: round(2 * dampingRatio * omega),
    mass: 1,
  };
}

/** Position of a unit-step spring at time t (seconds). Used to bake CSS `linear()` curves. */
export function springValue(s: Spring, t: number): number {
  const omega = (2 * Math.PI) / s.response;
  const z = s.dampingRatio;
  if (z >= 1) return 1 - (1 + omega * t) * Math.exp(-omega * t);
  const wd = omega * Math.sqrt(1 - z * z);
  return 1 - Math.exp(-z * omega * t) * (Math.cos(wd * t) + ((z * omega) / wd) * Math.sin(wd * t));
}

export const springs = {
  /** Hover fills, toggles, tooltips, the segmented-control thumb. */
  snap: spring(0.18, 1),
  /** Popovers, menus and dialogs growing from their trigger. */
  popover: spring(0.24, 1),
  /** Panels and sheets opened by a click or a key. No bounce. */
  panel: spring(0.35, 1),
  /** The timeline sheet after a flick. Bounce is earned by the gesture. */
  sheetFlick: spring(0.35, 0.8),
  /** Canvas settling after a fling or a zoom-to-fit. */
  canvas: spring(0.45, 0.9),
  /** A value or a layer settling after a drop. */
  drop: spring(0.3, 0.85),
} as const;

export const motion = {
  /** Press feedback is immediate: no transition on pointer-down. */
  pressScale: 0.97,
  /** Colour and opacity changes that are not springs. */
  durationFast: 100,
  durationBase: 160,
  /** Reduced motion: every spring becomes a cross-fade of this length; nothing translates or scales. */
  durationReduced: 120,
  easeOut: "cubic-bezier(0.2, 0, 0, 1)",
  /** Drag starts after this many px so a click is never a drag. */
  dragThreshold: 3,
  /** Rubber-band constant at the ends of the timeline. */
  rubberBand: 0.55,
  /** Scroll-like deceleration for fling projection. */
  decelerationRate: 0.998,
  tooltipDelay: 500,
  tooltipSkipDelay: 300,
} as const;

// ---------------------------------------------------------------------------------------------
// Icons
// ---------------------------------------------------------------------------------------------

export const icon = {
  set: "Lucide",
  licence: "ISC",
  /** Drawn on a 24 grid, rendered at 16 with a constant 1.5px stroke. */
  grid: 24,
  size: 16,
  strokeWidth: 1.5,
  linecap: "round",
  linejoin: "round",
} as const;

// ---------------------------------------------------------------------------------------------
// Contrast contract. Every text/background and UI/background pair the system specifies.
// `fg` and `bg` are paths into a ColorScheme. A translucent colour is composited over `over`
// (default: surface.panel) before measuring. The build fails if any pair is below `min`.
// ---------------------------------------------------------------------------------------------

export interface ContrastPair {
  fg: string;
  bg: string;
  /** 4.5 = text, 3 = large text and UI parts (WCAG 2.2 1.4.3 / 1.4.11). */
  min: 4.5 | 3;
  use: string;
  over?: string | undefined;
}

const text = (fg: string, bg: string, use: string, over?: string): ContrastPair => ({
  fg,
  bg,
  min: 4.5,
  use,
  over,
});
const ui = (fg: string, bg: string, use: string, over?: string): ContrastPair => ({
  fg,
  bg,
  min: 3,
  use,
  over,
});

const surfaces = ["panel", "sunken", "raised", "overlay"] as const;

export const contrastPairs: ContrastPair[] = [
  ...surfaces.flatMap((s) => [
    text("text.primary", `surface.${s}`, `Primary text on ${s}`),
    text("text.secondary", `surface.${s}`, `Secondary text and icons on ${s}`),
    text("text.tertiary", `surface.${s}`, `Tertiary text (units, hints, shortcuts) on ${s}`),
    ui("border.control", `surface.${s}`, `Control boundary on ${s}`),
    ui("focus.ring", `surface.${s}`, `Focus ring on ${s}`),
  ]),
  text("text.primary", "surface.canvas", "Text on the pasteboard"),
  text("text.secondary", "surface.canvas", "Secondary text on the pasteboard"),
  ui("focus.ring", "surface.canvas", "Focus ring on the pasteboard"),
  text("text.inverse", "surface.inverse", "Tooltip text"),
  text("text.primary", "state.hover", "Primary text on a hovered row"),
  text("text.secondary", "state.hover", "Secondary text on a hovered row"),
  text("text.tertiary", "state.hover", "Tertiary text on a hovered row"),
  text("text.primary", "state.pressed", "Primary text on a pressed row"),
  text("text.primary", "state.selectedInactive", "Selected row, panel not focused"),
  text("text.primary", "state.hover", "Primary text on a hovered menu item", "surface.overlay"),
  text("text.tertiary", "state.hover", "Shortcut on a hovered menu item", "surface.overlay"),

  // You
  text("user.onSolid", "user.solid", "Primary button label"),
  text("user.onSolid", "user.solidHover", "Primary button label, hover"),
  text("user.onSolid", "user.solidPressed", "Primary button label, pressed"),
  text("user.text", "surface.panel", "Link and selected-tab text on panel"),
  text("user.text", "surface.overlay", "Link text on overlay"),
  text("text.primary", "user.tint", "Selected row text"),
  text("text.secondary", "user.tint", "Selected row icon"),
  text("text.primary", "user.tintStrong", "Selected row text, hover"),
  text("user.text", "user.tint", "User-coloured text on its tint"),
  ui("user.mark", "surface.panel", "Toggle on, slider fill, checkbox on panel"),
  ui("user.mark", "surface.raised", "Toggle on, slider fill on raised"),
  ui("user.mark", "surface.sunken", "Selected segment mark on sunken"),

  // Agents
  text("agent.onSolid", "agent.solid", "Label on a solid rose element"),
  text("agent.text", "surface.panel", "Agent name and chip text on panel"),
  text("agent.text", "surface.overlay", "Agent text on overlay"),
  text("agent.text", "agent.tint", "Chip label on its tint"),
  text("agent.text", "agent.tintStrong", "Chip label on its tint, hover"),
  text("text.primary", "agent.tint", "Primary text on an agent chip"),
  ui("agent.mark", "surface.panel", "Agent dot and chip edge on panel"),
  ui("agent.mark", "surface.canvas", "Agent outline on the pasteboard"),
  ...[0, 1, 2].flatMap((i) => [
    text(`agentTints.${i}.onMark`, `agentTints.${i}.mark`, `Agent tint ${i + 2}: monogram`),
    text(`agentTints.${i}.text`, "surface.panel", `Agent tint ${i + 2}: text on panel`),
    text(`agentTints.${i}.text`, `agentTints.${i}.tint`, `Agent tint ${i + 2}: text on its tint`),
    ui(`agentTints.${i}.mark`, "surface.panel", `Agent tint ${i + 2}: mark on panel`),
    ui(`agentTints.${i}.mark`, "surface.canvas", `Agent tint ${i + 2}: outline on the pasteboard`),
  ]),

  // Time
  text("time.onSolid", "time.solid", "Block label"),
  text("time.onSolid", "time.solidHover", "Block label, hover"),
  text("time.text", "surface.panel", "Timecode and animated-value text on panel"),
  text("time.text", "surface.raised", "Animated value in a field"),
  text("time.text", "time.tint", "Animated value on its tint"),
  ui("time.mark", "surface.panel", "Keyframe and animated mark on panel"),
  ui("time.mark", "surface.sunken", "Playhead and keyframes on a track"),
  ui("time.mark", "surface.raised", "Animated mark in a field"),

  // Status
  ...(["danger", "warning", "success"] as const).flatMap((s) => [
    text(`${s}.onSolid`, `${s}.solid`, `${s}: label on solid`),
    text(`${s}.text`, "surface.panel", `${s}: text on panel`),
    text(`${s}.text`, "surface.overlay", `${s}: text on overlay`),
    text(`${s}.text`, `${s}.tint`, `${s}: text on its tint`),
    text(`${s}.text`, `${s}.tint`, `${s}: text on its tint, in a toast`, "surface.overlay"),
  ]),

  // Canvas overlay (measured against the pasteboard; artwork is handled by the halo)
  ui("canvas.selectionStroke", "surface.canvas", "Selection stroke on the pasteboard"),
  ui("canvas.handleStroke", "canvas.handleFill", "Handle outline on its fill"),
  ui("canvas.guideSnap", "surface.canvas", "Snap guide on the pasteboard"),
  text("canvas.measureText", "canvas.measureFill", "Distance and size readout"),
  ui("canvas.agentEditStroke", "surface.canvas", "Agent-edit outline on the pasteboard"),
  text("canvas.agentEditLabelText", "canvas.agentEditLabelFill", "Agent-edit label"),
  text("canvas.frameLabel", "surface.canvas", "Frame label"),
  ui("canvas.playhead", "surface.sunken", "Playhead on a track"),
  ui("canvas.playhead", "surface.panel", "Playhead on the ruler"),
  ui("canvas.keyframeFill", "surface.sunken", "Keyframe on a track"),
  ui("canvas.keyframeSelected", "surface.sunken", "Selected keyframe on a track"),
  text("canvas.blockText", "canvas.blockFill", "Block label"),
  ui("canvas.blockBorder", "surface.sunken", "Block edge on a track"),
  ui("canvas.blockSelectedStroke", "canvas.blockFill", "Selected block outline against the block"),
  ui("canvas.animatedMark", "surface.panel", "Animated-property mark in the inspector"),
  text("canvas.rulerText", "surface.panel", "Ruler numbers"),
];
