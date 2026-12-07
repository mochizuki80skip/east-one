/**
 * スタッフの表示名のルール。
 *  - 基本は苗字だけ（例: 山田）
 *  - 在籍中（退職以外）に同じ苗字の人がいるときは、名前の頭文字を付ける（例: 山田太・山田花）
 *    頭文字も同じなら、見分けられるまで名前の文字を増やす
 *  - 苗字・名前が未登録の古いデータは、今の名前をそのまま使う
 */
export type NameParts = { id: number; name: string; family_name?: string; given_name?: string; status?: string };

const clean = (s: string | undefined) => (s ?? "").replace(/[\s　]+/g, "");

/** 「山田 太郎」「山田　太郎」を苗字と名前に分ける。空白が無いときは分けられない（ok=false） */
export function splitFullName(full: string): { family: string; given: string; ok: boolean } {
  const parts = full.trim().split(/[\s　]+/).filter(Boolean);
  if (parts.length >= 2) return { family: parts[0], given: parts.slice(1).join(""), ok: true };
  return { family: parts[0] ?? "", given: "", ok: false };
}

/** 苗字＋名前（登録が無ければ今の名前） */
export function fullNameOf(s: Pick<NameParts, "name" | "family_name" | "given_name">): string {
  const f = clean(s.family_name);
  return f ? `${f} ${clean(s.given_name)}`.trim() : s.name;
}

/** 全員の表示名を決める（id → 表示名） */
export function displayNames(list: NameParts[]): Map<number, string> {
  const out = new Map<number, string>();
  const groups = new Map<string, NameParts[]>();
  for (const s of list) {
    const f = clean(s.family_name);
    if (!f) {
      out.set(s.id, s.name);
      continue;
    }
    out.set(s.id, f);
    if (s.status === "退職") continue;
    groups.set(f, [...(groups.get(f) ?? []), s]);
  }
  for (const [family, members] of groups) {
    if (members.length < 2) continue;
    for (const s of members) {
      const given = [...clean(s.given_name)];
      const others = members.filter((o) => o !== s).map((o) => [...clean(o.given_name)].join(""));
      let k = 1;
      while (k < given.length && others.some((o) => o.startsWith(given.slice(0, k).join("")))) k++;
      out.set(s.id, family + given.slice(0, k).join(""));
    }
  }
  return out;
}
