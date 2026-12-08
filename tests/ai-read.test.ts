import { describe, expect, it } from "vitest";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import spec2024 from "../curricula/information/2024.json";
import {
  aiDepartmentSchema,
  buildPrompt,
  compareCurricula,
  compareDepartments,
  fixSimilarNames,
  fromDepartmentSpec,
  numbersNotOnPage,
  toDepartmentSpec,
} from "../src/curriculum-import/aiRead";
import { parseImportSpec } from "../src/curriculum-import/spec";
import {
  aiTablePageSchema,
  buildTablePrompt,
  compareTableRows,
  readCourseTableJson,
  toTableRows,
} from "../src/curriculum-import/tableJson";

const spec = parseImportSpec(spec2024);
const ic = spec.departments.ic;

describe("Claudeに便覧を読ませる部分（APIは呼ばない）", () => {
  it("書き写しファイルの学科を、Claudeの答えの形にして戻すと元どおり", () => {
    const ai = aiDepartmentSchema.parse(fromDepartmentSpec(ic));
    expect(toDepartmentSpec(ai, ic)).toEqual(ic);
  });

  // コース・○科目以上・他学科の枠・上限・進級の列も、答えの形で書ける。
  const files = import.meta.glob<unknown>("../curricula/*/*.json", {
    eager: true,
    import: "default",
  });
  it.each(
    Object.keys(files)
      .filter((f) => /\/\d{4}\.json$/.test(f))
      .map((f) => [f.replace("../curricula/", "")]),
  )("%s の全学科を、Claudeの答えの形にして戻すと元どおり", (f) => {
    const s = parseImportSpec(files[`../curricula/${f}`]);
    for (const d of Object.values(s.departments)) {
      const { courseTableCsv: _, courseTableJson: __, ...rest } = d;
      expect(
        toDepartmentSpec(aiDepartmentSchema.parse(fromDepartmentSpec(d)), d),
      ).toEqual(rest);
    }
  });

  it("答えの形を、APIの structured outputs に渡せる", () => {
    const format = betaZodOutputFormat(aiDepartmentSchema);
    expect(format.type).toBe("json_schema");
  });

  it("ページに印刷されていない数字を見つける（分かれた数字・全角も読む）", () => {
    const page =
      "総合文化科目 ８単位以上 14 単位以上 外国語 8 単位以上（含む必修6単位）必修2単位 " +
      "12単位以上（含む必修8単位） 65単位以上 71 単位以上 必修 2 9 単位 必修31 選択必修12 " +
      "卒業論文 8単位以上 10 5 単位以上 12 4 単位以上";
    expect(numbersNotOnPage(ic, page)).toEqual([]);
    const wrong = structuredClone(ic);
    wrong.rules.find((r) => r.id === "I-a")!.graduation = "16";
    expect(numbersNotOnPage(wrong, page)).toEqual(["総合文化科目（卒業）: 16"]);
  });

  it("2回の読み取りの違いを言葉で出し、同じなら空", () => {
    expect(compareDepartments(ic, structuredClone(ic))).toEqual([]);
    const b = structuredClone(ic);
    b.rules.find((r) => r.id === "total")!.graduation = "120";
    b.excludedSimilar = b.excludedSimilar.slice(1);
    // 並び順の違いは違いにしない
    b.crossAreas = [...b.crossAreas].reverse();
    expect(compareDepartments(ic, b)).toEqual([
      "条件「算入対象の合計単位」の卒業：1回目 124／2回目 120",
      `数えない類似科目：1回目にだけ ${ic.excludedSimilar[0][0]}（${ic.excludedSimilar[0][1]}）`,
    ]);
  });

  it("指示文に、科目の一覧・ページの文字・別学科の例が入り、対象学科の答えは入らない", () => {
    const prompt = buildPrompt({
      facultyLabel: "情報学部",
      departmentLabel: ic.label,
      entryYear: 2024,
      rulePageText: "進級・卒業条件表 124単位以上",
      courses: [
        {
          name: "情報通信セミナーⅠ(PBL)",
          group: "【第Ⅲ群】専門科目",
          section: "",
          kind: "必修",
          credits: "1",
        },
      ],
      example: {
        label: spec.departments.cs.label,
        department: fromDepartmentSpec(spec.departments.cs),
      },
    });
    expect(prompt).toContain("情報通信セミナーⅠ(PBL)");
    expect(prompt).toContain("124単位以上");
    expect(prompt).toContain("コンピュータ科学セミナーⅠ(PBL)");
    expect(prompt).not.toContain(ic.crossAreas[0].courses[0]);
  });
});

