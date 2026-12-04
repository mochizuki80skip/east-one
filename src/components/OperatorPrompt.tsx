"use client";

import { useEffect, useRef, useState } from "react";
import { api } from "@/lib/api";
import { answerOperator, getOperator, normalizeCode, OPERATOR_MINUTES, setOperator } from "@/lib/operator";
import { btnPrimary, btnSecondary, input } from "./ui";

/**
 * 担当者の読み取り画面。保存・書き出しのときに担当者が決まっていなければ出る。
 * バーコードリーダーはキーボードと同じように番号を打って Enter を押すので、そのまま確認まで進む。
 */
export default function OperatorPrompt() {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onAsk = (e: Event) => {
      setReason((e as CustomEvent<string>).detail || "");
      setCode("");
      setError("");
      setOpen(true);
    };
    window.addEventListener("eo-operator-ask", onAsk);
    return () => window.removeEventListener("eo-operator-ask", onAsk);
  }, []);
  useEffect(() => {
    if (open) setTimeout(() => ref.current?.focus(), 0);
  }, [open]);

  if (!open) return null;
  const close = (ok: boolean) => {
    setOpen(false);
    if (!ok) answerOperator(null);
  };
  const submit = async () => {
    const c = normalizeCode(code);
    if (!c) return;
    setBusy(true);
    setError("");
    try {
      const staff = await api.operator(c);
      setOperator({ code: c, id: staff.id, name: staff.name });
      answerOperator(getOperator());
      close(true);
    } catch (e) {
      setError((e as Error).message);
      setCode("");
      ref.current?.focus();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true" aria-label="担当者の確認">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        className="w-full max-w-md space-y-3 rounded-xl bg-white p-5 shadow-xl"
      >
        <h2 className="text-lg font-bold text-brand-900">🪪 担当者の確認</h2>
        <p className="text-sm text-slate-700">
          <b>担当者カードのバーコードを読み取る</b>か、<b>担当者番号</b>を入力してください。誰が操作したかを記録します。
        </p>
        {reason && reason !== "担当者の確認が必要です。" && <p className="text-sm text-amber-800">{reason}</p>}
        <input
          ref={ref}
          type="password"
          inputMode="numeric"
          autoComplete="off"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          placeholder="担当者番号"
          className={`${input} w-full text-center text-2xl tracking-[0.5em]`}
          aria-label="担当者番号"
        />
        {error && <p className="text-sm text-red-700">{error}</p>}
        <div className="flex gap-2">
          <button disabled={busy || !normalizeCode(code)} className={`${btnPrimary} flex-1 justify-center`}>
            {busy ? "確認中…" : "確認"}
          </button>
          <button type="button" onClick={() => close(false)} className={btnSecondary}>
            やめる
          </button>
        </div>
        <p className="text-xs text-slate-500">確認した担当者は、最後の操作から {OPERATOR_MINUTES} 分間続きます。交代するときは画面上の「交代」を押してください。</p>
      </form>
    </div>
  );
}
