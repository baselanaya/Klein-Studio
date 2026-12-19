import * as fc from "fast-check";
import { describe, expect, test } from "vitest";
import { MAX_SVG_DEPTH, parseXml, SvgRefused, type XmlEl } from "../src/svg-import.ts";

const refused = (text: string) => {
  try {
    parseXml(text);
  } catch (e) {
    expect(e).toBeInstanceOf(SvgRefused);
    return (e as Error).message;
  }
  throw new Error("not refused");
};

describe("parseXml", () => {
  test("elements, attributes, text, comments, CDATA and the declaration", () => {
    const root = parseXml(
      `﻿<?xml version="1.0"?>\n<!-- a -- comment -->\n<svg width='10' a="x &amp; &lt;&#65;&#x42;">` +
        `<g id="g"><rect/></g><text>hi <![CDATA[<b>]]></text></svg>\n<!-- after -->`,
    );
    expect(root.name).toBe("svg");
    expect(root.attrs.get("a")).toBe("x & <AB");
    const [g, text] = root.children as [XmlEl, XmlEl];
    expect(g.name).toBe("g");
    expect((g.children[0] as XmlEl).name).toBe("rect");
    expect(text.children).toEqual(["hi ", "<b>"]);
  });

  test("refuses DOCTYPE, entity declarations and unknown entities", () => {
    const laughs = `<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;">]><svg>&lol2;</svg>`;
    expect(refused(laughs)).toMatch(/DOCTYPE/);
    expect(refused(`<!DOCTYPE svg SYSTEM "file:///etc/passwd"><svg/>`)).toMatch(/DOCTYPE/);
    expect(refused(`<svg><!ENTITY x "y"></svg>`)).toMatch(/DOCTYPE or entities/);
    expect(refused(`<svg>&xxe;</svg>`)).toMatch(/entity &xxe;/);
    expect(refused(`<svg a="&nbsp;"/>`)).toMatch(/entity/);
    expect(refused(`<svg>&#0;</svg>`)).toMatch(/not a character/);
  });

  test("refuses malformed markup and what is not SVG", () => {
    for (const bad of [
      "",
      "<svg>",
      "<svg></g>",
      "<svg a=1/>",
      `<svg a="1" a="2"/>`,
      `<svg a="<"/>`,
      "<html/>",
      "<svg/><svg/>",
      "text<svg/>",
      "<svg/>trailing",
      "<svg><g></svg>",
    ])
      expect(() => parseXml(bad), bad).toThrow(SvgRefused);
  });

  test("caps depth, elements and size", () => {
    expect(refused(`<svg>${"<g>".repeat(MAX_SVG_DEPTH)}${"</g>".repeat(MAX_SVG_DEPTH)}</svg>`)).toMatch(
      /nested/,
    );
    expect(refused(`<svg>${"<g/>".repeat(10_001)}</svg>`)).toMatch(/elements/);
    expect(refused(`<svg><path d="${"M0 0".repeat(600_000)}"/></svg>`)).toMatch(/longer than|path data/);
    expect(refused(" ".repeat(5 * 2 ** 20))).toMatch(/MiB/);
  });

  test("crafted repeats are read in linear time", () => {
    const cases = [
      `<svg>${"<!--".repeat(50_000)}`,
      `<svg>${"&#".repeat(50_000)}</svg>`,
      `<svg a="${"&amp;".repeat(50_000)}"/>`,
      `<svg>${"<![CDATA[".repeat(50_000)}`,
      `<svg ${"a".repeat(50_000)}`,
      `<svg>${"<g/>".repeat(9_999)}</svg>`,
      `<svg>${"<?".repeat(50_000)}`,
      `<svg>${"x<".repeat(50_000)}</svg>`,
    ];
    for (const text of cases) {
      const t = performance.now();
      try {
        parseXml(text);
      } catch (e) {
        expect(e).toBeInstanceOf(SvgRefused);
      }
      expect(performance.now() - t, text.slice(0, 20)).toBeLessThan(50);
    }
  });

  test("random bytes and tag soup are read or refused plainly, never anything else", () => {
    const soup = fc
      .array(
        fc.constantFrom(
          "<svg",
          "<g",
          ">",
          "/>",
          "</g>",
          "</svg>",
          " a='1'",
          ' b="&amp;"',
          "&",
          "<!--",
          "-->",
          "<![CDATA[",
          "]]>",
          "<!DOCTYPE",
          "<?",
          "?>",
          "x",
          " ",
          "&#x41;",
          "&#99999999;",
        ),
        { maxLength: 60 },
      )
      .map((parts) => parts.join(""));
    const anyText = fc.oneof(
      soup,
      fc.string({ maxLength: 200 }),
      fc.string({ unit: "binary", maxLength: 200 }),
    );
    fc.assert(
      fc.property(anyText, (text) => {
        try {
          parseXml(text);
        } catch (e) {
          if (!(e instanceof SvgRefused)) throw e;
        }
      }),
      { numRuns: 3000 },
    );
  });
});
