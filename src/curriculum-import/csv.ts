// The course table as a spreadsheet (CSV, opens in Excel): the way to import a
// year whose PDF table cannot be read automatically, without programming.
// Export the previous year's table, fix what changed while looking at the PDF,
// and point the department's `courseTableCsv` at the file
// (docs/adding-a-year.md). The same checks run as for a table read from a PDF.
import type { CourseMaster } from "../domain/master";
import type { Curriculum } from "../domain/schema";
import type { TableRow } from "./courseTable";

export const CSV_COLUMNS = [
  "科目名",
  "単位数",
  "選必種別",
  "群",
  "区分",
  "学年",
  "履修期",
  "ページ",
] as const;

const GROUP_LABEL: Record<string, string> = {
  I: "第Ⅰ群",
  "II-a": "第Ⅱ群",
  "II-b": "第Ⅱ群",
  "II-c": "第Ⅱ群",
  III: "第Ⅲ群",
  other: "その他",
};

const quote = (v: string) =>
  /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;

// One department's course table, from the built data (so the 第Ⅲ群 区分 is the
// one actually used, whatever the PDF layout was).
export function exportCourseTableCsv(
  master: CourseMaster,
  curriculum: Curriculum,
) {
  const placement = new Map(curriculum.placements.map((p) => [p.courseId, p]));
  const lines = [CSV_COLUMNS.join(",")];
  for (const x of master.courses) {
    if (x.department !== curriculum.department) continue;
    const section = placement.get(x.id)?.section ?? "";
    const area =
      x.group === "I"
        ? (x.section ?? "").replace(/^I-/, "")
        : x.group === "II-a"
          ? "a"
          : x.group === "II-b"
            ? "b"
            : x.group === "II-c"
              ? "c"
              : /^III-[A-Z]$/.test(section)
                ? section.slice(4)
                : "";
    lines.push(
      [
        x.name,
        x.credits,
        x.kind,
        GROUP_LABEL[x.group],
        area,
        x.year,
        x.term,
        String(x.page),
      ]
        .map(quote)
        .join(","),
    );
  }
  // BOM: Excel opens a UTF-8 file without it as Shift_JIS and garbles Japanese.
  return "﻿" + lines.join("\r\n") + "\r\n";
}

function parseCsv(text: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const s = text.replace(/^﻿/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cell += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell || row.length) rows.push([...row, cell]);
  return rows.filter((r) => r.some((c) => c.trim()));
}

const KINDS = new Set(["必修", "選択必修", "選択"]);

// Reads an exported (and hand-edited) course table back into table rows.
// Throws with the line number of the first cell that cannot be right.
export function readCourseTableCsv(text: string) {
  const [header, ...body] = parseCsv(text);
  const index = Object.fromEntries(
    CSV_COLUMNS.map((c) => [c, header?.findIndex((h) => h.trim() === c) ?? -1]),
  );
  const missing = CSV_COLUMNS.filter(
    (c) => index[c] < 0 && c !== "学年" && c !== "履修期" && c !== "ページ",
  );
  if (missing.length)
    throw new Error(`CSVの1行目に列「${missing.join("」「")}」がありません`);
  const pages = new Map<number, TableRow[]>();
  body.forEach((cells, i) => {
    const line = i + 2;
    const get = (c: (typeof CSV_COLUMNS)[number]) =>
      index[c] < 0 ? "" : (cells[index[c]] ?? "").trim();
    const fail = (message: string): never => {
      throw new Error(`CSVの${line}行目: ${message}`);
    };
    const name = get("科目名");
    const credits = get("単位数").normalize("NFKC");
    const kind = get("選必種別");
    const group = get("群").normalize("NFKC");
    const area = get("区分").normalize("NFKC");
    if (!name) fail("科目名が空です");
    if (!/^\d+(\.\d{1,2})?$/.test(credits))
      fail(`単位数「${credits}」は数字で書いてください`);
    const groups: Record<string, string> = {
      第I群: "第Ⅰ群",
      第II群: "第Ⅱ群",
      第III群: "第Ⅲ群",
      その他: "その他",
    };
    const g =
      groups[group] ??
      fail(
        `群「${group}」は 第Ⅰ群・第Ⅱ群・第Ⅲ群・その他 のどれかにしてください`,
      );
    // 「その他」（卒業単位に入らない科目）は表でも選必種別が空のことがある。
    if (!KINDS.has(kind) && !(g === "その他" && kind === ""))
      fail(`選必種別「${kind}」は 必修・選択必修・選択 のどれかにしてください`);
    const section =
      g === "第Ⅰ群"
        ? /^[a-d]$/.test(area)
          ? `${area})`
          : fail(`第Ⅰ群の区分「${area}」は a・b・c・d のどれかにしてください`)
        : g === "第Ⅱ群"
          ? /^[abc]$/.test(area)
            ? `${area})`
            : fail(`第Ⅱ群の区分「${area}」は a・b・c のどれかにしてください`)
          : g === "第Ⅲ群"
            ? area === ""
              ? ""
              : /^[A-Z]$/.test(area)
                ? `${area}区分`
                : fail(
                    `第Ⅲ群の区分「${area}」は A・B・C などの英大文字1文字か空にしてください`,
                  )
            : "";
    const page = Number(get("ページ") || "0");
    (pages.get(page) ?? pages.set(page, []).get(page)!).push({
      name,
      kind,
      form: "",
      year: get("学年"),
      term: get("履修期"),
      credits,
      group: g,
      section,
      layout: "csv",
    });
  });
  return [...pages].map(([page, rows]) => ({ page, rows }));
}
