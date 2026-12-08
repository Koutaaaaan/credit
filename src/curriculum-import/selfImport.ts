// A student whose entry year has no data imports the rules from their own
// handbook PDF and judges for reference (参考). The course table is read from
// the PDF; the numbers of the 進級・卒業条件表 start from the latest imported
// year of the same department and the student checks them against the PDF.
// Nothing leaves the browser. Pure functions; the PDF work is in pdf/handbook.ts.
import { validateCourseMaster, type CourseMaster } from "../domain/master";
import type { Curriculum } from "../domain/schema";
import { validateCurriculum } from "../domain/validate";
import {
  buildCourseMaster,
  buildCurriculum,
  nameKey,
  type DepartmentTable,
} from "./build";
import type { TableRow } from "./courseTable";
import { parseImportSpec, type ImportSpec, type RuleSpec } from "./spec";

// Where students find their handbook (every year's PDFs are listed there).
export const HANDBOOK_INDEX =
  "https://www.kogakuin.ac.jp/student/syllabus_binran/binran.html";

const specs = Object.values(
  import.meta.glob<unknown>("../../curricula/*/*.json", {
    eager: true,
    import: "default",
  }),
).map(parseImportSpec);

// The transcription of the latest imported year that has this department.
export function templateSpec(faculty: string, dept: string) {
  return specs
    .filter((s) => s.faculty.id === faculty && s.departments[dept])
    .sort((a, b) => b.entryYear - a.entryYear)[0];
}

// The text items of one handbook page, as pdf.js gives them.
export interface HandbookPage {
  page: number;
  items: { str: string }[];
}

// Which pages hold the curriculum table and the 進級・卒業条件表. The table's
// header cells are matched exactly, so a sentence that merely mentions
// 「カリキュラム表」 or 「単位数」 (2026年度版 p10) does not count.
export function findHandbookPages(pages: HandbookPage[]) {
  const tablePages: number[] = [];
  const ruleCandidates: { page: number; titled: boolean }[] = [];
  for (const p of pages) {
    // 「科 目 名」: some PDFs space every character (環境化学科 2026).
    const cells = new Set(p.items.map((i) => i.str.replace(/\s+/g, "")));
    const text = p.items
      .map((i) => i.str)
      .join("")
      .normalize("NFKC")
      .replace(/\s+/g, "");
    if (
      cells.has("単位数") &&
      (cells.has("授業科目") || (cells.has("科目名") && cells.has("科目区分")))
    )
      tablePages.push(p.page);
    // The table page is titled 「…進級・卒業条件表(2026年度入学生用)」; a table
    // of contents also names it, so a titled page wins, then the last mention.
    if (/進級.?卒業条件表/.test(text))
      ruleCandidates.push({
        page: p.page,
        titled: /進級.?卒業条件表\(?\d{4}年度入学生用/.test(text),
      });
  }
  const rulePage = (
    ruleCandidates.find((c) => c.titled) ?? ruleCandidates.at(-1)
  )?.page;
  // Every titled one: a department with コース can have one per コース
  // (機械システム工学科 基礎工学コース・総合工学コース).
  const rulePages = ruleCandidates.filter((c) => c.titled).map((c) => c.page);
  return { tablePages, rulePage, rulePages };
}

// 「…コンピュータ科学科進級・卒業条件表(2026年度入学生用)」: whose rules these are.
export function handbookTitle(text: string, departments: string[]) {
  const t = text.normalize("NFKC").replace(/\s+/g, "");
  const year = t.match(/(\d{4})年度入学生用/)?.[1];
  // The page names other departments too (学部枠 notes): the title's is the
  // one right before 「進級・卒業条件表」.
  const title = t.search(/進級.?卒業条件表/);
  const before = title >= 0 ? t.slice(0, title) : t;
  const department = departments
    .map((d) => ({ d, at: before.lastIndexOf(d) }))
    .filter((x) => x.at >= 0)
    .sort((a, b) => b.at - a.at)[0]?.d;
  return { entryYear: year ? Number(year) : undefined, department };
}

// 第Ⅲ群 区分 written in the table (2026年度版〜): 「A区分【コンピュータ応用】」.
function thirdGroupFromTable(rows: TableRow[]) {
  const found = new Map<string, string>();
  for (const r of rows) {
    if (r.layout === "ruled") continue;
    const m = nameKey(r.section).match(/^([A-Z])区分(?:【(.+?)】)?/);
    if (m && /第III群/.test(r.group.normalize("NFKC")))
      found.set(`III-${m[1]}`, m[2] ?? m[1]);
  }
  return [...found]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([section, label]) => ({ section, label }));
}

