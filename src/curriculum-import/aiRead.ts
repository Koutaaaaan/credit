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
    })
    .strict(),
]);
const kind = z.enum(["required", "selective", "elective"]);

// The answer Claude gives: the parts of a department's transcription that are
// read off the handbook. Plain strings (no regex) and objects instead of
// tuples, so the schema fits structured outputs; toDepartmentSpec turns it into
// a DepartmentSpec, whose own schema then checks the details.
export const aiDepartmentSchema = z
  .object({
    thirdGroup: z.array(
      z
        .object({
          section: z.string(),
          first: z.string().optional(),
          label: z.string(),
        })
        .strict(),
    ),
    thirdGroupCommonFirst: z.string().optional(),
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
    rules: z.array(
      z
        .object({
          id: z.string(),
          type: z.enum(["credits", "allRequired", "courses"]),
          label: z.string(),
          sections: z.array(z.string()).optional(),
          kinds: z.array(kind).optional(),
          areas: z.array(z.string()).optional(),
          courses: z.array(z.string()).optional(),
          graduation: z.union([cell, z.boolean()]).optional(),
          thesisEntry: z.union([cell, z.boolean()]).optional(),
        })
        .strict(),
    ),
    // Conditions on the page that these rules cannot express.
    unresolved: z.array(z.string()),
  })
  .strict();
export type AiDepartment = z.infer<typeof aiDepartmentSchema>;

// Claude's answer as a department of the transcription file. Fields that are
// not on the page (label, PDF, date) come from `base`.
export function toDepartmentSpec(
  ai: AiDepartment,
  base: Pick<DepartmentSpec, "label" | "pdf" | "checkedAt">,
): DepartmentSpec {
  const rules = ai.rules.map((r): RuleSpec => {
    const common = { id: r.id, label: r.label };
    const flag = (v: unknown) => (typeof v === "boolean" ? v : undefined);
    if (r.type === "allRequired")
      return {
        ...common,
        type: "allRequired",
        ...(flag(r.graduation) !== undefined
          ? { graduation: flag(r.graduation) }
          : {}),
        ...(flag(r.thesisEntry) !== undefined
          ? { thesisEntry: flag(r.thesisEntry) }
          : {}),
      };
    if (r.type === "courses")
      return {
        ...common,
        type: "courses",
        courses: r.courses ?? [],
        ...(flag(r.graduation) !== undefined
          ? { graduation: flag(r.graduation) }
          : {}),
        ...(flag(r.thesisEntry) !== undefined
          ? { thesisEntry: flag(r.thesisEntry) }
          : {}),
      };
    const credit = (v: unknown) =>
      v === undefined || typeof v === "boolean" ? undefined : v;
    return {
      ...common,
      ...(r.sections ? { sections: r.sections } : {}),
      ...(r.kinds ? { kinds: r.kinds } : {}),
      ...(r.areas ? { areas: r.areas } : {}),
      ...(credit(r.graduation) !== undefined
        ? { graduation: credit(r.graduation) }
        : {}),
      ...(credit(r.thesisEntry) !== undefined
        ? { thesisEntry: credit(r.thesisEntry) }
        : {}),
    } as RuleSpec;
  });
  return {
    ...base,
    thirdGroup: ai.thirdGroup,
    ...(ai.thirdGroupCommonFirst
      ? { thirdGroupCommonFirst: ai.thirdGroupCommonFirst }
      : {}),
    crossAreas: ai.crossAreas,
    excludedSimilar: ai.excludedSimilar.map(
      (x) => [x.name, x.department] as [string, string],
    ),
    rules,
    unresolved: ai.unresolved,
  };
}

