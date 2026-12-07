/**
 * 画面・印刷での利用者名の表示（個人情報保護のため、名前の最後の 1 文字を ● にする）。
 * 例: 「朝日 花子」→「朝日 花●」。データそのものは変えない（表示だけ）。
 */
export function hideName(name: string | null | undefined): string {
  const s = (name ?? "").trimEnd();
  if (!s) return "";
  const chars = [...s];
  return chars.slice(0, -1).join("") + "●";
}
