// Reads the curriculum table (学則別表第１) of a department's handbook PDF into
// rows. Works in the browser and in Node: the caller passes a pdf.js page and
// pdf.js's OPS table, so this file does not load pdf.js itself.
//
// Two layouts are known, told apart by the header row:
// - "ruled" (2024・2025年度入学, p2・p3): grouped by 群 and 区分 in merged
//   cells. Group and section come from the table's rules: a horizontal rule
//   starting at the table's left edge closes a 群, one starting at the next
//   column closes a 区分. Header: 授業科目・選必種別・授業形態・学年・履修期・単位数.
// - "columns" (2026年度入学, p11・p12): sorted by 学年・選必種別・履修期, with 群 and
//   科目区分 written as text columns. A merged cell is printed once, on the first
//   row of its block. Header: 配当学年・選必種別・履修期・群・科目区分・科目名・授業形態・単位数.
// A new layout needs a new reader here (docs/adding-a-year.md).

export interface PdfPage {
  getTextContent(): Promise<{ items: unknown[] }>;
  getOperatorList(): Promise<{ fnArray: number[]; argsArray: unknown[][] }>;
}

export interface TableRow {
  name: string;
  kind: string;
  form: string;
  year: string;
  term: string;
  credits: string;
  group: string;
  section: string;
  // 科目種類 ("columns" layout), e.g. a コース name under 専門科目Ⅱ.
  type?: string;
  // "csv": typed into a spreadsheet by a person (csv.ts).
  layout: "ruled" | "columns" | "csv";
}

const NUMBER = /^\d+(\.\d)?$/;
const near = (a: number, b: number, tolerance = 2) =>
  Math.abs(a - b) <= tolerance;

// pdf.js operator codes the readers use (the caller passes pdf.js's OPS).
interface Ops {
  constructPath: number;
  save?: number;
  restore?: number;
  transform?: number;
}

// Some PDFs (環境化学科 2026) print every Japanese character apart:
// 「科 目 名」「b） 言 語 コ ミ ュ ニ ケ ー シ ョ ン 科 目」. A space between two
// non-ASCII characters is dropped; English names keep theirs.
const unspace = (s: string) =>
  s.replace(/(?<=[^\u0000-\u007f]) (?=[^\u0000-\u007f])/g, "");

interface Item {
  s: string;
  x: number;
  y: number;
  w: number;
}

export async function readCourseTable(
  page: PdfPage,
  ops: Ops,
): Promise<TableRow[]> {
  const content = await page.getTextContent();
  const items: Item[] = content.items
    .map((i) => i as { str?: string; transform?: number[]; width?: number })
    .filter((i) => typeof i.str === "string" && i.str.trim() && i.transform)
    .map((i) => ({
      s: unspace(i.str!.trim()),
      x: i.transform![4],
      y: i.transform![5],
      w: i.width ?? 0,
    }));
  const has = (label: string) => items.some((i) => i.s === label);
  if (has("授業科目")) return readRuledTable(page, ops, items);
  if (has("科目名") && has("科目区分") && has("群"))
    return readColumnTable(items);
  throw new Error(
    "カリキュラム表の形式が分かりません（見出しに「授業科目」も「科目名」もありません）",
  );
}

