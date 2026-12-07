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

const spec = parseImportSpec(spec2024);
const ic = spec.departments.ic;

describe("Claudeに便覧を読ませる部分（APIは呼ばない）", () => {
  it("書き写しファイルの学科を、Claudeの答えの形にして戻すと元どおり", () => {
    const ai = aiDepartmentSchema.parse(fromDepartmentSpec(ic));
    expect(toDepartmentSpec(ai, ic)).toEqual(ic);
    for (const d of Object.values(spec.departments))
      expect(
        toDepartmentSpec(aiDepartmentSchema.parse(fromDepartmentSpec(d)), d),
      ).toEqual(d);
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
