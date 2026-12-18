import { fitLabels } from "../src/labels.ts";

test("frame labels are cut to their frame and never drawn over each other (editor-run5.jpg)", () => {
  const at = (x: number, w: number, max: number, y = 0) => ({ x, y, w, h: 16, max });
  // three frames 20 px apart with long names: the second starts inside the first's name
  const placed = fitLabels([at(0, 300, 100), at(120, 300, 100), at(240, 300, 100)]);
  expect(placed.map((l) => [l.x, l.w])).toEqual([
    [0, 100],
    [120, 100],
    [240, 100],
  ]);
  // overlapping frames: the later label is left out
  expect(fitLabels([at(0, 80, 200), at(40, 80, 200)]).map((l) => l.x)).toEqual([0]);
  // on another row they do not clash
  expect(fitLabels([at(0, 80, 200), at(40, 80, 200, 400)])).toHaveLength(2);
});