async function readRuledTable(
  page: PdfPage,
  ops: Ops,
  items: Item[],
): Promise<TableRow[]> {
  const list = await page.getOperatorList();
  const vertical = new Set<number>();
  const horizontal: { x: number; y: number }[] = [];
  for (let i = 0; i < list.fnArray.length; i++) {
    if (list.fnArray[i] !== ops.constructPath) continue;
    const box = list.argsArray[i][2] as ArrayLike<number> | undefined;
    if (!box || box.length < 4) continue;
    const [x1, y1, x2, y2] = Array.from(box);
    if (x2 - x1 < 1 && y2 - y1 > 100) vertical.add(Math.round(x1));
    else if (y2 - y1 < 1 && x2 - x1 > 100) horizontal.push({ x: x1, y: y1 });
  }
  // No rule drawn as its own line: the rules are thin filled rectangles inside
  // larger paths, placed by a transform (機械理工学科 2026).
  if (!vertical.size)
    for (const r of thinRectangles(list, ops))
      if (r.x2 - r.x1 < 1.5 && r.y2 - r.y1 > 100)
        vertical.add(Math.round(r.x1));
      else if (r.y2 - r.y1 < 1.5 && r.x2 - r.x1 > 100)
        horizontal.push({ x: r.x1, y: r.y1 });
  const titles = items.filter((h) => h.s === "授業科目");
  if (!titles.length) throw new Error("表の見出し「授業科目」が見つかりません");
  const top = Math.max(...titles.map((h) => h.y));
  const header = items.filter((i) => near(i.y, top, 3));
  const col = (label: string) => {
    const x = header.find((h) => h.s === label)?.x;
    if (x === undefined)
      throw new Error(`表の見出し「${label}」が見つかりません`);
    return x;
  };
  const lines = [...vertical].sort((a, b) => a - b);
  const [left, groupRight] = lines;
  const nameLeft = Math.max(...lines.filter((x) => x < col("授業科目")));
  const nameRight = Math.max(...lines.filter((x) => x < col("選必種別")));
  const headerY = header[0].y;
  // Bands are listed top to bottom; each starts below the previous rule.
  const bands = (x: number) =>
    horizontal
      .filter((h) => near(h.x, x) && h.y < headerY)
      .map((h) => h.y)
      .sort((a, b) => b - a)
      .filter((y, i, a) => i === 0 || !near(y, a[i - 1], 1));
  const label = (cuts: number[], y: number, from: number, to: number) => {
    const top = cuts.filter((c) => c > y).at(-1) ?? headerY;
    const bottom = cuts.find((c) => c < y) ?? 0;
    return items
      .filter(
        (i) => i.x >= from - 1 && i.x < to - 1 && i.y < top && i.y > bottom,
      )
      .sort((a, b) => b.y - a.y || a.x - b.x)
      .map((i) => i.s)
      .join("");
  };
  const groupCuts = bands(left);
  const sectionCuts = bands(groupRight);
  // One row = items within 2pt of the row's top item. Fixed 3pt buckets split
  // a row whose cells sit a fraction apart across a bucket edge (2023年度版:
  // 「講義・演習」 at y 604.7, the rest of its row at 604.4). Only the name
  // column and those right of it: the group and 区分 labels on the left are
  // read by band, and their letters sit between rows.
  // A vertical 区分 label can run one letter into the name column (建築デザイン
  //学科 2023: 「…住環境福祉」, 「福」「祉」 at x 142 beside names at 141.6). Such
  // a letter continues a run of single letters to its left, about 5pt apart.
  const spill = new Set(
    items.filter(
      (i) =>
        i.s.length === 1 &&
        i.x >= nameLeft - 1 &&
        items.some(
          (j) =>
            j.s.length === 1 &&
            j.x < nameLeft - 1 &&
            near(j.y, i.y, 0.5) &&
            i.x - j.x > 3 &&
            i.x - j.x < 6.5,
        ),
    ),
  );
  const byY: Item[][] = [];
  for (const i of items
    .filter((i) => i.y < headerY - 1 && i.x >= nameLeft - 1 && !spill.has(i))
    .sort((a, b) => b.y - a.y)) {
    const last = byY.at(-1);
    if (last && last[0].y - i.y < 2) last.push(i);
    else byY.push([i]);
  }
  const rows: TableRow[] = [];
  for (const row of byY) {
    row.sort((a, b) => a.x - b.x);
    const at = (name: string) => {
      const x = col(name);
      const hit = row
        .filter((i) => i.x > nameRight)
        .sort((a, b) => Math.abs(a.x - x) - Math.abs(b.x - x))[0];
      return hit && Math.abs(hit.x - x) < 14 ? hit.s : "";
    };
    const name = row
      .filter((i) => i.x >= nameLeft - 1 && i.x < nameRight - 1)
      .map((i) => i.s)
      .join("");
    // 2023年度版の一部は「2単位」「1年」をひとつの文字で書く。
    const credits = at("単位数").replace(/単位$/, "");
    const y = row[0].y;
    rows.push({
      name,
      kind: at("選必種別"),
      form: at("授業形態"),
      year: at("学年").replace(/年$/, ""),
      term: at("履修期"),
      credits: NUMBER.test(credits) ? credits : "",
      group: label(groupCuts, y, left, groupRight),
      // The "a）/b）" marker sits on the column boundary, so read up to the name column.
      section: label(sectionCuts, y, groupRight, nameLeft),
      layout: "ruled",
    });
  }
  // A long name can wrap so that its text and its other cells land on adjacent
  // rows; merge such a pair (one row has a name but no credits, the next the reverse).
  for (let i = 0; i + 1 < rows.length; i++) {
    const [a, b] = [rows[i], rows[i + 1]];
    if (
      !!a.name !== !!b.name &&
      !!a.credits !== !!b.credits &&
      !!a.name === !a.credits
    ) {
      for (const k of Object.keys(a) as (keyof TableRow)[])
        if (k !== "layout" && k !== "type") a[k] ||= b[k];
      rows.splice(i + 1, 1);
    }
  }
  // A row with neither a name nor a 選必種別 is a page number (機械理工学科 2026).
  return rows.filter((r) => r.name || (r.credits && r.kind));
}

