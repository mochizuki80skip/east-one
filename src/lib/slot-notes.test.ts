import { test } from "node:test";
import assert from "node:assert/strict";
import { cycleStaff, emptySlotNote, fillFree, findSlotNote, putSlotNote, timetableRows } from "./slot-notes";

test("名前を押すと なし→フリー→業務→なし", () => {
  let n = emptySlotNote("am", "9:45");
  n = cycleStaff(n, 1);
  assert.deepEqual([n.free, n.work], [[1], []]);
  n = cycleStaff(n, 1);
  assert.deepEqual([n.free, n.work], [[], [1]]);
  n = cycleStaff(n, 1);
  assert.deepEqual([n.free, n.work], [[], []]);
});

test("空になったメモは消える", () => {
  const list = putSlotNote([], { ...emptySlotNote("am", "9:45"), note: "トイレ介助" });
  assert.equal(list.length, 1);
  assert.equal(putSlotNote(list, emptySlotNote("am", "9:45")).length, 0);
});

test("空いている人をフリーに（整体の担当・業務の人は除く）", () => {
  const list = putSlotNote([], { ...emptySlotNote("am", "10:00"), work: [3], work_note: "事務" });
  const out = fillFree({ list, session: "am", slots: ["9:45", "10:00"], working: [1, 2, 3, 4], busyAt: (s) => (s === "9:45" ? [1] : [2]) });
  assert.deepEqual(findSlotNote(out, "am", "9:45").free, [2, 3, 4]);
  const ten = findSlotNote(out, "am", "10:00");
  assert.deepEqual(ten.free, [1, 4]);
  assert.deepEqual(ten.work, [3]);
  assert.equal(ten.work_note, "事務");
});

test("印刷の行: 時間枠ごとにまとめ、メモだけの時間枠も 1 行とる", () => {
  const entries = [
    { slot_time: "9:45", id: 1 },
    { slot_time: "9:45", id: 2 },
    { slot_time: "10:10", id: 3 },
  ];
  const notes = [{ ...emptySlotNote("am", "10:00"), note: "トイレ" }];
  const rows = timetableRows(entries, ["9:45", "10:00", "10:10"], notes, "am", 6);
  assert.deepEqual(
    rows.map((r) => [r.slot, r.entry?.id ?? null, r.first, r.span, r.note?.note ?? null]),
    [
      ["9:45", 1, true, 2, null],
      ["9:45", 2, false, 2, null],
      ["10:00", null, true, 1, "トイレ"],
      ["10:10", 3, true, 1, null],
      ["", null, true, 1, null],
      ["", null, true, 1, null],
    ],
  );
});
