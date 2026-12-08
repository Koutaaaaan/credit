// Reading a department's 進級・卒業条件表 with Claude, instead of a person
// typing the transcription file (spec.ts) by hand. This file holds the pure
// parts: what Claude is asked for, the shape of its answer, and the checks on
// it. The API call and the PDF work are in scripts/ai-read-handbook.mjs.
//
// Claude's answer is never trusted as is. It goes through the same checks as a
// person's transcription (parseImportSpec, buildCurriculum), and on top:
// - every number in the rules must be printed on the page (numbersNotOnPage),
// - two independent readings must agree (compareCurricula: what each rule
//   counts, not how it is written; compareDepartments when one does not build).
import { z } from "zod";
import {
  matches,
  type Curriculum,
  type Expression,
  type Placement,
} from "../domain/schema";
import type { CourseMaster } from "../domain/master";
import type { DepartmentSpec, RuleSpec } from "./spec";

const cell = z.union([
  z.string(),
  z
    .object({
      minimum: z.string(),
      sections: z.array(z.string()).optional(),
      kinds: z.array(z.string()).optional(),
      sumOf: z.array(z.string()).optional(),
    })
    .strict(),
]);
const kind = z.enum(["required", "selective", "elective"]);
const column = z.union([cell, z.boolean()]).optional();

const aiRule = z
  .object({
    id: z.string(),
    // credits: 単位数. allRequired: 表の必修をすべて. courses: 挙げた科目をすべて.
    // count: 挙げた科目のうち○科目以上 (the cells are a number of courses).
    type: z.enum(["credits", "allRequired", "courses", "count"]),
    label: z.string(),
    sections: z.array(z.string()).optional(),
    kinds: z.array(kind).optional(),
    areas: z.array(z.string()).optional(),
    courses: z.array(z.string()).optional(),
    graduation: column,
    thesisEntry: column,
    progression: column,
  })
  .strict();
const aiThirdGroup = z
  .object({
    section: z.string(),
    first: z.string().optional(),
    label: z.string(),
    match: z.array(z.string()).optional(),
    otherTrack: z.boolean().optional(),
  })
  .strict();

// The answer Claude gives: the parts of a department's transcription that are
// read off the handbook. Plain strings (no regex) and objects instead of
// tuples, so the schema fits structured outputs; toDepartmentSpec turns it into
// a DepartmentSpec, whose own schema then checks the details. Every field of a
// department that is on the page is here (tests/ai-read.test.ts checks that
// each transcription file can be written this way).
export const aiDepartmentSchema = z
  .object({
    thirdGroup: z.array(aiThirdGroup),
    thirdGroupCommonFirst: z.string().optional(),
    thirdGroupCommon: z.array(z.string()).optional(),
    crossAreas: z.array(
      z
        .object({
          id: z.string(),
          label: z.string(),
          courses: z.array(z.string()),
        })
        .strict(),
    ),
    excludedSimilar: z.array(
      z.object({ name: z.string(), department: z.string() }).strict(),
    ),
    borrowed: z
      .array(
        z
          .object({
            id: z.string(),
            label: z.string(),
            section: z.string(),
            maximum: z.string(),
            courses: z.array(
              z.object({ name: z.string(), department: z.string() }).strict(),
            ),
          })
          .strict(),
      )
      .optional(),
    caps: z
      .array(
        z
          .object({
            id: z.string(),
            sections: z.array(z.string()),
            maximum: z.string(),
          })
          .strict(),
      )
      .optional(),
    thesisEntryName: z.string().optional(),
    rules: z.array(aiRule),
    // Conditions on the page that these rules cannot express.
    unresolved: z.array(z.string()),
    tracks: z
      .array(
        z
          .object({
            id: z.string(),
            label: z.string(),
            thirdGroup: z.array(aiThirdGroup).optional(),
            thirdGroupCommonFirst: z.string().optional(),
            thirdGroupCommon: z.array(z.string()).optional(),
            rules: z.array(aiRule),
            unresolved: z.array(z.string()),
          })
          .strict(),
      )
      .optional(),
  })
  .strict();
