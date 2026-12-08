import { z } from "zod";
import { decimal } from "../domain/schema";

// The transcription file (curricula/<faculty>/<entry year>.json): everything a
// person reads off the official handbook PDF that cannot be read automatically.
// The course table itself (p2・p3) is read from the PDF by courseTable.ts.
// How to fill it in: docs/adding-a-year.md.

// One cell of the 進級・卒業条件表: a minimum ("71"), or a minimum whose
// selector differs from the row's (e.g. 卒論着手 counts only 必修).
// sumOf: a minimum that is not printed as such but added up from numbers that
// are (専門科目Ⅰ 必修13＋選択必修9 → 22): the parts, so a check can find each
// on the page (aiRead.ts numbersNotOnPage).
const cellSchema = z.union([
  decimal,
  z
    .object({
      minimum: decimal,
      sections: z.array(z.string()).optional(),
      kinds: z.array(z.string()).optional(),
      sumOf: z.array(decimal).min(2).optional(),
    })
    .strict(),
]);
export type RuleCell = z.infer<typeof cellSchema>;

const creditsRuleSchema = z
  .object({
    id: z.string(),
    type: z.literal("credits").optional(),
    label: z.string(),
    // Section ids (I-a, II-b, III-A, thesis, external, …). "@special" stands for
    // 第Ⅱ群b＋第Ⅲ群 (卒論以外): II-b, every thirdGroup section and III-common.
    sections: z.array(z.string()).optional(),
    kinds: z.array(z.enum(["required", "selective", "elective"])).optional(),
    areas: z.array(z.string()).optional(),
    // Only these courses count (「化学及び演習Ⅰ…のうちから3単位以上」). A name
    // that is in the table more than once takes "#2" for its second row.
    courses: z.array(z.string()).min(1).optional(),
    graduation: cellSchema.optional(),
    thesisEntry: cellSchema.optional(),
    // 「3年次科目履修条件」の列（工学部など）.
    progression: cellSchema.optional(),
  })
  .strict();
// Every 必修 course of the curriculum (the 必修 column of p2・p3).
const allRequiredRuleSchema = z
  .object({
    id: z.string(),
    type: z.literal("allRequired"),
    label: z.string(),
    graduation: z.boolean().optional(),
    thesisEntry: z.boolean().optional(),
    progression: z.boolean().optional(),
  })
  .strict();
// Named courses that must all be earned (e.g. p4 注2 の実験・セミナー).
const coursesRuleSchema = z
  .object({
    id: z.string(),
    type: z.literal("courses"),
    label: z.string(),
    courses: z.array(z.string()).min(1),
    graduation: z.boolean().optional(),
    thesisEntry: z.boolean().optional(),
    progression: z.boolean().optional(),
  })
  .strict();
// 「…4科目中3科目以上」: how many of the named courses must be earned.
const countCell = z.string().regex(/^\d+$/);
const countRuleSchema = z
  .object({
    id: z.string(),
    type: z.literal("count"),
    label: z.string(),
    courses: z.array(z.string()).min(1),
    graduation: countCell.optional(),
    thesisEntry: countCell.optional(),
    progression: countCell.optional(),
  })
  .strict();
const ruleSchema = z.union([
  creditsRuleSchema,
  allRequiredRuleSchema,
  coursesRuleSchema,
  countRuleSchema,
]);
export type RuleSpec = z.infer<typeof ruleSchema>;

const thirdGroupSchema = z
  .object({
    section: z.string(),
    // "名前#2": the second row of that name (a table that lists a course
    // once per コース).
    first: z.string().optional(),
    label: z.string(),
    // "columns" table (2026〜) where the name alone does not tell the 区分
    // (工学部): the table's 科目区分, or 「科目区分／科目種類」, of its rows.
    match: z.array(z.string()).min(1).optional(),
    // The other コース's own courses (a department with tracks). A course also
    // in this コース is the same course; the rest count as 選択 of 第Ⅲ群.
    otherTrack: z.boolean().optional(),
  })
  .strict();
