// Fuzz target: Muzer file-protection path helpers (fast-check).
// Synthetic paths only; no files are read or written.
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import * as fc from "fast-check";
import { isInside, samePath } from "../../server/safety.mjs";

const RUNS = Number(process.env.FUZZ_RUNS || 300);
const SEGMENT = fc.stringMatching(/^[A-Za-z0-9._-]{1,12}$/).filter((s) => s !== "." && s !== "..");

test("fuzz: a resolved child path is inside its parent", () => {
  fc.assert(
    fc.property(fc.array(SEGMENT, { minLength: 1, maxLength: 6 }), (segments) => {
      const parent = path.resolve(path.sep + "muzer-fuzz-parent");
      const child = path.resolve(parent, ...segments);
      assert.equal(isInside(child, parent), true);
      assert.equal(isInside(parent, parent), true);
    }),
    { numRuns: RUNS },
  );
});

test("fuzz: a sibling reached with .. is never inside the parent", () => {
  fc.assert(
    fc.property(SEGMENT, (name) => {
      const parent = path.resolve(path.sep + "muzer-fuzz-parent");
      const sibling = path.resolve(parent, "..", name);
      if (samePath(sibling, parent)) return;
      assert.equal(isInside(sibling, parent), false);
    }),
    { numRuns: RUNS },
  );
});

test("fuzz: a name that starts with two dots is still inside its parent", () => {
  fc.assert(
    fc.property(SEGMENT, (name) => {
      const parent = path.resolve(path.sep + "muzer-fuzz-parent");
      const child = path.join(parent, `..${name}`);
      assert.equal(isInside(child, parent), true);
    }),
    { numRuns: RUNS },
  );
});

test("fuzz: mutual containment means the paths are the same", () => {
  fc.assert(
    fc.property(
      fc.array(SEGMENT, { minLength: 0, maxLength: 4 }),
      fc.array(SEGMENT, { minLength: 0, maxLength: 4 }),
      (a, b) => {
        const left = path.resolve(path.sep + "muzer-fuzz", ...a);
        const right = path.resolve(path.sep + "muzer-fuzz", ...b);
        if (isInside(left, right) && isInside(right, left)) assert.equal(samePath(left, right), true);
      },
    ),
    { numRuns: RUNS },
  );
});