export type AiDepartment = z.infer<typeof aiDepartmentSchema>;
type AiRule = z.infer<typeof aiRule>;

const toRule = (r: AiRule): RuleSpec => {
  const common = { id: r.id, label: r.label };
  const flag = (v: unknown) => (typeof v === "boolean" ? v : undefined);
  const value = (v: unknown) =>
    v === undefined || typeof v === "boolean" ? undefined : v;
  const columns = (pick: (v: unknown) => unknown) =>
    Object.fromEntries(
      (["graduation", "thesisEntry", "progression"] as const)
        .map((k) => [k, pick(r[k])] as const)
        .filter(([, v]) => v !== undefined),
    );
  if (r.type === "allRequired")
    return { ...common, type: "allRequired", ...columns(flag) };
  if (r.type === "courses")
    return {
      ...common,
      type: "courses",
      courses: r.courses ?? [],
      ...columns(flag),
    };
  if (r.type === "count")
    return {
      ...common,
      type: "count",
      courses: r.courses ?? [],
      ...columns((v) =>
        typeof v === "object" && v && "minimum" in v
          ? (v as { minimum: string }).minimum
          : value(v),
      ),
    } as RuleSpec;
  return {
    ...common,
    ...(r.sections ? { sections: r.sections } : {}),
    ...(r.kinds ? { kinds: r.kinds } : {}),
    ...(r.areas ? { areas: r.areas } : {}),
    ...(r.courses ? { courses: r.courses } : {}),
    ...columns(value),
  } as RuleSpec;
};
const fromRule = (r: RuleSpec): AiRule =>
  ({ ...r, type: r.type ?? "credits" }) as AiRule;
const thirdGroupOf = (t: z.infer<typeof aiThirdGroup>[]) =>
  t as DepartmentSpec["thirdGroup"];

// Claude's answer as a department of the transcription file. Fields that are
// not on the page (label, PDF, date, pages) come from `base`; so does a コース's
// own page of the 進級・卒業条件表.
export function toDepartmentSpec(
  ai: AiDepartment,
  base: Pick<DepartmentSpec, "label" | "pdf" | "checkedAt"> &
    Partial<Pick<DepartmentSpec, "pages" | "tracks">>,
): DepartmentSpec {
  const pagesOfTrack = new Map(
    (base.tracks ?? []).map((t) => [t.id, t.rulePage]),
  );
  return {
    label: base.label,
    pdf: base.pdf,
    checkedAt: base.checkedAt,
    ...(base.pages ? { pages: base.pages } : {}),
    thirdGroup: thirdGroupOf(ai.thirdGroup),
    ...(ai.thirdGroupCommonFirst
      ? { thirdGroupCommonFirst: ai.thirdGroupCommonFirst }
      : {}),
    ...(ai.thirdGroupCommon ? { thirdGroupCommon: ai.thirdGroupCommon } : {}),
    crossAreas: ai.crossAreas,
    ...(ai.borrowed
      ? {
          borrowed: ai.borrowed.map((b) => ({
            ...b,
            courses: b.courses.map(
              (c) => [c.name, c.department] as [string, string],
            ),
          })),
        }
      : {}),
    ...(ai.caps ? { caps: ai.caps } : {}),
    excludedSimilar: ai.excludedSimilar.map(
      (x) => [x.name, x.department] as [string, string],
    ),
    rules: ai.rules.map(toRule),
    unresolved: ai.unresolved,
    ...(ai.thesisEntryName ? { thesisEntryName: ai.thesisEntryName } : {}),
    ...(ai.tracks
      ? {
          tracks: ai.tracks.map((t) => ({
            id: t.id,
            label: t.label,
            ...(pagesOfTrack.get(t.id)
              ? { rulePage: pagesOfTrack.get(t.id) }
              : {}),
            ...(t.thirdGroup ? { thirdGroup: thirdGroupOf(t.thirdGroup) } : {}),
            ...(t.thirdGroupCommonFirst
              ? { thirdGroupCommonFirst: t.thirdGroupCommonFirst }
              : {}),
            ...(t.thirdGroupCommon
              ? { thirdGroupCommon: t.thirdGroupCommon }
              : {}),
            rules: t.rules.map(toRule),
            unresolved: t.unresolved,
          })),
        }
      : {}),
  } as DepartmentSpec;
}

