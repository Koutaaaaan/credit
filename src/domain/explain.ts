// The rules a curriculum judges with, in words a student can check against
// the handbook (結果画面「このサイトの判定のしかた」). Pure; no judging here.
import type { Curriculum, Expression, Selector } from "./schema";

export interface ExplainedRule {
  // The rule's id without the curriculum id and `entry-`: one row for the
  // graduation rule and the 卒論着手 rule of the same condition.
  key: string;
  label: string;
  graduation?: string;
  thesisEntry?: string;
  // 3年次科目履修条件.
  progression?: string;
  // Which courses count.
  counts: string;
}

const KIND: Record<string, string> = {
  required: "必修",
  selective: "選択必修",
  elective: "選択",
};

function minimum(e: Expression) {
  if (e.type === "credits") return `${Number(e.minimum)}単位以上`;
  if (e.type === "count") return `${e.minimum}科目以上`;
  if (e.type === "allCourses") return "すべて";
  return "（組み合わせの条件）";
}

function names(c: Curriculum, ids: string[]) {
  const byId = new Map(c.courses.map((x) => [x.id, x.name]));
  return [...new Set(ids.map((id) => byId.get(id) ?? id))];
}

function list(xs: string[], max = 8) {
  return xs.length > max
    ? `${xs.slice(0, max).join("、")} ほか${xs.length - max}科目`
    : xs.join("、");
}

function counts(
  c: Curriculum,
  e: Expression,
  sectionLabel: (section: string) => string,
) {
  if (e.type === "allCourses") {
    const n = names(c, e.courseIds);
    return n.length > 8
      ? `必修の${n.length}科目すべて（科目は下の「必修・選択必修の充足状況」）`
      : list(n);
  }
  if (e.type !== "credits" && e.type !== "count") return "";
  const s: Selector = e.selector;
  if (s.areas?.length) {
    const ids = c.placements
      .filter((p) => p.area && s.areas!.includes(p.area))
      .map((p) => p.courseId);
    return `次の科目から：${list(names(c, ids), 12)}`;
  }
  if (s.courseIds?.length) return list(names(c, s.courseIds));
  const where = s.sections?.length
    ? s.sections.map(sectionLabel).join("・")
    : "すべての区分（算入対象外の科目を除く）";
  const kinds = s.kinds?.length
    ? `のうち${s.kinds.map((k) => KIND[k] ?? k).join("・")}`
    : "";
  return `${where}${kinds}`;
}

// A section's name as this year's condition table writes it: the label of a
// rule that counts just that section (2026年度「言語コミュニケーション科目」 for
// what earlier years called 外国語科目), else the usual name.
function sectionNames(
  c: Curriculum,
  sectionLabel: (section: string) => string,
) {
  const own = new Map<string, string>();
  for (const r of c.rules) {
    const e = r.expression;
    if (e.type !== "credits") continue;
    const s = e.selector;
    const keys = Object.keys(s).filter(
      (k) => (s as Record<string, unknown>)[k] !== undefined,
    );
    if (
      keys.length === 1 &&
      s.sections?.length === 1 &&
      !own.has(s.sections[0])
    )
      own.set(s.sections[0], r.label.replace(/科目$/, ""));
  }
  return (section: string) => own.get(section) ?? sectionLabel(section);
}

// The 卒論着手 condition's name: 卒業論文, or what the curriculum starts
// instead (機械理工学科「創造工学セミナーⅡ」).
export const thesisEntryNames = (c: Pick<Curriculum, "thesisEntryName">) => ({
  full: `${c.thesisEntryName ?? "卒業論文"}着手条件`,
  short: `${c.thesisEntryName ?? "卒論"}着手`,
});

export function explainRules(
  c: Curriculum,
  usualLabel: (section: string) => string,
): ExplainedRule[] {
  const sectionLabel = sectionNames(c, usualLabel);
  const rows = new Map<string, ExplainedRule>();
  const prefix = `${c.id}-`;
  for (const r of c.rules) {
    const key = r.id.replace(prefix, "").replace(/^(entry|progress)-/, "");
    const text = counts(c, r.expression, sectionLabel);
    const row = rows.get(key) ?? { key, label: r.label, counts: text };
    if (r.assessment === "graduation") {
      row.graduation = minimum(r.expression);
      row.counts = text;
    } else if (r.assessment === "progression") {
      row.progression = minimum(r.expression);
      if (row.graduation === undefined && row.thesisEntry === undefined)
        row.counts = text;
    } else {
      row.thesisEntry = minimum(r.expression);
      if (row.graduation === undefined) row.counts = text;
      else if (text !== row.counts)
        row.counts = `卒業は ${row.counts}／${thesisEntryNames(c).short}は ${text}`;
    }
    rows.set(key, row);
  }
  return [...rows.values()];
}

// The other things that decide what counts: the 学部枠 cap and the similar
// courses it never takes, in words.
export function explainLimits(c: Curriculum) {
  const out: string[] = [];
  for (const cap of c.caps)
    if (cap.selector.external)
      out.push(
        `他学科の第Ⅱ群b・第Ⅲ群の科目（学部枠）は、最大${Number(cap.maximum)}単位まで選択科目として数えます。`,
      );
  const names = (area: string) =>
    c.placements.filter(
      (p) => p.area === area && p.courseId.startsWith("external:"),
    ).length;
  for (const cap of c.caps) {
    const area = cap.selector.areas?.[0];
    if (area && names(area))
      out.push(
        `他学科の指定科目（${names(area)}科目）は、最大${Number(cap.maximum)}単位まで${cap.id === "chemistry" ? "化学系特別枠として" : ""}数えます。`,
      );
    else if (cap.selector.sections)
      out.push(
        `${cap.selector.sections.join("・")}は、最大${Number(cap.maximum)}単位まで数えます。`,
      );
  }
  if (c.excludedExternal.length)
    out.push(
      `学部枠に数えない類似科目：${c.excludedExternal.map((x) => `${x.name}（${x.department}）`).join("、")}`,
    );
  return out;
}