// Every subpath of every path, as a box in page coordinates. Path data is
// pdf.js 5+: [op, ...coords] with 0 moveTo, 1 lineTo, 2 curveTo, 3
// quadraticCurveTo, 4 closePath.
function thinRectangles(
  list: { fnArray: number[]; argsArray: unknown[][] },
  ops: Ops,
) {
  type M = [number, number, number, number, number, number];
  let ctm: M = [1, 0, 0, 1, 0, 0];
  const stack: M[] = [];
  const boxes: { x1: number; y1: number; x2: number; y2: number }[] = [];
  const apply = ([a, b, c, d, e, f]: M, x: number, y: number) => [
    a * x + c * y + e,
    b * x + d * y + f,
  ];
  for (let i = 0; i < list.fnArray.length; i++) {
    const fn = list.fnArray[i];
    const args = list.argsArray[i];
    if (fn === ops.save) stack.push(ctm);
    else if (fn === ops.restore) ctm = stack.pop() ?? ctm;
    else if (fn === ops.transform) {
      const [a, b, c, d, e, f] = args as M;
      const [A, B, C, D, E, F] = ctm;
      ctm = [
        a * A + b * C,
        a * B + b * D,
        c * A + d * C,
        c * B + d * D,
        e * A + f * C + E,
        e * B + f * D + F,
      ];
    } else if (fn === ops.constructPath) {
      const data = (args[1] as ArrayLike<number>[] | undefined)?.[0];
      if (!data || typeof data[0] !== "number") continue;
      const d = Array.from(data);
      let points: number[][] = [];
      const close = () => {
        if (points.length > 1) {
          const xs = points.map((p) => p[0]);
          const ys = points.map((p) => p[1]);
          boxes.push({
            x1: Math.min(...xs),
            y1: Math.min(...ys),
            x2: Math.max(...xs),
            y2: Math.max(...ys),
          });
        }
        points = [];
      };
      for (let k = 0; k < d.length;) {
        const op = d[k++];
        const n = op === 0 || op === 1 ? 2 : op === 2 ? 6 : op === 3 ? 4 : 0;
        if (op === 0) close();
        for (let j = 0; j < n; j += 2)
          points.push(apply(ctm, d[k + j], d[k + j + 1]));
        k += n;
        if (op === 4) close();
        if (op > 4) break;
      }
      close();
    }
  }
  return boxes;
}

// Columns of the "columns" layout whose merged cells are printed once and
// carried down; a new value resets the carried columns to its right.
const CARRIED = [
  "配当学年",
  "選必種別",
  "履修期",
  "群",
  "科目区分",
  "科目種類",
];
const COLUMNS = [...CARRIED, "科目名", "授業形態", "単位数"];