// The other way round: a department of the transcription file as Claude would
// answer it. Used for the example in the prompt.
export function fromDepartmentSpec(d: DepartmentSpec): AiDepartment {
  return {
    thirdGroup: d.thirdGroup,
    ...(d.thirdGroupCommonFirst
      ? { thirdGroupCommonFirst: d.thirdGroupCommonFirst }
      : {}),
    ...(d.thirdGroupCommon ? { thirdGroupCommon: d.thirdGroupCommon } : {}),
    crossAreas: d.crossAreas,
    excludedSimilar: d.excludedSimilar.map(([name, department]) => ({
      name,
      department,
    })),
    ...(d.borrowed
      ? {
          borrowed: d.borrowed.map((b) => ({
            ...b,
            courses: b.courses.map(([name, department]) => ({
              name,
              department,
            })),
          })),
        }
      : {}),
    ...(d.caps ? { caps: d.caps } : {}),
    ...(d.thesisEntryName ? { thesisEntryName: d.thesisEntryName } : {}),
    rules: d.rules.map(fromRule),
    unresolved: d.unresolved,
    ...(d.tracks
      ? {
          tracks: d.tracks.map(({ rulePage: _, rules, ...t }) => ({
            ...t,
            rules: rules.map(fromRule),
          })),
        }
      : {}),
  };
}

// Every rule of a department, its コース's included.
const allRules = (d: DepartmentSpec) => [
  ...d.rules,
  ...(d.tracks ?? []).flatMap((t) =>
    t.rules.map((r) => ({ ...r, label: `${t.label}：${r.label}` })),
  ),
];

const NUMBER = /\d+(?:\.\d+)?/g;
// Numbers printed on a page, as pdf.js gives its text: full-width digits, and a
// number sometimes split into pieces ("12 4" for 124, "10. 5" for 10.5). Both
// the pieces and the joined number count, since "32 34" can also be two numbers.
export function pageNumbers(text: string) {
  const t = text.normalize("NFKC");
  const found = new Set(t.match(NUMBER) ?? []);
  const joined = t.replace(/(\d)\s+(?=\d)/g, "$1").replace(/\.\s+/g, ".");
  for (const n of joined.match(NUMBER) ?? []) found.add(n);
  return found;
}

// Numbers in the rules that are not printed on the page: a misread digit, or a
// number made up.
export function numbersNotOnPage(d: DepartmentSpec, pageText: string) {
  const found = pageNumbers(pageText);
  const out: string[] = [];
  const onPage = (n: string) => found.has(n) || found.has(String(Number(n)));
  const check = (rule: string, v: unknown) => {
    const cell =
      v && typeof v === "object" && "minimum" in v
        ? (v as { minimum: string; sumOf?: string[] })
        : undefined;
    const n =
      typeof v === "string" ? v : cell ? String(cell.minimum) : undefined;
    if (n === undefined) return;
    // An added-up number: each part must be printed, and they must add up.
    if (cell?.sumOf) {
      const missing = cell.sumOf.filter((p) => !onPage(p));
      if (missing.length)
        out.push(`${rule}: ${n}（足した数 ${missing.join("・")}）`);
      const total = cell.sumOf.reduce((a, p) => a + Number(p) * 10, 0) / 10;
      if (total !== Number(n))
        out.push(`${rule}: ${n}（${cell.sumOf.join("＋")}＝${total}）`);
      return;
    }
    if (!onPage(n)) out.push(`${rule}: ${n}`);
  };
  for (const r of allRules(d)) {
    if (r.type === "allRequired" || r.type === "courses") continue;
    check(`${r.label}（卒業）`, r.graduation);
    check(`${r.label}（卒論着手）`, r.thesisEntry);
    check(`${r.label}（進級）`, r.progression);
  }
  for (const b of d.borrowed ?? []) check(`${b.label}（上限）`, b.maximum);
  for (const c of d.caps ?? [])
    check(`${c.sections.join("・")}（上限）`, c.maximum);
  return out;
}

