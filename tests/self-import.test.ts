import { describe, expect, it } from "vitest";
import spec2024 from "../curricula/information/2024.json";
import { parseImportSpec } from "../src/curriculum-import/spec";
import {
  buildSelfCurriculum,
  draftSelfSpec,
  findHandbookPages,
  handbookTitle,
  templateSpec,
} from "../src/curriculum-import/selfImport";
import {
  exportCourseTableCsv,
  readCourseTableCsv,
} from "../src/curriculum-import/csv";
import { curricula, masterFor } from "../src/data/registry";
import {
  clearSelfCurriculum,
  loadSelfCurriculum,
  saveSelfCurriculum,
} from "../src/data/self-curriculum";
import { evaluateCurriculum } from "../src/domain/engine";

const page = (n: number, ...cells: string[]) => ({
  page: n,
  items: cells.map((str) => ({ str })),
});

describe("便覧PDFのページ探し", () => {
  it("目次ではなく、見出しのある進級・卒業条件表のページを選ぶ", () => {
    const pages = [
      page(1, "目次", "進級・卒業条件表（学則別表第5）", "…p.9"),
      page(9, "【学則別表第５の11】", "進級・卒業条件表(2026年度入学生用)"),
      // A sentence about the table is not the table (2026年度版 p10).
      page(10, "開講期や単位数は次ページのカリキュラム表で確認してください"),
      page(11, "配当学年", "群", "科目区分", "科目名", "単位数"),
      page(12, "配当学年", "群", "科目区分", "科目名", "単位数"),
    ];
    expect(findHandbookPages(pages)).toEqual({
      tablePages: [11, 12],
      rulePage: 9,
      rulePages: [9],
    });
  });
  it("コースごとの条件表（見出しのあるページ）をすべて返す・見出しの字の間の空白は無視", () =>
    expect(
      findHandbookPages([
        page(10, "【学則別表第５の７a】", "進級・卒業条件表(2026年度入学生用)"),
        page(12, "【学則別表第５の７b】", "進級・卒業条件表(2026年度入学生用)"),
        page(16, "配当学年", "群", "科目区分", "科 目 名", "単位数"),
      ]),
    ).toMatchObject({ tablePages: [16], rulePage: 10, rulePages: [10, 12] }));
  it("2024・2025年度版の形（見出し「授業科目」）も見つける", () =>
    expect(
      findHandbookPages([
        page(2, "授業科目", "単位数"),
        page(4, "学科進級・卒業条件表", "(202", "4", "年度入学生用", ")"),
      ]),
    ).toMatchObject({ tablePages: [2], rulePage: 4 }));
  it("見出しから入学年度と学科を読む", () =>
    expect(
      handbookTitle(
        "【学則別表第５の11】情報学部コンピュータ科学科 進級・卒業条件表(2026年度入学生用)",
        ["情報通信工学科", "コンピュータ科学科"],
      ),
    ).toEqual({ entryYear: 2026, department: "コンピュータ科学科" }));
  // The page also names other departments (学部枠の注記), after the title.
  it("ページにほかの学科名があっても、見出しの学科を取る", () =>
    expect(
      handbookTitle(
        "【学則別表第5の12】情報学部情報デザイン学科進級・卒業条件表(2026年度入学生用)注1 コンピュータ科学科・情報通信工学科の科目",
        ["情報通信工学科", "コンピュータ科学科", "情報デザイン学科"],
      ),
    ).toEqual({ entryYear: 2026, department: "情報デザイン学科" }));
});

describe("便覧から取り込んだ条件で判定する（参考）", () => {
  // The 2024 CS table stands in for a new year's table read from the PDF.
  const table = readCourseTableCsv(
    exportCourseTableCsv(masterFor(curricula.cs), curricula.cs),
  );
  // The drafts start from the 2024 file, whose table this is.
  const template = parseImportSpec(spec2024);

  it("取り込みのもとは同じ学科の最新の年度", () =>
    expect(templateSpec("information", "cs")!.entryYear).toBe(2026));

  it("前の年度の数字から始め、表と合えば警告なしで作れる", () => {
    const { spec, notes } = draftSelfSpec(template, "cs", 2027, table, 4);
    expect(notes).toEqual([]);
    expect(spec.entryYear).toBe(2027);
    expect(spec.departments.cs.thirdGroup.map((a) => a.section)).toEqual([
      "III-A",
      "III-B",
      "III-C",
    ]);
    const built = buildSelfCurriculum(spec, "cs", { sha256: "", pages: table });
    expect(built.warnings).toEqual([]);
    const c = built.curriculum;
    // Never mistaken for official data, and rule ids follow the curriculum id.
    expect(c.id).toBe("self-kogakuin-2027-information-cs-v1");
    expect(c.label).toContain("参考");
    expect(c.rules.every((r) => r.id.startsWith(`${c.id}-`))).toBe(true);
    expect(c.totalRuleId).toBe(`${c.id}-total`);
    // It judges like the official 2024 data it was made from.
    expect(evaluateCurriculum(c, []).results.length).toBe(
      evaluateCurriculum(curricula.cs, []).results.length,
    );
  });

  it("表にない科目を挙げた条件は外し、理由を知らせる", () => {
    const fewer = table.map((p) => ({
      ...p,
      rows: p.rows.filter((r) => r.name !== "コンピュータ科学実験"),
    }));
    const { spec, notes } = draftSelfSpec(template, "cs", 2027, fewer, 4);
    expect(notes).toEqual([
      "「必修に含める実験・セミナー（注2）」の条件（表にない科目・区分を含むため）",
    ]);
    expect(
      spec.departments.cs.rules.some((r) => r.id === "mandatory-named"),
    ).toBe(false);
  });

  it("必修の数字が表と合わなければ警告する", () => {
    const { spec } = draftSelfSpec(template, "cs", 2027, table, 4);
    const r = spec.departments.cs.rules.find(
      (x) => x.id === "mandatory-special",
    )!;
    (r as { graduation: string }).graduation = "25";
    expect(
      buildSelfCurriculum(spec, "cs", { sha256: "", pages: table }).warnings,
    ).toEqual([
      "コンピュータ科学科「専門基礎＋専門の必修」：条件は25単位、表の必修科目の合計は29単位",
    ]);
  });

  it("取り込んだ条件はこのブラウザに保存し、次回も使える", () => {
    const { spec } = draftSelfSpec(template, "cs", 2027, table, 4);
    const built = buildSelfCurriculum(spec, "cs", { sha256: "", pages: table });
    const store = new Map<string, string>();
    const storage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => void store.set(k, v),
      removeItem: (k: string) => void store.delete(k),
    };
    saveSelfCurriculum("J126001", built, storage);
    expect(loadSelfCurriculum("J126001", storage)?.curriculum.id).toBe(
      built.curriculum.id,
    );
    expect(loadSelfCurriculum("J126002", storage)).toBeUndefined();
    store.set("credit-check:self-curriculum:J126001", "{壊れたデータ");
    expect(loadSelfCurriculum("J126001", storage)).toBeUndefined();
    clearSelfCurriculum("J126001", storage);
    expect(store.size).toBe(0);
  });
});
