"use client";

import { useState } from "react";
import { api, type AuditEntry } from "@/lib/api";
import { addDays, todayStr } from "@/lib/date";
import { PageTitle, input, label, td, th } from "@/components/ui";
import { Loading } from "@/components/Loading";
import { useLoad } from "@/components/useLoad";

/** 変わった項目の名前（データの項目名 → 画面の言葉） */
const FIELD_LABELS: Record<string, string> = {
  name: "名前", kana: "ふりがな", status: "状態", address: "住所", lat: "位置", lng: "位置", geo_address: "位置",
  phone: "電話", fax: "FAX", note: "メモ", care_level: "介護度", gender: "性別", age: "年齢", birth_date: "生年月日",
  care_manager_id: "担当ケアマネ", slots: "曜日枠", route_id: "送迎ルート", route_order: "ルート内の順番", uses_transport: "送迎",
  needs_training: "機能訓練", wheelchair: "車イス", new_flag: "新規・再開", start_date: "利用開始日", store_id: "店舗",
  skills: "できること", patterns: "勤務時間", contract: "雇用区分", role: "資格・役職", employment: "勤務形態",
  days_per_week: "週の日数", available_weekdays: "勤務できる曜日", store_ids: "勤務できる店舗", code: "担当者番号",
  cells: "シフトのマス", attendance: "出欠", runs: "送迎", training: "時間割", duties: "体操の担当", tasks: "担当業務",
  memo: "特記事項", groups: "送迎の組", weekday: "曜日", slot_notes: "時間ごとのフリー・業務・備考", family_name: "苗字", given_name: "名前", keywords: "キーワード", body: "報告文", capacity: "乗車人数", wheelchair_seats: "車イス台数",
  driver_ids: "運転できる人", active: "使用中", office_id: "居宅", office: "居宅名", sort_order: "並び順", vehicle_id: "車両",
  morning_time: "時刻", noon_time: "時刻", noon_pick_time: "時刻", evening_time: "時刻", display_name: "書類の名称",
  contact_name: "お問い合わせ担当", capacity_am: "定員", capacity_pm: "定員", required_staff: "必要人数", min_nurse: "看護師の人数",
  min_trainer: "機能訓練指導員の人数", min_drivers: "運転できる人の人数", closed_weekdays: "定休日", am_slots: "時間枠", pm_slots: "時間枠", slot_capacity: "時間枠の人数",
};
const KINDS = [
  { key: "", label: "すべて" },
  { key: "save", label: "保存・削除" },
  { key: "out", label: "印刷・書き出し" },
  { key: "login", label: "ログイン・ログアウト" },
] as const;
const kindOf = (e: AuditEntry) =>
  e.action === "保存" ? "save" : e.action.startsWith("印刷") || e.action.startsWith("書き出し") ? "out" : e.action.includes("ログ") ? "login" : "other";
const compact = (d: string) => d.replace(/-/g, "");

export default function HistoryView() {
  const [from, setFrom] = useState(() => addDays(todayStr(), -6));
  const [to, setTo] = useState(() => todayStr());
  const [who, setWho] = useState("");
  const [kind, setKind] = useState<string>("");
  const [text, setText] = useState("");
  const { data, error } = useLoad(async () => (await api.auditList(compact(from), compact(to))).entries, [from, to]);
  if (!data) return <Loading error={error} />;

  const people = [...new Set(data.map((e) => e.staff_name).filter(Boolean))].sort((a, b) => a.localeCompare(b, "ja"));
  const shown = data.filter(
    (e) =>
      (!who || e.staff_name === who) &&
      (!kind || kindOf(e) === kind) &&
      (!text || JSON.stringify([e.action, e.items, e.extra, e.account]).includes(text)),
  );

  return (
    <div className="space-y-4">
      <PageTitle sub="いつ・どのアカウントで・誰（担当者）が・何をしたかの記録です（新しい順）。本部以外のアカウントでは、受け持ちの店舗のアカウントでの操作だけが出ます。保存・削除、印刷・Excel の書き出し、ログイン・ログアウトが残ります。">操作履歴</PageTitle>
      <div className="flex flex-wrap items-end gap-3 rounded border bg-white p-3 text-sm">
        <div>
          <label className={label}>期間</label>
          <input type="date" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} className={input} /> 〜{" "}
          <input type="date" value={to} onChange={(e) => e.target.value && setTo(e.target.value)} className={input} />
        </div>
        <div>
          <label className={label}>担当者</label>
          <select value={who} onChange={(e) => setWho(e.target.value)} className={input}>
            <option value="">全員</option>
            {people.map((p) => (
              <option key={p}>{p}</option>
            ))}
          </select>
        </div>
        <div>
          <label className={label}>種類</label>
          <select value={kind} onChange={(e) => setKind(e.target.value)} className={input}>
            {KINDS.map((k) => (
              <option key={k.key} value={k.key}>
                {k.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className={label}>言葉で絞り込み</label>
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder="例: 山田、シフト表" className={input} />
        </div>
        <span className="text-slate-500">
          {shown.length} 件{data.length >= 2000 && "（多いため新しい 2000 件まで。期間を短くしてください）"}
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border bg-white">
          <thead>
            <tr>
              <th className={th}>日時</th>
              <th className={th}>アカウント</th>
              <th className={th}>担当者</th>
              <th className={th}>操作</th>
              <th className={th}>内容</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((e) => (
              <tr key={e.id} className="align-top">
                <td className={`${td} whitespace-nowrap text-xs`}>{e.at.slice(5, 16).replace("-", "/")}</td>
                <td className={`${td} whitespace-nowrap text-xs`}>
                  {e.account || <span className="text-slate-400">—</span>}
                  {e.account_role && <div className="text-[10px] text-slate-400">{e.account_role}</div>}
                </td>
                <td className={`${td} whitespace-nowrap`}>
                  {e.staff_name || <span className="text-slate-400">—</span>}
                  {e.staff_how && <div className="text-[10px] text-slate-400">{e.staff_how}</div>}
                </td>
                <td className={`${td} whitespace-nowrap`}>
                  <span
                    className={`rounded px-1.5 py-0.5 text-xs ${
                      kindOf(e) === "save" ? "bg-brand-50 text-brand-800" : kindOf(e) === "out" ? "bg-amber-50 text-amber-800" : "bg-slate-100 text-slate-700"
                    }`}
                  >
                    {e.action}
                  </span>
                </td>
                <td className={`${td} text-xs`}>
                  {e.items.map((it, i) => (
                    <div key={i}>
                      <span className="text-slate-500">{it.op}</span> {it.target}
                      {it.fields && it.fields.length > 0 && (
                        <span className="text-slate-500">（{[...new Set(it.fields.map((f) => FIELD_LABELS[f] ?? f))].join("・")}）</span>
                      )}
                    </div>
                  ))}
                  {e.extra && Object.keys(e.extra).length > 0 && (
                    <div className="text-slate-500">
                      {Object.entries(e.extra)
                        .filter(([, v]) => v !== "")
                        .map(([k, v]) => `${k}: ${String(v)}`)
                        .join(" / ")}
                    </div>
                  )}
                </td>
              </tr>
            ))}
            {shown.length === 0 && (
              <tr>
                <td className={td} colSpan={4}>
                  この期間の記録はありません。
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
