// Builds the course master and each department's graduation rules from the
// course tables read off the handbook PDFs (courseTable.ts) and the
// transcription file (spec.ts). Pure functions: no file or network access, so
// the same code runs in the import script and in the browser.
import type { CourseMaster } from "../domain/master";
import type { Curriculum, Expression, Selector } from "../domain/schema";
import type { TableRow } from "./courseTable";
import {
  pagesOf,
  type DepartmentSpec,
  type ImportSpec,
  type RuleCell,
  type RuleSpec,
} from "./spec";

export const nameKey = (s: string) => s.normalize("NFKC").replace(/\s+/g, "");

export interface DepartmentTable {
  sha256: string;
  pages: { page: number; rows: TableRow[] }[];
}

// 【第Ⅱ群】専門共通科目 + b）専門基礎科目 → II-b. 建築学部: 【Ａ群】総合教育科目
// → I, 【Ｂ群】専門科目 a）専門基礎科目 → II-b, b）専門科目 → III (its cell
// text interleaves, 「建b築）構専造門科…」, so: B群 not a）専門基礎).
function groupOf(group: string, section: string) {
  const g = group.normalize("NFKC");
  const s = section.normalize("NFKC");
  if (/第I群/.test(g) || /^【?A群】?総合教育/.test(g)) return "I";
  if (/^【?B群】?専門科目/.test(g))
    return /a\)専門基礎/.test(s) ? "II-b" : /b/.test(s) ? "III" : "";
  if (/第II群/.test(g))
    return /c\)/.test(s)
      ? "II-c"
      : /b\)/.test(s)
        ? "II-b"
        : /a\)/.test(s)
          ? "II-a"
          : "";
  if (/第III群/.test(g)) return "III";
  if (/その他/.test(g)) return "other";
  return "";
}

// 第Ⅰ群 a)〜d): the 区分 cell starts with its letter. The 外国語 cell holds
// sub-labels whose text interleaves ("コミュニケーション科目b応）用外英国語語…"),
// so take the first a〜e anywhere in it. A faculty whose letters mean other
// 区分 (建築学部 A群) maps them with spec.firstGroupSections.
function firstGroupSection(section: string, spec: ImportSpec) {
  const letter = section.normalize("NFKC").match(/[a-e]/)?.[0];
  if (!letter) return "";
  if (spec.firstGroupSections) return spec.firstGroupSections[letter] ?? "";
  return letter === "e" ? "" : `I-${letter}`;
}

// 第Ⅲ群 区分 written as text ("columns" table): by the thirdGroup's `match`
// when the transcription has one, else 「A区分【コンピュータ応用】」 by its
// letter, otherwise by a thirdGroup label. Empty: セミナー・卒論 rows.
function thirdGroupSection(text: string, d: DepartmentSpec) {
  const t = nameKey(text);
  if (!t) return "";
  if (d.thirdGroup.some((a) => a.match) || d.thirdGroupCommon) {
    const is = (list?: string[]) => list?.some((m) => nameKey(m) === t);
    if (is(d.thirdGroupCommon)) return "";
    return d.thirdGroup.find((a) => is(a.match))?.section ?? "?";
  }
  const letter = t.match(/^([A-Z])区分/)?.[1];
  const hit = letter
    ? d.thirdGroup.find((a) => a.section === `III-${letter}`)
    : d.thirdGroup.find((a) => t.includes(nameKey(a.label)));
  return hit?.section ?? "?";
}

