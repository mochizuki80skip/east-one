"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { listStaff } from "@/lib/data";
import { answerOperator, getOperator, normalizeCode, OPERATOR_MINUTES, setOperator } from "@/lib/operator";
import type { Staff } from "@/lib/types";
import { btnPrimary, btnSecondary, input } from "./ui";

/**
 * 担当者の確認画面。保存・書き出しのときに担当者が決まっていなければ出る。
 *  - 自分の名前を押して選ぶ（ふだんはこちら）
 *  - 担当者番号を入力する（担当者カード・バーコードリーダーがある場合）
 */
export default function OperatorPrompt() {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [staff, setStaff] = useState<Staff[] | null>(null);
  const [onlyStore, setOnlyStore] = useState(0);
  const [search, setSearch] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onAsk = (e: Event) => {
      setReason((e as CustomEvent<string>).detail || "");
      setCode("");
      setSearch("");
      setError("");
      // 店舗の画面から開いたときは、その店舗のスタッフを先に出す
      const sid = Number(new URLSearchParams(window.location.search).get("store")) || 0;
      setOnlyStore(sid);
      setOpen(true);
      listStaff({ activeOnly: true })
        .then(setStaff)
        .catch((err: Error) => setError(err.message));
    };
    window.addEventListener("eo-operator-ask", onAsk);
    return () => window.removeEventListener("eo-operator-ask", onAsk);
  }, []);
  useEffect(() => {
    if (open) setTimeout(() => searchRef.current?.focus(), 0);
  }, [open]);

  if (!open) return null;
  const close = (ok: boolean) => {
    setOpen(false);
    if (!ok) answerOperator(null);
  };
  const choose = (s: Staff) => {
    setOperator({ code: `id:${s.id}`, id: s.id, name: s.name });
    answerOperator(getOperator());
    close(true);
  };
  const submitCode = async () => {
    const c = normalizeCode(code);
    if (!c) return;
    setBusy(true);
    setError("");
    try {
      const found = await api.operator(c);
      setOperator({ code: c, id: found.id, name: found.name });
      answerOperator(getOperator());
      close(true);
    } catch (e) {
      setError((e as Error).message);
      setCode("");
    } finally {
      setBusy(false);
    }
  };

  const q = search.replace(/[\s　]/g, "");
  const list = (staff ?? [])
    .filter((s) => !onlyStore || s.store_ids.split(",").includes(String(onlyStore)))
    .filter((s) => !q || s.name.replace(/[\s　]/g, "").includes(q) || (s.code ?? "") === q);

  return (
    <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-label="担当者の確認">
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col gap-3 rounded-xl bg-white p-5 shadow-xl">
        <div>
          <h2 className="text-lg font-bold text-brand-900">🪪 担当者の確認</h2>
          <p className="text-sm text-slate-700">
            <b>自分の名前を押してください。</b>誰が操作したかを記録します（ほかの人の名前は選ばないでください）。
          </p>
          {reason && reason !== "担当者の確認が必要です。" && <p className="text-sm text-amber-800">{reason}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <input
            ref={searchRef}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="名前で探す"
            className={`${input} w-40`}
            aria-label="名前で探す"
          />
          {onlyStore > 0 && (
            <button type="button" onClick={() => setOnlyStore(0)} className="text-xs text-brand-700 underline">
              ほかの店舗のスタッフも出す
            </button>
          )}
        </div>
        <div className="grid flex-1 grid-cols-2 gap-2 overflow-y-auto sm:grid-cols-3 md:grid-cols-4" data-operator-list>
          {staff === null && <p className="col-span-full text-sm text-slate-500">読み込み中…</p>}
          {list.map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => choose(s)}
              className="rounded-lg border border-brand-200 bg-brand-50/50 px-3 py-3 text-left hover:border-brand-500 hover:bg-brand-50"
            >
              <div className="font-bold">{s.name}</div>
              <div className="truncate text-[11px] text-slate-500">{s.role}</div>
            </button>
          ))}
          {staff !== null && list.length === 0 && <p className="col-span-full text-sm text-slate-500">見つかりません。</p>}
        </div>
        <details className="text-sm">
          <summary className="cursor-pointer text-slate-600">担当者番号で入力する（担当者カード・バーコードリーダーがある場合）</summary>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              submitCode();
            }}
            className="mt-2 flex gap-2"
          >
            <input
              type="password"
              inputMode="numeric"
              autoComplete="off"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="担当者番号"
              className={`${input} flex-1 text-center tracking-[0.4em]`}
              aria-label="担当者番号"
            />
            <button disabled={busy || !normalizeCode(code)} className={btnPrimary}>
              {busy ? "確認中…" : "確認"}
            </button>
          </form>
        </details>
        {error && <p className="text-sm text-red-700">{error}</p>}
        <div className="flex items-center justify-between gap-2">
          <p className="text-xs text-slate-500">選んだ担当者は、最後の操作から {OPERATOR_MINUTES} 分間続きます。交代するときは画面上の「交代」を押してください。</p>
          <button type="button" onClick={() => close(false)} className={btnSecondary}>
            やめる
          </button>
        </div>
      </div>
    </div>
  );
}