function readColumnTable(items: Item[]): TableRow[] {
  const names = items.filter((i) => i.s === "科目名");
  const headerY = Math.max(...names.map((h) => h.y));
  const header = items.filter(
    (i) => near(i.y, headerY, 4) && COLUMNS.includes(i.s),
  );
  const center = (i: Item) => i.x + i.w / 2;
  const at = new Map(header.map((h) => [h.s, center(h)]));
  for (const c of ["選必種別", "群", "科目区分", "科目名", "単位数"])
    if (!at.has(c)) throw new Error(`表の見出し「${c}」が見つかりません`);
  // Every header (not only the ones read) bounds its neighbours' cells.
  const all = items
    .filter((i) => near(i.y, headerY, 4))
    .map((h) => ({ label: h.s, x: center(h) }));
  const columnOf = (i: Item) =>
    all.reduce((best, h) =>
      Math.abs(center(i) - h.x) < Math.abs(center(i) - best.x) ? h : best,
    ).label;

  const byY = new Map<number, Item[]>();
  for (const i of items) {
    if (i.y >= headerY - 2) continue;
    const y = Math.round(i.y / 3) * 3;
    (byY.get(y) ?? byY.set(y, []).get(y)!).push(i);
  }
  // 「その他」 rows (教職 courses) carry a note 「…「卒業に必要な単位数」に算入
  // することはできない。」 over several lines. That makes the rows tall, and the
  // block's 群 cell, centred in it, can sit below its first row (工学部 2026).
  // So a row the note runs beside belongs to 「その他」, whatever the carry says.
  const notes: { top: number; bottom: number; text: string }[] = [];
  const creditsX = at.get("単位数")!;
  for (const i of items
    .filter(
      (i) =>
        i.y < headerY - 2 && i.x > creditsX && !/^[\d.\s]*(教職)?$/.test(i.s),
    )
    .sort((a, b) => b.y - a.y)) {
    const last = notes.at(-1);
    if (last && last.bottom - i.y < 6) {
      last.bottom = i.y;
      last.text += i.s;
    } else notes.push({ top: i.y, bottom: i.y, text: i.s });
  }
  const outside = notes.filter((n) =>
    n.text.replace(/\s/g, "").includes("算入することはできない"),
  );
  const isOutside = (y: number) =>
    outside.some((n) => y <= n.top + 2 && y >= n.bottom - 2);

  const carry: Record<string, string> = {};
  const rows: TableRow[] = [];
  for (const [y, row] of [...byY].sort((a, b) => b[0] - a[0])) {
    const cell: Record<string, string> = {};
    for (const i of row.sort((a, b) => a.x - b.x)) {
      const k = columnOf(i);
      cell[k] = (cell[k] ?? "") + i.s;
    }
    // Two columns can come as one text (工学部 2026): 「1 必修」 (配当学年 and
    // 選必種別; 建築学部 2026 prints the 「1」 apart but right next to 「必修」, so
    // it lands in the same cell as 「1必修」), and 「2 教職」 or a bare 「2」
    // under 教職 (単位数, whose header is narrow next to 教職).
    const yearKind = cell["選必種別"]?.match(/^(\d+)\s*(\D\S*)$/);
    if (yearKind && !cell["配当学年"]) {
      cell["配当学年"] = yearKind[1];
      cell["選必種別"] = yearKind[2];
    }
    const teaching = cell["教職"]?.match(/^(\d+(?:\.\d)?)(?:\s*教職)?$/);
    if (teaching && !cell["単位数"]) cell["単位数"] = teaching[1];
    // A row without a course (e.g. the 「その他」 block's note) still opens a
    // block, so carried values are updated from every row.
    let reset = false;
    for (const k of CARRIED)
      if (cell[k]) {
        carry[k] = cell[k];
        reset = true;
      } else if (reset) carry[k] = "";
    const credits = cell["単位数"] ?? "";
    if (!cell["科目名"] || !NUMBER.test(credits)) continue;
    const out = isOutside(y);
    rows.push({
      name: cell["科目名"],
      kind: carry["選必種別"] ?? "",
      form: cell["授業形態"] ?? "",
      year: carry["配当学年"] ?? "",
      term: carry["履修期"] ?? "",
      credits,
      group: out ? "その他" : (carry["群"] ?? ""),
      section: out ? "" : (carry["科目区分"] ?? ""),
      ...(carry["科目種類"] && !out ? { type: carry["科目種類"] } : {}),
      layout: "columns",
    });
  }
  return rows;
}
