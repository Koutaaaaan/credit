import { describe, expect, it } from "vitest";
import {
  buildCourseMaster,
  buildCurriculum,
} from "../src/curriculum-import/build";
import { readCourseTable } from "../src/curriculum-import/courseTable";
import {
  exportCourseTableCsv,
  readCourseTableCsv,
} from "../src/curriculum-import/csv";
import { diffYears } from "../src/curriculum-import/diff";
import {
  parseImportSpec,
  variantsOf,
  type ImportSpec,
} from "../src/curriculum-import/spec";
import { masterFor, registry } from "../src/data/registry";
import type { Curriculum } from "../src/domain/schema";

// Every transcription file in curricula/<faculty>/<entry year>.json.
const specs = Object.entries(
  import.meta.glob<unknown>("../curricula/*/*.json", {
    eager: true,
    import: "default",
  }),
).map(([path, json]) => [path, parseImportSpec(json)] as const);

const committed = (spec: ImportSpec, dept: string, track?: string) =>
  registry.find(
    (c) =>
      c.faculty === spec.faculty.id &&
      c.entryYear === spec.entryYear &&
      c.department === dept &&
      c.track?.id === track,
  );

describe("書き写しファイルと判定データ", () => {
  it("書き写しファイルがある", () => {
    expect(specs.map(([p]) => p)).toContain(
      "../curricula/information/2024.json",
    );
  });

  // The data in src/data is generated; this fails when it was edited by hand
  // or the transcription changed without re-running the import.
  for (const [path, spec] of specs)
    for (const { dept, track, key } of variantsOf(spec))
      it(`${path} ${key}: 判定データは書き写しファイルから作り直したものと一致する`, () => {
        const c = committed(spec, dept, track);
        expect(c, "npm run import-curriculum を実行してください").toBeDefined();
        const { curriculum, warnings } = buildCurriculum(
          spec,
          dept,
          masterFor(c!),
          { track },
        );
        expect(JSON.parse(JSON.stringify(curriculum))).toEqual(c);
        if (spec.faculty.id === "technology") expect(warnings).toEqual([]);
      });

  it("2024年度・情報学部：必修の条件は表の必修科目の合計と合う（警告なし）", () => {
    const spec = specs.find(([p]) => p.endsWith("information/2024.json"))![1];
    for (const dept of Object.keys(spec.departments)) {
      const c = committed(spec, dept)!;
      expect(buildCurriculum(spec, dept, masterFor(c)).warnings).toEqual([]);
    }
  });

  it("書き写しの誤り（表にない科目名）は取り込みを止める", () => {
    const spec = structuredClone(
      specs.find(([p]) => p.endsWith("information/2024.json"))![1],
    );
    spec.departments.cs.thirdGroup[0].first = "存在しない科目";
    const c = committed(spec, "cs")!;
    expect(() => buildCurriculum(spec, "cs", masterFor(c))).toThrow(
      /存在しない科目/,
    );
  });

  it("必修の数字の書き写し違いは警告する", () => {
    const spec = structuredClone(
      specs.find(([p]) => p.endsWith("information/2024.json"))![1],
    );
    const rule = spec.departments.cs.rules.find(
      (r) => r.id === "mandatory-special",
    )!;
    (rule as { graduation: string }).graduation = "30";
    const c = committed(spec, "cs")!;
    expect(buildCurriculum(spec, "cs", masterFor(c)).warnings).toEqual([
      "コンピュータ科学科「専門基礎＋専門の必修」：条件は30単位、表の必修科目の合計は29単位",
    ]);
  });
});

describe("年度の違いの一覧", () => {
  const cs = registry.find((c) => c.id === "kogakuin-2024-information-cs-v1")!;
  it("同じなら何も出さない", () => {
    expect(diffYears({ cs }, { cs })).toEqual([]);
  });
  it("科目の増減・単位・条件の変化を出す", () => {
    const next: Curriculum = structuredClone(cs);
    const removed = next.courses.pop()!;
    next.placements = next.placements.filter((p) => p.courseId !== removed.id);
    next.placements[0] = { ...next.placements[0], credits: "4" };
    const total = next.rules.find((r) => r.id.endsWith("-total"))!;
    total.expression = { type: "credits", minimum: "126", selector: {} };
    const lines = diffYears({ cs }, { cs: next });
    expect(
      lines.some((l) =>
        l.startsWith(
          `情報学部コンピュータ科学科: 科目がなくなった「${removed.name}」`,
        ),
      ),
    ).toBe(true);
    expect(
      lines.some((l) => /「情報ロジカルライティングⅠ」単位 2→4/.test(l)),
    ).toBe(true);
    expect(lines).toContain(
      "情報学部コンピュータ科学科: 卒業の条件「算入対象の合計単位」124単位（全区分） → 126単位（全区分）",
    );
  });
});

