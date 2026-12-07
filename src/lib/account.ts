/**
 * ログイン中のアカウント（本部・管轄・店舗）。サーバーの me・login の結果を覚えて、画面の出し分けに使う。
 * 見られる店舗の制限はサーバー側で行う（ここは表示の出し分けだけ）。
 */
import { useSyncExternalStore } from "react";

export type AccountRole = "hq" | "area" | "store";
export type Account = {
  id: number | null;
  login_id: string;
  name: string;
  role: AccountRole;
  role_label: string;
  store_ids: number[];
  active: boolean;
  last_login: string;
  /** config.php のパスワードでログインした（本部・初期設定） */
  master: boolean;
};

export const ROLE_LABELS: Record<AccountRole, string> = { hq: "本部", area: "管轄", store: "店舗" };

let current: Account | null = null;
const listeners = new Set<() => void>();

export function setAccount(a: Account | null) {
  current = a;
  listeners.forEach((fn) => fn());
}
export function getAccount(): Account | null {
  return current;
}
const subscribe = (fn: () => void) => {
  listeners.add(fn);
  return () => listeners.delete(fn);
};
/** ログイン中のアカウント（ログイン前は null） */
export function useAccount(): Account | null {
  return useSyncExternalStore(subscribe, getAccount, () => null);
}
export const isHq = (a: Account | null) => a?.role === "hq";
