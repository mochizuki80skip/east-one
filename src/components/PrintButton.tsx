"use client";

import { useState } from "react";
import { api } from "@/lib/api";

/**
 * 印刷・PDF 保存のボタン。個人情報が紙・ファイルとして外に出るので、
 * 押したときに担当者を確かめて操作履歴に残してから印刷画面を開く。
 */
export default function PrintButton({ label = "🖨 印刷 / PDFで保存", what }: { label?: string; what: string }) {
  const [msg, setMsg] = useState("");
  return (
    <span className="inline-flex items-center gap-2">
      <button
        onClick={async () => {
          setMsg("");
          try {
            await api.audit("印刷・PDF", what);
          } catch (e) {
            setMsg((e as Error).message);
            return;
          }
          window.print();
        }}
        className="rounded bg-brand-600 px-4 py-2 text-sm font-medium text-white hover:bg-brand-700"
      >
        {label}
      </button>
      {msg && <span className="text-xs text-red-700">{msg}</span>}
    </span>
  );
}
