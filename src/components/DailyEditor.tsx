"use client";

import { hideName } from "@/lib/privacy";
import { operatorName } from "@/lib/operator";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import {
  ABSENCE_REASONS,
  DRIVE_SKILL,
  DUTIES,
  isNoonRun,
  RUNS,
  SESSIONS,
  isTimeRange,
  SHIFT_CODES,
  shiftLabel,
  shiftWorks,
  TRAINING_SKILLS,
  WEEKDAYS,
  type Duty,
  type RunKind,
  type Session,
} from "@/lib/constants";
import type { DailyAttendance, DailyDetail, DailyRun, DailySlotNote } from "@/lib/types";
import { cycleStaff, fillFree, findSlotNote, putSlotNote } from "@/lib/slot-notes";
import { syncAttendance } from "@/lib/attendance";
import { noonRows, noonText } from "@/lib/noon";
import { placeRider, sortRunByDistance } from "@/lib/dispatch";
import type { Point } from "@/lib/geo";
import DispatchBoard, { type BoardClient, type BoardVehicle } from "./DispatchBoard";
import { dailyReportRow, reasonsTsv, reportRowTsv } from "@/lib/daily-report";
import { qualificationSummary } from "@/lib/staffing";
import { autoPlanDaily, autoPlanTraining, type PlanContext } from "@/lib/daily-plan";
import { getDaily, saveDaily, saveTemplates } from "@/lib/data";
import { applyTemplate, assignVehicles, resolveTemplate, RUN_SHORT, templateFromRuns, type TemplateGroup } from "@/lib/transport-template";
import { weekdayOf } from "@/lib/date";
import { links } from "@/lib/links";
import { btnGreen, btnPrimary, btnSecondary, input, td, th } from "./ui";

type StaffLite = { id: number; name: string; role: string; skills: string[]; patterns?: string[] };
type ClientLite = {
  id: number;
  name: string;
  care_level: string;
  status: string;
  uses_transport: boolean;
  needs_training: boolean;
  route: string;
  wheelchair: boolean;
  /** 自宅の位置（分からなければ null） */
  point: Point | null;
};
type VehicleLite = BoardVehicle;

type Props = {
  initial: DailyDetail;
  /** 曜日別利用者の枠から作った、この日の出席予定 */
  scheduled: DailyAttendance[];
  /** 自動作成に使うデータ（店舗・スタッフ・利用者・車両・ルート・過去の担当） */
  planContext: PlanContext;
  slots: { am: string[]; pm: string[] };
  staff: StaffLite[];
  clients: ClientLite[];
  vehicles: VehicleLite[];
  /** 店舗の位置（送迎の近い順・遠い順の基準。分からなければ null） */
  origin: Point | null;
  /** この曜日の送迎テンプレート（無ければ null） */
  template?: TemplateGroup[] | null;
};

/** 時間割の一覧に常に表示する行数 */
const TIMETABLE_ROWS = 20;

const RUN_INFO = Object.fromEntries(RUNS.map((r) => [r.key, r])) as Record<RunKind, (typeof RUNS)[number]>;
/** 利用者の午前/午後に対応する送迎の便 */
const RUNS_OF_SESSION: Record<Session, RunKind[]> = { am: ["morning", "noon_drop"], pm: ["noon_pick", "evening"] };

let keySeq = 0;
const newKey = () => `n${Date.now()}_${keySeq++}`;
const renumber = (riders: DailyRun["riders"]) => riders.map((r, i) => ({ ...r, seq: i + 1 }));
/** "2026-11-16 15:04:05" や ISO 形式 → "11/16 15:04" */
const hm = (s: string | null | undefined) => {
  if (!s) return "";
  const t = s.includes("T") ? new Date(s).toLocaleString("sv-SE", { timeZone: "Asia/Tokyo" }) : s;
  return t.slice(5, 16).replace("-", "/");
};

