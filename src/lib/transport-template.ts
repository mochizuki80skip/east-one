/**
 * 送迎テンプレート（曜日ごとの送迎の組み方）。純粋関数。
 *  - 曜日 × 便（朝迎・昼送・昼迎・帰り）ごとに、車の組（グループ）と乗る順番を決めておく
 *  - 日々のスケジュールでは、テンプレートから送迎を作り、お休みの方は外し、テンプレートに無い方（新規・臨時）は手で入れる
 *  - 運転手は入れない（日々のスケジュールで作る人が割り振る）
 * 利用者は名前（資料のとおり。苗字・名前・フルネーム・「土屋(洋)」など）で持ち、登録している利用者と名前で照らし合わせる。
 */
import { RUNS, type RunKind, type Session } from "./constants";
import { normalizeName } from "./import";
import { splitFullName } from "./staff-name";
import type { DailyRun } from "./types";

export type TemplateRider = { name: string; client_id?: number | null; time?: string; note?: string };
export type TemplateGroup = { run: RunKind; vehicle_id: number | null; vehicle_name?: string; depart_time: string; riders: TemplateRider[] };
/** 1 曜日分のテンプレート（データの種別 templates、ID は「店舗ID:曜日(0〜6)」） */
export type TransportTemplate = { store_id: number; weekday: number; groups: TemplateGroup[] };

export const RUN_LABEL_TO_KEY: Record<string, RunKind> = {
  朝迎: "morning",
  朝: "morning",
  朝迎車: "morning",
  昼送: "noon_drop",
  昼送車: "noon_drop",
  昼迎: "noon_pick",
  昼迎車: "noon_pick",
  帰り: "evening",
  帰り送車: "evening",
  夕: "evening",
};
export const RUN_SHORT: Record<RunKind, string> = { morning: "朝迎", noon_drop: "昼送", noon_pick: "昼迎", evening: "帰り" };
const WEEKDAY_CHARS = ["日", "月", "火", "水", "木", "金", "土"];
const sessionOf = (run: RunKind) => RUNS.find((r) => r.key === run)!.session as Session;
const dirOf = (run: RunKind) => RUNS.find((r) => r.key === run)!.dir as "pickup" | "dropoff";

// ---------------- 取り込み（スプレッドシートの貼り付け） ----------------
export type ParsedTemplates = {
  /** 曜日(0〜6) → テンプレート */
  byWeekday: Map<number, TemplateGroup[]>;
  rows: number;
  stores: string[];
  hint?: string;
};

const cells = (line: string) => (line.includes("\t") ? line.split("\t") : line.split(",")).map((c) => c.trim().replace(/^"|"$/g, ""));

/**
 * 「店舗・曜日・便・組・車・出発・順・時刻・利用者・メモ」の表を読む（見出しの名前で列を探す。店舗・車・出発・順・時刻・メモは無くてもよい）。
 * store を渡すと、店舗の列がある表ではその店舗の行だけを読む。
 */