// The student's starting point: the template's department with this PDF's
// pages, 第Ⅲ群 区分 and the rules to check. Rules and course groups that name
// something the new table does not have are left out, and listed in `notes`.
export function draftSelfSpec(
  template: ImportSpec,
  dept: string,
  entryYear: number,
  table: { page: number; rows: TableRow[] }[],
  rulePage: number,
) {
  const rows = table.flatMap((p) => p.rows);
  const names = new Set(rows.map((r) => nameKey(r.name)));
  const base = template.departments[dept];
  const fromTable = thirdGroupFromTable(rows);
  const thirdGroup = fromTable.length ? fromTable : base.thirdGroup;
  const sections = new Set(thirdGroup.map((a) => a.section));
  const notes: string[] = [];
  const crossAreas = base.crossAreas.filter((a) => {
    const ok = a.courses.every((n) => names.has(nameKey(n)));
    if (!ok) notes.push(`「${a.label}」のまとまり（科目名が表と合わないため）`);
    return ok;
  });
  const areas = new Set(crossAreas.map((a) => a.id));
  // Names of 第Ⅰ群 a)〜d) as the new table writes them ("columns" layout only:
  // in the ruled table the 区分 cell's text is interleaved).
  const firstGroupNames = new Map<string, string>();
  for (const r of rows) {
    const m = nameKey(r.section).match(/^([a-d])\)(.+科目)$/);
    if (r.layout !== "ruled" && m && /第I群/.test(r.group.normalize("NFKC")))
      firstGroupNames.set(`I-${m[1]}`, m[2]);
  }
  const firstGroupLabel =
    /^(総合文化|外国語|保健体育|キャリア支援|言語コミュニケーション).*科目$/;
  const rules = base.rules
    .map((r): RuleSpec => {
      // A 区分 label follows the new table's name (e.g. 「III-A 選択必修」).
      if (r.type === undefined || r.type === "credits") {
        const third = r.sections?.length === 1 ? r.sections[0] : "";
        const a = thirdGroup.find((x) => x.section === third);
        if (a && /選択必修$/.test(r.label))
          return { ...r, label: `${a.label} 選択必修` };
        // 第Ⅰ群 a)〜d) renamed in the new table (外国語科目 → 言語コミュニケーション科目).
        const renamed = third && firstGroupNames.get(third);
        const old = renamed && r.label.match(/^(.+?科目)/)?.[1];
        if (renamed && old && old !== renamed && firstGroupLabel.test(old))
          return { ...r, label: r.label.replace(old, renamed) };
      }
      return r;
    })
    .filter((r) => {
      const ok =
        r.type === "courses" || r.type === "count"
          ? r.courses.every((n) => names.has(nameKey(n)))
          : r.type === "allRequired"
            ? true
            : (r.sections ?? []).every(
                (s) => !/^III-[A-Z]$/.test(s) || sections.has(s),
              ) && (r.areas ?? []).every((a) => areas.has(a));
      if (!ok)
        notes.push(`「${r.label}」の条件（表にない科目・区分を含むため）`);
      return ok;
    });
  const spec: ImportSpec = {
    ...template,
    entryYear,
    courseTablePages: table.map((p) => p.page),
    rulePage,
    courseTableCheckedAt: new Date().toISOString().slice(0, 10),
    publicationYearNote: "本人が便覧PDFから取り込んだもの（参考）。",
    aiRead: undefined,
    departments: {
      [dept]: {
        ...base,
        pdf: { url: HANDBOOK_INDEX, sha256: "" },
        checkedAt: new Date().toISOString().slice(0, 10),
        thirdGroup: fromTable.length
          ? thirdGroup
          : base.thirdGroup.map((a) => ({ ...a })),
        thirdGroupCommonFirst: fromTable.length
          ? undefined
          : base.thirdGroupCommonFirst,
        courseTableCsv: undefined,
        crossAreas,
        rules,
        unresolved: [
          "本人が便覧PDFから取り込んだ条件です。大学・このサイトが確認したものではありません（参考）。",
          "他学科の科目（学部枠）と類似科目は、この便覧だけでは確認できません。他学科の科目は要確認になります。",
        ],
      },
    },
  };
  return { spec, notes };
}

// Builds the curriculum from the (checked) draft. Throws in plain words when
// the table and the rules do not fit together.
export function buildSelfCurriculum(
  spec: ImportSpec,
  dept: string,
  table: DepartmentTable,
) {
  const { master, problems } = buildCourseMaster(spec, { [dept]: table });
  if (problems.length)
    throw new Error(
      `科目の表を読み取れない行があります（${problems.length}件）。例：${problems[0]}`,
    );
  const { curriculum, warnings } = buildCurriculum(spec, dept, master, {
    singleDepartment: true,
  });
  // A separate id, so it is never taken for official data; rule ids follow
  // it because screens read a rule's kind from the part after the id.
  const id = `self-${curriculum.id}`;
  const rename = (ruleId: string) => `self-${ruleId}`;
  const self: Curriculum = {
    ...curriculum,
    id,
    label: `${curriculum.label}（本人が便覧から取り込み・参考）`,
    rules: curriculum.rules.map((r) => ({
      ...r,
      id: rename(r.id),
      curriculumId: id,
    })),
    totalRuleId: rename(curriculum.totalRuleId),
  };
  return {
    curriculum: validateCurriculum(self),
    master: validateCourseMaster(master),
    warnings,
  };
}

export type SelfImported = { curriculum: Curriculum; master: CourseMaster };
