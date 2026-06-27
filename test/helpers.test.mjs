import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { assertAllSourcesRoundTrip } from "../test-utils/helpers.mjs";

describe("test helper diagnostics", () => {
  test("decorates round-trip failures with fixture names", () => {
    assert.throws(
      () => assertAllSourcesRoundTrip([["bad-fixture", "@"]]),
      /bad-fixture: line 1, column 2: expected attribute name/,
    );
  });
});