export function parseTemplateSheet(text: string, store?: string): ParsedTemplates {
  const lines = text.replace(/\r/g, "").split("\n").filter((l) => l.trim());
  const empty: ParsedTemplates = { byWeekday: new Map(), rows: 0, stores: [] };
  if (!lines.length) return { ...empty, hint: "貼り付けた内容がありません。" };
  const head = cells(lines[0]);
  const col = (...names: string[]) => head.findIndex((h) => names.includes(h));
  const c = {
    store: col("店舗"),
    wd: col("曜日"),
    run: col("便"),
    group: col("組", "グループ", "車の組"),
    car: col("車", "車両", "車種"),
    depart: col("出発", "出発時刻", "出発時間"),
    seq: col("順", "順番"),
    time: col("時刻", "時間", "到着時間"),
    name: col("利用者", "利用者名", "名前"),
    note: col("メモ", "特記事項", "備考"),
  };
  if (c.wd < 0 || c.run < 0 || c.group < 0 || c.name < 0)
    return { ...empty, hint: "1 行目に「曜日」「便」「組」「利用者」の見出しが必要です（送迎テンプレートの表をそのまま貼り付けてください）。" };
  const stores = [...new Set(lines.slice(1).map((l) => (c.store >= 0 ? cells(l)[c.store] ?? "" : "")).filter(Boolean))];
  const onlyStore = store && c.store >= 0 && stores.includes(store) ? store : null;
  const groups = new Map<string, TemplateGroup & { order: number }>();
  let rows = 0;
  for (const line of lines.slice(1)) {
    const r = cells(line);
    if (onlyStore && r[c.store] !== onlyStore) continue;
    const wd = WEEKDAY_CHARS.indexOf((r[c.wd] ?? "").replace("曜日", "").replace("曜", "").trim());
    const run = RUN_LABEL_TO_KEY[(r[c.run] ?? "").trim()];
    const name = (r[c.name] ?? "").trim();
    if (wd < 0 || !run || !name) continue;
    const g = (r[c.group] ?? "").trim() || "1";
    const key = `${wd}|${run}|${g}`;
    if (!groups.has(key)) {
      groups.set(key, { run, vehicle_id: null, vehicle_name: c.car >= 0 ? (r[c.car] ?? "").trim() : "", depart_time: c.depart >= 0 ? (r[c.depart] ?? "").trim() : "", riders: [], order: Number(g) || groups.size + 1 });
    }
    const grp = groups.get(key)!;
    if (!grp.vehicle_name && c.car >= 0) grp.vehicle_name = (r[c.car] ?? "").trim();
    if (!grp.depart_time && c.depart >= 0) grp.depart_time = (r[c.depart] ?? "").trim();
    grp.riders.push({
      name,
      time: c.time >= 0 ? (r[c.time] ?? "").trim() : "",
      note: c.note >= 0 ? (r[c.note] ?? "").trim() : "",
      ...(c.seq >= 0 && r[c.seq] ? { seq: Number(r[c.seq]) } : {}),
    } as TemplateRider & { seq?: number });
    rows++;
  }
  const byWeekday = new Map<number, TemplateGroup[]>();
  const runOrder = (k: RunKind) => RUNS.findIndex((x) => x.key === k);
  for (const [key, g] of [...groups.entries()].sort(([a, x], [b, y]) => Number(a.split("|")[0]) - Number(b.split("|")[0]) || runOrder(x.run) - runOrder(y.run) || x.order - y.order)) {
    const wd = Number(key.split("|")[0]);
    const riders = (g.riders as (TemplateRider & { seq?: number })[])
      .map((x, i) => ({ x, i }))
      .sort((a, b) => (a.x.seq ?? a.i) - (b.x.seq ?? b.i) || a.i - b.i)
      .map(({ x }) => ({ name: x.name, time: x.time, note: x.note }));
    byWeekday.set(wd, [...(byWeekday.get(wd) ?? []), { run: g.run, vehicle_id: null, vehicle_name: g.vehicle_name, depart_time: g.depart_time, riders }]);
  }
  if (!rows) return { ...empty, stores, hint: onlyStore === null && store && stores.length ? `表に「${store}」の行がありません（表の店舗: ${stores.join("・")}）。` : "読み取れる行がありませんでした。" };
  return { byWeekday, rows, stores };
}

// ---------------- 名前の照らし合わせ ----------------
export type ClientName = { id: number; name: string; status?: string };
export type NameMatch = { ids: number[]; status: "ok" | "none" | "ambiguous"; candidates: number[] };

/** 「土屋(洋)」→ 苗字と名前の頭文字。「松浦夫婦」→ 夫婦 */
function parseLabel(label: string) {
  const s = normalizeName(label);
  const couple = s.endsWith("夫婦");
  const base = couple ? s.slice(0, -2) : s;
  const m = base.match(/^(.+?)[（(]([^)）]+)[)）]$/);
  return { full: base.replace(/[（(）)]/g, ""), family: m ? m[1] : base, initial: m ? m[2] : "", couple };
}

/**
 * テンプレートの名前に当たる利用者を探す。
 * フルネーム → 苗字（名前の頭文字つき）→ 苗字だけ → 名前だけ → 名前の書き始め の順。1 人に決まらなければ ambiguous。
 * 「〇〇夫婦」は同じ苗字の 2 人。
 */