const key = (s: string) =>
  s
    .normalize("NFKC")
    .replace(/\s+/g, "")
    .replace(/[()（）]/g, "");
const cellText = (v: unknown) =>
  v === undefined
    ? "なし"
    : typeof v === "object"
      ? JSON.stringify(v)
      : String(v);

// Lists that should hold the same things, in any order: what only one has.
function sameSet0(
  out: string[],
  [na, nb]: [string, string],
  label: string,
  xs: string[],
  ys: string[],
) {
  const sx = new Set(xs.map(key)),
    sy = new Set(ys.map(key));
  const onlyX = xs.filter((v) => !sy.has(key(v)));
  const onlyY = ys.filter((v) => !sx.has(key(v)));
  if (onlyX.length) out.push(`${label}：${na}にだけ ${onlyX.join("、")}`);
  if (onlyY.length) out.push(`${label}：${nb}にだけ ${onlyY.join("、")}`);
}

// What differs between two transcriptions of one department, in words. Empty
// when they say the same thing (order of lists does not matter).
export function compareDepartments(
  a: DepartmentSpec,
  b: DepartmentSpec,
  names: [string, string] = ["1回目", "2回目"],
) {
  const out: string[] = [];
  const [na, nb] = names;
  const ruleKey = (r: RuleSpec) =>
    JSON.stringify({
      sections: "sections" in r ? [...(r.sections ?? [])].sort() : undefined,
      kinds: "kinds" in r ? [...(r.kinds ?? [])].sort() : undefined,
      areas: "areas" in r ? [...(r.areas ?? [])].sort() : undefined,
      courses: "courses" in r ? r.courses?.map(key).sort() : undefined,
      type: r.type ?? "credits",
    });
  // A コース's rules are told apart by the コース id.
  const byId = (d: DepartmentSpec) =>
    new Map([
      ...d.rules.map((r) => [r.id, r] as const),
      ...(d.tracks ?? []).flatMap((t) =>
        t.rules.map(
          (r) =>
            [
              `${t.id}/${r.id}`,
              { ...r, label: `${t.label}：${r.label}` },
            ] as const,
        ),
      ),
    ]);
  const ra = byId(a),
    rb = byId(b);
  const columns = {
    graduation: "卒業",
    thesisEntry: "卒論着手",
    progression: "進級",
  } as const;
  for (const id of new Set([...ra.keys(), ...rb.keys()])) {
    const x = ra.get(id),
      y = rb.get(id);
    if (!x || !y) {
      out.push(`条件「${(x ?? y)!.label}」（${id}）は${x ? na : nb}にだけある`);
      continue;
    }
    if (ruleKey(x) !== ruleKey(y))
      out.push(`条件「${x.label}」（${id}）の対象が違う`);
    for (const [col, name] of Object.entries(columns) as [
      keyof typeof columns,
      string,
    ][]) {
      const vx = cellText(x[col]),
        vy = cellText(y[col]);
      if (vx !== vy)
        out.push(`条件「${x.label}」の${name}：${na} ${vx}／${nb} ${vy}`);
    }
  }
  sameSet0(
    out,
    names,
    "コース",
    (a.tracks ?? []).map((t) => `${t.id}:${t.label}`),
    (b.tracks ?? []).map((t) => `${t.id}:${t.label}`),
  );
  sameSet0(
    out,
    names,
    "他学科の科目を数える枠",
    (a.borrowed ?? []).flatMap((x) => [
      `${x.label}（${x.section}、${x.maximum}単位まで）`,
      ...x.courses.map(([n, d]) => `${x.label}：${n}（${d}）`),
    ]),
    (b.borrowed ?? []).flatMap((x) => [
      `${x.label}（${x.section}、${x.maximum}単位まで）`,
      ...x.courses.map(([n, d]) => `${x.label}：${n}（${d}）`),
    ]),
  );
  sameSet0(
    out,
    names,
    "単位の上限",
    (a.caps ?? []).map((x) => `${x.sections.join("・")} ${x.maximum}単位まで`),
    (b.caps ?? []).map((x) => `${x.sections.join("・")} ${x.maximum}単位まで`),
  );
  if ((a.thesisEntryName ?? "") !== (b.thesisEntryName ?? ""))
    out.push(
      `卒論の代わりに着手するもの：${na} ${a.thesisEntryName ?? "なし"}／${nb} ${b.thesisEntryName ?? "なし"}`,
    );
  const sameSet = (label: string, xs: string[], ys: string[]) =>
    sameSet0(out, names, label, xs, ys);
  sameSet(
    "数えない類似科目",
    a.excludedSimilar.map(([n, d]) => `${n}（${d}）`),
    b.excludedSimilar.map(([n, d]) => `${n}（${d}）`),
  );
  const third = (d: DepartmentSpec) =>
    [
      ...d.thirdGroup.map((t) => ({ t, of: "" })),
      ...(d.tracks ?? []).flatMap((x) =>
        (x.thirdGroup ?? []).map((t) => ({ t, of: `${x.label}：` })),
      ),
    ].map(
      ({ t, of }) =>
        `${of}${t.section}:${t.first ?? ""}:${t.label}:${(t.match ?? []).join("・")}`,
    );
  sameSet("第Ⅲ群の区分", third(a), third(b));
  if (key(a.thirdGroupCommonFirst ?? "") !== key(b.thirdGroupCommonFirst ?? ""))
    out.push(
      `第Ⅲ群の区分のあとの最初の科目：${na} ${a.thirdGroupCommonFirst ?? "なし"}／${nb} ${b.thirdGroupCommonFirst ?? "なし"}`,
    );
  sameSet(
    "区分をまたぐ選択必修",
    a.crossAreas.flatMap((x) => x.courses.map((c) => `${x.id}:${c}`)),
    b.crossAreas.flatMap((x) => x.courses.map((c) => `${x.id}:${c}`)),
  );
  return out;
}