export function buildCourseMaster(
  spec: ImportSpec,
  tables: Record<string, DepartmentTable>,
) {
  const problems: string[] = [];
  const aliases = new Map(
    Object.entries(spec.aliases).map(([name, list]) => [nameKey(name), list]),
  );
  const courses: CourseMaster["courses"] = [];
  for (const [dept, d] of Object.entries(spec.departments)) {
    const table = tables[dept];
    if (!table) {
      problems.push(`${d.label}: 科目の表がありません`);
      continue;
    }
    let seq = 0;
    // A table that runs onto the next page leaves the group column of its
    // first rows blank there (建築学部まちづくり学科 2023: A群 d）・e）on p3).
    let lastGroupText = "";
    for (const { page, rows } of table.pages)
      for (const r of rows) {
        // 授業形態 is not used, but an empty one marks a stray PDF line.
        if (!r.name || !r.credits || (!r.form && r.layout !== "csv")) {
          problems.push(
            `${d.label} p${page}: 読み取れない行 ${JSON.stringify(r)}`,
          );
          continue;
        }
        if (r.group.trim()) lastGroupText = r.group;
        const group = groupOf(lastGroupText, r.section);
        const text = r.type ? `${r.section}／${r.type}` : r.section;
        if (!group) {
          problems.push(`${d.label} p${page}: 「${r.name}」の群が不明`);
          continue;
        }
        const section =
          group === "I"
            ? firstGroupSection(r.section, spec)
            : group === "III" && r.layout !== "ruled"
              ? thirdGroupSection(text, d)
              : "";
        if (group === "I" && !section)
          problems.push(`${d.label} p${page}: 「${r.name}」の区分が不明`);
        if (section === "?")
          problems.push(
            `${d.label} p${page}: 「${r.name}」の区分「${text}」が書き写しファイルの thirdGroup にありません`,
          );
        courses.push({
          id: `kgu-${dept}-${String(++seq).padStart(3, "0")}`,
          name: r.name,
          aliases: aliases.get(nameKey(r.name)) ?? [],
          credits: r.credits,
          department: dept,
          group: group as CourseMaster["courses"][number]["group"],
          ...(section ? { section } : {}),
          ...(group === "III" && r.layout === "columns" && d.tracks
            ? { sectionText: text }
            : {}),
          kind: r.kind,
          year: r.year,
          term: r.term,
          page,
        });
      }
  }
  const departments = Object.keys(spec.departments);
  const master: CourseMaster = {
    version: "1.0.0",
    note: `${spec.faculty.label}${departments.length}学科の${spec.entryYear}年度入学生用カリキュラム表（学則別表第１）から npm run import-curriculum で生成。手で編集しない。`,
    departments: Object.fromEntries(
      Object.entries(spec.departments).map(([dept, d]) => [
        dept,
        {
          label: d.label,
          source: {
            url: d.pdf.url,
            pages: pagesOf(spec, dept).courseTablePages,
            checkedAt: spec.courseTableCheckedAt,
            status: "verified" as const,
            sha256: tables[dept]?.sha256 ?? d.pdf.sha256,
          },
        },
      ]),
    ),
    courses,
  };
  return { master, problems };
}

const KIND: Record<string, Curriculum["placements"][number]["kind"]> = {
  必修: "required",
  選択必修: "selective",
  選択: "elective",
};

export const curriculumId = (spec: ImportSpec, dept: string, track?: string) =>
  `${spec.university.id}-${spec.entryYear}-${spec.faculty.id}-${dept}${track ? `-${track}` : ""}-v1`;

// The department as one コース sees it (spec.ts `tracks`), or as it is.
function departmentFor(base: DepartmentSpec, track?: string) {
  if (!base.tracks) {
    if (track) throw new Error(`${base.label}: コースはありません`);
    return { d: base, label: base.label, rulePage: undefined, info: undefined };
  }
  const t = base.tracks.find((x) => x.id === track);
  if (!t)
    throw new Error(
      `${base.label}: コース（${base.tracks.map((x) => x.id).join("・")}）を指定してください`,
    );
  const d: DepartmentSpec = {
    ...base,
    thirdGroup: t.thirdGroup ?? base.thirdGroup,
    thirdGroupCommonFirst:
      t.thirdGroupCommonFirst ?? base.thirdGroupCommonFirst,
    thirdGroupCommon: t.thirdGroupCommon ?? base.thirdGroupCommon,
    rules: [...base.rules, ...t.rules],
    unresolved: [...base.unresolved, ...t.unresolved],
  };
  return {
    d,
    label: `${base.label} ${t.label}`,
    rulePage: t.rulePage,
    info: { id: t.id, label: t.label },
  };
}

