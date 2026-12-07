"use client";

import { useEffect, useState } from "react";
import { useAccount } from "@/lib/account";
import { askOperator, clearOperator, getOperator, onOperatorChange, type Operator } from "@/lib/operator";

/** ヘッダーの「担当: 〇〇さん」。交代・終了ができる */
export default function OperatorChip() {
  const account = useAccount();
  const [op, setOp] = useState<Operator | null>(null);
  /** 残りの分（30 秒ごとに数え直す） */
  const [left, setLeft] = useState(0);
  useEffect(() => {
    const update = () => {
      const cur = getOperator();
      setOp(cur);
      setLeft(cur ? Math.max(1, Math.ceil((cur.until - Date.now()) / 60_000)) : 0);
    };
    const off = onOperatorChange(update);
    // 残り時間の表示と、時間切れを反映する
    const t = window.setInterval(update, 30_000);
    const first = window.setTimeout(update, 0);
    return () => {
      off();
      window.clearInterval(t);
      window.clearTimeout(first);
    };
  }, []);
  if (account?.single_user) {
    return (
      <span className="rounded bg-white/15 px-2 py-0.5 text-xs" title="1 人で使うアカウントのため、担当者の選択は省いています">
        🪪 担当: <b>{account.name}</b>
      </span>
    );
  }
  return (
    <div className="flex items-center gap-1 text-xs">
      {op ? (
        <>
          <span className="rounded bg-white/15 px-2 py-0.5" title={`最後の操作から ${left} 分で担当者が外れます`}>
            🪪 担当: <b>{op.name}</b>さん（あと{left}分）
          </span>
          <button onClick={() => askOperator()} className="rounded border border-white/50 px-2 py-0.5 hover:bg-white/15">
            交代
          </button>
          <button onClick={clearOperator} className="rounded border border-white/50 px-2 py-0.5 hover:bg-white/15" title="担当者を外す（次の保存でまた読み取ります）">
            終了
          </button>
        </>
      ) : (
        <button onClick={() => askOperator()} className="rounded border border-white/50 px-2 py-0.5 hover:bg-white/15">
          🪪 担当者を選ぶ
        </button>
      )}
    </div>
  );
}
