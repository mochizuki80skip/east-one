import { test } from "node:test";
import assert from "node:assert/strict";
import { CODE128_PATTERNS, code128Values, code128Widths } from "./code128";

test("バーコード（Code128 B）: 表とチェック文字が正しい", () => {
  assert.equal(CODE128_PATTERNS.length, 107);
  CODE128_PATTERNS.forEach((p, i) => assert.equal([...p].reduce((a, b) => a + Number(b), 0), i === 106 ? 13 : 11, `pattern ${i}`));
  // "1234": スタート B(104) + 17,18,19,20 + チェック (104+17+36+57+80)%103=88 + ストップ
  assert.deepEqual(code128Values("1234"), [104, 17, 18, 19, 20, 88, 106]);
  assert.equal(code128Widths("1234").reduce((a, b) => a + b, 0), 11 * 6 + 13);
});
