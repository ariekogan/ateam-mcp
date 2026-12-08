import test from "node:test";
import assert from "node:assert/strict";
import { clampInt } from "../src/clampInt.js";

test("clampInt rounds down to an integer inside the range", () => {
  assert.equal(clampInt(5.9, 0, 10), 5);
  assert.equal(clampInt(-0.5, -10, 10), -1);
});

test("clampInt raises values below min", () => {
  assert.equal(clampInt(-3, 0, 10), 0);
});

test("clampInt lowers values above max", () => {
  assert.equal(clampInt(42.7, 0, 10), 10);
});
