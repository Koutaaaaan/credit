import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { masterFor, registry } from "../../src/data/registry";
import { evaluateOutlook } from "../../src/domain/outlook";
import { evaluateCurriculum } from "../../src/domain/engine";
import { gradesFor, patternsFor } from "../../src/dev/patterns";
import { ResultScreen } from "../../src/ui/ResultScreen";
import type { Curriculum, Grade } from "../../src/domain/schema";

// 開発者モード「パターンで試す」の成績を、対応しているすべての年度・学部・学科で
// 作り、判定と結果画面の表示までを流す。止まったり、画面に NaN・undefined が
// 出たりしないかを確かめる（表示が適切かどうかは人が画面で見る）。
// 全学科で3分ほどかかるので、part1〜4 に分けて同時に流す。
export const PARTS = 4;
const RANDOM_RUNS = 5;

const screen = (c: Curriculum, grades: Grade[]) => {
  const result = evaluateOutlook(c, grades, { master: masterFor(c) });
  const html = renderToString(
    createElement(ResultScreen, {
      c,
      result,
      email: "j000000@g.kogakuin.jp",
      department: c.label,
      judgedAt: new Date("2026-12-11T12:00:00+09:00"),
      unverifiedId: true,
      transferred: false,
      toast: "",
      onCloseToast: () => {},
      onLogout: () => {},
      onReupload: () => {},
      onEdit: () => {},
    }),
  );
  // Text only: attribute values and class names are not shown to students.
  const text = html.replace(/<[^>]*>/g, " ");
  return { result, text };
};
const broken = /NaN|undefined|Infinity|\[object Object\]|null/;

export function checkPart(part: number) {
  const mine = registry.filter((_, i) => i % PARTS === part - 1);
  describe.each(mine.map((c) => [c.label, c] as const))("%s", (_, c) => {
    it("すべてのパターンで判定と結果画面が止まらず、数字が壊れない", () => {
      const assess = (gs: Grade[]) =>
        evaluateCurriculum(c, gs, { master: masterFor(c) });
      for (const p of patternsFor(c)) {
        const runs = p.id === "random" ? RANDOM_RUNS : 1;
        for (let seed = 1; seed <= runs; seed++) {
          const grades = gradesFor(c, p.id, seed);
          const where = `${c.label}：${p.label}（${seed}）`;
          const { result, text } = screen(c, grades);
          expect(text, where).not.toMatch(broken);
          expect(Number.isFinite(result.earned), where).toBe(true);
          // What each pattern is meant to show.
          if (p.id === "grad-just" || p.id === "grad-all")
            expect(result.status, where).toBe("met");
          if (p.id.startsWith("short:")) {
            const id = p.id.slice("short:".length);
            expect(
              assess(grades).results.find((r) => r.id === id)?.status,
              where,
            ).toBe("unmet");
          }
          if (p.id.startsWith("entry-short:")) {
            const id = p.id.slice("entry-short:".length);
            expect(
              assess(grades).thesisEntry.results.find((r) => r.id === id)
                ?.status,
              where,
            ).toBe("unmet");
          }
          if (p.id === "entry-before")
            expect(result.projected.thesisEntry.status, where).toBe("met");
          if (p.id === "enrolled")
            expect(result.planned.status, where).toBe("met");
          if (p.id === "review") expect(result.status, where).toBe("review");
        }
      }
    });
  });
}
