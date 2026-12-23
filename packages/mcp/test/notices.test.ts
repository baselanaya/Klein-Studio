import { notices } from "../scripts/notices.ts";

test("the notices carry the licence of every npm package bundled in, ws and fontkit with their dependencies (audit R5)", () => {
  const text = notices();
  for (const name of ["ws", "fontkit", "restructure", "react", "three"])
    expect(text).toMatch(new RegExp(`^## ${name} \\d`, "m"));
  expect(text).toContain("Permission is hereby granted"); // a licence's own words, not only its name
  expect(text).not.toMatch(/^## @klein\//m);
  expect(text).not.toMatch(/^## (vitest|@biomejs\/biome) /m); // tools of the repository, never bundled
});
