"use client";

import { useMemo, useState, useTransition } from "react";
import { RUNS, WEEKDAYS, type RunKind, type Session } from "@/lib/constants";
import { decodeText } from "@/lib/csv";
import { getStore, listClientsWithSlots, listTemplates, listVehicles, saveTemplates } from "@/lib/data";
import { hideName } from "@/lib/privacy";
import { assignVehicles, compareWithSlots, matchClient, parseTemplateSheet, resolveTemplate, RUN_SHORT, type TemplateGroup } from "@/lib/transport-template";
import { Card, Notice, PageTitle, btnPrimary, btnSecondary, input } from "@/components/ui";
import { Loading } from "@/components/Loading";
import { useLoad } from "@/components/useLoad";
import { useQuery } from "@/components/useQuery";

const OPEN_DAYS = [1, 2, 3, 4, 5, 6];
const sessionOf = (run: RunKind) => RUNS.find((r) => r.key === run)!.session as Session;

export default function TemplatesView() {
  const { store: sid } = useQuery();
  const { data, error, reload } = useLoad(
    async () => {
      const [store, clients, vehicles, templates] = await Promise.all([getStore(sid), listClientsWithSlots(sid, { includeEnded: true }), listVehicles(sid), listTemplates(sid)]);
      return { store, clients, vehicles, templates };
    },
    [sid],
  );
  if (!data) return <Loading error={error} />;
  if (!data.store) return <Notice>店舗が見つかりません。</Notice>;
  return <Editor key={sid} {...data} store={data.store} onSaved={reload} />;
}

