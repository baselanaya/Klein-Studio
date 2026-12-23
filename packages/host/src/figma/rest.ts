/**
 * The part of Figma's REST API file format that Klein reads and writes (GET /v1/files/:key with geometry=paths,
 * GET /v1/files/:key/variables/local), written from Figma's published REST API reference. The plugin's export
 * (plugins/figma) and `klein export figma` write the same shape, so one translator reads all three. Everything is
 * optional: a file is untrusted input, read field by field. No `.fig` file is ever read (decisions.md #3).
 */

export type Rgba = { r: number; g: number; b: number; a?: number };
export type Vec = { x: number; y: number };
export type Box = { x: number; y: number; width: number; height: number };
/** [[a, c, tx], [b, d, ty]]: from the node's own space to its parent's. */
export type Transform = [[number, number, number], [number, number, number]];
export type Alias = { type: "VARIABLE_ALIAS"; id: string };

export type ColorStop = { position: number; color: Rgba; boundVariables?: { color?: Alias } };
export type FigmaPaint = {
  type:
    | "SOLID"
    | "GRADIENT_LINEAR"
    | "GRADIENT_RADIAL"
    | "GRADIENT_ANGULAR"
    | "GRADIENT_DIAMOND"
    | "IMAGE"
    | "EMOJI"
    | "VIDEO"
    | "PATTERN";
  visible?: boolean;
  opacity?: number;
  blendMode?: string;
  color?: Rgba;
  gradientHandlePositions?: Vec[];
  gradientStops?: ColorStop[];
  scaleMode?: "FILL" | "FIT" | "TILE" | "STRETCH" | "CROP";
  imageRef?: string;
  boundVariables?: { color?: Alias };
};

export type FigmaEffect = {
  type: "DROP_SHADOW" | "INNER_SHADOW" | "LAYER_BLUR" | "BACKGROUND_BLUR" | "TEXTURE" | "NOISE";
  visible?: boolean;
  radius?: number;
  color?: Rgba;
  offset?: Vec;
  spread?: number;
  blendMode?: string;
  boundVariables?: Record<string, Alias>;
};

export type TypeStyle = {
  fontFamily?: string;
  fontPostScriptName?: string | null;
  fontStyle?: string;
  fontWeight?: number;
  fontSize?: number;
  italic?: boolean;
  textAlignHorizontal?: "LEFT" | "RIGHT" | "CENTER" | "JUSTIFIED";
  textAlignVertical?: "TOP" | "CENTER" | "BOTTOM";
  letterSpacing?: number;
  lineHeightPx?: number;
  lineHeightPercentFontSize?: number;
  lineHeightUnit?: "PIXELS" | "FONT_SIZE_%" | "INTRINSIC_%";
  textCase?: string;
  textDecoration?: "NONE" | "STRIKETHROUGH" | "UNDERLINE";
  textAutoResize?: "NONE" | "HEIGHT" | "WIDTH_AND_HEIGHT" | "TRUNCATE";
  fills?: FigmaPaint[];
  hyperlink?: { type: "URL" | "NODE"; url?: string; nodeID?: string };
  paragraphSpacing?: number;
  paragraphIndent?: number;
};

export type ComponentPropertyType = "BOOLEAN" | "INSTANCE_SWAP" | "TEXT" | "VARIANT";
export type Interaction = {
  trigger?: { type?: string } | null;
  actions?:
    | {
        type?: string;
        destinationId?: string | null;
        navigation?: string;
        transition?: { type?: string; direction?: string; duration?: number } | null;
      }[]
    | null;
};

