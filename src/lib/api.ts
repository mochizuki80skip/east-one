/**
 * PHP API（Xサーバー上の /api/index.php）との通信。
 * データは「種別(c) + ID + JSON」の文書として保存される。
 */
import type { Account } from "./account";
import { askOperator, getOperator, touchOperator } from "./operator";

export const API_URL = process.env.NEXT_PUBLIC_API_URL || "/api/index.php";

/** 担当者番号を付けて送る操作（保存・書き出しの記録） */
const OPERATOR_ACTIONS = new Set(["batch", "audit", "clear_addresses", "account_save", "account_delete"]);

export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
    /** 409（別の端末で先に保存）のときの、いまの版 */
    public conflict?: { c: string; id: string; rev: number; updated_at: string | null },
  ) {
    super(message);
  }
}

export type Doc<T> = { id: string; data: T; updated_at: string };
/** rev を付けた保存は、サーバー上の版が rev と同じときだけ保存する（違えば 409） */
export type BatchOp = { op: "put"; c: string; id?: string | number | null; data: object; rev?: number | null } | { op: "delete"; c: string; id: string | number };

async function call<T>(action: string, opts: { query?: Record<string, string>; body?: unknown; system?: boolean } = {}, retried = false): Promise<T> {
  const q = new URLSearchParams({ action, ...(opts.query ?? {}) });
  if (OPERATOR_ACTIONS.has(action) && opts.body && typeof opts.body === "object") {
    // 画面が自動で行う処理は "system"、それ以外はいまの担当者の番号（いなければ空 → サーバーが読み取りを求める）
    opts = { ...opts, body: { ...(opts.body as object), operator: opts.system ? "system" : (getOperator()?.code ?? "") } };
  }
  let res: Response;
  try {
    res = await fetch(`${API_URL}?${q}`, {
      method: opts.body !== undefined ? "POST" : "GET",
      credentials: "same-origin",
      headers: opts.body !== undefined ? { "Content-Type": "application/json", "X-East-One": "1" } : { "X-East-One": "1" },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
  } catch {
    throw new ApiError("サーバーに接続できません。ネットワークを確認してください。", 0);
  }
  const text = await res.text();
  let json: { error?: string } & Record<string, unknown> = {};
  try {
    json = JSON.parse(text);
  } catch {
    // PHP ではなくエラー画面などが返ってきたとき。原因の手がかりとして中身の先頭を添える
    const snippet = text
      .replace(/<style[\s\S]*?<\/style>|<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 120);
    const why =
      res.status === 404
        ? "api フォルダか index.php が見つかりません"
        : res.status === 403
          ? "サーバーにアクセスを止められました（WAF やアクセス制限の可能性）"
          : res.status >= 500
            ? "サーバー内部のエラーです"
            : "PHP が動いていない可能性があります";
    throw new ApiError(`サーバーの応答が正しくありません（${res.status}：${why}）${snippet ? `　内容: ${snippet}` : ""}`, res.status);
  }
  if (res.status === 428 && OPERATOR_ACTIONS.has(action) && !retried) {
    // 担当者の確認が必要 → 担当者カードを読み取ってもらってから、もう一度送る
    const op = await askOperator(json.error);
    if (!op) throw new ApiError("担当者の確認ができなかったため、保存していません。", 428);
    return call<T>(action, opts, true);
  }
  if (res.ok && OPERATOR_ACTIONS.has(action)) touchOperator();
  if (!res.ok) {
    if (res.status === 401 && action !== "login" && typeof window !== "undefined")
      window.dispatchEvent(new CustomEvent("eo-auth-required", { detail: json.error ?? "" }));
    throw new ApiError(json.error ?? `エラー（${res.status}）`, res.status, (json as { conflict?: ApiError["conflict"] }).conflict);
  }
  return json as T;
}

export type ServerCheck = {
  /** PHP の版（ログイン前は返さない） */
  php?: string;
  php_ok: boolean;
  config: boolean;
  config_error?: string;
  password_set: boolean;
  /** パスワードが 12 文字以上で、数字だけ・英字だけではない */
  password_strong?: boolean;
  /** データの暗号化の状態 */
  encryption?: string;
  database: string;
  ai_library: boolean;
  ai_key: boolean;
  session: boolean;
};

export const api = {
  check: () => call<ServerCheck>("check"),
  me: () => call<{ user: string; ai: boolean; idle_minutes?: number; account?: Account }>("me"),
  login: (loginId: string, password: string) => call<{ ok: true; idle_minutes?: number; account?: Account }>("login", { body: { login_id: loginId, password } }),
  /** アカウント（本部だけ） */
  accounts: () => call<{ accounts: Account[]; master_allowed: boolean }>("accounts"),
  accountSave: (a: { id?: number | null; login_id: string; name: string; role: string; store_ids: number[]; active: boolean; password?: string }) =>
    call<{ id: number; relogin: boolean }>("account_save", { body: a }),
  accountDelete: (id: number) => call<{ ok: true }>("account_delete", { body: { id } }),
  /** 自分のアカウントのパスワードを変える */
  accountPassword: (current: string, next: string) => call<{ ok: true }>("account_password", { body: { current, next } }),
  logout: (reason = "") => call<{ ok: true }>("logout", { body: { reason } }),
  /** 担当者番号（担当者カードのバーコード）を確かめる */
  operator: (code: string) => call<{ id: number; name: string }>("operator", { body: { code } }),
  /** 担当者番号がまだ無いスタッフに番号を振る */
  ensureCodes: () => call<{ assigned: number }>("ensure_codes", { body: {} }),
  /** 書き出し・印刷などを操作履歴に残す（担当者の確認あり） */
  audit: (action: string, target: string) => call<{ ok: true }>("audit", { body: { action, target } }),
  auditList: (from: string, to: string) => call<{ entries: AuditEntry[] }>("audit_list", { query: { from, to } }),
  list: async <T>(c: string, f: { from?: string; to?: string; prefix?: string; suffix?: string } = {}) =>
    (await call<{ docs: Doc<T>[] }>("list", { query: { c, ...(f as Record<string, string>) } })).docs,
  get: async <T>(c: string, id: string | number) => (await call<{ doc: Doc<T> | null }>("get", { query: { c, id: String(id) } })).doc,
  /** 保存・削除をまとめて行う。system は画面が自動で行う処理（担当者の読み取りを出さない） */
  batch: async (ops: BatchOp[], opts: { system?: boolean } = {}) =>
    ops.length ? (await call<{ results: { c: string; id: string; rev?: number }[] }>("batch", { body: { ops }, system: opts.system })).results : [],
  /** 住所録を消す（全店舗の利用者の住所・位置と、位置を調べたときの控え） */
  clearAddresses: () => call<{ clients: number; cache: number }>("clear_addresses", { body: {} }),
  /** 住所 → 緯度・経度（見つからなければ null） */
  geocode: async (q: string) => (await call<{ result: { lat: number; lng: number; title: string } | null }>("geocode", { body: { q } })).result,
  generate: (prompt: string) => call<{ engine: "claude" | "none"; text?: string; warning?: string }>("generate", { body: { prompt } }),
};

/** 操作履歴の 1 件 */
export type AuditEntry = {
  id: string;
  at: string;
  staff_id: number | null;
  staff_name: string;
  /** 担当者の確かめ方（名前を選択・担当者番号） */
  staff_how?: string;
  /** どのアカウントでの操作か */
  account?: string;
  account_role?: string;
  action: string;
  items: { op: string; target: string; fields?: string[] }[];
  extra?: Record<string, unknown>;
  ip?: string;
};