export default function DailyEditor({ initial, scheduled, planContext, slots, staff, clients, vehicles, origin, template: initialTemplate = null }: Props) {
  const [template, setTemplate] = useState<TemplateGroup[] | null>(initialTemplate);
  const [d, setD] = useState<DailyDetail>(initial);
  const [dirty, setDirty] = useState(false);
  /** 画面を開いた（前回保存した）ときのその日の勤務。保存のとき、この画面で変えた人の分だけシフト表へ反映する */
  const [baseShifts, setBaseShifts] = useState(initial.shifts);
  /** 別のパソコン・端末で、この日が先に保存されていたとき */
  const [conflict, setConflict] = useState<{ rev: number; updated_at: string | null } | null>(null);
  /** 画面に戻ったときに分かった、別の端末での保存 */
  const [newer, setNewer] = useState(false);
  const [msg, setMsg] = useState("");
  const [warnings, setWarnings] = useState<string[]>([]);
  const [pending, start] = useTransition();

  const clientById = useMemo(() => new Map(clients.map((c) => [c.id, c])), [clients]);
  const staffById = useMemo(() => new Map(staff.map((s) => [s.id, s])), [staff]);
  const vehicleById = useMemo(() => new Map(vehicles.map((v) => [v.id, v])), [vehicles]);
  const codeOf = new Map(d.shifts.map((s) => [s.staff_id, s.code]));
  const works = (id: number) => shiftWorks(codeOf.get(id));
  const cname = (id: number) => (clientById.has(id) ? hideName(clientById.get(id)?.name) : "?");
  const sname = (id: number | null) => (id != null ? (staffById.get(id)?.name ?? "?") : "");
  const vname = (id: number | null) => (id != null ? (vehicleById.get(id)?.name ?? "?") : "車両未定");
  const hasSkill = (s: StaffLite, ks: readonly string[]) => s.skills.some((k) => ks.includes(k));

  const update = (fn: (p: DailyDetail) => DailyDetail) => {
    setD(fn);
    setDirty(true);
  };

  // ---------- 出勤 ----------
  const setShift = (staffId: number, code: string) =>
    update((p) => ({ ...p, shifts: p.shifts.map((s) => (s.staff_id === staffId ? { ...s, code } : s)) }));
  const qual = qualificationSummary(staff, (id) => codeOf.get(id));

  // ---------- 出欠 ----------
  const removeFromPlans = (p: DailyDetail, cid: number, session: Session): DailyDetail => ({
    ...p,
    runs: p.runs.map((r) =>
      RUNS_OF_SESSION[session].includes(r.run) ? { ...r, riders: renumber(r.riders.filter((x) => x.client_id !== cid)) } : r,
    ),
    training: p.training.filter((t) => !(t.client_id === cid && t.session === session)),
  });
  const setAtt = (cid: number, session: Session, patch: Partial<DailyDetail["attendance"][number]>) =>
    update((p) => {
      const next = { ...p, attendance: p.attendance.map((a) => (a.client_id === cid && a.session === session ? { ...a, ...patch } : a)) };
      return patch.status === "absent" ? removeFromPlans(next, cid, session) : next;
    });
  const addExtra = (cid: number, session: Session) =>
    update((p) => ({ ...p, attendance: [...p.attendance, { client_id: cid, session, status: "present", reason: "", extra: 1, note: "" }] }));
  const removeExtra = (cid: number, session: Session) =>
    update((p) => removeFromPlans({ ...p, attendance: p.attendance.filter((a) => !(a.client_id === cid && a.session === session)) }, cid, session));
  /** 保存済みの出席予定と、いまの曜日別利用者の枠との違い */
  const attSync = syncAttendance(d.attendance, scheduled);
  const resyncAttendance = () => {
    update((p) => {
      const r = syncAttendance(p.attendance, scheduled);
      let next = { ...p, attendance: r.attendance };
      for (const a of r.removed) next = removeFromPlans(next, a.client_id, a.session);
      return next;
    });
    setMsg(`曜日別利用者に合わせました（追加 ${attSync.added.length}名 / 外した ${attSync.removed.length}名）。送迎・時間割は ⚡ 自動作成 で作り直してください。`);
  };
  const presentIds = (session: Session) => d.attendance.filter((a) => a.session === session && a.status === "present").map((a) => a.client_id);

  // ---------- 送迎 ----------
  /** 昼送車・昼迎車は同じ車両なら同じ運転者にそろえる */
  const syncNoonDriver = (runs: DailyRun[], changed: DailyRun): DailyRun[] => {
    if (!isNoonRun(changed.run) || changed.vehicle_id == null) return runs;
    return runs.map((r) =>
      r.key !== changed.key && isNoonRun(r.run) && r.vehicle_id === changed.vehicle_id ? { ...r, driver_id: changed.driver_id } : r,
    );
  };
  const setRun = (key: string, patch: Partial<DailyRun>) =>
    update((p) => {
      let runs = p.runs.map((r) => (r.key === key ? { ...r, ...patch } : r));
      let changed = runs.find((r) => r.key === key)!;
      if ("vehicle_id" in patch && !("driver_id" in patch) && isNoonRun(changed.run)) {
        // 車両を変えたら、もう一方の昼の便でその車両を運転している人を引き継ぐ
        const partner = runs.find((r) => r.key !== key && isNoonRun(r.run) && r.vehicle_id === changed.vehicle_id && r.driver_id != null);
        if (partner) {
          changed = { ...changed, driver_id: partner.driver_id };
          runs = runs.map((r) => (r.key === key ? changed : r));
        }
      }
      return { ...p, runs: syncNoonDriver(runs, changed) };
    });
  const addRun = (run: RunKind) =>
    update((p) => ({ ...p, runs: [...p.runs, { key: newKey(), run, vehicle_id: null, driver_id: null, escort_id: null, depart_time: "", riders: [] }] }));
  const removeRun = (key: string) => update((p) => ({ ...p, runs: p.runs.filter((r) => r.key !== key) }));
  const boardClient = (cid: number): BoardClient | undefined => {
    const c = clientById.get(cid);
    return c && { name: hideName(c.name), route: c.route, wheelchair: c.wheelchair, point: c.point };
  };
  const unassigned = (run: RunKind) =>
    presentIds(RUN_INFO[run].session)
      .filter((cid) => clientById.get(cid)?.uses_transport)
      .filter((cid) => !d.runs.some((r) => r.run === run && r.riders.some((x) => x.client_id === cid)));
  const driverCands = (run: RunKind) =>
    staff.filter((s) => s.skills.includes(DRIVE_SKILL) && (isNoonRun(run) ? works(s.id).am || works(s.id).pm : works(s.id)[RUN_INFO[run].session]));
  const escortCands = (run: RunKind) => staff.filter((s) => (isNoonRun(run) ? works(s.id).am || works(s.id).pm : works(s.id)[RUN_INFO[run].session]));

  const noon = noonRows(d.runs);

  // ---------- 時間割 ----------
  const slotIndex = (session: Session, t: string) => {
    const i = slots[session].indexOf(t);
    return i < 0 ? 999 : i;
  };
  const setTraining = (cid: number, session: Session, patch: Partial<DailyDetail["training"][number]>) =>
    update((p) => ({ ...p, training: p.training.map((t) => (t.client_id === cid && t.session === session ? { ...t, ...patch } : t)) }));
  const addTraining = (cid: number, session: Session) =>
    update((p) => ({ ...p, training: [...p.training, { session, client_id: cid, slot_time: "", staff_id: null }] }));
  const removeTraining = (cid: number, session: Session) =>
    update((p) => ({ ...p, training: p.training.filter((t) => !(t.client_id === cid && t.session === session)) }));
  const trainers = (session: Session) => staff.filter((s) => hasSkill(s, TRAINING_SKILLS) && works(s.id)[session]);

  // ---------- 体操 ----------
  const dutyOf = (session: Session, duty: Duty) => d.duties.find((x) => x.session === session && x.duty === duty)?.staff_id ?? null;
  const setDuty = (session: Session, duty: Duty, staffId: number | null) =>
    update((p) => ({
      ...p,
      duties: [...p.duties.filter((x) => !(x.session === session && x.duty === duty)), { session, duty, staff_id: staffId }],
    }));

  // ---------- 担当業務 ----------
  const taskOf = (id: number) => d.tasks.find((t) => t.staff_id === id)?.task ?? "";
  const setTask = (id: number, task: string) =>
    update((p) => ({ ...p, tasks: [...p.tasks.filter((t) => t.staff_id !== id), { staff_id: id, task }] }));
  const onDutyStaff = staff.filter((s) => works(s.id).am || works(s.id).pm);

  // ---------- 操作 ----------
  const auto = () => {
    if ((d.runs.length || d.training.length) && !window.confirm("送迎・時間割・体操等の担当を作り直します。手で直した内容は消えます。よろしいですか？")) return;
    start(async () => {
      const r = autoPlanDaily(d, planContext);
      setD(r.detail);
      setWarnings(r.warnings);
      setDirty(true);
      setMsg("自動作成しました。内容を確認・手直しして保存してください。");
    });
  };
  /** 整体・個別機能訓練の時間割と担当だけを作り直す（送迎・体操はそのまま） */
  const autoTraining = () => {
    if (d.training.length && !window.confirm("整体・個別機能訓練の時間と担当を作り直します。手で直した内容は消えます。よろしいですか？")) return;
    start(async () => {
      const r = autoPlanTraining(d, planContext, d.runs);
      update((p) => ({ ...p, training: r.training }));
      setWarnings(r.warnings);
      const n = r.training.filter((t) => t.staff_id != null).length;
      setMsg(`整体の担当を自動で振り分けました（${n}/${r.training.length}名）。確認して保存してください。`);
    });
  };
  const noTrainerRegistered = !staff.some((s) => hasSkill(s, TRAINING_SKILLS));
  /** 保存する。overRev を渡すと、別の端末で保存された版（overRev）の上にこちらの内容で上書きする */
  const save = (then?: (ok: boolean) => void, overRev?: number) =>
    start(async () => {
      try {
        const r = await saveDaily(d, baseShifts, overRev ?? d.rev ?? 0);
        if (r.status === "conflict") {
          setConflict({ rev: r.rev, updated_at: r.updated_at });
          setMsg("");
          then?.(false);
          return;
        }
        setD((p) => ({ ...p, saved: true, rev: r.rev, updated_at: new Date().toISOString(), saved_by: operatorName() }));
        setBaseShifts(d.shifts);
        setDirty(false);
        setConflict(null);
        setNewer(false);
        setMsg(`保存しました（${new Date().toLocaleTimeString("ja-JP")}）`);
        then?.(true);
      } catch (e) {
        setMsg(`保存に失敗しました: ${(e as Error).message}`);
        then?.(false);
      }
    });
  /** 別の端末で保存された最新の内容を読み込む（こちらの変更は消える） */
  const loadLatest = () =>
    start(async () => {
      const fresh = await getDaily(d.store_id, d.date);
      setD(fresh);
      setBaseShifts(fresh.shifts);
      setDirty(false);
      setConflict(null);
      setNewer(false);
      setMsg(`別のパソコン・端末で保存された内容（${hm(fresh.updated_at)}）を読み込みました。`);
    });

  // 別のタブ・アプリから戻ってきたとき、ほかの端末でこの日が保存されていないか確かめる
  const state = useRef({ rev: d.rev ?? 0, dirty });
  useEffect(() => {
    state.current = { rev: d.rev ?? 0, dirty };
  }, [d.rev, dirty]);
  useEffect(() => {
    const check = async () => {
      if (document.visibilityState !== "visible") return;
      const fresh = await getDaily(d.store_id, d.date).catch(() => undefined);
      if (!fresh || (fresh.rev ?? 0) === state.current.rev) return;
      if (state.current.dirty) return setNewer(true);
      setD(fresh);
      setBaseShifts(fresh.shifts);
      setMsg(`別のパソコン・端末で保存された内容（${hm(fresh.updated_at)}）を読み込みました。`);
    };
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, [d.store_id, d.date]);

  // 保存していない変更があるときは、ページを離れる前に確認する
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  const print = () => {
    const url = links.dailyPrint(d.store_id, d.date);
    if (!dirty && d.saved) {
      window.open(url, "_blank");
      return;
    }
    const w = window.open("about:blank", "_blank");
    save((ok) => {
      if (!w) return;
      if (ok) w.location.href = url;
      else w.close();
    });
  };

  const report = dailyReportRow(d.attendance, (id) => clientById.get(id)?.care_level ?? "");
  const copy = async (text: string, what: string) => {
    await navigator.clipboard.writeText(text);
    setMsg(`${what}をコピーしました。日報シートの該当日の行に貼り付けてください。`);
  };

  /** 整体の時間帯ごとのフリー・業務・備考（紙のスケジュールの右側の欄） */
  const slotNotesEditor = (session: Session, list: DailyDetail["training"]) => {
    const workingStaff = staff.filter((s) => works(s.id)[session]);
    const order = [...slots[session], ...[...new Set(list.map((t) => t.slot_time))].filter((x) => x && !slots[session].includes(x))];
    const setNote = (n: DailySlotNote) => update((p) => ({ ...p, slot_notes: putSlotNote(p.slot_notes, n) }));
    return (
      <div className="mt-3 rounded border border-slate-200 bg-slate-50 p-2" data-slot-notes={session}>
        <div className="mb-1 flex flex-wrap items-center gap-2 text-sm">
          <span className="font-semibold">時間ごとのフリー・業務・備考</span>
          <button
            type="button"
            className={`${btnSecondary} no-print text-xs`}
            onClick={() =>
              update((p) => ({
                ...p,
                slot_notes: fillFree({
                  list: p.slot_notes,
                  session,
                  slots: order,
                  working: workingStaff.map((x) => x.id),
                  busyAt: (slot) => p.training.filter((t) => t.session === session && t.slot_time === slot && t.staff_id != null).map((t) => t.staff_id!),
                }),
              }))
            }
          >
            空いている人をフリーに入れる
          </button>
        </div>
        <p className="no-print mb-2 text-xs text-slate-500">
          名前を押すと「フリー（緑）→ 業務（青）→ なし」の順に切り替わります。灰色はその時間の整体の担当です。備考にはトイレ介助などその時間に行うことを入れます。
        </p>
        <div className="space-y-2">
          {order.map((slot) => {
            const n = findSlotNote(d.slot_notes, session, slot);
            const busy = new Set(list.filter((t) => t.slot_time === slot && t.staff_id != null).map((t) => t.staff_id!));
            return (
              <div key={slot} data-slot={slot} className="rounded border border-slate-200 bg-white p-2 text-sm">
                <div className="flex flex-wrap items-center gap-1">
                  <span className="w-12 font-bold">{slot}</span>
                  {workingStaff.map((s) => {
                    const state = n.free.includes(s.id) ? "free" : n.work.includes(s.id) ? "work" : busy.has(s.id) ? "busy" : "";
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => setNote(cycleStaff(n, s.id))}
                        className={`rounded border px-1.5 py-0.5 text-xs ${
                          state === "free"
                            ? "border-emerald-500 bg-emerald-100 text-emerald-900"
                            : state === "work"
                              ? "border-sky-500 bg-sky-100 text-sky-900"
                              : state === "busy"
                                ? "border-slate-200 bg-slate-100 text-slate-400"
                                : "border-slate-300 bg-white text-slate-700"
                        }`}
                        title={state === "busy" ? "この時間の整体の担当" : "押すと フリー → 業務 → なし"}
                      >
                        {state === "free" ? "フ " : state === "work" ? "業 " : ""}
                        {s.name}
                      </button>
                    );
                  })}
                </div>
                <div className="mt-1 grid gap-1 sm:grid-cols-2">
                  <input
                    value={n.work_note}
                    onChange={(e) => setNote({ ...n, work_note: e.target.value })}
                    placeholder="業務の内容（例: 整体研修、事務）"
                    className={`${input} text-xs`}
                    aria-label={`${slot} 業務の内容`}
                  />
                  <input
                    value={n.note}
                    onChange={(e) => setNote({ ...n, note: e.target.value })}
                    placeholder="備考（例: トイレ介助）"
                    className={`${input} text-xs`}
                    aria-label={`${slot} 備考`}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  };

  // ---------- 送迎テンプレート ----------
  const [templateMsg, setTemplateMsg] = useState<string[] | null>(null);
  /** 曜日のテンプレートから送迎を作る（その日に来る方だけ。運転手・添乗は空のまま） */
  const applyFromTemplate = () => {
    if (!template?.length) return;
    if (d.runs.some((r) => r.riders.length > 0) && !confirm("今の送迎の組み方を、テンプレートで作り直します。運転手・添乗もいったん空になります。よろしいですか？")) return;
    const groups = assignVehicles(resolveTemplate(template, clients), vehicles);
    const present = d.attendance
      .filter((a) => a.status === "present" && clientById.get(a.client_id)?.uses_transport)
      .map((a) => ({ client_id: a.client_id, session: a.session }));
    const r = applyTemplate(groups, present);
    update((p) => ({ ...p, runs: r.runs }));
    const lines = [`${WEEKDAYS[weekdayOf(d.date)]}曜のテンプレートから送迎を作りました。運転手・添乗を割り振ってください。`];
    if (r.skipped.length) lines.push(`お休み・この日の予定に無いため外した方: ${r.skipped.length}名`);
    if (r.notInTemplate.length)
      lines.push(
        `テンプレートの便に入っていない方（新規・臨時など。「まだグループに入っていない方」から入れてください）: ` +
          r.notInTemplate.map((a) => `${cname(a.client_id)}（${a.runs.map((k) => RUN_SHORT[k]).join("・")}）`).join("、"),
      );
    if (r.unmatched.length) lines.push(`利用者が見つからない名前（送迎テンプレートの画面で利用者を選んでください）: ${r.unmatched.join("・")}`);
    const noVehicle = groups.filter((g) => g.vehicle_id == null && g.vehicle_name).map((g) => g.vehicle_name);
    if (noVehicle.length) lines.push(`店舗設定に無い車の名前（車両はあとで選んでください）: ${[...new Set(noVehicle)].join("・")}`);
    setTemplateMsg(lines);
  };
  /** この日の送迎の組み方を、曜日のテンプレートにする（運転手は入れない） */
  const saveAsTemplate = () => {
    const wd = weekdayOf(d.date);
    if (!confirm(`この日の送迎の組み方（車・乗る順番）を、${WEEKDAYS[wd]}曜のテンプレートにします。今の${WEEKDAYS[wd]}曜のテンプレートと置き換わります（運転手は入れません）。よろしいですか？`)) return;
    const groups = templateFromRuns(d.runs, (id) => clientById.get(id)?.name ?? "", (id) => (id != null ? (vehicleById.get(id)?.name ?? "") : ""));
    start(async () => {
      try {
        await saveTemplates(d.store_id, new Map([[wd, groups]]));
        setTemplate(groups);
        setTemplateMsg([`${WEEKDAYS[wd]}曜のテンプレートにしました（${groups.length}組）。`]);
      } catch (e) {
        setTemplateMsg([`テンプレートにできませんでした: ${(e as Error).message}`]);
      }
    });
  };

  const staffSelect = (value: number | null, onChange: (v: number | null) => void, candidates: { id: number; name: string }[], extraClass = "") => (
    <select value={value ?? ""} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)} className={`${input} ${extraClass}`}>
      <option value="">未定</option>
      {candidates.map((s) => (
        <option key={s.id} value={s.id}>
          {s.name}
        </option>
      ))}
      {value != null && !candidates.some((s) => s.id === value) && <option value={value}>{sname(value)}（対象外）</option>}
    </select>
  );

  return (
    <div className="space-y-5">
      <div className="no-print sticky top-0 z-20 flex flex-wrap items-center gap-2 rounded border bg-white p-2 shadow-sm">
        <button onClick={auto} disabled={pending} className={btnPrimary}>
          ⚡ 送迎・時間割・担当を自動作成
        </button>
        <button onClick={() => save()} disabled={pending || !dirty || !!conflict} className={btnGreen}>
          💾 保存
        </button>
        <button onClick={print} disabled={pending} className={btnSecondary}>
          🖨 A4横で印刷
        </button>
        <span className="text-sm text-slate-600">
          {pending ? "処理中…" : msg}
          {dirty && !pending && <span className="ml-2 text-amber-700">未保存の変更があります</span>}
          {!d.saved && !dirty && <span className="ml-2 text-slate-500">（未保存の日です。出席予定は曜日別利用者枠から作っています）</span>}
        </span>
        {d.updated_at && (
          <span className="ml-auto text-xs text-slate-500">
            最終保存 {hm(d.updated_at)}
            {d.saved_by && `（${d.saved_by}さん）`}
          </span>
        )}
      </div>
      {newer && !conflict && (
        <div data-newer className="no-print flex flex-wrap items-center gap-2 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <span>別のパソコン・端末で、この日のスケジュールが保存されました。このまま保存すると、どちらにするか確認が出ます。</span>
          <button onClick={loadLatest} className={`${btnSecondary} text-xs`}>
            向こうの内容を読み込む（こちらの変更は消えます）
          </button>
        </div>
      )}
      {conflict && (
        <div data-conflict className="no-print space-y-2 rounded border-2 border-red-300 bg-red-50 p-3 text-sm">
          <p className="font-bold text-red-800">
            別のパソコン・端末で、この日のスケジュールが先に保存されていました（{hm(conflict.updated_at)}）。こちらの内容はまだ保存していません。
          </p>
          <p className="text-red-900">
            どちらの内容を残すか選んでください。「向こうの内容を読み込む」を選ぶと、こちらで直した内容は消えます（必要なら別の画面に控えてから選んでください）。
          </p>
          <div className="flex flex-wrap gap-2">
            <button onClick={loadLatest} disabled={pending} className={btnSecondary}>
              向こうの内容を読み込む（こちらの変更は消えます）
            </button>
            <button onClick={() => save(undefined, conflict.rev)} disabled={pending} className={btnPrimary}>
              こちらの内容で上書き保存する
            </button>
          </div>
        </div>
      )}
      {warnings.length > 0 && (
        <ul className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          {warnings.map((w) => (
            <li key={w}>⚠ {w}</li>
          ))}
        </ul>
      )}

      {/* 1. 出勤状況 */}
      <section className="rounded-lg border bg-white p-4">
        <h2 className="mb-2 font-bold">
          1. 出勤状況{" "}
          <span className="text-sm font-normal text-slate-500">シフト表の内容です。急な休みなどはここで変えると、保存時にシフト表にも反映されます。</span>
        </h2>
        <div className="mb-3 overflow-x-auto">
          <table className="border text-sm">
            <thead>
              <tr>
                <th className={th}>資格</th>
                <th className={th}>午前</th>
                <th className={th}>午後</th>
              </tr>
            </thead>
            <tbody>
              {qual.rows.map((r) => (
                <tr key={r.qualification}>
                  <td className={`${td} font-medium`}>{r.qualification}</td>
                  <td className={td}>
                    <span className={`mr-2 font-bold ${r.am.length ? "" : "text-slate-400"}`}>{r.am.length}名</span>
                    <span className="text-xs text-slate-600">{r.am.join("・")}</span>
                  </td>
                  <td className={td}>
                    <span className={`mr-2 font-bold ${r.pm.length ? "" : "text-slate-400"}`}>{r.pm.length}名</span>
                    <span className="text-xs text-slate-600">{r.pm.join("・")}</span>
                  </td>
                </tr>
              ))}
              <tr className="bg-slate-50">
                <td className={`${td} font-bold`}>出勤者 計</td>
                <td className={`${td} font-bold`}>{qual.am}名</td>
                <td className={`${td} font-bold`}>{qual.pm}名</td>
              </tr>
            </tbody>
          </table>
          <p className="mt-1 text-xs text-slate-500">「生活相談員兼介護職員」のような兼務は、両方の資格に数えています。</p>
        </div>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
          {staff.map((s) => {
            const w = works(s.id);
            const on = w.am || w.pm;
            return (
              <div key={s.id} className={`flex items-center gap-2 rounded border px-2 py-1 ${on ? "border-brand-300 bg-brand-50" : "bg-slate-50 text-slate-500"}`}>
                <div className="flex-1">
                  <div className="text-sm font-medium">{s.name}</div>
                  <div className="text-[11px] text-slate-500">
                    {s.skills.includes(DRIVE_SKILL) ? "🚗" : ""}
                    {s.skills.includes("添乗") ? "🤝" : ""}
                    {hasSkill(s, TRAINING_SKILLS) ? "✋" : ""}
                    {hasSkill(s, DUTIES) ? "🤸" : ""} {s.role}
                  </div>
                </div>
                <select value={codeOf.get(s.id) ?? ""} onChange={(e) => setShift(s.id, e.target.value)} className={`${input} w-24`}>
                  <option value="">-</option>
                  <optgroup label="勤務時間">
                    {[...new Set([...(s.patterns ?? []), ...(isTimeRange(codeOf.get(s.id)) ? [codeOf.get(s.id)!] : [])])].map((c) => (
                      <option key={c} value={c}>
                        {shiftLabel(c)}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label="記号">
                    {SHIFT_CODES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.code}
                      </option>
                    ))}
                  </optgroup>
                </select>
              </div>
            );
          })}
        </div>
        <p className="mt-1 text-xs text-slate-500">🚗=運転 🤝=添乗 ✋=整体 🤸=体操</p>
      </section>

      {/* 2. 利用者 */}
      <section className="rounded-lg border bg-white p-4">
        <h2 className="mb-2 font-bold">
          2. 利用者の出欠 <span className="text-sm font-normal text-slate-500">お休みにすると送迎と時間割から外れます。メモは月次報告の材料になります。</span>
        </h2>
        {(attSync.added.length > 0 || attSync.removed.length > 0) && (
          <div className="no-print mb-3 flex flex-wrap items-center gap-3 rounded border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            <span>
              この日の出席予定が、いまの「曜日別利用者」の登録と違います（
              {attSync.added.length > 0 && `登録にある方 ${attSync.added.map((a) => `${cname(a.client_id)}（${a.session === "am" ? "午前" : "午後"}）`).join("・")} が入っていません`}
              {attSync.added.length > 0 && attSync.removed.length > 0 && "／"}
              {attSync.removed.length > 0 && `登録に無い方 ${attSync.removed.map((a) => `${cname(a.client_id)}（${a.session === "am" ? "午前" : "午後"}）`).join("・")} が入っています`}
              ）。
            </span>
            <button onClick={resyncAttendance} className={btnPrimary}>
              曜日別利用者に合わせる
            </button>
          </div>
        )}
        <div className="grid gap-4 lg:grid-cols-2">
          {SESSIONS.map((sess) => {
            const rows = d.attendance.filter((a) => a.session === sess.key);
            const present = rows.filter((a) => a.status === "present").length;
            const addable = clients.filter((c) => c.status !== "終了" && !rows.some((a) => a.client_id === c.id));
            return (
              <div key={sess.key}>
                <div className="mb-1 flex items-center justify-between text-sm font-semibold">
                  <span>
                    {sess.label}　出席 {present} / お休み {rows.length - present}
                  </span>
                  <select value="" onChange={(e) => e.target.value && addExtra(Number(e.target.value), sess.key)} className={`${input} text-xs`}>
                    <option value="">＋ 臨時・振替の利用を追加</option>
                    {addable.map((c) => (
                      <option key={c.id} value={c.id}>
                        {hideName(c.name)}
                      </option>
                    ))}
                  </select>
                </div>
                <table className="w-full border">
                  <tbody>
                    {rows
                      .slice()
                      .sort((a, b) => cname(a.client_id).localeCompare(cname(b.client_id), "ja"))
                      .map((a) => {
                        const c = clientById.get(a.client_id);
                        const isP = a.status === "present";
                        return (
                          <tr key={a.client_id} className={isP ? "" : "bg-slate-50 text-slate-500"}>
                            <td className={`${td} whitespace-nowrap`}>
                              {hideName(c?.name)}
                              <span className="ml-1 text-[11px] text-slate-500">{c?.care_level}</span>
                              {a.extra ? <span className="ml-1 rounded bg-violet-100 px-1 text-[11px] text-violet-700">臨時</span> : null}
                            </td>
                            <td className={td}>
                              <button
                                onClick={() => setAtt(a.client_id, sess.key, { status: isP ? "absent" : "present", reason: isP ? a.reason || "体調不良" : "" })}
                                className={`rounded px-2 py-0.5 text-xs font-semibold ${isP ? "bg-emerald-100 text-emerald-800" : "bg-slate-200 text-slate-600"}`}
                              >
                                {isP ? "出席" : "お休み"}
                              </button>
                            </td>
                            <td className={td}>
                              {isP ? (
                                <input
                                  value={a.note}
                                  onChange={(e) => setAtt(a.client_id, sess.key, { note: e.target.value })}
                                  placeholder="今日の様子（例: 歩行安定、笑顔多い）"
                                  className={`${input} w-full min-w-40`}
                                />
                              ) : (
                                <div className="flex gap-1">
                                  <select value={a.reason} onChange={(e) => setAtt(a.client_id, sess.key, { reason: e.target.value })} className={input}>
                                    {ABSENCE_REASONS.map((r) => (
                                      <option key={r}>{r}</option>
                                    ))}
                                  </select>
                                  <input
                                    value={a.note}
                                    onChange={(e) => setAtt(a.client_id, sess.key, { note: e.target.value })}
                                    placeholder="理由の補足"
                                    className={`${input} w-full`}
                                  />
                                </div>
                              )}
                            </td>
                            <td className={`${td} w-6`}>
                              {a.extra ? (
                                <button onClick={() => removeExtra(a.client_id, sess.key)} className="text-red-600" title="臨時利用を取り消す">
                                  ×
                                </button>
                              ) : null}
                            </td>
                          </tr>
                        );
                      })}
                    {rows.length === 0 && (
                      <tr>
                        <td className={td}>利用予定の方はいません。</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            );
          })}
        </div>
      </section>

      {/* 3. 送迎 */}
      <section className="rounded-lg border bg-white p-4">
        <h2 className="mb-2 font-bold">
          3. 送迎{" "}
          <span className="text-sm font-normal text-slate-500">
            昼送車と昼迎車は、同じ車両なら運転者が自動でそろいます。車両・運転・添乗・時刻・乗車順は手で変更できます。
          </span>
        </h2>
        <div className="no-print mb-3 flex flex-wrap items-center gap-2 rounded bg-slate-50 px-3 py-2 text-sm">
          <button onClick={applyFromTemplate} disabled={pending || !template?.length} className={btnPrimary}>
            🗂 {WEEKDAYS[weekdayOf(d.date)]}曜のテンプレートから作る
          </button>
          <button onClick={saveAsTemplate} disabled={pending || !d.runs.some((r) => r.riders.length > 0)} className={btnSecondary}>
            📌 この日の送迎を{WEEKDAYS[weekdayOf(d.date)]}曜のテンプレートにする
          </button>
          <Link href={links.templates(d.store_id)} className="text-xs text-brand-700 underline">
            送迎テンプレートを見る・直す
          </Link>
          {!template?.length && <span className="text-xs text-slate-500">{WEEKDAYS[weekdayOf(d.date)]}曜のテンプレートはまだありません。</span>}
        </div>
        {templateMsg && (
          <div className="no-print mb-3 space-y-0.5 rounded border border-sky-200 bg-sky-50 px-3 py-2 text-sm" data-template-result>
            {templateMsg.map((m, i) => (
              <div key={i}>{m}</div>
            ))}
          </div>
        )}
        <div className="space-y-6">
          {RUNS.map((rk) => {
            const runs = d.runs.filter((r) => r.run === rk.key);
            return (
              <div key={rk.key}>
                <DispatchBoard
                  run={rk.key}
                  label={rk.label}
                  note={rk.note}
                  runs={runs}
                  pool={unassigned(rk.key)}
                  client={boardClient}
                  origin={origin}
                  vehicles={vehicles}
                  driverCands={driverCands(rk.key)}
                  escortCands={escortCands(rk.key)}
                  renderStaffSelect={staffSelect}
                  onPlace={(cid, toKey, index, newKey) =>
                    update((p) => ({ ...p, runs: placeRider(p.runs, rk.key, cid, toKey, index, newKey ? { key: newKey } : undefined) }))
                  }
                  onSetRun={setRun}
                  onSort={(key, order) =>
                    origin &&
                    update((p) => ({ ...p, runs: p.runs.map((r) => (r.key === key ? sortRunByDistance(r, (cid) => clientById.get(cid)?.point ?? null, origin, order) : r)) }))
                  }
                  onAddGroup={() => addRun(rk.key)}
                  onRemoveGroup={removeRun}
                />
                {rk.key === "noon_pick" && noon.length > 0 && (
                  <div className="mt-3">
                    <h3 className="mb-1 font-semibold">
                      昼送迎のまとめ <span className="text-xs font-normal text-slate-500">車両ごとに送りと迎えを1つにまとめた表示です（印刷もこの形になります）。</span>
                    </h3>
                    <table className="w-full max-w-4xl border text-sm">
                      <thead>
                        <tr>
                          <th className={th}>車両</th>
                          <th className={th}>運転・添乗</th>
                          <th className={th}>時刻</th>
                          <th className={th}>昼送迎</th>
                        </tr>
                      </thead>
                      <tbody>
                        {noon.map((r, i) => {
                          const t = noonText(r.drop.map(cname), r.pick.map(cname));
                          return (
                            <tr key={i}>
                              <td className={`${td} whitespace-nowrap font-semibold`}>{vname(r.vehicle_id)}</td>
                              <td className={`${td} whitespace-nowrap text-xs`}>
                                {r.driver_ids.map((x) => sname(x)).join("・")}
                                {r.escort_ids.length > 0 && <div>添乗: {r.escort_ids.map((x) => sname(x)).join("・")}</div>}
                              </td>
                              <td className={`${td} whitespace-nowrap text-xs`}>
                                <div>{r.drop_time}</div>
                                <div>{r.pick_time}</div>
                              </td>
                              <td className={td}>
                                <div>{t.drop}</div>
                                <div>{t.pick}</div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* 4. 整体時間割 */}
      <section className="rounded-lg border bg-white p-4">
        <h2 className="mb-2 font-bold">
          4. 整体・個別機能訓練の時間割{" "}
          <span className="text-sm font-normal text-slate-500">午前・午後それぞれ {TIMETABLE_ROWS} 名分の一覧です。同じ時間に同じ担当が重なると赤く表示されます。</span>
        </h2>
        <div className="no-print mb-3 flex flex-wrap items-center gap-2">
          <button onClick={autoTraining} disabled={pending} className={btnPrimary}>
            ⚡ 整体の担当だけ自動で振り分け
          </button>
          <span className="text-xs text-slate-500">
            送迎の到着順に早い時間から入れ、できることで「整体」にチェックがある出勤者だけに、前回と同じ人を避けて人数がかたよらないように振り分けます（送迎・体操は変えません）。
          </span>
        </div>
        {noTrainerRegistered && (
          <p className="no-print mb-3 rounded bg-amber-50 px-3 py-2 text-sm text-amber-900">
            「整体」にチェックがあるスタッフがいないため、担当を振り分けられません。{" "}
            <Link href={links.staffSkills(d.store_id)} className="font-semibold text-brand-700 underline">
              できることを一括登録 →
            </Link>
          </p>
        )}
        <div className="grid gap-4 lg:grid-cols-2">
          {SESSIONS.map((sess) => {
            const list = d.training
              .filter((t) => t.session === sess.key)
              .sort((a, b) => slotIndex(sess.key, a.slot_time) - slotIndex(sess.key, b.slot_time));
            const cands = trainers(sess.key);
            const missing = presentIds(sess.key).filter((cid) => clientById.get(cid)?.needs_training && !list.some((t) => t.client_id === cid));
            const rowCount = Math.max(TIMETABLE_ROWS, list.length + (missing.length ? 1 : 0));
            return (
              <div key={sess.key}>
                <div className="mb-1 text-sm font-semibold">
                  {sess.label}　{list.length}名（担当できる出勤者 {cands.length} 名）
                </div>
                <table className="w-full border">
                  <thead>
                    <tr>
                      <th className={`${th} w-8`}>No</th>
                      <th className={th}>時刻</th>
                      <th className={th}>利用者</th>
                      <th className={th}>担当</th>
                      <th className={`${th} w-6`}></th>
                    </tr>
                  </thead>
                  <tbody>
                    {Array.from({ length: rowCount }).map((_, i) => {
                      const t = list[i];
                      if (!t) {
                        const isAddRow = i === list.length && missing.length > 0;
                        return (
                          <tr key={`empty${i}`} className="h-8">
                            <td className={`${td} text-center text-xs text-slate-400`}>{i + 1}</td>
                            <td className={td} />
                            <td className={td} colSpan={3}>
                              {isAddRow && (
                                <select value="" onChange={(e) => e.target.value && addTraining(Number(e.target.value), sess.key)} className={`${input} text-xs`}>
                                  <option value="">＋ 時間割に入っていない方（{missing.length}名）</option>
                                  {missing.map((cid) => (
                                    <option key={cid} value={cid}>
                                      {cname(cid)}
                                    </option>
                                  ))}
                                </select>
                              )}
                            </td>
                          </tr>
                        );
                      }
                      const sameSlot = list.filter((x) => x.slot_time === t.slot_time);
                      const dup = t.staff_id != null && t.slot_time !== "" && sameSlot.filter((x) => x.staff_id === t.staff_id).length > 1;
                      const newSlot = i === 0 || list[i - 1].slot_time !== t.slot_time;
                      return (
                        <tr key={t.client_id} className={newSlot ? "border-t-2 border-slate-400" : ""}>
                          <td className={`${td} text-center text-xs text-slate-500`}>{i + 1}</td>
                          <td className={td}>
                            <select
                              value={t.slot_time}
                              onChange={(e) => setTraining(t.client_id, sess.key, { slot_time: e.target.value })}
                              className={`${input} ${t.slot_time ? "" : "border-amber-500"}`}
                            >
                              <option value="">未定</option>
                              {slots[sess.key].map((s) => (
                                <option key={s}>{s}</option>
                              ))}
                            </select>
                          </td>
                          <td className={td}>{cname(t.client_id)}</td>
                          <td className={td}>
                            {staffSelect(t.staff_id, (x) => setTraining(t.client_id, sess.key, { staff_id: x }), cands, dup ? "border-red-500 text-red-700" : "")}
                          </td>
                          <td className={td}>
                            <button onClick={() => removeTraining(t.client_id, sess.key)} className="text-red-500" title="時間割から外す">
                              ×
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
                {slotNotesEditor(sess.key, list)}
              </div>
            );
          })}
        </div>
      </section>

      {/* 5. 体操 */}
      <section className="rounded-lg border bg-white p-4">
        <h2 className="mb-2 font-bold">
          5. 体操の担当{" "}
          <span className="text-sm font-normal text-slate-500">自動作成では、昼送車（午前）・昼迎車（午後）の運転・添乗の人を避けて選びます。</span>
        </h2>
        <table className="border text-sm">
          <thead>
            <tr>
              <th className={th}></th>
              {DUTIES.map((x) => (
                <th key={x} className={th}>
                  {x}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {SESSIONS.map((sess) => (
              <tr key={sess.key}>
                <td className={`${td} font-medium`}>{sess.label}</td>
                {DUTIES.map((duty) => (
                  <td key={duty} className={td}>
                    {staffSelect(
                      dutyOf(sess.key, duty),
                      (x) => setDuty(sess.key, duty, x),
                      staff.filter((s) => works(s.id)[sess.key]),
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {/* 6. 担当業務 */}
      <section className="rounded-lg border bg-white p-4">
        <h2 className="mb-2 font-bold">
          6. 担当業務 <span className="text-sm font-normal text-slate-500">各自の担当（事務・清掃など）があれば入れてください。印刷時に担当業務欄へ載ります。</span>
        </h2>
        <table className="w-full max-w-3xl border text-sm">
          <thead>
            <tr>
              <th className={th}>スタッフ</th>
              <th className={th}>担当業務</th>
            </tr>
          </thead>
          <tbody>
            {onDutyStaff.map((s) => (
              <tr key={s.id}>
                <td className={`${td} whitespace-nowrap`}>{s.name}</td>
                <td className={td}>
                  <input value={taskOf(s.id)} onChange={(e) => setTask(s.id, e.target.value)} placeholder="例: 週報 9:30〜10:30、血圧測定、事務、清掃" className={`${input} w-full`} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {/* 7. 特記事項 */}
      <section className="rounded-lg border bg-white p-4">
        <h2 className="mb-2 font-bold">7. 特記事項</h2>
        <textarea
          value={d.memo}
          onChange={(e) => update((p) => ({ ...p, memo: e.target.value }))}
          rows={3}
          className={`${input} w-full`}
          placeholder="連絡事項など（印刷時に特記事項欄へ載ります）"
        />
      </section>

      {/* 8. 日報転記 */}
      <section className="no-print rounded-lg border bg-white p-4">
        <h2 className="mb-2 font-bold">
          8. 売上日報への転記 <span className="text-sm font-normal text-slate-500">日報はスプレッドシートが正です。数字をコピーして該当日の行に貼り付けてください。</span>
        </h2>
        <div className="overflow-x-auto">
          <table className="border text-sm">
            <thead>
              <tr>
                {["午前", "午後", "合計", "休 午前", "休 午後", "休 合計", "申請", "事対", "支援", "介護", "自費"].map((h) => (
                  <th key={h} className={th}>
                    {h}
                  </th>
                ))}
                <th className="border-0 px-2"></th>
                {ABSENCE_REASONS.map((h) => (
                  <th key={h} className={th}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                {[report.am, report.pm, report.total, report.absAm, report.absPm, report.absTotal, report.groups.申請, report.groups.事対, report.groups.支援, report.groups.介護, report.groups.自費].map(
                  (n, i) => (
                    <td key={i} className={`${td} text-center`}>
                      {n}
                    </td>
                  ),
                )}
                <td className="border-0" />
                {ABSENCE_REASONS.map((r) => (
                  <td key={r} className={`${td} text-center`}>
                    {report.reasons[r]}
                  </td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
        <div className="mt-2 flex flex-wrap gap-2">
          <button onClick={() => copy(reportRowTsv(report), "利用人数〜介護度（C〜M列）")} className={btnSecondary}>
            📋 利用人数〜介護度をコピー（C〜M列）
          </button>
          <button onClick={() => copy(reasonsTsv(report), "お休み理由")} className={btnSecondary}>
            📋 お休み理由をコピー
          </button>
        </div>
        <p className="mt-1 text-xs text-slate-500">合計の列に計算式が入っている場合は、上書きしないよう貼り付け範囲に注意してください。</p>
      </section>
    </div>
  );
}
