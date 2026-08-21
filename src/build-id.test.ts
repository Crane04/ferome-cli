import assert from "node:assert/strict";
import test from "node:test";
import { matchBuildIds } from "./build-id.js";

test("matchBuildIds resolves unique prefixes", () => {
  const ids = ["cmt24jxml001mm6qtjdbp6zs8", "cmt24abc00000000000000001"];
  assert.deepEqual(matchBuildIds("cmt24jxml001", ids), ["cmt24jxml001mm6qtjdbp6zs8"]);
  assert.deepEqual(matchBuildIds(ids[0], ids), [ids[0]]);
});

test("matchBuildIds reports every match for an ambiguous prefix", () => {
  const ids = ["cmt24jxml001mm6qtjdbp6zs8", "cmt24jxml001aaaaaaaaaaaaa"];
  assert.deepEqual(matchBuildIds("cmt24jxml001", ids), ids);
});