// Builds one department's curriculum. Throws when the transcription does not
// fit the table (a course name that is not there, 区分 out of order, …);
// returns warnings for numbers that look inconsistent but may be right.
export function buildCurriculum(
  spec: ImportSpec,
  dept: string,
  master: CourseMaster,
  // Only this department's table is at hand (a student's own handbook PDF),
  // so other departments' courses named in p4 注1 cannot be checked.
  options: { singleDepartment?: boolean; track?: string } = {},
) {
  const base = spec.departments[dept];
  const src = master.departments[dept]?.source;
  if (!base || !src)
    throw new Error(`${dept}: 学科が書き写しファイルにありません`);
  const { d, label, ...track } = departmentFor(base, options.track);
  const { courseTablePages, ...pages } = pagesOf(spec, dept);
  const rulePage = track.rulePage ?? pages.rulePage;
  const fail = (message: string): never => {
    throw new Error(`${label}: ${message}`);
  };
  const warnings: string[] = [];
  const source = (pages: number[]) => ({
    url: d.pdf.url,
    pages,
    checkedAt: d.checkedAt,
    status: "verified" as const,
    sha256: src.sha256,
  });
  const id = curriculumId(spec, dept, options.track);
  const rows = master.courses.filter((x) => x.department === dept);
  // "名前#2" is the second row of that name.
  const byName = (ref: string) => {
    const [name, nth] = ref.split("#");
    const hit = rows.filter((x) => nameKey(x.name) === nameKey(name));
    if (nth) {
      const x = hit[Number(nth) - 1];
      if (!x) fail(`「${name}」の${nth}件目が科目の表にありません`);
      return x;
    }
    if (hit.length !== 1)
      fail(
        `「${name}」が科目の表で${hit.length}件見つかりました（1件のはず。2件目は「${name}#2」）`,
      );
    return hit[0];
  };

  // 第Ⅲ群 区分: read from the table ("columns" layout, master.section set),
  // or split by the first course of each 区分 in table order ("ruled" layout).
  const third = rows.filter((x) => x.group === "III");
  const isThesis = (x: (typeof rows)[number]) =>
    /^(卒業論文(\(PBL\))?|卒業研究)$/.test(nameKey(x.name));
  const fromText = third.some((x) => x.section || x.sectionText);
  const starts = fromText
    ? []
    : [
        ...d.thirdGroup.map((a) => ({
          section: a.section,
          at: third.indexOf(
            byName(
              a.first ?? fail(`thirdGroup「${a.label}」の first がありません`),
            ),
          ),
        })),
        ...(d.thirdGroupCommonFirst
          ? [
              {
                section: "III-common",
                at: third.indexOf(byName(d.thirdGroupCommonFirst)),
              },
            ]
          : []),
      ];
  if (
    !fromText &&
    (starts[0].at !== 0 || starts.some((s, i) => i && s.at <= starts[i - 1].at))
  )
    fail("第Ⅲ群の区分の最初の科目が、表の順番と合いません");
  // The other コース's rows (otherTrack), its 卒業論文 included.
  const otherTrack = new Set(
    d.thirdGroup.filter((a) => a.otherTrack).map((a) => a.section),
  );
  const thirdSection = (x: (typeof rows)[number]) => {
    if (fromText) {
      // A コース reads its own 区分 from the text (the master's is the
      // department's).
      const s =
        x.sectionText === undefined
          ? (x.section ?? "")
          : thirdGroupSection(x.sectionText, d);
      if (s === "?")
        fail(
          `「${x.name}」の区分「${x.sectionText}」が thirdGroup にありません`,
        );
      return !otherTrack.has(s) && isThesis(x) ? "thesis" : s || "III-common";
    }
    const i = third.indexOf(x);
    const s = starts.filter((s) => s.at <= i).at(-1)!.section;
    return !otherTrack.has(s) && isThesis(x) ? "thesis" : s;
  };

  const areaOf = new Map<string, string>();
  for (const a of d.crossAreas)
    for (const name of a.courses) {
      const x = byName(name);
      if (x.kind !== "選択必修" || !["II-b", "III"].includes(x.group))
        fail(
          `「${a.label}」の「${name}」が第Ⅱ群b・第Ⅲ群の選択必修ではありません`,
        );
      areaOf.set(x.id, a.id);
    }

  const courses = rows.map((x) => ({
    id: x.id,
    officialCode: null,
    name: x.name,
    aliases: x.aliases,
    university: spec.university.id,
    faculty: spec.faculty.id,
    department: dept,
    source: source([x.page]),
  }));
  const all = rows.map((x) => {
    const section =
      x.group === "I"
        ? (x.section ?? "")
        : x.group === "II-a" || x.group === "II-b" || x.group === "II-c"
          ? x.group
          : x.group === "III"
            ? thirdSection(x)
            : "excluded";
    if (!section) fail(`「${x.name}」の区分を決められません`);
    const excluded = section === "excluded";
    const kind = excluded ? "excluded" : KIND[x.kind];
    if (!kind) fail(`「${x.name}」の選必種別「${x.kind}」が分かりません`);
    return {
      courseId: x.id,
      credits: x.credits,
      section,
      kind,
      eligible: !excluded,
      external: false,
      ...(areaOf.has(x.id) ? { area: areaOf.get(x.id) } : {}),
    };
  });
  // The other コース's rows: a course this コース also has is the same course
  // (a grade read as that row counts as this コース's); the rest are 選択.
  const equivalences: Curriculum["equivalences"] = [];
  const placements = all.flatMap((p, i) => {
    if (!otherTrack.has(p.section)) return [p];
    const twin = rows.findIndex(
      (y, j) =>
        !otherTrack.has(all[j].section) &&
        nameKey(y.name) === nameKey(rows[i].name),
    );
    if (twin < 0) return [{ ...p, kind: "elective" as const }];
    equivalences.push({
      from: p.courseId,
      to: rows[twin].id,
      source: source([rows[i].page]),
    });
    return [];
  });

  const special = ["II-b", ...d.thirdGroup.map((a) => a.section), "III-common"];
  const known = new Set([
    ...special,
    "I-a",
    "I-b",
    "I-c",
    "I-d",
    "I-e",
    "II-a",
    "II-c",
    "thesis",
    "external",
  ]);
  const expand = (sections: string[]) =>
    sections.flatMap((s) => {
      if (s === "@special") return special;
      if (!known.has(s)) fail(`区分「${s}」が分かりません`);
      return [s];
    });
  // Other departments' courses counted as this department's 区分 (化学系特別枠).
  for (const b of d.borrowed ?? []) {
    if (!known.has(b.section))
      fail(`「${b.label}」の区分「${b.section}」が分かりません`);
    for (const [name, label] of b.courses) {
      const x = master.courses.find(
        (m) =>
          nameKey(m.name) === nameKey(name) &&
          m.department !== dept &&
          master.departments[m.department]?.label === label &&
          ["II-b", "III"].includes(m.group),
      );
      if (!x) {
        if (options.singleDepartment) continue;
        return fail(
          `「${b.label}」の「${name}」が${label}の第Ⅱ群b・第Ⅲ群にありません`,
        );
      }
      if (courses.some((y) => y.id === `external:${x.id}`)) continue;
      courses.push({
        id: `external:${x.id}`,
        officialCode: null,
        name: x.name,
        aliases: x.aliases,
        university: spec.university.id,
        faculty: spec.faculty.id,
        department: x.department,
        source: {
          ...master.departments[x.department].source,
          pages: [x.page],
          status: "verified",
        },
      });
      placements.push({
        courseId: `external:${x.id}`,
        credits: x.credits,
        section: b.section,
        kind: "elective",
        eligible: true,
        external: true,
        area: b.id,
      });
    }
  }
  const sum = (ps: typeof placements) =>
    ps.reduce((a, p) => a + Math.round(Number(p.credits) * 100), 0) / 100;

  // A course a rule names, as this コース places it.
  const own = (name: string) => {
    const x = byName(name).id;
    const to = equivalences.find((e) => e.from === x)?.to ?? x;
    if (!placements.some((p) => p.courseId === to))
      fail(`「${name}」は判定に数えない科目です`);
    return to;
  };
  const expression = (r: RuleSpec, cell: RuleCell | boolean): Expression => {
    if (r.type === "allRequired")
      return {
        type: "allCourses",
        courseIds: placements
          .filter((p) => p.kind === "required")
          .map((p) => p.courseId),
      };
    if (r.type === "courses")
      return {
        type: "allCourses",
        courseIds: r.courses.map((n) => own(n)),
      };
    if (r.type === "count")
      return {
        type: "count",
        minimum: Number(cell),
        selector: { courseIds: r.courses.map((n) => own(n)) },
      };
    const c = typeof cell === "object" ? cell : { minimum: String(cell) };
    const sections = c.sections ?? r.sections;
    const kinds = c.kinds ?? r.kinds;
    const selector: Selector = {
      ...(sections ? { sections: expand(sections) } : {}),
      ...(kinds ? { kinds } : {}),
      ...(r.areas ? { areas: r.areas } : {}),
      ...(r.courses ? { courseIds: r.courses.map((n) => own(n)) } : {}),
    };
    for (const a of r.areas ?? [])
      if (
        !d.crossAreas.some((x) => x.id === a) &&
        !d.borrowed?.some((x) => x.id === a)
      )
        fail(`「${r.label}」の areas「${a}」が crossAreas にありません`);
    return { type: "credits", minimum: c.minimum, selector };
  };
  const rulesFor = (
    assessment: "graduation" | "thesis-entry" | "progression",
    column: "graduation" | "thesisEntry" | "progression",
    prefix: string,
  ) =>
    d.rules.flatMap((r) => {
      const cell = r[column];
      if (cell === undefined || cell === false) return [];
      return [
        {
          id: `${id}-${prefix}${r.id}`,
          curriculumId: id,
          entryYear: spec.entryYear,
          department: dept,
          assessment,
          label: r.label,
          // The list of 必修 courses comes from the course table, not only p4.
          source: source(
            r.type === "allRequired"
              ? [...courseTablePages, rulePage]
              : [rulePage],
          ),
          expression: expression(r, cell),
        },
      ];
    });
  const rules = [
    ...rulesFor("graduation", "graduation", ""),
    ...rulesFor("thesis-entry", "thesisEntry", "entry-"),
    ...rulesFor("progression", "progression", "progress-"),
  ];
  if (!rules.some((r) => r.id === `${id}-total`))
    fail("id が total のルール（卒業に必要な合計単位）がありません");

  // A 必修 minimum should equal the 必修 credits the table lists in those 区分.
  for (const r of rules) {
    const e = r.expression;
    if (e.type !== "credits" || e.selector.kinds?.join() !== "required")
      continue;
    if (r.assessment !== "graduation") continue;
    const listed = sum(
      placements.filter(
        (p) =>
          p.kind === "required" &&
          (!e.selector.sections || e.selector.sections.includes(p.section)),
      ),
    );
    if (listed !== Number(e.minimum))
      warnings.push(
        `${label}「${r.label}」：条件は${e.minimum}単位、表の必修科目の合計は${listed}単位`,
      );
  }

  // p4 注1 names courses of other departments' 第Ⅱ群b・第Ⅲ群.
  const unknown = d.excludedSimilar.filter(
    ([name, label]) =>
      !master.courses.some(
        (x) =>
          nameKey(x.name) === nameKey(name) &&
          master.departments[x.department].label === label &&
          x.department !== dept &&
          ["II-b", "III"].includes(x.group),
      ),
  );
  if (unknown.length && !options.singleDepartment)
    fail(
      `類似科目が他学科の第Ⅱ群b・第Ⅲ群にありません: ${unknown.map(([n, l]) => `${n}（${l}）`).join("、")}`,
    );

  const curriculum: Curriculum = {
    id,
    university: spec.university.id,
    faculty: spec.faculty.id,
    department: dept,
    entryYear: spec.entryYear,
    label: `${spec.university.label}・${spec.entryYear}年度入学・${spec.faculty.label}${label}`,
    version: "1.0.0",
    publicationYear: null,
    revisionYear: null,
    publicationYearNote: spec.publicationYearNote,
    applicability: `通常の${spec.entryYear}年度入学。編入・転学科・特例は別途確認。判定時所属が${label}であること。`,
    releaseStatus: "verified",
    ...(spec.aiRead ? { automatic: true } : {}),
    ...(track.info ? { track: track.info } : {}),
    ...(d.thesisEntryName ? { thesisEntryName: d.thesisEntryName } : {}),
    ...(spec.groupNames ? { groupNames: spec.groupNames } : {}),
    source: source([...courseTablePages, rulePage]),
    sectionLabels: Object.fromEntries(
      d.thirdGroup.map((a) => [
        a.section,
        a.otherTrack ? a.label : `専門 ${a.label}`,
      ]),
    ),
    courses,
    placements,
    equivalences,
    caps: [
      ...(spec.facultyQuota
        ? [
            {
              id: `other-department-${spec.facultyQuota}`,
              maximum: spec.facultyQuota,
              selector: { external: true },
              source: source([rulePage]),
            },
          ]
        : []),
      // A 区分 cap that already holds the borrowed courses (「化学系特別枠を
      // 含め、最大8単位」) makes their own cap redundant (caps may not overlap).
      ...(d.borrowed ?? [])
        .filter(
          (b) =>
            !d.caps?.some(
              (x) =>
                x.sections.includes(b.section) &&
                Number(x.maximum) <= Number(b.maximum),
            ),
        )
        .map((b) => ({
          id: b.id,
          maximum: b.maximum,
          selector: { areas: [b.id] },
          source: source([rulePage]),
        })),
      ...(d.caps ?? []).map((x) => ({
        id: x.id,
        maximum: x.maximum,
        selector: { sections: expand(x.sections) },
        source: source([rulePage]),
      })),
    ],
    rules,
    externalConditions: spec.externalConditions,
    unresolved: d.unresolved,
    excludedExternal: d.excludedSimilar.map(([name, department]) => ({
      name,
      department,
    })),
    totalRuleId: `${id}-total`,
  };
  return { curriculum, warnings };
}
