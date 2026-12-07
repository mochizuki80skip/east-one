/**
 * 整体の時間帯ごとのメモ（フリー・業務・備考）の計算（純粋関数）。
 */
import type { Session } from "./constants";
import type { DailySlotNote } from "./types";

export const emptySlotNote = (session: Session, slot_time: string): DailySlotNote => ({ session, slot_time, free: [], work: [], work_note: "", note: "" });

export const isEmptySlotNote = (n: DailySlotNote) => n.free.length === 0 && n.work.length === 0 && !n.work_note.trim() && !n.note.trim();

export function findSlotNote(list: DailySlotNote[] | undefined, session: Session, slot: string): DailySlotNote {
  return list?.find((n) => n.session === session && n.slot_time === slot) ?? emptySlotNote(session, slot);
}

/** メモを 1 件差し替えた一覧（空になったものは消す） */
export function putSlotNote(list: DailySlotNote[] | undefined, note: DailySlotNote): DailySlotNote[] {
  const rest = (list ?? []).filter((n) => !(n.session === note.session && n.slot_time === note.slot_time));
  return isEmptySlotNote(note) ? rest : [...rest, note];
}

/** 名前を押すごとに「なし → フリー → 業務 → なし」と切り替える */
export function cycleStaff(note: DailySlotNote, staffId: number): DailySlotNote {
  if (note.free.includes(staffId)) return { ...note, free: note.free.filter((x) => x !== staffId), work: [...note.work, staffId] };
  if (note.work.includes(staffId)) return { ...note, work: note.work.filter((x) => x !== staffId) };
  return { ...note, free: [...note.free, staffId] };
}

/**
 * 空いている人をフリーに入れる。
 * その時間帯に出勤していて、その時間の整体の担当でも業務でもない人をフリーにする（すでにある備考・業務はそのまま）。
 */
export function fillFree(opts: {
  list: DailySlotNote[] | undefined;
  session: Session;
  slots: string[];
  working: number[];
  /** slot_time → その時間の整体の担当 */
  busyAt: (slot: string) => number[];
}): DailySlotNote[] {
  let out = opts.list ?? [];
  for (const slot of opts.slots) {
    const cur = findSlotNote(out, opts.session, slot);
    const busy = new Set([...opts.busyAt(slot), ...cur.work]);
    out = putSlotNote(out, { ...cur, free: opts.working.filter((id) => !busy.has(id)) });
  }
  return out;
}

/**
 * 印刷の時間割の行の並び。時間枠ごとにまとめ、メモ欄はその時間枠の行をまとめて 1 つのマスにする。
 * 利用者がいない時間枠もメモがあれば 1 行とる。最後は空行で rows 行までうめる。
 */
export type TimetableRow<T> = { entry: T | null; slot: string; first: boolean; span: number; note: DailySlotNote | null };
export function timetableRows<T extends { slot_time: string }>(entries: T[], slots: string[], notes: DailySlotNote[], session: Session, rows: number): TimetableRow<T>[] {
  const order = [...slots, ...[...new Set(entries.map((e) => e.slot_time))].filter((s) => !slots.includes(s))];
  const out: TimetableRow<T>[] = [];
  for (const slot of order) {
    const list = entries.filter((e) => e.slot_time === slot);
    const n = notes.find((x) => x.session === session && x.slot_time === slot) ?? null;
    if (list.length === 0 && !n) continue;
    const span = Math.max(1, list.length);
    for (let i = 0; i < span; i++) out.push({ entry: list[i] ?? null, slot, first: i === 0, span, note: n });
  }
  while (out.length < rows) out.push({ entry: null, slot: "", first: true, span: 1, note: null });
  return out;
}
