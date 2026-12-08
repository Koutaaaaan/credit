import { describe, expect, it } from "vitest";
import { parseStudentNumber, registry } from "../src/data/registry";
import { evaluateCurriculum } from "../src/domain/engine";
import { syntheticGrades } from "./synthetic-grades";

const tech = registry.filter((c) => c.faculty === "technology");

describe("工学部（2024年度入学）", () => {
  it("3学科・5つの判定データ（機械工・機械システム工はコースごと）", () =>
    expect(
      tech.map((c) => c.id.split("-").slice(3, -1).join("-")).sort(),
    ).toEqual(["ee", "me-eco", "me-mecha", "ms-basic", "ms-general"]));
  it.each(tech.map((c) => [c.label, c] as const))(
    "%s：全科目を修得した架空の学生は卒業・卒論着手の条件を満たす",
    (_, c) => {
      const r = evaluateCurriculum(c, syntheticGrades(c));
      expect(r.results.filter((x) => x.status !== "met")).toEqual([]);
      expect(r.thesisEntry.results.filter((x) => x.status !== "met")).toEqual(
        [],
      );
      expect(r.progression.status).toBe("met");
    },
  );
  it("C4 は電気電子工学科、A1・A2 はコースを選ぶ", () => {
    expect(parseStudentNumber("C424001").departmentLabel).toBe(
      "電気電子工学科",
    );
    expect(
      parseStudentNumber("A124001").choices.map((x) => x.departmentLabel),
    ).toEqual([
      "機械工学科 エコエネルギーコース",
      "機械工学科 メカノデザインコース",
    ]);
    expect(parseStudentNumber("A224001").choiceKind).toBe("course");
  });
  it("3年次科目履修条件：何も取っていなければ満たさない（電気電子は64単位・必修25単位）", () => {
    const ee = tech.find((c) => c.department === "ee")!;
    const r = evaluateCurriculum(ee, []);
    expect(r.progression.status).toBe("unmet");
    expect(r.progression.results.map((x) => x.required)).toEqual([6400, 2500]);
  });
  it("まだデータのない年度：電気電子は便覧から取り込める、コースのある機械系は対象外", () => {
    expect(parseStudentNumber("C427001").selfImport?.departments).toEqual([
      { id: "ee", label: "電気電子工学科" },
    ]);
    expect(parseStudentNumber("A127001").selfImport).toBeUndefined();
  });
});