// A course of another department counted in the 学部枠 (added when judging).
const EXTERNAL: Placement = {
  courseId: "external:?",
  credits: "1",
  section: "external",
  kind: "elective",
  eligible: true,
  external: true,
};
const COLUMN = {
  graduation: "卒業",
  "thesis-entry": "卒論着手",
  progression: "進級",
} as const;

// What a rule counts: its minimum and the courses it looks at. Two rules that
// count the same are the same rule, however their id, label or selector is
// written (["selective"] next to an area of 選択必修 courses changes nothing).
function meaning(c: Curriculum, e: Expression) {
  const name = new Map(c.courses.map((x) => [x.id, x.name]));
  if (e.type === "allCourses")
    return {
      minimum: "すべて",
      courses: e.courseIds.map((id) => name.get(id) ?? id).sort(),
      external: false,
    };
  if (e.type === "credits" || e.type === "count")
    return {
      minimum:
        e.type === "credits" ? String(Number(e.minimum)) : `${e.minimum}科目`,
      courses: c.placements
        .filter((p) => p.eligible && matches(p, e.selector))
        .map((p) => name.get(p.courseId) ?? p.courseId)
        .sort(),
      external: matches(EXTERNAL, e.selector),
    };
  return { minimum: e.type, courses: [] as string[], external: false };
}

