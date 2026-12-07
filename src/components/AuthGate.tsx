"use client";

import Image from "next/image";
import { useEffect, useState, type ReactNode } from "react";
import { api, type ServerCheck } from "@/lib/api";
import { setAccount } from "@/lib/account";
import { clearOperator } from "@/lib/operator";
import { btnPrimary, input } from "./ui";

/** ログインしていなければログイン画面を出す */
export default function AuthGate({ children }: { children: ReactNode }) {
  const [state, setState] = useState<"checking" | "in" | "out">("checking");
  const [error, setError] = useState("");
  const [loginId, setLoginId] = useState(() => {
    try {
      return window.localStorage.getItem("eo-login-id") ?? "";
    } catch {
      return "";
    }
  });
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [check, setCheck] = useState<ServerCheck | string | null>(null);

  useEffect(() => {
    api
      .me()
      .then((r) => {
        setAccount(r.account ?? null);
        setState("in");
      })
      .catch((e) => {
        setState("out");
        if (e.status !== 401) setError(e.message);
      });
    const onAuth = (e: Event) => {
      setState("out");
      setAccount(null);
      // 自動ログアウトなど、理由があれば表示する
      const msg = (e as CustomEvent<string>).detail;
      if (typeof msg === "string" && msg && msg !== "ログインが必要です。") setError(msg);
    };
    window.addEventListener("eo-auth-required", onAuth);
    return () => window.removeEventListener("eo-auth-required", onAuth);
  }, []);

  useEffect(() => {
    if (state === "in") window.dispatchEvent(new Event("eo-signed-in"));
  }, [state]);

  if (state === "checking") return <p className="py-10 text-center text-sm text-slate-500">確認中…</p>;
  if (state === "in") return <>{children}</>;
  return (
    <div className="mx-auto mt-10 max-w-sm overflow-hidden rounded-2xl border border-brand-200 bg-white shadow-sm">
      <div className="bg-brand-500">
        <Image src="/brand/logo.jpg" alt="機能訓練施設 East-one" width={360} height={360} className="mx-auto h-56 w-56" priority />
      </div>
      <div className="p-6">
        <h1 className="mb-4 text-center text-lg font-bold text-brand-800">業務サポート ログイン</h1>
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setError("");
            try {
              const r = await api.login(loginId.trim(), password);
              // 別のアカウントで入ったときは、前の担当者を引き継がない
              clearOperator();
              setAccount(r.account ?? null);
              try {
                window.localStorage.setItem("eo-login-id", loginId.trim());
              } catch {
                // 覚えられなくても使える
              }
              setPassword("");
              setState("in");
            } catch (err) {
              setError((err as Error).message);
            } finally {
              setBusy(false);
            }
          }}
          className="space-y-3"
        >
          <label className="block text-sm">
            ログイン ID
            <input
              value={loginId}
              onChange={(e) => setLoginId(e.target.value)}
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              autoFocus={!loginId}
              className={`${input} mt-1 w-full`}
            />
          </label>
          <label className="block text-sm">
            パスワード
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              autoComplete="current-password"
              autoFocus={!!loginId}
              className={`${input} mt-1 w-full`}
            />
          </label>
          <p className="text-xs text-slate-500">店舗・管轄・本部のアカウントの ID とパスワードを入れます。（アカウントを作る前の初期設定では、ID は空のまま設定ファイルのパスワードでログインします）</p>
          <button disabled={busy || !password} className={`${btnPrimary} w-full justify-center`}>
            ログイン
          </button>
          {error && <p className="break-all text-sm text-red-700">{error}</p>}
          <button
            type="button"
            onClick={async () => {
              setCheck("確認中…");
              try {
                setCheck(await api.check());
              } catch (e) {
                setCheck((e as Error).message);
              }
            }}
            className="w-full text-center text-xs text-brand-700 underline"
          >
            ログインできないときは、サーバーの状態を確認
          </button>
          {check && <ServerCheckView check={check} />}
        </form>
      </div>
    </div>
  );
}

function ServerCheckView({ check }: { check: ServerCheck | string }) {
  if (typeof check === "string") return <p className="break-all rounded bg-slate-50 p-2 text-xs text-red-700">{check}</p>;
  const rows: [string, boolean, string][] = [
    ["PHP のバージョン", check.php_ok, check.php_ok ? "使えます" : "古い版です（8.2 以上にしてください）"],
    ["api/config.php", check.config && !check.config_error, check.config_error ?? (check.config ? "あります" : "ありません（作成してください）")],
    ["ログインのパスワード", check.password_set, check.password_set ? "設定済み" : "config.php で設定してください"],
    [
      "パスワードの強さ",
      !!check.password_strong,
      check.password_strong ? "十分です" : "弱いです（12 文字以上で、英字・数字・記号を混ぜてください）",
    ],
    ["データの暗号化", check.encryption === "有効", check.encryption ?? "確認できません"],
    ["データベース", check.database === "接続できます", check.database],
    ["ログイン情報の保存", check.session, check.session ? "使えます" : "使えません（サーバーの設定を確認）"],
    ["AI 用ライブラリ（vendor）", check.ai_library, check.ai_library ? "あります" : "ありません（無くても動きます）"],
    ["AI のキー", check.ai_key, check.ai_key ? "設定済み" : "未設定（無くても動きます）"],
  ];
  return (
    <table className="w-full text-xs">
      <tbody>
        {rows.map(([label, ok, text]) => (
          <tr key={label} className="border-b last:border-0">
            <td className="py-1 pr-2 text-slate-600">{label}</td>
            <td className={`py-1 ${ok ? "text-emerald-700" : "text-red-700"}`}>
              {ok ? "✔" : "✖"} {text}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
