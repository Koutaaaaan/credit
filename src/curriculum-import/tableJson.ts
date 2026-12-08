// A department's course table (学則別表第１) as JSON rows, in the same form the
// PDF reader gives them (courseTable.ts). Used when the program cannot read a
// PDF's table: Claude copies it (scripts/ai-read-table.mjs), the copy is
// checked, and the transcription file points at it with `courseTableJson`.
import { z } from "zod";
import type { TableRow } from "./courseTable";

const rowSchema = z
  .object({
    name: z.string(),
    kind: z.string(),
    form: z.string(),
    year: z.string(),
    term: z.string(),
    credits: z.string(),
    group: z.string(),
    section: z.string(),
    type: z.string().optional(),
    layout: z.enum(["ruled", "columns"]),
  })
  .strict();
export const tableJsonSchema = z
  .object({
    $comment: z.string().optional(),
    pages: z.array(
      z
        .object({ page: z.number().int().positive(), rows: z.array(rowSchema) })
        .strict(),
    ),
  })
  .strict();

export function readCourseTableJson(text: string): {
  page: number;
  rows: TableRow[];
}[] {
  return tableJsonSchema.parse(JSON.parse(text)).pages;
}

// What Claude answers for one page of the table: every course row, with the
// merged cells (群・科目区分・科目種類・学年…) written on every row.
export const aiTablePageSchema = z
  .object({
    rows: z.array(
      z
        .object({
          group: z.string(),
          section: z.string(),
          type: z.string(),
          name: z.string(),
          kind: z.string(),
          form: z.string(),
          year: z.string(),
          term: z.string(),
          credits: z.string(),
        })
        .strict(),
    ),
  })
  .strict();
export type AiTablePage = z.infer<typeof aiTablePageSchema>;

export const toTableRows = (
  page: AiTablePage,
  layout: TableRow["layout"] & ("ruled" | "columns"),
): TableRow[] =>
  page.rows.map(({ type, ...r }) => ({
    ...r,
    ...(type ? { type } : {}),
    layout,
  }));

const key = (s: string) => s.normalize("NFKC").replace(/\s+/g, "");
const rowText = (r: TableRow) =>
  [
    r.group,
    r.section,
    r.type ?? "",
    r.name,
    r.kind,
    r.form,
    r.year,
    r.term,
    r.credits,
  ]
    .map(key)
    .join(" | ");

// What differs between two copies of one page, in words. Empty when both have
// the same rows in the same order.
export function compareTableRows(
  a: TableRow[],
  b: TableRow[],
  [na, nb]: [string, string] = ["1回目", "2回目"],
) {
  const out: string[] = [];
  const n = Math.max(a.length, b.length);
  if (a.length !== b.length)
    out.push(`行の数：${na} ${a.length}行／${nb} ${b.length}行`);
  for (let i = 0; i < n && out.length < 20; i++) {
    const x = a[i] ? rowText(a[i]) : "なし";
    const y = b[i] ? rowText(b[i]) : "なし";
    if (x !== y) out.push(`${i + 1}行目：${na}「${x}」／${nb}「${y}」`);
  }
  return out;
}

// The form of an answer (別の学部の表の行).
const SAMPLE: TableRow[] = [
  {
    group: "【第Ⅰ群】総合教育科目",
    section: "b）言語コミュニケーション科目",
    name: "Basic Communication I",
    kind: "必修",
    form: "演習",
    year: "1",
    term: "前期",
    credits: "1",
    layout: "columns",
  },
  {
    group: "【第Ⅲ群】専門科目",
    section: "A群",
    type: "実験系",
    name: "化学実験Ⅰ",
    kind: "必修",
    form: "実験",
    year: "2",
    term: "前期",
    credits: "1.5",
    layout: "columns",
  },
];

// What Claude is asked for one page. The page image goes next to it.
export function buildTablePrompt(input: {
  facultyLabel: string;
  departmentLabel: string;
  entryYear: number;
  page: number;
  pageText: string;
  // A few rows of a table as the reader gave them: the form of the answer.
  example?: TableRow[];
}) {
  const example = (input.example ?? SAMPLE).slice(0, 12).map((r) => ({
    group: r.group,
    section: r.section,
    type: r.type ?? "",
    name: r.name,
    kind: r.kind,
    form: r.form,
    year: r.year,
    term: r.term,
    credits: r.credits,
  }));
  return `あなたは大学の学生便覧から、卒業判定プログラム用のデータを書き写す担当です。
対象：${input.facultyLabel}${input.departmentLabel}（${input.entryYear}年度入学生用）のカリキュラム表（学則別表第１）、p${input.page}

添付の画像はこの1ページです。表の科目を、上から順に1行ずつ、決められた形のJSONで書き写してください。

# 書き方
- rows：科目1つが1件。表の上から順に。見出しの行、合計の行、注記だけの行は書かない。
- group：群（例「【第Ⅰ群】総合教育科目」「【Ａ群】総合教育科目」「その他」）。結合されたセルも、その範囲のすべての行に書く。
- section：科目区分（例「a）総合文化科目」「A群」）。なければ ""。結合されたセルもすべての行に書く。
- type：科目種類（例「共通科目」「実験系」）。その列がない表や、空欄なら ""。
- name：科目名。表に印刷されたとおり（ローマ数字・括弧・記号もそのまま）。
- kind：選必種別（「必修」「選択必修」「選択」）。空欄なら ""。
- form：授業形態（「講義」「演習」「実験」「実習」など）。
- year：配当学年（「1」「2」「1年または2年」など、印刷されたとおり）。
- term：履修期（「前期」「後期」「通年」「1Q」「集中」など）。空欄なら ""。
- credits：単位数（"2"、"1.5"）。

# 大事なこと
- 画像に書いてあることだけを書く。推測で科目や数字を作らない。
- 1行も飛ばさない。同じ名前の科目が2回あれば2回とも書く。

# このページの文字（PDFから取り出したもの。並びが崩れていることがあるので、画像を正としてください）
${input.pageText}

# 例：別の表の何行か（答えの形の参考。中身は写さない）
${JSON.stringify(example, null, 2)}
`;
}