// What differs between two built curricula of one department, in words: the
// rules by what they count, and the similar courses never counted. Empty when
// both judge every student the same way.
export function compareCurricula(
  a: Curriculum,
  b: Curriculum,
  names: [string, string] = ["1回目", "2回目"],
) {
  const [na, nb] = names;
  const entries = (c: Curriculum) =>
    c.rules.map((r) => {
      const m = meaning(c, r.expression);
      return {
        label: r.label,
        column: COLUMN[r.assessment],
        ...m,
        key: `${r.assessment}|${m.minimum}|${m.external}|${m.courses.join("、")}`,
      };
    });
  let left = entries(a),
    right = entries(b);
  // Exact matches first.
  for (const x of [...left]) {
    const i = right.findIndex((y) => y.key === x.key);
    if (i >= 0) {
      right.splice(i, 1);
      left = left.filter((v) => v !== x);
    }
  }
  const out: string[] = [];
  const list = (xs: string[]) =>
    xs.length > 6
      ? `${xs.slice(0, 6).join("、")} ほか${xs.length - 6}科目`
      : xs.join("、");
  for (const x of left) {
    const sameCourses = right.findIndex(
      (y) =>
        y.column === x.column &&
        y.external === x.external &&
        y.courses.join() === x.courses.join(),
    );
    if (sameCourses >= 0) {
      const y = right.splice(sameCourses, 1)[0];
      out.push(
        `${x.column}「${x.label}」の単位数：${na} ${x.minimum}／${nb} ${y.minimum}`,
      );
      continue;
    }
    const sameNumber = right.findIndex(
      (y) =>
        y.column === x.column &&
        y.minimum === x.minimum &&
        y.courses.some((n) => x.courses.includes(n)),
    );
    if (sameNumber >= 0) {
      const y = right.splice(sameNumber, 1)[0];
      const onlyX = x.courses.filter((n) => !y.courses.includes(n));
      const onlyY = y.courses.filter((n) => !x.courses.includes(n));
      out.push(
        `${x.column}「${x.label}」（${x.minimum}単位）の対象科目が違う：` +
          [
            onlyX.length ? `${na}にだけ ${list(onlyX)}` : "",
            onlyY.length ? `${nb}にだけ ${list(onlyY)}` : "",
            x.external !== y.external
              ? `他学科の科目（学部枠）を${x.external ? na : nb}だけ数える`
              : "",
          ]
            .filter(Boolean)
            .join("／"),
      );
      continue;
    }
    out.push(
      `${x.column}「${x.label}」（${x.minimum}単位、${list(x.courses)}）は${na}にだけある`,
    );
  }
  for (const y of right)
    out.push(
      `${y.column}「${y.label}」（${y.minimum}単位、${list(y.courses)}）は${nb}にだけある`,
    );
  const similar = (c: Curriculum) =>
    c.excludedExternal.map((x) => `${key(x.name)}（${x.department}）`);
  const sa = similar(a),
    sb = similar(b);
  const onlyA = sa.filter((x) => !sb.includes(x)),
    onlyB = sb.filter((x) => !sa.includes(x));
  if (onlyA.length)
    out.push(`数えない類似科目：${na}にだけ ${onlyA.join("、")}`);
  if (onlyB.length)
    out.push(`数えない類似科目：${nb}にだけ ${onlyB.join("、")}`);
  return out;
}

// One course of the department's curriculum table, in table order, as the
// course table reader gives it (courseTable.ts).
export interface PromptCourse {
  name: string;
  group: string;
  section: string;
  kind: string;
  credits: string;
  // 科目種類 ("columns" table).
  type?: string;
}

// The 注記 names similar courses of other departments without 「(PBL)」 and
// the like, and Claude sees only its own department's course list. A name not
// found among that department's 第Ⅱ群b・第Ⅲ群 courses becomes the one course
// whose name is the same apart from a closing bracket.
export function fixSimilarNames(
  d: DepartmentSpec,
  master: CourseMaster,
): DepartmentSpec {
  const key = (s: string) => s.normalize("NFKC").replace(/\s+/g, "");
  const bare = (s: string) => key(s).replace(/\([^()]*\)$/, "");
  const excludedSimilar = d.excludedSimilar.map(([name, label]) => {
    const pool = master.courses.filter(
      (c) =>
        master.departments[c.department]?.label === label &&
        ["II-b", "III"].includes(c.group),
    );
    if (pool.some((c) => key(c.name) === key(name))) return [name, label];
    const close = [
      ...new Set(
        pool.filter((c) => bare(c.name) === bare(name)).map((c) => c.name),
      ),
    ];
    return close.length === 1 ? [close[0], label] : [name, label];
  }) as DepartmentSpec["excludedSimilar"];
  return { ...d, excludedSimilar };
}