export type FigmaNode = {
  id: string;
  name?: string;
  type: string;
  visible?: boolean;
  children?: FigmaNode[];
  // placement
  absoluteBoundingBox?: Box | null;
  relativeTransform?: Transform;
  size?: Vec;
  rotation?: number;
  constraints?: { horizontal?: string; vertical?: string };
  // look
  opacity?: number;
  blendMode?: string;
  isMask?: boolean;
  maskType?: string;
  fills?: FigmaPaint[];
  strokes?: FigmaPaint[];
  strokeWeight?: number;
  individualStrokeWeights?: { top: number; right: number; bottom: number; left: number };
  strokeAlign?: "INSIDE" | "OUTSIDE" | "CENTER";
  strokeCap?: string;
  strokeJoin?: "MITER" | "BEVEL" | "ROUND";
  strokeDashes?: number[];
  cornerRadius?: number;
  rectangleCornerRadii?: [number, number, number, number];
  effects?: FigmaEffect[];
  fillGeometry?: { path: string; windingRule?: "NONZERO" | "EVENODD" | "NONE" }[];
  strokeGeometry?: { path: string; windingRule?: "NONZERO" | "EVENODD" | "NONE" }[];
  arcData?: { startingAngle: number; endingAngle: number; innerRadius: number };
  booleanOperation?: "UNION" | "INTERSECT" | "SUBTRACT" | "EXCLUDE";
  clipsContent?: boolean;
  backgroundColor?: Rgba;
  // auto layout
  layoutMode?: "NONE" | "HORIZONTAL" | "VERTICAL" | "GRID";
  layoutWrap?: "NO_WRAP" | "WRAP";
  itemSpacing?: number;
  counterAxisSpacing?: number;
  paddingTop?: number;
  paddingRight?: number;
  paddingBottom?: number;
  paddingLeft?: number;
  primaryAxisAlignItems?: "MIN" | "CENTER" | "MAX" | "SPACE_BETWEEN";
  counterAxisAlignItems?: "MIN" | "CENTER" | "MAX" | "BASELINE";
  primaryAxisSizingMode?: "FIXED" | "AUTO";
  counterAxisSizingMode?: "FIXED" | "AUTO";
  layoutSizingHorizontal?: "FIXED" | "HUG" | "FILL";
  layoutSizingVertical?: "FIXED" | "HUG" | "FILL";
  layoutAlign?: string;
  layoutGrow?: number;
  layoutPositioning?: "AUTO" | "ABSOLUTE";
  minWidth?: number | null;
  maxWidth?: number | null;
  minHeight?: number | null;
  maxHeight?: number | null;
  strokesIncludedInLayout?: boolean;
  itemReverseZIndex?: boolean;
  layoutGrids?: unknown[];
  // text
  characters?: string;
  style?: TypeStyle;
  characterStyleOverrides?: number[];
  styleOverrideTable?: Record<string, TypeStyle>;
  // components
  componentId?: string;
  componentProperties?: Record<string, { type: ComponentPropertyType; value: string | boolean }>;
  componentPropertyDefinitions?: Record<
    string,
    { type: ComponentPropertyType; defaultValue?: string | boolean; variantOptions?: string[] }
  >;
  componentPropertyReferences?: Record<string, string>;
  overrides?: { id: string; overriddenFields: string[] }[];
  // styles, variables, prototype
  styles?: Record<string, string>;
  boundVariables?: Record<string, Alias | Alias[] | Record<string, Alias>>;
  explicitVariableModes?: Record<string, string>;
  interactions?: Interaction[];
  transitionNodeID?: string | null;
};

export type FigmaStyleMeta = { key?: string; name?: string; styleType?: "FILL" | "TEXT" | "EFFECT" | "GRID" };
export type VariableValue = boolean | number | string | Rgba | Alias;
export type FigmaVariable = {
  id: string;
  name?: string;
  variableCollectionId?: string;
  resolvedType?: "BOOLEAN" | "FLOAT" | "STRING" | "COLOR";
  valuesByMode?: Record<string, VariableValue>;
  remote?: boolean;
};
export type FigmaCollection = {
  id: string;
  name?: string;
  modes?: { modeId: string; name: string }[];
  defaultModeId?: string;
  remote?: boolean;
};
/** The `meta` of GET /v1/files/:key/variables/local; the plugin's export writes the same from the Plugin API. */
export type FigmaVariables = {
  variables?: Record<string, FigmaVariable>;
  variableCollections?: Record<string, FigmaCollection>;
};

/** GET /v1/files/:key, plus what the plugin and `klein export figma` add: variables, and images inline. */
export type FigmaFile = {
  name?: string;
  document?: FigmaNode;
  components?: Record<string, { key?: string; name?: string; componentSetId?: string; remote?: boolean }>;
  componentSets?: Record<string, { key?: string; name?: string }>;
  styles?: Record<string, FigmaStyleMeta>;
  /** Not in the REST answer: the plugin's export and Klein's own add it. */
  variables?: FigmaVariables;
  /** Not in the REST answer: image bytes by imageRef, base64, from the plugin's export or Klein's own. */
  images?: Record<string, string>;
  /** Who wrote the file: absent for Figma's REST API. */
  generator?: "klein-plugin" | "klein";
};
