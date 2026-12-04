import { describe, expect, it } from "vitest";
import { buildCurriculum } from "../src/curriculum-import/build";
import { diffYears } from "../src/curriculum-import/diff";
import {
  parseImportSpec,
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

const committed = (spec: ImportSpec, dept: string) =>
  registry.find(
    (c) =>
      c.faculty === spec.faculty.id &&
      c.entryYear === spec.entryYear &&
      c.department === dept,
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
    for (const dept of Object.keys(spec.departments))
      it(`${path} ${dept}: 判定データは書き写しファイルから作り直したものと一致する`, () => {
        const c = committed(spec, dept);
        expect(c, "npm run import-curriculum を実行してください").toBeDefined();
        const { curriculum } = buildCurriculum(spec, dept, masterFor(c!));
        expect(JSON.parse(JSON.stringify(curriculum))).toEqual(c);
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
      "情報学部コンピュータ科学科: 条件「算入対象の合計単位」124単位（全区分） → 126単位（全区分）",
    );
  });
});
