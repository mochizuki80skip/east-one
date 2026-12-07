/**
 * いま操作している担当者（レジの「担当者のバーコードを読んでから打つ」と同じ考え方）。
 *  - 保存・書き出しのときにサーバーへ担当者番号を送り、誰の操作かを履歴に残す
 *  - 作業を始める前（担当者が決まっていない・外れたとき）に、画面で担当者を選んでもらう
 *  - 画面の操作（クリック・キー入力）が OPERATOR_MINUTES 分無いと、担当者は外れる
 * 担当者はタブごと（sessionStorage）に覚える。保存できない環境では、画面を開いている間だけ。
 */
import { getAccount } from "./account";

export type Operator = { code: string; id: number; name: string; until: number };

export const OPERATOR_MINUTES = 30;
const KEY = "eo-operator";

function load(): Operator | null {
  try {
    const raw = window.sessionStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Operator) : null;
  } catch {
    return null;
  }
}
function store(op: Operator | null) {
  try {
    if (op) window.sessionStorage.setItem(KEY, JSON.stringify(op));
    else window.sessionStorage.removeItem(KEY);
  } catch {
    // 保存できなくても、画面を開いている間は使える
  }
}

let current: Operator | null = typeof window === "undefined" ? null : load();
const listeners = new Set<(op: Operator | null) => void>();
const emit = () => listeners.forEach((fn) => fn(getOperator()));

/** いまの担当者（時間切れなら null） */
export function getOperator(): Operator | null {
  if (current && current.until <= Date.now()) {
    current = null;
    store(null);
  }
  return current;
}
export function setOperator(op: { code: string; id: number; name: string }) {
  current = { ...op, until: Date.now() + OPERATOR_MINUTES * 60_000 };
  store(current);
  emit();
}
/** 操作したので、担当者の時間を延ばす */
export function touchOperator() {
  if (!getOperator()) return;
  current = { ...current!, until: Date.now() + OPERATOR_MINUTES * 60_000 };
  store(current);
  emit();
}
export function clearOperator() {
  current = null;
  store(null);
  emit();
}
/** 記録に使う担当者の名前（1 人で使うアカウントは、アカウントの名前） */
export function operatorName(): string {
  const a = getAccount();
  if (a?.single_user) return a.name;
  return getOperator()?.name ?? "";
}
export function onOperatorChange(fn: (op: Operator | null) => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

// ---- 担当者の読み取り（画面の OperatorPrompt が受け持つ） ----
let waiting: ((op: Operator | null) => void)[] = [];
/** 担当者の読み取りを画面に出し、読み取れたら担当者を返す（やめたら null） */
export function askOperator(message?: string): Promise<Operator | null> {
  return new Promise((resolve) => {
    waiting.push(resolve);
    window.dispatchEvent(new CustomEvent("eo-operator-ask", { detail: message ?? "" }));
  });
}
/** 読み取りの結果を、待っている保存・書き出しへ返す */
export function answerOperator(op: Operator | null) {
  const list = waiting;
  waiting = [];
  list.forEach((fn) => fn(op));
}
/** バーコードリーダーや全角入力の数字を、半角の数字だけにそろえる */
export const normalizeCode = (s: string) => s.replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/\D/g, "");