const departmentSchema = z
  .object({
    label: z.string(),
    pdf: z
      .object({
        url: z.url(),
        // Empty until the file is first imported; the importer prints the hash.
        sha256: z.string().regex(/^([0-9a-f]{64})?$/),
      })
      .strict(),
    checkedAt: z.string(),
    // A spreadsheet (CSV) of the course table to use instead of reading the
    // PDF's table, relative to this file. For a year whose PDF table cannot be
    // read automatically (docs/adding-a-year.md).
    courseTableCsv: z.string().optional(),
    // The course table as rows in the reader's own form (tableJson.ts),
    // relative to this file: written when Claude copied a table that the
    // program could not read (scripts/ai-read-table.mjs).
    courseTableJson: z.string().optional(),
    // When this department's PDF has the tables on other pages than the
    // faculty's (2026年度版: 情報通信工学科 is one page later).
    pages: z
      .object({
        courseTable: z.array(z.number().int().positive()).min(1),
        rule: z.number().int().positive(),
      })
      .strict()
      .optional(),
    // 第Ⅲ群 区分 (III-A …) and its name. In the "ruled" table (2024・2025) the
    // 区分 cell cannot be read, so `first` names the first course of each 区分
    // in table order. In the "columns" table (2026〜) the 区分 is read from the
    // text (「A区分【…】」 or the name), and `first` is not needed.
    thirdGroup: z.array(thirdGroupSchema).min(1),
    // "ruled" table only: first course of the 第Ⅲ群 rows after the 区分
    // (セミナー・実験など).
    thirdGroupCommonFirst: z.string().optional(),
    // With `match`: the 科目区分 (or 「科目区分／科目種類」) of the 第Ⅲ群 rows
    // after the 区分 (卒論・実験など).
    thirdGroupCommon: z.array(z.string()).optional(),
    // Groups of 選択必修 courses that cut across 区分 (情報通信工学科 p4 注3).
    crossAreas: z.array(
      z
        .object({
          id: z.string(),
          label: z.string(),
          courses: z.array(z.string()).min(1),
        })
        .strict(),
    ),
    // Other departments' courses this department counts as its own 区分
    // (先進工学部の化学系特別枠), up to `maximum` credits:
    // [course name, offering department label].
    borrowed: z
      .array(
        z
          .object({
            id: z.string().regex(/^[a-z0-9-]+$/),
            label: z.string(),
            section: z.string(),
            maximum: decimal,
            courses: z.array(z.tuple([z.string(), z.string()])).min(1),
          })
          .strict(),
      )
      .optional(),
    // 「B群は8単位まで算入できる」: the most credits these 区分 count, in every
    // condition (borrowed courses placed there included).
    caps: z
      .array(
        z
          .object({
            id: z.string().regex(/^[a-z0-9-]+$/),
            sections: z.array(z.string()).min(1),
            maximum: decimal,
          })
          .strict(),
      )
      .optional(),
    // p4 注1: [course name, offering department label] never counted in the 学部枠.
    excludedSimilar: z.array(z.tuple([z.string(), z.string()])),
    rules: z.array(ruleSchema),
    unresolved: z.array(z.string()),
    // 条件表の2つ目の列が卒業論文の着手でないとき、着手するもの
    // （機械理工学科「創造工学セミナーⅡ」）.
    thesisEntryName: z.string().optional(),
    // コース (機械工学科のエコエネルギー／メカノデザイン など): one curriculum
    // each. A track's thirdGroup and thirdGroupCommonFirst replace the
    // department's; its rules and unresolved are added to the department's.
    tracks: z
      .array(
        z
          .object({
            id: z.string().regex(/^[a-z0-9]+$/),
            label: z.string(),
            // This コース's 進級・卒業条件表, when it has its own page.
            rulePage: z.number().int().positive().optional(),
            thirdGroup: z.array(thirdGroupSchema).min(1).optional(),
            thirdGroupCommonFirst: z.string().optional(),
            thirdGroupCommon: z.array(z.string()).optional(),
            rules: z.array(ruleSchema),
            unresolved: z.array(z.string()),
          })
          .strict(),
      )
      .min(2)
      .optional(),
  })
  .strict();
export type DepartmentSpec = z.infer<typeof departmentSchema>;

export const importSpecSchema = z
  .object({
    $comment: z.string().optional(),
    university: z.object({ id: z.string(), label: z.string() }).strict(),
    faculty: z.object({ id: z.string(), label: z.string() }).strict(),
    entryYear: z.number().int(),
    handbookPage: z.url(),
    courseTablePages: z.array(z.number().int().positive()).min(1),
    rulePage: z.number().int().positive(),
    courseTableCheckedAt: z.string(),
    publicationYearNote: z.string(),
    // Set when Claude read the 進級・卒業条件表 (scripts/auto-handbook.mjs) and
    // no person has checked it yet: the site says so with the results. A person
    // who checks the file against the PDF removes it.
    aiRead: z
      .object({ model: z.string(), readAt: z.string() })
      .strict()
      .optional(),
    // Abbreviations Ku-port prints instead of the official course name.
    aliases: z.record(z.string(), z.array(z.string())),
    // 学部枠: other departments' courses counted up to this many credits. None
    // (工学部): other departments' courses are not counted.
    facultyQuota: decimal.optional(),
    // 群の名前と区分が情報学部と違う学部（建築学部：A群 総合教育 a〜e・B群 専門）。
    // firstGroupSections: A群（第Ⅰ群にあたる群）の a〜e を、どの区分として数えるか
    // （建築学部 b）自然科学系 → I-e、c）外国語 → I-b …）。省略時は a〜d → I-a〜I-d。
    // groupNames: 画面に出す群の名前（{"I": "A群", "II": "B群", "III": "B群"}）。
    firstGroupSections: z
      .record(
        z.string().regex(/^[a-e]$/),
        z.enum(["I-a", "I-b", "I-c", "I-d", "I-e"]),
      )
      .optional(),
    groupNames: z
      .object({ I: z.string(), II: z.string(), III: z.string() })
      .strict()
      .optional(),
    externalConditions: z.array(z.string()),
    departments: z.record(z.string(), departmentSchema),
  })
  .strict();
export type ImportSpec = z.infer<typeof importSpecSchema>;

// The pages of a department's curriculum table and 進級・卒業条件表.
export function pagesOf(spec: ImportSpec, dept: string) {
  const own = spec.departments[dept]?.pages;
  return {
    courseTablePages: own?.courseTable ?? spec.courseTablePages,
    rulePage: own?.rule ?? spec.rulePage,
  };
}

// The curricula of one transcription file: one per department, or one per
// コース of a department with tracks.
export function variantsOf(
  spec: ImportSpec,
): { dept: string; track?: string; key: string }[] {
  return Object.entries(spec.departments).flatMap(([dept, d]) =>
    d.tracks
      ? d.tracks.map((t) => ({ dept, track: t.id, key: `${dept}-${t.id}` }))
      : [{ dept, key: dept }],
  );
}

export const parseImportSpec = (input: unknown) =>
  importSpecSchema.parse(input);
