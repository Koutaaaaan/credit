// Reads the curriculum table (学則別表第１, p2・p3 of each department's handbook
// PDF) into rows. Works in the browser and in Node: the caller passes a pdf.js
// page and pdf.js's OPS table, so this file does not load pdf.js itself.
//
// Group (群) and section (区分) come from the table's ruled cells: a horizontal
// rule starting at the table's left edge closes a 群, one starting at the next
// column closes a 区分. Columns are found from the header row (授業科目・選必種別・
// 授業形態・学年・履修期・単位数).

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
}

const NUMBER = /^\d+(\.\d)?$/;
const near = (a: number, b: number, tolerance = 2) =>
  Math.abs(a - b) <= tolerance;

interface Item {
  s: string;
  x: number;
  y: number;
}

export async function readCourseTable(
  page: PdfPage,
  ops: { constructPath: number },
): Promise<TableRow[]> {
  const content = await page.getTextContent();
  const items: Item[] = content.items
    .map((i) => i as { str?: string; transform?: number[] })
    .filter((i) => typeof i.str === "string" && i.str.trim() && i.transform)
    .map((i) => ({ s: i.str!.trim(), x: i.transform![4], y: i.transform![5] }));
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
  const byY = new Map<number, Item[]>();
  for (const i of items) {
    if (i.y >= headerY - 1) continue;
    const y = Math.round(i.y / 3) * 3;
    (byY.get(y) ?? byY.set(y, []).get(y)!).push(i);
  }
  const rows: TableRow[] = [];
  for (const [, row] of [...byY].sort((a, b) => b[0] - a[0])) {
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
    const credits = at("単位数");
    const y = row[0].y;
    rows.push({
      name,
      kind: at("選必種別"),
      form: at("授業形態"),
      year: at("学年"),
      term: at("履修期"),
      credits: NUMBER.test(credits) ? credits : "",
      group: label(groupCuts, y, left, groupRight),
      // The "a）/b）" marker sits on the column boundary, so read up to the name column.
      section: label(sectionCuts, y, groupRight, nameLeft),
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
      for (const k of Object.keys(a) as (keyof TableRow)[]) a[k] ||= b[k];
      rows.splice(i + 1, 1);
    }
  }
  return rows.filter((r) => r.name || r.credits);
}