export function matchClient(label: string, clients: ClientName[]): NameMatch {
  const p = parseLabel(label);
  const list = clients.filter((c) => c.status !== "終了");
  const parts = list.map((c) => {
    const sp = splitFullName(c.name.replace(/様$/, ""));
    return { id: c.id, full: normalizeName(c.name), family: sp.ok ? sp.family : "", given: sp.ok ? sp.given : "" };
  });
  const result = (ids: number[], cands = ids): NameMatch =>
    ids.length === 1 || (p.couple && ids.length >= 1) ? { ids, status: "ok", candidates: cands } : { ids: [], status: ids.length ? "ambiguous" : "none", candidates: cands };
  if (p.couple) {
    const ids = parts.filter((x) => x.family === p.family || x.full.startsWith(p.family)).map((x) => x.id);
    return ids.length ? { ids, status: "ok", candidates: ids } : { ids: [], status: "none", candidates: [] };
  }
  const exact = parts.filter((x) => x.full === p.full).map((x) => x.id);
  if (exact.length) return result(exact);
  if (p.initial) {
    const ids = parts.filter((x) => (x.family === p.family || x.full.startsWith(p.family)) && (x.given || x.full.slice(p.family.length)).startsWith(p.initial)).map((x) => x.id);
    if (ids.length) return result(ids);
  }
  const fam = parts.filter((x) => x.family === p.family).map((x) => x.id);
  if (fam.length) return result(fam);
  const given = parts.filter((x) => x.given && x.given === p.full).map((x) => x.id);
  if (given.length) return result(given);
  const starts = parts.filter((x) => !x.family && x.full.startsWith(p.full)).map((x) => x.id);
  if (starts.length) return result(starts);
  const ends = parts.filter((x) => !x.family && x.full.length > p.full.length && x.full.endsWith(p.full)).map((x) => x.id);
  return result(ends);
}

/** テンプレートの名前を利用者に結び付ける（すでに結び付いている人はそのまま） */
export function resolveTemplate(groups: TemplateGroup[], clients: ClientName[]): TemplateGroup[] {
  const known = new Set(clients.map((c) => c.id));
  return groups.map((g) => ({
    ...g,
    riders: g.riders.flatMap((r) => {
      if (r.client_id && known.has(r.client_id)) return [r];
      const m = matchClient(r.name, clients);
      if (m.status !== "ok") return [{ ...r, client_id: null }];
      // 夫婦は 2 人に分ける
      return m.ids.map((id, i) => ({ ...r, client_id: id, ...(i > 0 ? { name: `${r.name}（${i + 1}）` } : {}) }));
    }),
  }));
}

/** 車の名前から店舗の車両を探す（シエンタ が 2 台あるときは、組の順に割り当てる） */
export function assignVehicles(groups: TemplateGroup[], vehicles: { id: number; name: string }[]): TemplateGroup[] {
  const used = new Map<RunKind, Set<number>>();
  return groups.map((g) => {
    if (g.vehicle_id != null && vehicles.some((v) => v.id === g.vehicle_id)) return g;
    const name = (g.vehicle_name ?? "").replace(/[●\s]/g, "").replace("ムーブ", "ムーヴ");
    if (!name) return { ...g, vehicle_id: null };
    const taken = used.get(g.run) ?? new Set<number>();
    const v = vehicles.find((x) => !taken.has(x.id) && x.name.replace("ムーブ", "ムーヴ").includes(name)) ?? vehicles.find((x) => x.name.includes(name));
    if (v) taken.add(v.id);
    used.set(g.run, taken);
    return { ...g, vehicle_id: v?.id ?? null };
  });
}

// ---------------- 日々のスケジュールへ ----------------
export type ApplyResult = {
  runs: DailyRun[];
  /** お休み・その日の予定に無いため外した方（テンプレートの名前） */
  skipped: string[];
  /** 利用者に見つからなかったテンプレートの名前 */
  unmatched: string[];
  /** 出席予定なのにテンプレートの便に入っていない方（新規・臨時など。手で入れる）と、入っていない便 */
  notInTemplate: { client_id: number; session: Session; runs: RunKind[] }[];
};

