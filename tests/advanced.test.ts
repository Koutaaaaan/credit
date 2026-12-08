import { describe, expect, it } from "vitest";
import { masterFor, parseStudentNumber, registry } from "../src/data/registry";
import { evaluateCurriculum } from "../src/domain/engine";
import type { Curriculum, Grade } from "../src/domain/schema";
import { shortCategories } from "../src/ui/ResultScreen";
import { syntheticGrades } from "./synthetic-grades";

const adv = registry.filter(
  (c) => c.faculty === "advanced" && c.entryYear === 2024,
);
const of = (key: string) =>
  adv.find((c) => c.id === `kogakuin-2024-advanced-${key}-v1`)!;

let n = 0;
// A passed course of another department, listed under the PDF's 他学科 heading.
const other = (c: Curriculum, name: string, department: string): Grade => {
  const master = masterFor(c)!;
  const x = master.courses.find(
    (m) => m.name === name && m.department === department,
  )!;
  return {
    id: `x${n++}`,
    courseId: "",
    masterId: x.id,
    otherDepartment: true,
    name,
    code: "",
    credits: x.credits,
    evaluation: "B",
    year: "2026",
    status: "earned",
    confirmed: true,
    provenance: { kind: "pdf", page: 4, raw: name },
  };
};
const run = (c: Curriculum, grades: Grade[]) =>
  evaluateCurriculum(c, grades, { master: masterFor(c) });
const result = (r: ReturnType<typeof run>, suffix: string) =>
  r.results.find((x) => x.id.endsWith(`-${suffix}`))!;

describe("先進工学部（2024年度入学）", () => {
  it("5学科・6つの判定データ（応用化学科はコースごと）", () =>
    expect(
      adv.map((c) => c.id.split("-").slice(3, -1).join("-")).sort(),
    ).toEqual(["ac-chem", "ac-life", "ap", "bio", "ec", "mp"]));
  it.each(adv.map((c) => [c.label, c] as const))(
    "%s：全科目を修得した架空の学生は卒業・卒論着手・3年次の条件を満たす",
    (_, c) => {
      const r = evaluateCurriculum(c, syntheticGrades(c));
      expect(r.results.filter((x) => x.status !== "met")).toEqual([]);
      expect(r.thesisEntry.results.filter((x) => x.status !== "met")).toEqual(
        [],
      );
      expect(r.progression.status).toBe("met");
    },
  );
  it("学籍番号 S1〜S5 は先進工学部の5学科、S2 はコースを選ぶ", () => {
    expect(parseStudentNumber("S124001").departmentLabel).toBe("生命化学科");
    expect(
      parseStudentNumber("S224001").choices.map((x) => x.departmentLabel),
    ).toEqual(["応用化学科 応用化学コース", "応用化学科 生活・食品化学コース"]);
    expect(parseStudentNumber("S524001").departmentLabel).toBe("機械理工学科");
    expect(parseStudentNumber("SS24201").supported).toBe(false);
  });
  it("「○科目中○科目以上」：応用化学科の2年次実験系4科目のうち3科目", () => {
    const c = of("ac-chem");
    const r = evaluateCurriculum(c, syntheticGrades(c).slice(0, 0));
    const x = r.results.find((y) => y.id.endsWith("-III-A-2nd"))!;
    expect([x.metric, x.required, x.status]).toEqual(["courses", 3, "unmet"]);
  });
  it("化学系特別枠：生命化学科は、応用化学科の量子化学を他学科の欄から B群として数える", () => {
    const c = of("bio");
    const r = run(c, [other(c, "量子化学", "ac")]);
    expect(r.issues).toEqual([]);
    expect(result(r, "III").earned).toBe(200);
  });
  it("化学系特別枠とB群は、合わせて8単位まで", () => {
    const c = of("bio");
    const names = [
      "量子化学",
      "表面工学",
      "触媒設計",
      "界面化学",
      "高分子物理化学",
    ];
    const r = run(
      c,
      names.map((x) => other(c, x, "ac")),
    );
    expect(result(r, "III").earned).toBe(800);
  });
  it("指定のない他学科の科目は数えない（先進工学部には学部枠がない）", () => {
    const c = of("bio");
    const r = run(c, [other(c, "量子力学Ⅰ", "ap")]);
    expect(r.issues).toEqual([]);
    expect(result(r, "total").earned).toBe(0);
    expect(
      r.notes.some((x) => x.includes("他学科の科目のため算入しません")),
    ).toBe(true);
  });
  it("「足りない単位」の区分：先進工学部は第Ⅱ群・第Ⅲ群の条件も出し、情報学部は今までどおり", () => {
    const names = (c: Curriculum) =>
      shortCategories(c, evaluateCurriculum(c, []).results).map((x) => x.name);
    expect(names(of("mp"))).toEqual([
      "総合文化科目",
      "外国語科目",
      "保健体育科目",
      "第Ⅱ群 専門共通科目",
      "A群 専門工学科目Ⅰ",
      "A群 専門工学科目Ⅱ",
      "B群",
    ]);
    expect(names(of("bio"))).toContain("専門基礎科目");
    const cs = registry.find(
      (c) => c.id === "kogakuin-2024-information-cs-v1",
    )!;
    expect(names(cs)).toEqual([
      "総合文化科目",
      "外国語科目",
      "保健体育科目",
      "共通基礎科目",
      "専門基礎＋専門科目",
      "卒業論文",
    ]);
  });
});