describe("2026年度の形のカリキュラム表（群・区分が文字の列）", () => {
  // A made-up page in the "columns" layout: merged cells are printed once.
  const at: Record<string, number> = {
    配当学年: 10,
    選必種別: 50,
    履修期: 90,
    群: 140,
    科目区分: 200,
    科目種類: 260,
    科目名: 320,
    授業形態: 420,
    単位数: 470,
    教職: 510,
  };
  const item = (str: string, col: string, y: number) => ({
    str,
    transform: [1, 0, 0, 1, at[col], y],
    width: 20,
  });
  const row = (y: number, cells: Record<string, string>) =>
    Object.entries(cells).map(([col, s]) => item(s, col, y));
  const items = [
    ...Object.keys(at).map((k) => item(k, k, 700)),
    ...row(680, {
      配当学年: "1",
      選必種別: "必修",
      履修期: "前期",
      群: "【第Ⅰ群】総合教育科目",
      科目区分: "b）言語コミュニケーション科目",
      科目名: "Basic Communication I",
      授業形態: "演習",
      単位数: "1",
    }),
    ...row(670, { 科目名: "Basic English I", 授業形態: "演習", 単位数: "1" }),
    ...row(660, {
      群: "【第Ⅱ群】専門共通科目",
      科目区分: "a）共通基礎科目",
      科目名: "線形代数学及び演習Ⅰ",
      授業形態: "講義・演習",
      単位数: "1.5",
    }),
    ...row(650, {
      配当学年: "3",
      選必種別: "選択",
      履修期: "後期",
      群: "【第Ⅲ群】専門科目",
      科目区分: "A区分【コンピュータ応用】",
      科目名: "機械学習",
      授業形態: "講義",
      単位数: "2",
    }),
    ...row(640, {
      群: "【第Ⅲ群】専門科目",
      科目名: "コンピュータ科学セミナーⅠ(PBL)",
      授業形態: "演習",
      単位数: "1",
    }),
    // The 「その他」 block opens on a note row without a course.
    ...row(630, {
      履修期: "前期または後期",
      群: "その他",
      科目種類: "左記の科目は…",
    }),
    ...row(620, { 科目名: "情報と職業", 授業形態: "講義", 単位数: "2" }),
  ];
  const page = {
    getTextContent: async () => ({ items }),
    getOperatorList: async () => ({ fnArray: [], argsArray: [] }),
  };

  it("結合セルの値を下の行へ引き継いで読む", async () => {
    const rows = await readCourseTable(page, { constructPath: 91 });
    expect(
      rows.map((r) => [r.name, r.year, r.kind, r.term, r.credits]),
    ).toEqual([
      ["Basic Communication I", "1", "必修", "前期", "1"],
      ["Basic English I", "1", "必修", "前期", "1"],
      ["線形代数学及び演習Ⅰ", "1", "必修", "前期", "1.5"],
      ["機械学習", "3", "選択", "後期", "2"],
      ["コンピュータ科学セミナーⅠ(PBL)", "3", "選択", "後期", "1"],
      ["情報と職業", "3", "選択", "前期または後期", "2"],
    ]);
    expect(rows.every((r) => r.layout === "columns")).toBe(true);
  });

  it("第Ⅲ群の区分を文字から決め、「その他」は算入対象外にする", async () => {
    const rows = await readCourseTable(page, { constructPath: 91 });
    const spec = structuredClone(
      specs.find(([p]) => p.endsWith("information/2024.json"))![1],
    );
    const cs = spec.departments.cs;
    cs.thirdGroup = [
      { section: "III-A", label: "コンピュータ応用" },
      { section: "III-B", label: "ソフトウエア設計" },
    ];
    spec.departments = { cs };
    const { master, problems } = buildCourseMaster(spec, {
      cs: { sha256: "", pages: [{ page: 11, rows }] },
    });
    expect(problems).toEqual([]);
    expect(master.courses.map((x) => [x.name, x.group, x.section])).toEqual([
      ["Basic Communication I", "I", "I-b"],
      ["Basic English I", "I", "I-b"],
      ["線形代数学及び演習Ⅰ", "II-a", undefined],
      ["機械学習", "III", "III-A"],
      ["コンピュータ科学セミナーⅠ(PBL)", "III", undefined],
      ["情報と職業", "other", undefined],
    ]);
  });

  it("書き写しファイルにない区分は止める", async () => {
    const rows = await readCourseTable(page, { constructPath: 91 });
    const spec = structuredClone(
      specs.find(([p]) => p.endsWith("information/2024.json"))![1],
    );
    const cs = spec.departments.cs;
    cs.thirdGroup = [{ section: "III-B", label: "ソフトウエア設計" }];
    spec.departments = { cs };
    const { problems } = buildCourseMaster(spec, {
      cs: { sha256: "", pages: [{ page: 11, rows }] },
    });
    expect(problems).toEqual([
      "コンピュータ科学科 p11: 「機械学習」の区分「A区分【コンピュータ応用】」が書き写しファイルの thirdGroup にありません",
    ]);
  });

  it("知らない形の表は止める", async () => {
    const other = {
      getTextContent: async () => ({ items: [item("科目", "科目名", 700)] }),
      getOperatorList: async () => ({ fnArray: [], argsArray: [] }),
    };
    await expect(readCourseTable(other, { constructPath: 91 })).rejects.toThrow(
      /形式が分かりません/,
    );
  });
});