// The other way round: a department of the transcription file as Claude would
// answer it. Used for the example in the prompt.
export function fromDepartmentSpec(d: DepartmentSpec): AiDepartment {
  return {
    thirdGroup: d.thirdGroup,
    ...(d.thirdGroupCommonFirst
      ? { thirdGroupCommonFirst: d.thirdGroupCommonFirst }
      : {}),
    crossAreas: d.crossAreas,
    excludedSimilar: d.excludedSimilar.map(([name, department]) => ({
      name,
      department,
    })),
    // The AI answer has no 「…科目以上」 rules (先進工学部 only so far).
    rules: d.rules.flatMap((r) =>
      r.type === "count" ? [] : [{ ...r, type: r.type ?? "credits" }],
    ),
    unresolved: d.unresolved,
  };
}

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
  const check = (rule: string, v: unknown) => {
    const n =
      typeof v === "string"
        ? v
        : v && typeof v === "object" && "minimum" in v
          ? String((v as { minimum: string }).minimum)
          : undefined;
    if (n === undefined) return;
    const plain = String(Number(n));
    if (!found.has(n) && !found.has(plain)) out.push(`${rule}: ${n}`);
  };
  for (const r of d.rules) {
    if (r.type === "allRequired" || r.type === "courses") continue;
    check(`${r.label}（卒業）`, r.graduation);
    check(`${r.label}（卒論着手）`, r.thesisEntry);
  }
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
  const byId = (d: DepartmentSpec) => new Map(d.rules.map((r) => [r.id, r]));
  const ra = byId(a),
    rb = byId(b);
  for (const id of new Set([...ra.keys(), ...rb.keys()])) {
    const x = ra.get(id),
      y = rb.get(id);
    if (!x || !y) {
      out.push(`条件「${(x ?? y)!.label}」（${id}）は${x ? na : nb}にだけある`);
      continue;
    }
    if (ruleKey(x) !== ruleKey(y))
      out.push(`条件「${x.label}」（${id}）の対象が違う`);
    for (const col of ["graduation", "thesisEntry"] as const) {
      const vx = cellText(x[col]),
        vy = cellText(y[col]);
      if (vx !== vy)
        out.push(
          `条件「${x.label}」の${col === "graduation" ? "卒業" : "卒論着手"}：${na} ${vx}／${nb} ${vy}`,
        );
    }
  }
  const sameSet = (label: string, xs: string[], ys: string[]) => {
    const sx = new Set(xs.map(key)),
      sy = new Set(ys.map(key));
    const onlyX = xs.filter((v) => !sy.has(key(v)));
    const onlyY = ys.filter((v) => !sx.has(key(v)));
    if (onlyX.length) out.push(`${label}：${na}にだけ ${onlyX.join("、")}`);
    if (onlyY.length) out.push(`${label}：${nb}にだけ ${onlyY.join("、")}`);
  };
  sameSet(
    "数えない類似科目",
    a.excludedSimilar.map(([n, d]) => `${n}（${d}）`),
    b.excludedSimilar.map(([n, d]) => `${n}（${d}）`),
  );
  sameSet(
    "第Ⅲ群の区分",
    a.thirdGroup.map((t) => `${t.section}:${t.first ?? ""}:${t.label}`),
    b.thirdGroup.map((t) => `${t.section}:${t.first ?? ""}:${t.label}`),
  );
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
        `${c.group.normalize("NFKC")} | ${c.section.normalize("NFKC")} | ${c.name} | ${c.kind || "-"} | ${c.credits}`,
    )
    .join("\n");
  return `あなたは大学の学生便覧から、卒業判定プログラム用のデータを書き写す担当です。
対象：${input.facultyLabel}${input.departmentLabel}（${input.entryYear}年度入学生用）

添付の画像は、この学科の便覧のページです。最初の何枚かがカリキュラム表（学則別表第１）、最後の1枚が進級・卒業条件表です。
進級・卒業条件表と、その下の注記を読み、決められた形のJSONで答えてください。

# 書き方
- rules：進級・卒業条件表の1つの条件が1件。
  - type：単位数の条件は "credits"。表の必修科目をすべて取る条件は "allRequired"。名前を挙げた科目をすべて取る条件は "courses"（courses に科目名）。
  - graduation が「卒業に必要な単位数」の列、thesisEntry が「卒業論文着手に必要な単位数」の列。その列に条件がなければ書かない。「３年次科目履修条件」の列は書かない。
  - 数字は文字列で（"14"、"10.5"）。列によって対象が違うときは { "minimum": "2", "kinds": ["required"] } のように書く。allRequired と courses では true を書く。
  - sections：対象の区分。I-a〜I-d（第Ⅰ群 a〜d）、II-a、II-b、thirdGroup に書いた区分（III-A など）、III-common、thesis（卒業論文）、external（他学科科目の学部枠）。"@special" は「第Ⅱ群b＋第Ⅲ群（卒論以外）」。
  - kinds：必修だけなら ["required"]、選択必修だけなら ["selective"]。
  - id：例と同じ意味の条件には例と同じ id を使う。卒業に必要な合計単位の条件の id は必ず "total"。
- thirdGroup：第Ⅲ群の区分。カリキュラム表で第Ⅲ群の科目が区分に分かれていれば、区分ごとに section（III-A、III-B…）、label（区分名）、first（その区分の最初の科目名）。
- thirdGroupCommonFirst：第Ⅲ群で、区分のあとに続く行（セミナー・実験など）の最初の科目名。
- crossAreas：注記にある「区分をまたぐ選択必修のまとまり」。なければ []。
- excludedSimilar：注記にある「学部枠として算入を認められない類似科目」。name は科目名、department は開講学科名。なければ []。
- unresolved：この形では表せない条件や、読み取れなかったことを、日本語の文で全部。

# 大事なこと
- ページに書いてあることだけを書く。推測で数字を作らない。読めない数字があれば unresolved に書く。
- 科目名は、下の「科目の一覧」に出てくる正式な名前で書く（注記では「(PBL)」などが省かれていることがある）。
${
  input.example.sameDepartment
    ? "- 例は、同じ学科の前の年度の書き写しで、人が便覧と見比べて確かめたものです。表と注記が前の年度と同じところは、例と同じ書き方・同じ解釈（条件の分け方、id、注記をどの列の条件にするか）にしてください。数字・科目・注記が前の年度と違うところだけ、ページに合わせて変えてください。例にない条件を足すのは、表に新しい条件が増えたときだけです。前の年度と違うところは unresolved にも書いてください。"
    : "- 例は別の学科のものです。形と id の付け方だけを参考にし、数字や科目は写さないでください。"
}

# 科目の一覧（カリキュラム表を表の順に読んだもの。群 | 区分 | 科目名 | 選必種別 | 単位数）
${courseLines}

# 進級・卒業条件表のページの文字（PDFから取り出したもの。並びが崩れていることがあるので、画像を正としてください）
${input.rulePageText}

# 例：${input.example.label}の書き写し
${JSON.stringify(input.example.department, null, 2)}
`;
}