describe("先進工学部（2025・2026年度入学）", () => {
  const later = registry.filter(
    (c) => c.faculty === "advanced" && c.entryYear !== 2024,
  );
  const at = (year: number, key: string) =>
    later.find((c) => c.id === `kogakuin-${year}-advanced-${key}-v1`)!;
  // Every course earned, but of the 選択必修 of 第Ⅰ群b only the named ones.
  const english = (c: Curriculum, names: string[]) =>
    syntheticGrades(c).filter((g) => {
      const p = c.placements.find((x) => x.courseId === g.courseId)!;
      return (
        p.section !== "I-b" || p.kind !== "selective" || names.includes(g.name)
      );
    });
  it.each([2025, 2026])("%i年度：5学科・6つの判定データ", (year) =>
    expect(
      later
        .filter((c) => c.entryYear === year)
        .map((c) => c.id.split("-").slice(3, -1).join("-"))
        .sort(),
    ).toEqual(["ac-chem", "ac-life", "ap", "bio", "ec", "mp"]),
  );
  it.each(later.map((c) => [`${c.entryYear} ${c.label}`, c] as const))(
    "%s：全科目を修得した架空の学生は卒業・卒論着手の条件を満たす",
    (_, c) => {
      const r = run(c, syntheticGrades(c));
      expect(r.results.filter((x) => x.status !== "met")).toEqual([]);
      expect(r.thesisEntry.results.filter((x) => x.status !== "met")).toEqual(
        [],
      );
      expect(r.progression.status).toBe("met");
    },
  );
  it("2025年度：外国語科目の選択必修2単位は応用英語の科目で取る", () => {
    const c = at(2025, "bio");
    const applied = run(c, english(c, ["ドイツ語初級", "フランス語初級"]));
    expect(result(applied, "I-b-applied").status).not.toBe("met");
    const ok = run(
      c,
      english(c, [
        "English for Intercultural Communication A",
        "English for Intercultural Communication B",
      ]),
    );
    expect(result(ok, "I-b-applied").status).toBe("met");
  });
  it("2026年度：言語コミュニケーション科目の選択必修2単位は区分全体で数える", () => {
    const c = at(2026, "bio");
    const r = run(c, english(c, ["ことばの科学A", "ことばの科学B"]));
    expect(result(r, "I-b-selective").status).toBe("met");
    expect(result(run(c, english(c, [])), "I-b-selective").status).not.toBe(
      "met",
    );
  });
  it("2026年度の機械理工学科：材料基礎工学・計算科学・工学試験と評価のうち4単位", () => {
    const c = at(2026, "mp");
    const names = masterFor(c)!.courses.map((m) => m.name);
    expect(names).toEqual(
      expect.arrayContaining(["計算科学", "工学試験と評価"]),
    );
    expect(names).not.toContain("医用機器");
  });
});
