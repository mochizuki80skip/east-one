import { test } from "node:test";
import assert from "node:assert/strict";
import { applyTemplate, assignVehicles, compareWithSlots, matchClient, parseTemplateSheet, resolveTemplate, templateFromRuns } from "./transport-template";

const clients = [
  { id: 1, name: "土屋 洋子" },
  { id: 2, name: "土屋 弘" },
  { id: 3, name: "豊海 一郎" },
  { id: 4, name: "森 英子" },
  { id: 5, name: "森 幸子" },
  { id: 6, name: "松浦 太郎" },
  { id: 7, name: "松浦 花子" },
  { id: 8, name: "白土茂和" },
  { id: 9, name: "佐藤 年男" },
  { id: 10, name: "終了 した", status: "終了" },
];

test("名前の照らし合わせ", () => {
  assert.deepEqual(matchClient("土屋(洋)", clients).ids, [1]);
  assert.deepEqual(matchClient("土屋（弘）", clients).ids, [2]);
  assert.equal(matchClient("土屋", clients).status, "ambiguous");
  assert.deepEqual(matchClient("豊海", clients).ids, [3]);
  assert.deepEqual(matchClient("年男", clients).ids, [9]);
  assert.deepEqual(matchClient("白土茂和", clients).ids, [8]);
  assert.deepEqual(matchClient("白土", clients).ids, [8]);
  assert.deepEqual(matchClient("松浦夫婦", clients).ids, [6, 7]);
  assert.equal(matchClient("終了", clients).status, "none");
  assert.equal(matchClient("知らない", clients).status, "none");
});

const sheet = [
  "店舗\t曜日\t便\t組\t車\t出発\t順\t時刻\t利用者\tメモ",
  "三島店\t月\t朝迎\t1\tシエンタ\t8:00\t1\t8:20\t豊海\t",
  "三島店\t月\t朝迎\t1\tシエンタ\t8:00\t2\t8:30\t土屋(洋)\tTEL",
  "三島店\t月\t昼送\t1\t\t12:05\t1\t\t土屋(洋)\t",
  "三島店\t月\t昼迎\t1\t\t\t1\t12:45\t森(英)\tカギ",
  "三島店\t月\t帰り\t2\tセレナ\t\t1\t\t松浦夫婦\t",
  "長泉店\t月\t朝迎\t1\tステップ\t7:50\t1\t8:20\t白土茂和\t",
  "三島店\t火\t朝迎\t1\t\t8:05\t1\t8:20\t知らない\t",
].join("\n");

test("表の読み取り（店舗で絞る）", () => {
  const p = parseTemplateSheet(sheet, "三島店");
  assert.equal(p.rows, 6);
  assert.deepEqual(p.stores, ["三島店", "長泉店"]);
  const mon = p.byWeekday.get(1)!;
  assert.deepEqual(mon.map((g) => g.run), ["morning", "noon_drop", "noon_pick", "evening"]);
  assert.equal(mon[0].vehicle_name, "シエンタ");
  assert.equal(mon[0].depart_time, "8:00");
  assert.deepEqual(mon[0].riders.map((r) => [r.name, r.time, r.note]), [["豊海", "8:20", ""], ["土屋(洋)", "8:30", "TEL"]]);
  assert.equal(parseTemplateSheet("名前\t住所\n山田\t静岡").hint?.includes("曜日"), true);
});

test("テンプレートから送迎を作る（お休みは外す・テンプレに無い方を知らせる）", () => {
  const mon = assignVehicles(resolveTemplate(parseTemplateSheet(sheet, "三島店").byWeekday.get(1)!, clients), [
    { id: 11, name: "シエンタ①" },
    { id: 12, name: "セレナ" },
  ]);
  assert.equal(mon[0].vehicle_id, 11);
  assert.equal(mon[3].vehicle_id, 12);
  assert.deepEqual(mon[3].riders.map((r) => r.client_id), [6, 7]);
  const present = [
    { client_id: 3, session: "am" as const },
    { client_id: 4, session: "pm" as const },
    { client_id: 6, session: "pm" as const },
    { client_id: 9, session: "am" as const },
  ];
  const r = applyTemplate(mon, present);
  const morning = r.runs.find((x) => x.run === "morning")!;
  assert.deepEqual(morning.riders.map((x) => [x.client_id, x.seq, x.time]), [[3, 1, "8:20"]]);
  assert.equal(morning.driver_id, null);
  assert.deepEqual(r.skipped.sort(), ["土屋(洋)", "松浦夫婦（2）"].sort());
  assert.deepEqual(r.runs.find((x) => x.run === "noon_pick")!.riders.map((x) => [x.client_id, x.note]), [[4, "カギ"]]);
  // 年男さん（9）はテンプレートに無い。豊海さん（3）は朝迎だけ、森さん（4）は昼迎だけ、松浦さん（6）は帰りだけ
  assert.deepEqual(
    r.notInTemplate.map((a) => [a.client_id, a.runs.join(",")]),
    [[3, "noon_drop"], [4, "evening"], [6, "noon_pick"], [9, "morning,noon_drop"]],
  );
});

test("その日の送迎をテンプレートにする・曜日別利用者との違い", () => {
  const groups = templateFromRuns(
    [{ key: "a", run: "evening", vehicle_id: 12, driver_id: 5, escort_id: null, depart_time: "15:20", riders: [{ client_id: 4, direction: "dropoff", seq: 2 }, { client_id: 3, direction: "dropoff", seq: 1, note: "TEL" }] }],
    (id) => clients.find((c) => c.id === id)!.name,
    () => "セレナ",
  );
  assert.deepEqual(groups[0].riders.map((r) => [r.client_id, r.note ?? ""]), [[3, "TEL"], [4, ""]]);
  assert.equal("driver_id" in groups[0], false);
  const diff = compareWithSlots(groups, [{ client_id: 3, session: "pm" }, { client_id: 9, session: "pm" }]);
  assert.deepEqual(diff.missing, [{ client_id: 9, session: "pm" }]);
  assert.deepEqual(diff.extra, [{ client_id: 4, session: "pm" }]);
});
