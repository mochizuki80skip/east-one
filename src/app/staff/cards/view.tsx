"use client";

import Link from "next/link";
import { api } from "@/lib/api";
import { listStaff } from "@/lib/data";
import Barcode from "@/components/Barcode";
import PrintButton from "@/components/PrintButton";
import { Loading } from "@/components/Loading";
import { useLoad } from "@/components/useLoad";
import { useQuery } from "@/components/useQuery";

/** 1 ページの枚数（A4 横に名刺サイズ 3 × 3） */
const PER_PAGE = 9;

/**
 * 担当者カードの印刷。保存・書き出しのときに、このバーコードを読み取って担当者を確かめる。
 * カードは本人に渡し、なくしたら作り直す（番号を変える）こと。
 */
export default function StaffCardsView() {
  const { store: storeId, id: onlyId } = useQuery();
  const { data, error } = useLoad(async () => {
    await api.ensureCodes();
    return (await listStaff({ storeId: storeId || undefined, activeOnly: true })).filter((s) => !onlyId || s.id === onlyId);
  }, [storeId, onlyId]);
  if (!data) return <Loading error={error} />;
  const pages: (typeof data)[] = [];
  for (let i = 0; i < data.length; i += PER_PAGE) pages.push(data.slice(i, i + PER_PAGE));

  return (
    <div>
      <div className="no-print mb-3 flex flex-wrap items-center gap-3">
        <Link href="/staff/" className="text-sm text-brand-700 underline">
          ← スタッフ一覧に戻る
        </Link>
        <PrintButton label="🖨 担当者カードを印刷" what={`担当者カード（${data.length}名）`} />
        <span className="text-xs text-slate-500">
          名刺サイズ（91×55mm）で 1 枚に 9 人分です。切り取って本人に渡してください。カードは他の人に貸さない・なくしたら作り直す、を守ってください。
        </span>
      </div>
      {pages.map((list, pi) => (
        <div key={pi} className="sheet-landscape grid grid-cols-3 content-start gap-[4mm] text-black">
          {list.map((s) => (
            <div key={s.id} className="flex h-[55mm] w-[91mm] flex-col justify-between rounded-[2mm] border border-dashed border-slate-400 p-[4mm]">
              <div className="flex items-center gap-2">
                {/* eslint-disable-next-line @next/next/no-img-element -- 印刷用 */}
                <img src="/brand/mark.png" alt="" className="h-[8mm] w-[8mm] rounded" />
                <div className="leading-tight">
                  <div className="text-[8pt] text-slate-600">East-one 業務サポート</div>
                  <div className="text-[9pt] font-bold">担当者カード</div>
                </div>
              </div>
              <div>
                <div className="text-[14pt] font-bold">{s.name}</div>
                <div className="text-[8pt] text-slate-600">{s.role}</div>
              </div>
              <div>
                <Barcode value={s.code ?? ""} height={40} className="h-[13mm] w-full" />
                <div className="mt-[0.5mm] text-center font-mono text-[10pt] tracking-[0.4em]">{s.code}</div>
              </div>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
