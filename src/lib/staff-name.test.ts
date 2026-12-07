import { test } from "node:test";
import assert from "node:assert/strict";
import { displayNames, fullNameOf, splitFullName } from "./staff-name";

test("苗字と名前に分ける", () => {
  assert.deepEqual(splitFullName("山田 太郎"), { family: "山田", given: "太郎", ok: true });
  assert.deepEqual(splitFullName("山田　太郎"), { family: "山田", given: "太郎", ok: true });
  assert.deepEqual(splitFullName("山田太郎"), { family: "山田太郎", given: "", ok: false });
});

test("表示名: 苗字だけ。同じ苗字は名前の頭文字を付ける", () => {
  const m = displayNames([
    { id: 1, name: "山田 太郎", family_name: "山田", given_name: "太郎" },
    { id: 2, name: "山田 花子", family_name: "山田", given_name: "花子" },
    { id: 3, name: "佐藤 一郎", family_name: "佐藤", given_name: "一郎" },
    { id: 4, name: "鈴木", family_name: "", given_name: "" },
    { id: 5, name: "佐藤 次郎", family_name: "佐藤", given_name: "次郎", status: "退職" },
    { id: 6, name: "高橋 花子", family_name: "高橋", given_name: "花子" },
    { id: 7, name: "高橋 花代", family_name: "高橋", given_name: "花代" },
  ]);
  assert.equal(m.get(1), "山田太");
  assert.equal(m.get(2), "山田花");
  assert.equal(m.get(3), "佐藤");
  assert.equal(m.get(4), "鈴木");
  assert.equal(m.get(5), "佐藤");
  assert.equal(m.get(6), "高橋花子");
  assert.equal(m.get(7), "高橋花代");
});

test("フルネーム", () => {
  assert.equal(fullNameOf({ name: "山田太", family_name: "山田", given_name: "太郎" }), "山田 太郎");
  assert.equal(fullNameOf({ name: "鈴木" }), "鈴木");
});
