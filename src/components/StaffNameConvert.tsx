"use client";

import { useMemo, useState, useTransition } from "react";
import { convertStaffNames } from "@/lib/data";
import { displayNames, splitFullName } from "@/lib/staff-name";
import type { Staff } from "@/lib/types";
import { btnPrimary, btnSecondary, input, td, th } from "./ui";

type Row = { id: number; name: string; status: string; family: string; given: string; guessed: boolean };

/**
 * 今のスタッフ名を「苗字だけ（同じ苗字なら名前の頭文字）」の表示にそろえる。
 * 今の名前を空白で苗字・名前に分けて下書きし、確かめてから保存する。
 */
export default function StaffNameConvert({ staff, onDone }: { staff: Staff[]; onDone?: () => void }) {
  const todo = staff.filter((s) => !s.family_name);
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<Row[]>([]);
  const [msg, setMsg] = useState("");
  const [pending, start] = useTransition();

  const preview = useMemo(() => {
    const byId = new Map(rows.map((r) => [r.id, r]));
    return displayNames(
      staff.map((s) => {
        const r = byId.get(s.id);
        return r ? { ...s, family_name: r.family, given_name: r.given } : s;
      }),
    );
  }, [rows, staff]);

  if (todo.length === 0 && !open) return msg ? <p className="text-sm text-emerald-700">{msg}</p> : null;

  const begin = () => {
    setRows(
      todo.map((s) => {
        const p = splitFullName(s.name);
        // 空白が無い 4 文字以上の名前は、苗字と名前がつながっている可能性が高いので確認してもらう
        return { id: s.id, name: s.name, status: s.status, family: p.family, given: p.given, guessed: !p.ok && [...p.family].length >= 4 };
      }),
    );
    setMsg("");
    setOpen(true);
  };
  const update = (id: number, k: "family" | "given", v: string) => setRows((rs) => rs.map((r) => (r.id === id ? { ...r, [k]: v, guessed: false } : r)));
  const unsure = rows.filter((r) => r.guessed).length;

  return (
    <div className="space-y-3 rounded border border-amber-300 bg-amber-50 p-3 text-sm">
      <div className="flex flex-wrap items-center gap-3">
        <span>
          名前の表示を「<b>苗字だけ</b>（同じ苗字の人がいるときは名前の頭文字を付ける）」にそろえます。まだの人: <b>{todo.length}名</b>
        </span>
        {!open && (
          <button className={btnPrimary} onClick={begin}>
            ✏️ 名前の表示をそろえる
          </button>
        )}
      </div>
      {open && (
        <>
          <p className="text-slate-700">
            今の名前を空白のところで「苗字」「名前」に分けました。分け方がちがう人は直してください（空白が無い名前は苗字の欄に入れています。苗字だけで登録している人はそのままで大丈夫です）。「新しい表示」を確かめてから保存してください。
          </p>
          {unsure > 0 && <p className="font-semibold text-amber-800">⚠ 空白が無く、苗字と名前がつながっているかもしれない人が {unsure}名 います（黄色の行）。苗字と名前に分けて入れてください。</p>}
          <div className="overflow-x-auto">
            <table className="border bg-white">
              <thead>
                <tr>
                  <th className={th}>今の名前</th>
                  <th className={th}>苗字</th>
                  <th className={th}>名前</th>
                  <th className={th}>新しい表示</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className={r.guessed ? "bg-amber-100" : r.status === "退職" ? "text-slate-400" : ""}>
                    <td className={td}>
                      {r.name}
                      {r.status !== "在籍" && <span className="ml-1 text-xs">（{r.status}）</span>}
                    </td>
                    <td className={td}>
                      <input value={r.family} onChange={(e) => update(r.id, "family", e.target.value)} className={`${input} w-28`} />
                    </td>
                    <td className={td}>
                      <input value={r.given} onChange={(e) => update(r.id, "given", e.target.value)} className={`${input} w-28`} />
                    </td>
                    <td className={`${td} font-semibold`}>{preview.get(r.id)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              className={btnPrimary}
              disabled={pending || rows.some((r) => !r.family.trim())}
              onClick={() =>
                start(async () => {
                  try {
                    const n = await convertStaffNames(rows.map((r) => ({ id: r.id, family: r.family, given: r.given })));
                    setMsg(`名前の表示をそろえました（${n}名）。`);
                    setOpen(false);
                    onDone?.();
                  } catch (e) {
                    setMsg(`保存できませんでした: ${(e as Error).message}`);
                  }
                })
              }
            >
              この内容でそろえる
            </button>
            <button className={btnSecondary} disabled={pending} onClick={() => setOpen(false)}>
              やめる
            </button>
            {msg && <span>{msg}</span>}
          </div>
        </>
      )}
    </div>
  );
}