/**
 * テンプレートから、その日の送迎を作る。
 *  - その便の時間帯（午前・午後）に出席予定の方だけ乗せる（お休みの方は外す）
 *  - 運転手・添乗は空のまま（作る人が割り振る）
 */
export function applyTemplate(groups: TemplateGroup[], present: { client_id: number; session: Session }[]): ApplyResult {
  const presentSet = new Set(present.map((a) => `${a.client_id}|${a.session}`));
  const skipped: string[] = [];
  const unmatched: string[] = [];
  const placed = new Set<string>();
  let n = 0;
  const runs: DailyRun[] = groups.map((g) => {
    const session = sessionOf(g.run);
    const riders: DailyRun["riders"] = [];
    for (const r of g.riders) {
      if (!r.client_id) {
        unmatched.push(r.name);
        continue;
      }
      if (!presentSet.has(`${r.client_id}|${session}`)) {
        skipped.push(r.name);
        continue;
      }
      if (riders.some((x) => x.client_id === r.client_id)) continue;
      // 同じ便のほかの組に入っていたら、最初の組だけにする
      const k = `${g.run}|${r.client_id}`;
      if (placed.has(k)) continue;
      placed.add(k);
      riders.push({ client_id: r.client_id, direction: dirOf(g.run), seq: riders.length + 1, ...(r.time ? { time: r.time } : {}), ...(r.note ? { note: r.note } : {}) });
    }
    return { key: `t${n++}`, run: g.run, vehicle_id: g.vehicle_id, driver_id: null, escort_id: null, depart_time: g.depart_time ?? "", riders };
  });
  const notInTemplate = present
    .filter((a, i, arr) => arr.findIndex((x) => x.client_id === a.client_id && x.session === a.session) === i)
    .map((a) => ({ ...a, runs: RUNS.filter((r) => r.session === a.session && !placed.has(`${r.key}|${a.client_id}`)).map((r) => r.key as RunKind) }))
    .filter((a) => a.runs.length > 0);
  return {
    runs: runs.filter((r) => r.riders.length > 0 || r.vehicle_id != null),
    skipped: [...new Set(skipped)],
    unmatched: [...new Set(unmatched)],
    notInTemplate,
  };
}

/** その日の送迎をテンプレートにする（運転手は入れない） */
export function templateFromRuns(runs: DailyRun[], nameOf: (id: number) => string, vehicleName: (id: number | null) => string): TemplateGroup[] {
  const order = (k: RunKind) => RUNS.findIndex((x) => x.key === k);
  return [...runs]
    .filter((r) => r.riders.length > 0)
    .sort((a, b) => order(a.run) - order(b.run))
    .map((r) => ({
      run: r.run,
      vehicle_id: r.vehicle_id,
      vehicle_name: vehicleName(r.vehicle_id),
      depart_time: r.depart_time ?? "",
      riders: [...r.riders]
        .sort((a, b) => a.seq - b.seq)
        .map((x) => ({ name: nameOf(x.client_id), client_id: x.client_id, ...(x.time ? { time: x.time } : {}), ...(x.note ? { note: x.note } : {}) })),
    }));
}

/**
 * 曜日別利用者の枠とテンプレートの違い。
 *  - missing: その曜日・時間帯の利用者なのに、テンプレートのどの便にも入っていない方（新規など）
 *  - extra: テンプレートに入っているのに、その曜日・時間帯の利用者ではない方（やめた・曜日を変えた方など）
 */
export function compareWithSlots(groups: TemplateGroup[], slotted: { client_id: number; session: Session }[]) {
  const inTemplate = new Map<string, Set<RunKind>>();
  for (const g of groups) for (const r of g.riders) if (r.client_id) {
    const k = `${r.client_id}|${sessionOf(g.run)}`;
    inTemplate.set(k, (inTemplate.get(k) ?? new Set()).add(g.run));
  }
  const slottedSet = new Set(slotted.map((a) => `${a.client_id}|${a.session}`));
  const missing = slotted.filter((a) => !inTemplate.has(`${a.client_id}|${a.session}`));
  const extra = [...inTemplate.keys()].filter((k) => !slottedSet.has(k)).map((k) => ({ client_id: Number(k.split("|")[0]), session: k.split("|")[1] as Session }));
  return { missing, extra };
}
