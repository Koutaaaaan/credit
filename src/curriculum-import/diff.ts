// Lists what changed between two sets of curricula (one per department), in
// words a reviewer can check against the handbook: courses added or removed,
// credits / 必修区分 / 区分 changed, rules added, removed or changed.
import type { Curriculum } from "../domain/schema";
import { nameKey } from "./build";

const KIND: Record<string, string> = {
  required: "必修",
  selective: "選択必修",
  elective: "選択",
  excluded: "算入対象外",
};

function courses(c: Curriculum) {
  const placement = new Map(c.placements.map((p) => [p.courseId, p]));
  return new Map(
    c.courses.map((x) => {
      const p = placement.get(x.id)!;
      return [nameKey(x.name), { name: x.name, ...p }];
    }),
  );
}

const describe = (e: Curriculum["rules"][number]["expression"]) =>
  e.type === "credits"
    ? `${e.minimum}単位（${[
        e.selector.sections?.join("+") ?? "全区分",
        e.selector.kinds?.map((k) => KIND[k]).join("・"),
        e.selector.areas?.join("+"),
      ]
        .filter(Boolean)
        .join("、")}）`
    : e.type === "allCourses"
      ? `${e.courseIds.length}科目すべて`
      : JSON.stringify(e);

// Which column of the 進級・卒業条件表 a rule belongs to.
const of = (r: Curriculum["rules"][number]) =>
  r.assessment === "thesis-entry"
    ? "卒論着手の"
    : r.assessment === "progression"
      ? "進級の"
      : "卒業の";

export function diffYears(
  before: Record<string, Curriculum>,
  after: Record<string, Curriculum>,
) {
  const lines: string[] = [];
  for (const dept of new Set([...Object.keys(before), ...Object.keys(after)])) {
    const a = before[dept];
    const b = after[dept];
    const label = (b ?? a).label.replace(/^.*・/, "");
    if (!a) {
      lines.push(`${label}: 学科が増えました`);
      continue;
    }
    if (!b) {
      lines.push(`${label}: 学科がなくなりました`);
      continue;
    }
    const ca = courses(a);
    const cb = courses(b);
    for (const [k, x] of cb)
      if (!ca.has(k))
        lines.push(
          `${label}: 科目が増えた「${x.name}」${x.credits}単位・${KIND[x.kind]}・${x.section}`,
        );
    for (const [k, x] of ca)
      if (!cb.has(k))
        lines.push(
          `${label}: 科目がなくなった「${x.name}」${x.credits}単位・${KIND[x.kind]}・${x.section}`,
        );
    for (const [k, y] of cb) {
      const x = ca.get(k);
      if (!x) continue;
      const changes = [
        x.credits !== y.credits && `単位 ${x.credits}→${y.credits}`,
        x.kind !== y.kind && `${KIND[x.kind]}→${KIND[y.kind]}`,
        x.section !== y.section && `区分 ${x.section}→${y.section}`,
        (x.area ?? "") !== (y.area ?? "") &&
          `分野 ${x.area ?? "なし"}→${y.area ?? "なし"}`,
      ].filter(Boolean);
      if (changes.length)
        lines.push(`${label}: 「${y.name}」${changes.join("、")}`);
    }
    // Rules are compared by their id without the curriculum prefix.
    const rules = (c: Curriculum) =>
      new Map(c.rules.map((r) => [r.id.slice(c.id.length + 1), r]));
    const ra = rules(a);
    const rb = rules(b);
    for (const [k, r] of rb)
      if (!ra.has(k))
        lines.push(
          `${label}: ${of(r)}条件が増えた「${r.label}」${describe(r.expression)}`,
        );
    for (const [k, r] of ra)
      if (!rb.has(k))
        lines.push(`${label}: ${of(r)}条件がなくなった「${r.label}」`);
    for (const [k, r] of rb) {
      const old = ra.get(k);
      if (!old) continue;
      // An allCourses list follows the course list; its changes are listed above.
      const same =
        r.expression.type === "allCourses" &&
        old.expression.type === "allCourses"
          ? r.expression.courseIds.length === old.expression.courseIds.length
          : JSON.stringify(r.expression) === JSON.stringify(old.expression);
      if (!same)
        lines.push(
          `${label}: ${of(r)}条件「${r.label}」${describe(old.expression)} → ${describe(r.expression)}`,
        );
      else if (r.label !== old.label)
        lines.push(
          `${label}: ${of(r)}条件の名前「${old.label}」→「${r.label}」`,
        );
    }
    const excluded = (c: Curriculum) =>
      new Set(c.excludedExternal.map((e) => `${e.name}（${e.department}）`));
    const ea = excluded(a);
    const eb = excluded(b);
    for (const e of eb)
      if (!ea.has(e))
        lines.push(`${label}: 学部枠に入れない類似科目が増えた ${e}`);
    for (const e of ea)
      if (!eb.has(e))
        lines.push(`${label}: 学部枠に入れない類似科目が減った ${e}`);
  }
  return lines;
}