describe("判定データどうしを、条件が数える科目で比べる", () => {
  it("同じなら空。数字・対象科目の違いを言葉で出す", async () => {
    const { curricula } = await import("../src/data/registry");
    const c = curricula.ic;
    expect(compareCurricula(c, structuredClone(c))).toEqual([]);
    const b = structuredClone(c);
    const total = b.rules.find((r) => r.id.endsWith("-total"))!;
    if (total.expression.type === "credits") total.expression.minimum = "120";
    // ラベルの書き方が違っても、数える科目と単位数が同じなら同じ条件
    b.rules.forEach((r) => (r.label = `${r.label}（別名）`));
    expect(compareCurricula(c, b)).toEqual([
      "卒業「算入対象の合計単位」の単位数：1回目 124／2回目 120",
    ]);
  });
});

describe("注記で省かれた科目名を正式名にする", () => {
  it("「(PBL)」が省かれた類似科目を、開講学科の科目表の名前にする", async () => {
    const { courseMaster } = await import("../src/data/registry");
    const id = structuredClone(spec.departments.id);
    id.excludedSimilar = [
      ["オブジェクト指向プログラミング演習", "コンピュータ科学科"],
      ["情報と法", "情報科学科"],
      ["存在しない科目", "情報科学科"],
    ];
    expect(fixSimilarNames(id, courseMaster).excludedSimilar).toEqual([
      ["オブジェクト指向プログラミング演習(PBL)", "コンピュータ科学科"],
      ["情報と法", "情報科学科"],
      ["存在しない科目", "情報科学科"],
    ]);
  });
});

describe("足した数（sumOf）の確かめ", () => {
  const page = "必修13単位 選択必修9単位以上";
  const withRule = (graduation: unknown) =>
    ({
      ...ic,
      rules: [
        {
          id: "x",
          label: "専門科目Ⅰ",
          sections: ["III-A"],
          graduation,
        },
      ],
      tracks: undefined,
    }) as typeof ic;
  it("足した数がページにあり、合計が合えば通る", () => {
    expect(
      numbersNotOnPage(withRule({ minimum: "22", sumOf: ["13", "9"] }), page),
    ).toEqual([]);
  });
  it("合計が合わなければ止める", () => {
    expect(
      numbersNotOnPage(withRule({ minimum: "23", sumOf: ["13", "9"] }), page),
    ).toEqual(["専門科目Ⅰ（卒業）: 23（13＋9＝22）"]);
  });
  it("足した数がページになければ止める", () => {
    expect(
      numbersNotOnPage(withRule({ minimum: "21", sumOf: ["13", "8"] }), page),
    ).toEqual(["専門科目Ⅰ（卒業）: 21（足した数 8）"]);
  });
});

describe("科目の表をAIが書き写す部分（APIは呼ばない）", () => {
  const answer = aiTablePageSchema.parse({
    rows: [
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
      },
      {
        group: "【第Ⅲ群】専門科目",
        section: "A群",
        type: "",
        name: "有機化学",
        kind: "選択",
        form: "講義",
        year: "2",
        term: "後期",
        credits: "2",
      },
    ],
  });
  const rows = toTableRows(answer, "columns");

  it("答えを表の行にする（空の科目種類は書かない）", () => {
    expect(rows[1]).not.toHaveProperty("type");
    expect(rows[0]).toMatchObject({ type: "実験系", layout: "columns" });
  });
  it("2回の書き写しが同じなら違いなし（空白の違いは同じとみなす）", () => {
    const again = rows.map((r) => ({
      ...r,
      name: r.name.replace("化学", "化 学"),
    }));
    expect(compareTableRows(rows, again)).toEqual([]);
  });
  it("単位数や行の数が違えば、どこが違うかを出す", () => {
    const other = [{ ...rows[0], credits: "2" }];
    const out = compareTableRows(rows, other);
    expect(out[0]).toBe("行の数：1回目 2行／2回目 1行");
    expect(out[1]).toMatch(/^1行目：/);
    expect(out[2]).toMatch(/^2行目：.*「なし」$/);
  });
  it("書き写しファイルを読む（形が違えば止める）", () => {
    const text = JSON.stringify({ $comment: "x", pages: [{ page: 16, rows }] });
    expect(readCourseTableJson(text)).toEqual([{ page: 16, rows }]);
    expect(() =>
      readCourseTableJson(
        JSON.stringify({ pages: [{ page: 16, rows: [{}] }] }),
      ),
    ).toThrow();
  });
  it("指示文にページの文字と答えの形が入る", () => {
    const p = buildTablePrompt({
      facultyLabel: "工学部",
      departmentLabel: "機械工学科",
      entryYear: 2027,
      page: 16,
      pageText: "材料力学Ⅰ 必修 講義 2 前期 2",
    });
    expect(p).toContain("機械工学科（2027年度入学生用）");
    expect(p).toContain("材料力学Ⅰ 必修 講義 2 前期 2");
    expect(p).toContain('"name": "Basic Communication I"');
  });
});
