import { describe, expect, it } from "vitest";
import { parseStudentNumber, registry } from "../src/data/registry";
import { evaluateCurriculum } from "../src/domain/engine";
import { syntheticGrades } from "./synthetic-grades";

const all = registry.filter((c) => c.faculty === "technology");
const tech = all.filter((c) => c.entryYear === 2024);
const of = (year: number, key: string) =>
  all.find(
    (c) => c.entryYear === year && c.id.endsWith(`-technology-${key}-v1`),
  )!;

describe("工学部（2024〜2026年度入学）", () => {
  it.each([2024, 2025, 2026])(
    "%i年度：3学科・5つの判定データ（機械工・機械システム工はコースごと）",
    (year) =>
      expect(
        all
          .filter((c) => c.entryYear === year)
          .map((c) => c.id.split("-").slice(3, -1).join("-"))
          .sort(),
      ).toEqual(["ee", "me-eco", "me-mecha", "ms-basic", "ms-general"]),
  );
  it.each(all.map((c) => [`${c.entryYear} ${c.label}`, c] as const))(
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
  it("2026年度：機械工学科の「特別講義または学外研修」の条件はなくなった", () => {
    const has = (y: number) =>
      of(y, "me-eco").rules.some((r) => r.label.includes("特別講義"));
    expect([has(2025), has(2026)]).toEqual([true, false]);
  });
  it("2026年度：教職の科目（材料加工）は卒業の単位に入らない（表の「その他」）", () => {
    for (const key of ["me-eco", "ms-basic", "ms-general"]) {
      const c = of(2026, key);
      const ids = c.courses
        .filter((x) => x.name === "材料加工")
        .map((x) => x.id);
      expect(ids.length).toBeGreaterThan(0);
      for (const id of ids)
        expect(c.placements.find((p) => p.courseId === id)?.eligible).toBe(
          false,
        );
    }
  });
  it("2026年度：コースごとに自分のコースの区分を読む（機械工学科）", () => {
    const section = (key: string, name: string) => {
      const c = of(2026, key);
      const id = c.courses.find((x) => x.name === name)!.id;
      return c.placements.find((p) => p.courseId === id)?.section;
    };
    // エコエネルギーコースだけの科目
    expect(section("me-eco", "エンジンシステム")).toBe("III-B");
    expect(section("me-mecha", "エンジンシステム")).toBe("III-X");
    // メカノデザインコースだけの科目
    expect(section("me-eco", "CAD/CAM演習")).toBe("III-X");
    expect(section("me-mecha", "CAD/CAM演習")).toBe("III-B");
  });
});