describe("CSV（Excel）の科目の表", () => {
  const spec = () =>
    structuredClone(
      specs.find(([p]) => p.endsWith("information/2024.json"))![1],
    );
  const data = (dept: string) => committed(spec(), dept)!;

  // CSV → 判定データ が、PDFから作った判定データと同じになる。
  for (const dept of ["ic", "cs", "id", "is"])
    it(`${dept}: 書き出したCSVから作り直すと判定データが一致する`, () => {
      const s = spec();
      const master = masterFor(data(dept));
      const tables = Object.fromEntries(
        Object.keys(s.departments).map((d) => [
          d,
          {
            sha256: master.departments[d].source.sha256,
            pages: readCourseTableCsv(exportCourseTableCsv(master, data(d))),
          },
        ]),
      );
      const built = buildCourseMaster(s, tables);
      expect(built.problems).toEqual([]);
      const { curriculum } = buildCurriculum(s, dept, built.master);
      expect(JSON.parse(JSON.stringify(curriculum))).toEqual(data(dept));
    });

  it("Excelで文字化けしないよう先頭にBOMを付け、カンマを含む科目名は引用符で囲む", () => {
    const csv = exportCourseTableCsv(masterFor(data("cs")), data("cs"));
    expect(
      csv.startsWith("\uFEFF科目名,単位数,選必種別,群,区分,学年,履修期,ページ"),
    ).toBe(true);
    const rows = readCourseTableCsv(
      '科目名,単位数,選必種別,群,区分\r\n"科目A, 演習",2,必修,第Ⅱ群,b\r\n',
    );
    expect(rows[0].rows[0]).toMatchObject({
      name: "科目A, 演習",
      credits: "2",
      group: "第Ⅱ群",
      section: "b)",
    });
  });

  it("全角の数字や群（第Ⅰ群・第I群）も読める", () => {
    const rows = readCourseTableCsv(
      "科目名,単位数,選必種別,群,区分\n機械学習,２,選択必修,第III群,A\n",
    );
    expect(rows[0].rows[0]).toMatchObject({
      credits: "2",
      group: "第Ⅲ群",
      section: "A区分",
      layout: "csv",
    });
  });

  it("書き間違いは行番号つきで止める", () => {
    const head = "科目名,単位数,選必種別,群,区分\n";
    expect(() => readCourseTableCsv(head + "科目A,二,必修,第Ⅰ群,a\n")).toThrow(
      "CSVの2行目: 単位数「二」は数字で書いてください",
    );
    expect(() =>
      readCourseTableCsv(head + "科目A,2,必修,第Ⅰ群,a\n科目B,2,必須,第Ⅰ群,a\n"),
    ).toThrow(
      "CSVの3行目: 選必種別「必須」は 必修・選択必修・選択 のどれかにしてください",
    );
    expect(() => readCourseTableCsv(head + "科目A,2,必修,第Ⅰ群,e\n")).toThrow(
      /第Ⅰ群の区分「e」/,
    );
    expect(() => readCourseTableCsv("科目,単位\n")).toThrow(/列「科目名」/);
  });
});
