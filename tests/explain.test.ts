import { describe, expect, it } from "vitest";
import { registry, sectionLabel } from "../src/data/registry";
import { explainLimits, explainRules } from "../src/domain/explain";

const find = (year: number, dept: string) => {
  const c = registry.find(
    (x) => x.entryYear === year && x.id.endsWith(`-${dept}-v1`),
  );
  if (!c) throw new Error(`${year} ${dept}`);
  return c;
};

describe("このサイトの判定のしかた", () => {
  it("卒業と卒論着手の同じ条件を1行にまとめる", () => {
    const c = find(2026, "ic");
    const rows = explainRules(c, (s) => sectionLabel(c, s) ?? s);
    const total = rows.find((r) => r.key === "total");
    expect(total).toMatchObject({
      graduation: "124単位以上",
      thesisEntry: "105単位以上",
    });
    const special = rows.find((r) => r.key === "mandatory-special");
    expect(special?.graduation).toBe("21単位以上");
    expect(special?.thesisEntry).toBe("27単位以上");
    expect(special?.counts).toContain("卒論着手は");
    // 卒論着手だけの条件
    expect(
      rows.find((r) => r.key === "mandatory-named")?.graduation,
    ).toBeUndefined();
    expect(new Set(rows.map((r) => r.key)).size).toBe(rows.length);
  });

  it("区分は学科の名前で、分野は科目名で示す", () => {
    const c = find(2026, "ic");
    const rows = explainRules(c, (s) => sectionLabel(c, s) ?? s);
    expect(rows.find((r) => r.key === "special")?.counts).toContain(
      "専門 通信・ネットワーク",
    );
    expect(rows.find((r) => r.key === "area-net")?.counts).toMatch(
      /^次の科目から：/,
    );
  });

  it("学部枠の上限を文で出す", () => {
    const c = find(2024, "cs");
    expect(explainLimits(c).join()).toMatch(/最大\d+単位まで/);
  });
});
