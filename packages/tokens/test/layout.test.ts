import {
  CANVAS_MIN,
  clampSize,
  DEFAULT_LAYOUT,
  fit,
  panels,
  presetOf,
  presets,
  TIMELINE_HEAD,
} from "../src/layout.ts";

test("a size is kept between the panel's minimum and maximum, in whole pixels", () => {
  expect(clampSize("left", 10)).toBe(panels.left.min);
  expect(clampSize("left", 10_000)).toBe(panels.left.max);
  expect(clampSize("right", 300.6)).toBe(301);
  expect(clampSize("timeline", 50)).toBe(panels.timeline.min);
});

test("Design is today's layout and the default; each preset is within the limits and is found again", () => {
  expect(DEFAULT_LAYOUT).toEqual(presets.design);
  expect(fit(DEFAULT_LAYOUT, 1440, 900)).toEqual({ left: 248, right: 264, timeline: 208 });
  for (const [name, layout] of Object.entries(presets)) {
    expect(presetOf(layout)).toBe(name);
    for (const [k, p] of Object.entries(layout))
      expect(clampSize(k as keyof typeof panels, p.size), `${name} ${k}`).toBe(p.size);
  }
  expect(presetOf({ ...DEFAULT_LAYOUT, left: { size: 249, collapsed: false } })).toBeNull();
});

test("a folded panel takes no width, and a folded timeline keeps its head", () => {
  expect(fit(presets.review, 1440, 900)).toEqual({ left: 0, right: 240, timeline: TIMELINE_HEAD });
});

test("a narrow window keeps the canvas's minimum: the properties give way first, then the layers", () => {
  const wide = {
    ...DEFAULT_LAYOUT,
    left: { size: 400, collapsed: false },
    right: { size: 400, collapsed: false },
  };
  expect(fit(wide, 1000, 900)).toEqual({ left: 400, right: 280, timeline: 208 });
  expect(fit(wide, 900, 900)).toEqual({ left: 340, right: 240, timeline: 208 });
  // past both minimums the canvas is what is left: the panels stay usable
  expect(fit(wide, 600, 900)).toEqual({ left: 180, right: 240, timeline: 208 });
  const f = fit(wide, 1000, 900);
  expect(1000 - f.left - f.right).toBe(CANVAS_MIN.w);
});

test("a short window keeps the canvas's height, never the timeline under its minimum", () => {
  const tall = { ...DEFAULT_LAYOUT, timeline: { size: 600, collapsed: false } };
  expect(fit(tall, 1440, 600).timeline).toBe(600 - 80 - CANVAS_MIN.h);
  expect(fit(tall, 1440, 300).timeline).toBe(panels.timeline.min);
});