// What Claude is asked. The page images go next to this text in the request.
export function buildPrompt(input: {
  facultyLabel: string;
  departmentLabel: string;
  entryYear: number;
  rulePageText: string;
  courses: PromptCourse[];
  // How many of the last images are 進級・卒業条件表 pages (a コース can have
  // its own). Default 1.
  rulePages?: number;
  // The section ids of 第Ⅰ群・第Ⅱ群 for this faculty, in words.
  sectionGuide?: string;
  // The curriculum table's form: merged cells with rules ("ruled": 第Ⅲ群の
  // 区分 by `first`) or 区分 written on each row ("columns": by `match`).
  layout?: "ruled" | "columns";
  // sameDepartment: the example is this department a year before, checked by
  // a person; otherwise another department.
  example: {
    label: string;
    department: AiDepartment;
    sameDepartment?: boolean;
  };
}) {
  const courseLines = input.courses
    .map(
      (c) =>
        `${c.group.normalize("NFKC")} | ${c.section.normalize("NFKC")}${c.type ? `／${c.type.normalize("NFKC")}` : ""} | ${c.name} | ${c.kind || "-"} | ${c.credits}`,
    )
    .join("\n");
  return `あなたは大学の学生便覧から、卒業判定プログラム用のデータを書き写す担当です。
対象：${input.facultyLabel}${input.departmentLabel}（${input.entryYear}年度入学生用）

添付の画像は、この学科の便覧のページです。最初の何枚かがカリキュラム表（学則別表第１）、${(input.rulePages ?? 1) > 1 ? `最後の${input.rulePages}枚が進級・卒業条件表（コースごとに表が分かれている）` : "最後の1枚が進級・卒業条件表"}です。
進級・卒業条件表と、その下の注記を読み、決められた形のJSONで答えてください。
${input.layout === "columns" ? "この年度のカリキュラム表は、科目区分・科目種類が各行に文字で書かれた形です。第Ⅲ群の区分を科目区分・科目種類で決めるときは match（と thirdGroupCommon）で書きます。例が first で書いていて、今年の表にもその科目があるなら first のままでかまいません。" : input.layout === "ruled" ? "この年度のカリキュラム表は、群・区分が結合したセルの罫線の表です。第Ⅲ群の区分は first（と thirdGroupCommonFirst）で書きます（match はこの形の表では使えません）。" : ""}

# 書き方
- rules：進級・卒業条件表の1つの条件が1件。
  - type：単位数の条件は "credits"。表の必修科目をすべて取る条件は "allRequired"。名前を挙げた科目をすべて取る条件は "courses"（courses に科目名）。「○科目のうち○科目以上」のように科目の数で決まる条件は "count"（courses に科目名、列には科目の数）。
  - graduation が「卒業に必要な単位数」の列、thesisEntry が「卒業論文（卒業研究など）着手に必要な単位数」の列、progression が「３年次科目履修条件（進級条件）」の列。その列に条件がなければ書かない。例に progression がない学科では、progression は書かない。
  - 数字は文字列で（"14"、"10.5"）。列によって対象が違うときは { "minimum": "2", "kinds": ["required"] } のように書く。allRequired と courses では true を書く。
  - 表に印刷された数字をそのまま使う。いくつかの数字を足した数を条件にするとき（例：必修13＋選択必修9 → 22）だけ、{ "minimum": "22", "sumOf": ["13", "9"] } のように、足した数字をすべて sumOf に書く（数字は自動でページと照らし合わせる）。
  - sections：対象の区分。${input.sectionGuide ?? "I-a〜I-d（第Ⅰ群 a〜d）、II-a、II-b、II-c（第Ⅱ群 a〜c）"}、thirdGroup に書いた区分（III-A など）、III-common、thesis（卒業論文・卒業研究）、external（他学科科目の学部枠）。"@special" は「第Ⅱ群b＋第Ⅲ群（卒論以外）」。
  - kinds：必修だけなら ["required"]、選択必修だけなら ["selective"]、選択だけなら ["elective"]。
  - credits の条件で、名前を挙げた科目だけを数えるとき（「次の科目のうちから○単位以上」）は courses に科目名を書く。
  - id：例と同じ意味の条件には例と同じ id を使う。卒業に必要な合計単位の条件の id は必ず "total"。
- thirdGroup：第Ⅲ群の区分。区分ごとに section（III-A、III-B…）と label（区分名）。区分の決め方は例と同じにする。
  - first：カリキュラム表が罫線の表（群・区分が結合したセル）のとき、その区分の最初の科目名（同じ名前が2回あれば2回目は「名前#2」）。
  - match：カリキュラム表に「科目区分」「科目種類」が文字で書かれているとき、その区分の行の「科目区分」か「科目区分／科目種類」。
  - otherTrack：コースのある学科で、ほかのコースの科目の区分なら true。
- thirdGroupCommonFirst（罫線の表）／thirdGroupCommon（文字の表）：第Ⅲ群で、区分のあとに続く行（セミナー・実験・卒業論文など）の最初の科目名／その行の科目区分。
- crossAreas：注記にある「区分をまたぐ選択必修のまとまり」。なければ []。
- excludedSimilar：注記にある「学部枠として算入を認められない類似科目」。name は科目名、department は開講学科名。なければ []。
- borrowed：注記にある「他学科の指定科目を、自分の学科の区分として○単位まで数えられる」枠。section は数える区分、maximum は上限の単位数、courses は科目名と開講学科名。例にあれば、ページを見て同じ形で書く。
- caps：「○○は○単位まで卒業単位に算入できる」のような、区分ごとの上限。sections と maximum。
- thesisEntryName：条件表の2つ目の列が卒業論文の着手でないとき、着手するもの（例：「創造工学セミナーⅡ」）。
- tracks：学科がコースに分かれ、コースごとに条件が違うとき、コースごとに id・label・rules・unresolved（そのコースだけの条件）と、コースで違う thirdGroup。学科全体に共通の条件は、外側の rules に書く。コースの id は例と同じにする。
- unresolved：この形では表せない条件や、読み取れなかったことを、日本語の文で全部。

# 大事なこと
- ページに書いてあることだけを書く。推測で数字を作らない。読めない数字があれば unresolved に書く。
- 科目名は、下の「科目の一覧」に出てくる正式な名前で書く（注記では「(PBL)」などが省かれていることがある）。
${
  input.example.sameDepartment
    ? "- 例は、同じ学科の前の年度の書き写しで、人が便覧と見比べて確かめたものです。表と注記が前の年度と同じところは、例と同じ書き方・同じ解釈（条件の分け方、id、注記をどの列の条件にするか）にしてください。数字・科目・注記が前の年度と違うところだけ、ページに合わせて変えてください。例にない条件を足すのは、表に新しい条件が増えたときだけです。前の年度と違うところは unresolved にも書いてください。"
    : "- 例は別の学科のものです。形と id の付け方だけを参考にし、数字や科目は写さないでください。"
}

# 科目の一覧（カリキュラム表を表の順に読んだもの。群 | 区分（／科目種類） | 科目名 | 選必種別 | 単位数）
${courseLines}

# 進級・卒業条件表のページの文字（PDFから取り出したもの。並びが崩れていることがあるので、画像を正としてください）
${input.rulePageText}

# 例：${input.example.label}の書き写し
${JSON.stringify(input.example.department, null, 2)}
`;
}
