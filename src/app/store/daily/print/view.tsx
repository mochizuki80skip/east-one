"use client";

import { hideName } from "@/lib/privacy";
import { timetableRows } from "@/lib/slot-notes";
import Link from "next/link";
import { getDaily, getStore, listClients, listStaff, listVehicles } from "@/lib/data";
import { formatDateJa } from "@/lib/date";
import { links } from "@/lib/links";
import { Notice } from "@/components/ui";
import { Loading } from "@/components/Loading";
import { useLoad } from "@/components/useLoad";
import { useQuery } from "@/components/useQuery";
import { DUTIES, RUNS, SESSIONS, splitList, type RunKind, type Session } from "@/lib/constants";
import { qualificationSummary } from "@/lib/staffing";
import { noonRows, noonText } from "@/lib/noon";
import PrintButton from "@/components/PrintButton";

const TIMETABLE_ROWS = 20;
const cell = "border border-black px-[3px] align-top";
const head = "border border-black bg-slate-100 px-[3px] text-center font-bold";

export default function DailyPrintView() {
  const { store: sid, date } = useQuery();
  const { data, error } = useLoad(
    async () =>
      Promise.all([getStore(sid), getDaily(sid, date), listStaff({ storeId: sid }), listClients(sid, { includeEnded: true }), listVehicles(sid)]),
    [sid, date],
  );
  if (!data) return <Loading error={error} />;
  const [store, d, staffList, clientList, vehicleList] = data;
  if (!store) return <Notice>店舗が見つかりません。</Notice>;
  const staff = new Map(staffList.map((s) => [s.id, s]));
  const clients = new Map(clientList.map((c) => [c.id, c]));
  const vehicles = new Map(vehicleList.map((v) => [v.id, v]));
  const sn = (id: number | null | undefined) => (id != null ? (staff.get(id)?.name ?? "") : "");
  const cn = (id: number) => hideName(clients.get(id)?.name) + (clients.get(id)?.wheelchair ? "♿" : "");
  const slots = { am: splitList(store.am_slots), pm: splitList(store.pm_slots) };
  const codeOf = new Map(d.shifts.map((s) => [s.staff_id, s.code]));
  const lite = staffList.map((s) => ({ id: s.id, name: s.name, role: s.role, skills: splitList(s.skills) }));
  const qual = qualificationSummary(
    lite.filter((s) => d.shifts.some((x) => x.staff_id === s.id)),
    (id) => codeOf.get(id),
  );
  const absent = d.attendance.filter((a) => a.status === "absent");
  const present = (s: Session) => d.attendance.filter((a) => a.session === s && a.status === "present").length;
  const tasks = d.tasks.filter((t) => t.task.trim());

  const runTable = (run: RunKind) => {
    const info = RUNS.find((r) => r.key === run)!;
    const runs = d.runs.filter((r) => r.run === run);
    return (
      <div className="mb-[2mm]">
        <div className="flex items-baseline gap-2">
          <span className="text-[11px] font-bold">{info.label}</span>
          <span className="text-[8px] text-slate-600">{info.note}</span>
        </div>
        <table className="w-full border-collapse text-[9px] leading-tight">
          <tbody>
            {runs.map((r, i) => (
              <tr key={i}>
                <td className={`${cell} w-[15mm] font-semibold`}>{r.vehicle_id ? vehicles.get(r.vehicle_id)?.name : "未定"}</td>
                <td className={`${cell} w-[13mm]`}>
                  {sn(r.driver_id)}
                  {r.escort_id && <div className="text-[8px]">添:{sn(r.escort_id)}</div>}
                </td>
                <td className={`${cell} w-[9mm] font-bold`}>{r.depart_time}</td>
                <td className={cell}>
                  {[...r.riders]
                    .sort((a, b) => a.seq - b.seq)
                    .map((x) => `${x.time ? `${x.time} ` : ""}${cn(x.client_id)}${x.note ? `(${x.note})` : ""}`)
                    .join("　")}
                </td>
              </tr>
            ))}
            {runs.length === 0 && (
              <tr>
                <td className={`${cell} text-slate-400`}>なし</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    );
  };

  /** 昼送迎: 車両ごとに 1 つのセルへ「送り：A→B」「迎え：→C→D」でまとめる */
  const noonTable = () => {
    const rows = noonRows(d.runs);
    return (
      <div className="mb-[2mm]">
        <div className="flex items-baseline gap-2">
          <span className="text-[11px] font-bold">昼送迎</span>
          <span className="text-[8px] text-slate-600">昼送車（午前利用者のお送り）・昼迎車（午後利用者のお迎え）</span>
        </div>
        <table className="w-full border-collapse text-[9px] leading-tight">
          <tbody>
            {rows.map((r, i) => {
              const t = noonText(r.drop.map(cn), r.pick.map(cn));
              return (
                <tr key={i}>
                  <td className={`${cell} w-[15mm] font-semibold`}>{r.vehicle_id ? vehicles.get(r.vehicle_id)?.name : "未定"}</td>
                  <td className={`${cell} w-[13mm]`}>
                    {r.driver_ids.map(sn).join("・")}
                    {r.escort_ids.length > 0 && <div className="text-[8px]">添:{r.escort_ids.map(sn).join("・")}</div>}
                  </td>
                  <td className={`${cell} w-[9mm] font-bold`}>
                    <div>{r.drop_time}</div>
                    <div>{r.pick_time}</div>
                  </td>
                  <td className={cell}>
                    <div>{t.drop}</div>
                    <div>{t.pick}</div>
                  </td>
                </tr>
              );
            })}
            {rows.length === 0 && (
              <tr>
                <td className={`${cell} text-slate-400`}>なし</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    );
  };

  /** 時間割（右側）。時間枠ごとに「フリー・業務・備考」の欄をまとめて載せる */
  const timetable = (session: Session) => {
    const list = d.training.filter((t) => t.session === session);
    const rows = timetableRows(list, slots[session], d.slot_notes ?? [], session, TIMETABLE_ROWS);
    const names = (ids: number[]) => ids.map(sn).filter(Boolean).join("・");
    let no = 0;
    return (
      <div>
        <div className="text-[11px] font-bold">
          {session === "am" ? "午前" : "午後"} 整体・個別機能訓練 <span className="text-[9px] font-normal">（{list.length}名）</span>
        </div>
        <table className="w-full table-fixed border-collapse text-[9.5px] leading-tight">
          <thead>
            <tr>
              <th className={`${head} w-[5mm]`}>No</th>
              <th className={`${head} w-[10mm]`}>時刻</th>
              <th className={`${head} w-[22mm]`}>利用者</th>
              <th className={`${head} w-[12mm]`}>担当</th>
              <th className={head}>フリー・業務・備考</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => {
              if (r.entry) no++;
              const n = r.note;
              return (
                <tr key={i} className="h-[5.6mm]" style={r.first && i > 0 && r.slot ? { borderTop: "2px solid black" } : undefined}>
                  <td className={`${cell} text-center text-[8px] align-middle`}>{r.entry ? no : ""}</td>
                  <td className={`${cell} text-center align-middle font-semibold`}>{r.slot ? (r.first ? r.slot : "〃") : ""}</td>
                  <td className={`${cell} align-middle`}>{r.entry ? cn(r.entry.client_id) : ""}</td>
                  <td className={`${cell} align-middle`}>{r.entry ? sn(r.entry.staff_id) : ""}</td>
                  {r.first && (
                    <td rowSpan={r.span} className={`${cell} text-[8.5px]`}>
                      {n && n.free.length > 0 && (
                        <div>
                          <b>フリー</b> {names(n.free)}
                        </div>
                      )}
                      {n && (n.work.length > 0 || n.work_note.trim()) && (
                        <div>
                          <b>業務</b> {names(n.work)}
                          {n.work_note.trim() && <>（{n.work_note.trim()}）</>}
                        </div>
                      )}
                      {n && n.note.trim() && (
                        <div>
                          <b>備考</b> {n.note.trim()}
                        </div>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    );
  };

  return (
    <div>
      <div className="no-print mb-3 flex flex-wrap items-center gap-3">
        <Link href={links.daily(store.id, date)} className="text-sm text-brand-700 underline">
          ← 編集に戻る
        </Link>
        <PrintButton what={`日々のスケジュール ${store.name} ${date}`} />
        <span className="text-xs text-slate-500">印刷画面で用紙「A4 横」、余白「なし」を選んでください。「PDFに保存」でPDFになります。</span>
        {!d.saved && <span className="text-xs text-amber-700">この日はまだ保存されていません。</span>}
      </div>
      <div className="sheet-landscape flex flex-col gap-[2mm] text-black">
        {/* 上段 */}
        <div className="grid grid-cols-[40mm_1fr_46mm_52mm] gap-[2mm]">
          <div className="flex flex-col border-2 border-black">
            <div className="border-b border-black py-[1mm] text-center text-[18px] font-bold leading-tight">{formatDateJa(date)}</div>
            <div className="flex-1 px-[2mm] py-[1mm] text-[10px] leading-snug">
              <div>
                利用 午前 <b>{present("am")}</b>名 / 午後 <b>{present("pm")}</b>名
              </div>
              <div>
                出勤 午前 <b>{qual.am}</b>名 / 午後 <b>{qual.pm}</b>名
              </div>
              <div className="mt-[1mm] text-[8px] text-slate-600">{store.display_name || store.name}</div>
            </div>
          </div>
          <table className="w-full border-collapse text-[9px] leading-tight">
            <thead>
              <tr>
                <th className={`${head} w-[24mm]`}>出勤状況</th>
                <th className={head}>午前</th>
                <th className={head}>午後</th>
              </tr>
            </thead>
            <tbody>
              {qual.rows.map((r) => (
                <tr key={r.qualification}>
                  <td className={`${cell} font-semibold`}>{r.qualification}</td>
                  <td className={cell}>
                    <b className="mr-1">{r.am.length}</b>
                    {r.am.join(" ")}
                  </td>
                  <td className={cell}>
                    <b className="mr-1">{r.pm.length}</b>
                    {r.pm.join(" ")}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <div className="flex flex-col border border-black">
            <div className={`${head} border-0 border-b`}>利用者様休み（{absent.length}）</div>
            <div className="flex-1 p-[1mm] text-[9px] leading-tight">
              {absent.map((a) => (
                <div key={`${a.client_id}${a.session}`}>
                  {cn(a.client_id)}さん<span className="text-[8px]">（{a.session === "am" ? "前" : "後"}・{a.reason}）</span>
                </div>
              ))}
            </div>
          </div>
          <div className="flex flex-col border border-black">
            <div className={`${head} border-0 border-b`}>特記事項</div>
            <div className="flex-1 whitespace-pre-wrap p-[1mm] text-[9px] leading-tight">{d.memo}</div>
          </div>
        </div>

        {/* 下段: 左に送迎と体操・担当業務、右に午前・午後の時間割（フリー・業務・備考つき） */}
        <div className="grid flex-1 grid-cols-[88mm_1fr] gap-[2mm] border-t-2 border-black pt-[1.5mm]">
          <div className="flex flex-col">
            {runTable("morning")}
            {noonTable()}
            {runTable("evening")}
            <div className="mt-auto flex flex-col gap-[1.5mm] pt-[1mm]">
              <table className="w-full border-collapse text-[9px] leading-tight">
                <thead>
                  <tr>
                    <th className={`${head} w-[22mm]`}>体操の担当</th>
                    {SESSIONS.map((s) => (
                      <th key={s.key} className={head}>
                        {s.label}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {DUTIES.map((duty) => (
                    <tr key={duty}>
                      <td className={`${cell} font-semibold`}>{duty}</td>
                      {SESSIONS.map((s) => (
                        <td key={s.key} className={cell}>
                          {sn(d.duties.find((x) => x.session === s.key && x.duty === duty)?.staff_id)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
              <div>
                <div className="text-[10px] font-bold">担当業務</div>
                <div className="min-h-[14mm] border border-black p-[1mm] text-[9px] leading-tight">
                  {tasks.map((t) => (
                    <div key={t.staff_id}>
                      <b>{sn(t.staff_id)}</b>：{t.task}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-[2mm]">
            {timetable("am")}
            {timetable("pm")}
          </div>
        </div>
      </div>
    </div>
  );
}
