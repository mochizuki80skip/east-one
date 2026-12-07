"use client";

import { useState, useTransition } from "react";
import { api } from "@/lib/api";
import { ROLE_LABELS, useAccount, type Account, type AccountRole } from "@/lib/account";
import { listStores } from "@/lib/data";
import { clearOperator } from "@/lib/operator";
import type { Store } from "@/lib/types";
import { Card, PageTitle, btnDanger, btnPrimary, btnSecondary, input, label, td, th } from "@/components/ui";
import { Loading } from "@/components/Loading";
import { useLoad } from "@/components/useLoad";

type Draft = {
  id: number | null;
  login_id: string;
  name: string;
  role: AccountRole;
  store_ids: number[];
  active: boolean;
  single_user: boolean;
  password: string;
};
const emptyDraft = (): Draft => ({ id: null, login_id: "", name: "", role: "store", store_ids: [], active: true, single_user: false, password: "" });

/** 覚えやすさより安全さ優先の、英字と数字のパスワード（紛らわしい文字は使わない） */
function makePassword(): string {
  const letters = "abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ";
  const digits = "23456789";
  const all = letters + digits;
  const pick = (set: string) => set[crypto.getRandomValues(new Uint32Array(1))[0] % set.length];
  const chars = [pick(letters), pick(digits), ...Array.from({ length: 10 }, () => pick(all))];
  return chars.sort(() => (crypto.getRandomValues(new Uint8Array(1))[0] % 2 ? 1 : -1)).join("");
}

export default function AccountsView() {
  const me = useAccount();
  if (!me) return <Loading />;
  return (
    <div className="space-y-6">
      <PageTitle sub="ログインのアカウントです。本部は全店舗、管轄は受け持ちの店舗、店舗はその店舗だけを見られます。誰が操作したかは、これまでどおり「担当者」で記録します。">
        アカウント
      </PageTitle>
      <MyAccount me={me} />
      {me.role === "hq" && <AccountAdmin me={me} />}
    </div>
  );
}

function MyAccount({ me }: { me: Account }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
  const [pending, start] = useTransition();
  const { data: stores } = useLoad(() => listStores(), []);
  const storeNames = (ids: number[]) => ids.map((id) => stores?.find((s) => s.id === id)?.name ?? `店舗${id}`).join("・");
  return (
    <Card title="ログイン中のアカウント">
      <div className="space-y-3 text-sm">
        <div className="flex flex-wrap gap-x-6 gap-y-1">
          <span>
            名前: <b>{me.name}</b>
          </span>
          <span>
            種別: <b>{me.role_label}</b>
          </span>
          {me.login_id && (
            <span>
              ログイン ID: <b>{me.login_id}</b>
            </span>
          )}
          {me.role !== "hq" && (
            <span>
              見られる店舗: <b>{storeNames(me.store_ids)}</b>
            </span>
          )}
        </div>
        {me.master ? (
          <p className="rounded bg-amber-50 px-3 py-2 text-amber-900">
            いまは設定ファイル（config.php）のパスワードで、本部（初期設定）としてログインしています。下の「アカウントの管理」で、まず<b>本部のアカウント</b>を作ってください。作ると、設定ファイルのパスワードではログインできなくなり（緊急用の設定を除く）、作った本部のアカウントで入り直します。
          </p>
        ) : (
          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (next !== again) return setMsg({ text: "新しいパスワードが 2 回で違います。", bad: true });
              start(async () => {
                try {
                  await api.accountPassword(current, next);
                  setCurrent("");
                  setNext("");
                  setAgain("");
                  setMsg({ text: "パスワードを変えました。ほかの端末でこのアカウントにログインしている場合は、ログアウトされます。" });
                } catch (err) {
                  setMsg({ text: (err as Error).message, bad: true });
                }
              });
            }}
          >
            <div>
              <label className={label}>今のパスワード</label>
              <input aria-label="今のパスワード" type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} className={input} />
            </div>
            <div>
              <label className={label}>新しいパスワード（10 文字以上・英字と数字）</label>
              <input aria-label="新しいパスワード" type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} className={input} />
            </div>
            <div>
              <label className={label}>新しいパスワード（もう一度）</label>
              <input aria-label="新しいパスワード（もう一度）" type="password" autoComplete="new-password" value={again} onChange={(e) => setAgain(e.target.value)} className={input} />
            </div>
            <button className={btnPrimary} disabled={pending || !current || !next}>
              パスワードを変える
            </button>
          </form>
        )}
        {msg && <p className={msg.bad ? "text-red-700" : "text-emerald-700"}>{msg.text}</p>}
      </div>
    </Card>
  );
}

