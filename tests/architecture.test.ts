import { describe, expect, it } from "vitest";
import { masterFor, parseStudentNumber, registry } from "../src/data/registry";
import { evaluateCurriculum } from "../src/domain/engine";
import type { Curriculum, Grade } from "../src/domain/schema";
import { identityIssue } from "../src/pdf/normalize";
import { groupLabel, shortCategories } from "../src/ui/ResultScreen";
import { syntheticGrades } from "./synthetic-grades";

const arch = registry.filter((c) => c.faculty === "architecture");
const of = (key: string) =>
  arch.find((c) => c.id === `kogakuin-2024-architecture-${key}-v1`)!;

let n = 0;
// A passed course of another department, listed under the PDF's 他学科 heading.
const other = (c: Curriculum, name: string, department: string): Grade => {
  const x = masterFor(c).courses.find(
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
// Passed courses of the student's own department, by name.
const own = (c: Curriculum, names: string[]) =>
  syntheticGrades(c).filter((g) => names.includes(g.name));
const run = (c: Curriculum, grades: Grade[]) =>
  evaluateCurriculum(c, grades, { master: masterFor(c) });
const result = (rs: ReturnType<typeof run>["results"], suffix: string) =>
  rs.find((x) => x.id.endsWith(`-${suffix}`))!;

describe("建築学部（2024年度入学）", () => {
  it("3学科の判定データ", () =>
    expect(arch.map((c) => c.department).sort()).toEqual([
      "arch",
      "design",
      "urban",
    ]));
  it.each(arch.map((c) => [c.label, c] as const))(
    "%s：全科目を修得した架空の学生は卒業・卒業研究着手・3年次の条件を満たす",
    (_, c) => {
      const r = evaluateCurriculum(c, syntheticGrades(c));
      expect(r.results.filter((x) => x.status !== "met")).toEqual([]);
      expect(r.thesisEntry.results.filter((x) => x.status !== "met")).toEqual(
        [],
      );
      expect(r.progression.status).toBe("met");
    },
  );
  it("学籍番号：DA・DB・DC は学科が決まり、DX（1・2年次）は学科を選ぶ", () => {
    expect(parseStudentNumber("DA24001").departmentLabel).toBe(
      "まちづくり学科",
    );
    expect(parseStudentNumber("DB24001").departmentLabel).toBe("建築学科");
    expect(parseStudentNumber("DC24001").departmentLabel).toBe(
      "建築デザイン学科",
    );
    const dx = parseStudentNumber("DX24001");
    expect(dx.choices.map((x) => x.departmentLabel)).toEqual([
      "まちづくり学科",
      "建築学科",
      "建築デザイン学科",
    ]);
    expect(dx.label).toContain("DX");
  });
  it("新3年次に DX → DA になった成績PDFも、同じ学生として受け付ける", () => {
    expect(identityIssue("DX24001", ["DA24001"])).toBeNull();
    expect(identityIssue("DA24001", ["DX24001"])).toBeNull();
    expect(identityIssue("DX24001", ["DA24002"])).not.toBeNull();
    expect(identityIssue("J124001", ["J224001"])).not.toBeNull();
  });
  it("自然科学系の1年次指定選択必修：基礎数学・微分積分Ⅰ・Ⅱは合わせて1科目", () => {
    const c = of("urban");
    const math = run(c, own(c, ["基礎数学", "微分積分Ⅰ"])).thesisEntry.results;
    expect(result(math, "I-e-first").status).toBe("met");
    expect(result(math, "I-e-first-other").status).toBe("unmet");
    const mixed = run(c, own(c, ["基礎数学", "化学概論"])).thesisEntry.results;
    expect(result(mixed, "I-e-first").status).toBe("met");
    expect(result(mixed, "I-e-first-other").status).toBe("met");
  });
  it("他学科の3・4年次配当の選択科目を、B群の選択科目として16単位まで数える", () => {
    const c = of("urban");
    const one = run(c, [other(c, "地盤･基礎工学", "arch")]);
    expect(one.issues).toEqual([]);
    expect(result(one.results, "B-elective").earned).toBe(200);
    const names = masterFor(c)
      .courses.filter(
        (x) =>
          x.department === "arch" &&
          x.group === "III" &&
          x.kind === "選択" &&
          ["3", "4"].includes(x.year) &&
          !c.courses.some((y) => y.department === "urban" && y.name === x.name),
      )
      .map((x) => x.name);
    expect(names.length).toBeGreaterThan(9);
    const many = run(
      c,
      names.map((x) => other(c, x, "arch")),
    );
    expect(result(many.results, "B-elective").earned).toBe(1600);
  });
  it("指定のない他学科の科目（他の2学科が履修した建築学科の線形代数学Ⅰ）は数えない", () => {
    const c = of("urban");
    const r = run(c, [other(c, "線形代数学Ⅰ", "arch")]);
    expect(result(r.results, "total").earned).toBe(0);
    expect(
      r.notes.some((x) => x.includes("他学科の科目のため算入しません")),
    ).toBe(true);
  });
  it("建築学科の学生には、線形代数学Ⅰは自分の学科のB群の選択科目", () => {
    const c = of("arch");
    const r = run(c, own(c, ["線形代数学Ⅰ"]));
    expect(result(r.results, "B-elective").earned).toBe(200);
  });
  it("画面の群の名前は A群・B群、「足りない単位」の区分", () => {
    const c = of("urban");
    expect(groupLabel(c, "第I群")).toBe("A群");
    expect(groupLabel(c, "第II群＋第III群")).toBe("B群");
    expect(
      shortCategories(c, evaluateCurriculum(c, []).results).map(
        (x) => `${x.group} ${x.name}`,
      ),
    ).toEqual([
      "A群 総合文化科目＋自然科学系科目",
      "A群 外国語科目",
      "A群 保健体育科目",
      "B群 専門基礎＋専門科目",
      "B群 卒業研究",
    ]);
  });
  it("卒業研究着手条件（卒業論文の代わりの名前）", () =>
    expect(of("design").thesisEntryName).toBe("卒業研究"));
});