function Editor({
  store,
  clients,
  vehicles,
  templates,
  onSaved,
}: {
  store: NonNullable<Awaited<ReturnType<typeof getStore>>>;
  clients: Awaited<ReturnType<typeof listClientsWithSlots>>;
  vehicles: Awaited<ReturnType<typeof listVehicles>>;
  templates: Map<number, TemplateGroup[]>;
  onSaved: () => void;
}) {
  const [wd, setWd] = useState(() => OPEN_DAYS.find((d) => templates.has(d)) ?? 1);
  const [byWd, setByWd] = useState(templates);
  const [dirty, setDirty] = useState<Set<number>>(new Set());
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
  const [pending, start] = useTransition();
  const clientById = useMemo(() => new Map(clients.map((c) => [c.id, c])), [clients]);
  const active = clients.filter((c) => c.status !== "終了");
  const groups = byWd.get(wd) ?? [];

  const change = (day: number, next: TemplateGroup[]) => {
    setByWd((m) => new Map(m).set(day, next));
    setDirty((s) => new Set(s).add(day));
    setMsg(null);
  };
  const setGroup = (i: number, patch: Partial<TemplateGroup>) => change(wd, groups.map((g, j) => (j === i ? { ...g, ...patch } : g)));

  // その曜日の利用者（曜日別利用者の枠）と、テンプレートの違い
  const slotted = active.filter((c) => c.uses_transport).flatMap((c) => c.slots.filter((s) => s.weekday === wd).map((s) => ({ client_id: c.id, session: s.session })));
  const diff = compareWithSlots(groups, slotted);
  const unmatchedCount = groups.reduce((n, g) => n + g.riders.filter((r) => !r.client_id).length, 0);
  const label = (cid: number) => hideName(clientById.get(cid)?.name);

  const save = () =>
    start(async () => {
      try {
        await saveTemplates(store.id, new Map([...dirty].map((d) => [d, byWd.get(d) ?? []])));
        setDirty(new Set());
        setMsg({ text: "保存しました。" });
        onSaved();
      } catch (e) {
        setMsg({ text: `保存できませんでした: ${(e as Error).message}`, bad: true });
      }
    });

  return (
    <div className="space-y-6">
      <PageTitle sub="曜日ごとに、送迎の車の組と乗る順番を決めておきます。日々のスケジュールの「3. 送迎」で「テンプレートから作る」を押すと、その日の出席予定に合わせて送迎ができます（お休みの方は外れます。運転手は日々のスケジュールで割り振ります）。">
        送迎テンプレート
      </PageTitle>

      <div className="flex flex-wrap items-center gap-2">
        {OPEN_DAYS.map((d) => (
          <button key={d} onClick={() => setWd(d)} className={`${d === wd ? btnPrimary : btnSecondary} min-w-14`}>
            {WEEKDAYS[d]}曜
            {byWd.get(d)?.length ? "" : <span className="ml-1 text-[10px] opacity-70">（なし）</span>}
            {dirty.has(d) && <span className="ml-1 text-[10px]">●</span>}
          </button>
        ))}
        <button onClick={save} disabled={pending || dirty.size === 0} className={`${btnPrimary} ml-auto`}>
          💾 保存{dirty.size > 0 && `（${[...dirty].map((d) => WEEKDAYS[d]).join("・")}）`}
        </button>
        {msg && <span className={msg.bad ? "text-sm text-red-700" : "text-sm text-emerald-700"}>{msg.text}</span>}
      </div>

      <Card title={`${WEEKDAYS[wd]}曜日のテンプレート`}>
        {groups.length === 0 ? (
          <p className="text-sm text-slate-600">まだありません。下の「取り込み」で表を貼り付けるか、日々のスケジュールで送迎を組んで「この日の送迎をテンプレートにする」を押してください。</p>
        ) : (
          <div className="space-y-4 text-sm">
            {(diff.missing.length > 0 || diff.extra.length > 0 || unmatchedCount > 0) && (
              <div className="space-y-1 rounded border border-amber-300 bg-amber-50 px-3 py-2">
                {diff.missing.length > 0 && (
                  <div>
                    <b>テンプレートに入っていない方（新規など）:</b> {diff.missing.map((a) => `${label(a.client_id)}（${a.session === "am" ? "午前" : "午後"}）`).join("・")}
                    <span className="ml-1 text-xs text-slate-600">→ 下の組の「＋ 追加」で入れます。</span>
                  </div>
                )}
                {diff.extra.length > 0 && (
                  <div>
                    <b>曜日別利用者に無い方（やめた・曜日を変えた方など）:</b> {diff.extra.map((a) => `${label(a.client_id)}（${a.session === "am" ? "午前" : "午後"}）`).join("・")}
                    <span className="ml-1 text-xs text-slate-600">→ 必要なければ × で外します（日々のスケジュールでは、その日来ない方は自動で外れます）。</span>
                  </div>
                )}
                {unmatchedCount > 0 && (
                  <div>
                    <b>利用者が見つからない名前が {unmatchedCount} 件</b>あります（⚠ の名前）。利用者を選ぶか、利用者の登録を確かめてください。
                  </div>
                )}
              </div>
            )}
            {RUNS.map((rk) => {
              const list = groups.map((g, i) => ({ g, i })).filter((x) => x.g.run === rk.key);
              if (!list.length) return null;
              const session = sessionOf(rk.key);
              const inRun = new Set(list.flatMap((x) => x.g.riders.map((r) => r.client_id).filter(Boolean)));
              const addable = slotted.filter((a) => a.session === session && !inRun.has(a.client_id));
              return (
                <div key={rk.key}>
                  <div className="mb-1 font-semibold">
                    {rk.label} <span className="text-xs font-normal text-slate-500">{rk.note}</span>
                  </div>
                  <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
                    {list.map(({ g, i }, n) => (
                      <div key={i} className="rounded border border-slate-300 bg-white p-2" data-template-group={`${rk.key}-${n + 1}`}>
                        <div className="mb-1 flex flex-wrap items-center gap-2">
                          <span className="font-bold">{n + 1}</span>
                          <select
                            value={g.vehicle_id ?? ""}
                            onChange={(e) => setGroup(i, { vehicle_id: e.target.value ? Number(e.target.value) : null })}
                            className={`${input} text-xs`}
                            aria-label="車両"
                          >
                            <option value="">車両はあとで{g.vehicle_name ? `（${g.vehicle_name}）` : ""}</option>
                            {vehicles.map((v) => (
                              <option key={v.id} value={v.id}>
                                {v.name}
                              </option>
                            ))}
                          </select>
                          <input
                            value={g.depart_time}
                            onChange={(e) => setGroup(i, { depart_time: e.target.value })}
                            placeholder="出発"
                            className={`${input} w-16 text-xs`}
                            aria-label="出発時刻"
                          />
                          <span className="ml-auto text-xs text-slate-500">{g.riders.length}名</span>
                        </div>
                        <ol className="space-y-0.5">
                          {g.riders.map((r, j) => (
                            <li key={j} className="flex items-center gap-1">
                              <span className="w-4 text-right text-xs text-slate-400">{j + 1}</span>
                              {r.time && <span className="w-10 text-xs text-slate-500">{r.time}</span>}
                              {r.client_id ? (
                                <span className="font-medium" title={`テンプレートの名前: ${r.name}`}>
                                  {label(r.client_id)}
                                </span>
                              ) : (
                                <select
                                  value=""
                                  onChange={(e) =>
                                    setGroup(i, { riders: g.riders.map((x, k) => (k === j ? { ...x, client_id: Number(e.target.value) } : x)) })
                                  }
                                  className={`${input} border-amber-500 text-xs`}
                                  aria-label={`${r.name} の利用者`}
                                >
                                  <option value="">⚠ {r.name}（利用者を選ぶ）</option>
                                  {matchClient(r.name, active).candidates.map((cid) => (
                                    <option key={`c${cid}`} value={cid}>
                                      候補: {clientById.get(cid)?.name}
                                    </option>
                                  ))}
                                  {active.map((c) => (
                                    <option key={c.id} value={c.id}>
                                      {c.name}
                                    </option>
                                  ))}
                                </select>
                              )}
                              {r.note && <span className="text-xs text-slate-500">（{r.note}）</span>}
                              <span className="ml-auto flex gap-1 text-xs">
                                <button
                                  disabled={j === 0}
                                  onClick={() => {
                                    const rs = [...g.riders];
                                    [rs[j - 1], rs[j]] = [rs[j], rs[j - 1]];
                                    setGroup(i, { riders: rs });
                                  }}
                                  className="px-1 text-slate-400 hover:text-brand-700 disabled:opacity-30"
                                  title="上へ"
                                >
                                  ↑
                                </button>
                                <button onClick={() => setGroup(i, { riders: g.riders.filter((_, k) => k !== j) })} className="px-1 text-slate-400 hover:text-red-600" title="テンプレートから外す">
                                  ×
                                </button>
                              </span>
                            </li>
                          ))}
                        </ol>
                        {addable.length > 0 && (
                          <select
                            value=""
                            onChange={(e) => {
                              const cid = Number(e.target.value);
                              if (cid) setGroup(i, { riders: [...g.riders, { name: clientById.get(cid)?.name ?? "", client_id: cid }] });
                            }}
                            className={`${input} mt-1 w-full text-xs`}
                            aria-label="利用者を追加"
                          >
                            <option value="">＋ 追加（この便に入っていない{session === "am" ? "午前" : "午後"}の方 {addable.length}名）</option>
                            {addable.map((a) => (
                              <option key={a.client_id} value={a.client_id}>
                                {clientById.get(a.client_id)?.name}
                              </option>
                            ))}
                          </select>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
            <button
              className="text-xs text-red-700 underline"
              onClick={() => {
                if (confirm(`${WEEKDAYS[wd]}曜日のテンプレートを消します（保存すると消えます）。よろしいですか？`)) change(wd, []);
              }}
            >
              {WEEKDAYS[wd]}曜日のテンプレートを消す
            </button>
          </div>
        )}
      </Card>

      <ImportCard
        storeName={store.name}
        onImport={(parsed) => {
          const next = new Map(byWd);
          const days = new Set(dirty);
          for (const [d, gs] of parsed) {
            next.set(d, assignVehicles(resolveTemplate(gs, clients), vehicles));
            days.add(d);
          }
          setByWd(next);
          setDirty(days);
          setWd([...parsed.keys()][0] ?? wd);
          setMsg({ text: "取り込みました。内容を確かめて「💾 保存」を押してください。" });
        }}
      />
    </div>
  );
}

function ImportCard({ storeName, onImport }: { storeName: string; onImport: (byWeekday: Map<number, TemplateGroup[]>) => void }) {
  const [text, setText] = useState("");
  const [fileName, setFileName] = useState("");
  const parsed = text.trim() ? parseTemplateSheet(text, storeName) : null;
  return (
    <Card title="表から取り込む">
      <div className="space-y-3 text-sm">
        <p className="text-slate-600">
          「店舗・曜日・便・組・車・出発・順・時刻・利用者・メモ」の表（送迎テンプレートの Excel）を、見出しの行ごとコピーして貼り付けるか、CSV ファイルを選んでください。便は「朝迎・昼送・昼迎・帰り」、組は車ごとの番号です。店舗の列があるときは「{storeName}」の行だけを読みます。取り込んだ曜日は、今のテンプレートと置き換わります。
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <label className="inline-flex cursor-pointer items-center gap-2 rounded border border-slate-300 bg-white px-3 py-1.5 hover:bg-slate-50">
            📁 CSV ファイルを選ぶ
            <input
              type="file"
              accept=".csv,.tsv,.txt,text/csv"
              className="hidden"
              onChange={async (e) => {
                const f = e.target.files?.[0];
                if (!f) return;
                setText(decodeText(await f.arrayBuffer()));
                setFileName(f.name);
                e.target.value = "";
              }}
            />
          </label>
          {fileName && <span className="text-slate-500">{fileName}</span>}
        </div>
        <textarea
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setFileName("");
          }}
          rows={5}
          className={`${input} w-full font-mono text-xs`}
          placeholder={"店舗\t曜日\t便\t組\t車\t出発\t順\t時刻\t利用者\tメモ\n" + storeName + "\t月\t朝迎\t1\tシエンタ\t8:00\t1\t8:20\t山田\t"}
          aria-label="取り込む表"
        />
        {parsed &&
          (parsed.hint ? (
            <p className="text-red-700">{parsed.hint}</p>
          ) : (
            <p className="text-slate-700">
              読み取り {parsed.rows} 行（{[...parsed.byWeekday.keys()].map((d) => `${WEEKDAYS[d]}曜 ${parsed.byWeekday.get(d)!.length}組`).join("・")}）
              {parsed.stores.length > 1 && <span className="text-slate-500">　表の店舗: {parsed.stores.join("・")}（{storeName} の行だけ）</span>}
            </p>
          ))}
        <button
          className={btnPrimary}
          disabled={!parsed || !!parsed.hint}
          onClick={() => {
            onImport(parsed!.byWeekday);
            setText("");
            setFileName("");
          }}
        >
          取り込む（まだ保存はしません）
        </button>
        <p className="text-xs text-slate-500">便の名前は {Object.values(RUN_SHORT).join("・")} を使います（朝迎車・昼送車・昼迎車・帰り送車 でも読めます）。</p>
      </div>
    </Card>
  );
}