function AccountAdmin({ me }: { me: Account }) {
  const { data, error, reload } = useLoad(async () => {
    const [list, stores] = await Promise.all([api.accounts(), listStores()]);
    return { ...list, stores };
  }, []);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [shownPassword, setShownPassword] = useState<{ login_id: string; password: string } | null>(null);
  const [msg, setMsg] = useState<{ text: string; bad?: boolean } | null>(null);
  const [pending, start] = useTransition();
  if (!data) return <Loading error={error} />;
  const { accounts, stores } = data;
  const storeName = (id: number) => stores.find((s) => s.id === id)?.name ?? `店舗${id}`;
  const hasHq = accounts.some((a) => a.role === "hq" && a.active);

  const save = (d: Draft) =>
    start(async () => {
      try {
        const r = await api.accountSave({ ...d, password: d.password || undefined });
        if (d.password) setShownPassword({ login_id: d.login_id, password: d.password });
        setDraft(null);
        setMsg({ text: `「${d.name}」を保存しました。` });
        if (r.relogin) {
          alert(`本部のアカウント「${d.login_id}」を作りました。\nこれからは設定ファイルのパスワードではログインできません。\n作ったログイン ID とパスワードで、ログインし直してください。`);
          clearOperator();
          await api.logout("本部のアカウントを作成").catch(() => {});
          window.dispatchEvent(new CustomEvent("eo-auth-required", { detail: "作った本部のアカウントでログインしてください。" }));
          return;
        }
        reload();
      } catch (e) {
        setMsg({ text: (e as Error).message, bad: true });
      }
    });

  return (
    <Card title="アカウントの管理（本部だけ）">
      <div className="space-y-3 text-sm">
        {!hasHq && (
          <p className="rounded bg-amber-50 px-3 py-2 text-amber-900">
            本部のアカウントがまだありません。はじめに種別「本部」のアカウントを作ってください。
          </p>
        )}
        <div className="overflow-x-auto">
          <table className="w-full border bg-white">
            <thead>
              <tr>
                <th className={th}>名前</th>
                <th className={th}>ログイン ID</th>
                <th className={th}>種別</th>
                <th className={th}>見られる店舗</th>
                <th className={th}>状態</th>
                <th className={th}>最後のログイン</th>
                <th className={th}></th>
              </tr>
            </thead>
            <tbody>
              {accounts.map((a) => (
                <tr key={a.id} className={a.active ? "" : "text-slate-400"}>
                  <td className={`${td} font-medium`}>
                    {a.name}
                    {a.id === me.id && <span className="ml-1 text-xs text-slate-500">（自分）</span>}
                  </td>
                  <td className={`${td} font-mono`}>{a.login_id}</td>
                  <td className={td}>{a.role_label}</td>
                  <td className={`${td} text-xs`}>{a.role === "hq" ? "全店舗" : a.store_ids.map(storeName).join("・")}</td>
                  <td className={td}>
                    {a.active ? "使用中" : "停止中"}
                    {a.single_user && <div className="text-[10px] text-slate-500">1人用（担当者の選択なし）</div>}
                  </td>
                  <td className={`${td} text-xs`}>{a.last_login ? a.last_login.slice(0, 16) : "—"}</td>
                  <td className={td}>
                    <button
                      className={`${btnSecondary} text-xs`}
                      onClick={() => {
                        setDraft({ id: a.id, login_id: a.login_id, name: a.name, role: a.role, store_ids: a.store_ids, active: a.active, single_user: !!a.single_user, password: "" });
                        setMsg(null);
                      }}
                    >
                      編集
                    </button>
                  </td>
                </tr>
              ))}
              {accounts.length === 0 && (
                <tr>
                  <td className={td} colSpan={7}>
                    アカウントはまだありません。
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
        {!draft && (
          <button
            className={btnPrimary}
            onClick={() => {
              setDraft({ ...emptyDraft(), role: hasHq ? "store" : "hq", single_user: !hasHq, password: makePassword() });
              setMsg(null);
              setShownPassword(null);
            }}
          >
            ＋ アカウントを追加
          </button>
        )}
        {draft && (
          <AccountForm
            draft={draft}
            stores={stores}
            isSelf={draft.id != null && draft.id === me.id}
            pending={pending}
            onChange={setDraft}
            onSave={() => save(draft)}
            onCancel={() => setDraft(null)}
            onDelete={
              draft.id != null && draft.id !== me.id
                ? () => {
                    if (!confirm(`アカウント「${draft.name}」を削除します。よろしいですか？（一時的に使えなくするだけなら「使用中」のチェックを外してください）`)) return;
                    start(async () => {
                      try {
                        await api.accountDelete(draft.id!);
                        setDraft(null);
                        setMsg({ text: "削除しました。" });
                        reload();
                      } catch (e) {
                        setMsg({ text: (e as Error).message, bad: true });
                      }
                    });
                  }
                : undefined
            }
          />
        )}
        {shownPassword && (
          <div className="rounded border border-emerald-300 bg-emerald-50 px-3 py-2">
            ログイン ID <b className="font-mono">{shownPassword.login_id}</b> のパスワード: <b className="font-mono text-base">{shownPassword.password}</b>
            <div className="text-xs text-slate-600">この画面を閉じると二度と表示されません。使う人に伝えてください（あとで本人が「パスワードを変える」で変更できます）。</div>
          </div>
        )}
        {msg && <p className={msg.bad ? "text-red-700" : "text-emerald-700"}>{msg.text}</p>}
        {data.master_allowed && hasHq && (
          <p className="text-xs text-amber-700">設定ファイルの「master_login」が有効なため、設定ファイルのパスワードでも本部としてログインできます（緊急用。ふだんは外してください）。</p>
        )}
      </div>
    </Card>
  );
}

function AccountForm(props: {
  draft: Draft;
  stores: Store[];
  isSelf: boolean;
  pending: boolean;
  onChange: (d: Draft) => void;
  onSave: () => void;
  onCancel: () => void;
  onDelete?: () => void;
}) {
  const { draft: d, stores, isSelf, pending, onChange } = props;
  const set = (patch: Partial<Draft>) => onChange({ ...d, ...patch });
  return (
    <form
      className="grid gap-3 rounded border border-brand-200 bg-brand-50/40 p-3 md:grid-cols-2"
      onSubmit={(e) => {
        e.preventDefault();
        props.onSave();
      }}
    >
      <div className="md:col-span-2 font-semibold">{d.id == null ? "アカウントを追加" : `「${d.name}」を編集`}</div>
      <div>
        <label className={label}>種別</label>
        <div className="flex gap-4">
          {(Object.keys(ROLE_LABELS) as AccountRole[]).map((r) => (
            <label key={r} className="inline-flex items-center gap-1">
              <input type="radio" name="role" checked={d.role === r} disabled={isSelf} onChange={() => set({ role: r, store_ids: r === "store" ? d.store_ids.slice(0, 1) : d.store_ids, ...(d.id == null ? { single_user: r !== "store" } : {}) })} />
              {ROLE_LABELS[r]}
            </label>
          ))}
        </div>
        <p className="mt-1 text-xs text-slate-500">本部: 全店舗・アカウントの管理 ／ 管轄: 受け持ちの店舗（複数） ／ 店舗: その店舗だけ</p>
      </div>
      <div>
        <label className={label}>名前（例: 三島店、本部、東部管轄）</label>
        <input aria-label="アカウントの名前" value={d.name} onChange={(e) => set({ name: e.target.value })} className={`${input} w-full`} required />
      </div>
      <div>
        <label className={label}>ログイン ID（半角英数字。例: mishima）</label>
        <input aria-label="ログイン ID" value={d.login_id} onChange={(e) => set({ login_id: e.target.value })} autoCapitalize="none" spellCheck={false} className={`${input} w-full font-mono`} required />
      </div>
      <div>
        <label className={label}>{d.id == null ? "パスワード（10 文字以上・英字と数字）" : "パスワードを変える（変えないときは空のまま）"}</label>
        <div className="flex gap-2">
          <input aria-label="パスワード（アカウント）" value={d.password} onChange={(e) => set({ password: e.target.value })} autoComplete="new-password" className={`${input} flex-1 font-mono`} />
          <button type="button" className={`${btnSecondary} text-xs`} onClick={() => set({ password: makePassword() })}>
            自動で作る
          </button>
        </div>
      </div>
      {d.role !== "hq" && (
        <div className="md:col-span-2">
          <label className={label}>{d.role === "store" ? "店舗（1 つ）" : "受け持ちの店舗（複数選べます）"}</label>
          <div className="flex flex-wrap gap-3">
            {stores.map((s) => (
              <label key={s.id} className="inline-flex items-center gap-1">
                <input
                  type={d.role === "store" ? "radio" : "checkbox"}
                  name="store_ids"
                  checked={d.store_ids.includes(s.id)}
                  onChange={(e) =>
                    set({
                      store_ids: d.role === "store" ? [s.id] : e.target.checked ? [...d.store_ids, s.id] : d.store_ids.filter((x) => x !== s.id),
                    })
                  }
                />
                {s.name}
              </label>
            ))}
          </div>
        </div>
      )}
      <label className="inline-flex items-center gap-2">
        <input type="checkbox" checked={d.active} disabled={isSelf} onChange={(e) => set({ active: e.target.checked })} /> 使用中（外すとログインできなくなります）
      </label>
      <label className="inline-flex items-start gap-2">
        <input type="checkbox" className="mt-1" checked={d.single_user} onChange={(e) => set({ single_user: e.target.checked })} />
        <span>
          1 人で使う（担当者の選択を省き、アカウントの名前を担当者として記録します）
          <span className="block text-xs text-slate-500">本部・管轄など 1 人で使うときにチェックします。名前は「本部 山田」のように人の名前を入れておくと、履歴で分かりやすくなります。</span>
        </span>
      </label>
      <div className="flex flex-wrap items-center gap-2 md:col-span-2">
        <button className={btnPrimary} disabled={pending}>
          保存
        </button>
        <button type="button" className={btnSecondary} onClick={props.onCancel}>
          やめる
        </button>
        {props.onDelete && (
          <button type="button" className={`${btnDanger} ml-auto`} onClick={props.onDelete} disabled={pending}>
            削除
          </button>
        )}
      </div>
    </form>
  );
}
