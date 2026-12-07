import { test } from "node:test";
import assert from "node:assert/strict";
import { hideName } from "./privacy";

test("名前の最後の 1 文字を ● にする", () => {
  assert.equal(hideName("朝日 花子"), "朝日 花●");
  assert.equal(hideName("山田太郎 "), "山田太●");
  assert.equal(hideName("𠮷田"), "𠮷●");
  assert.equal(hideName("A"), "●");
  assert.equal(hideName(""), "");
  assert.equal(hideName(undefined), "");
});
