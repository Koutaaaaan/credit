import { evaluateCurriculum } from "./engine";
import type { Curriculum, Grade } from "./schema";

type Options = NonNullable<Parameters<typeof evaluateCurriculum>[2]>;
type Assessment = ReturnType<typeof evaluateCurriculum>;
type Results = Assessment["results"];

// One grade list assessed three ways: what is passed now (the official
// reading), after this term's 履修中 courses (`projected`), and after that
// with the 卒業論文 also done (`planned`). The result screen counts the
// shortfall on `planned`: 履修中 and the 卒論 are taken as given.
export function evaluateOutlook(
  c: Curriculum,
  grades: Grade[],
  options: Options = {},
) {
  const now = evaluateCurriculum(c, grades, options);
  const project = (gs: Grade[]) =>
    evaluateCurriculum(c, gs, { ...options, countEnrolled: true });
  const projected = project(grades);
  const thesis = c.placements
    .filter(
      (p) =>
        p.section === "thesis" &&
        p.eligible &&
        !projected.accepted.includes(p.courseId),
    )
    .map((p) => p.courseId);
  const plan = (gs: Grade[], base: Assessment) =>
    thesis.length
      ? evaluateCurriculum(c, gs, {
          ...options,
          countEnrolled: true,
          assume: thesis,
        })
      : base;
  const planned = plan(grades, projected);
  return {
    ...now,
    projected,
    planned,
    dropping: droppingOf(grades, projected, planned, (gs) => {
      const p = project(gs);
      return { projected: p, planned: plan(gs, p) };
    }),
  };
}
export type Outlook = ReturnType<typeof evaluateOutlook>;

// What happens if one 履修中 course is failed. The graduation conditions are
// read with the 卒論 assumed (`planned`); the 卒論着手 conditions without it
// (`projected`), since the 卒論 never counts toward its own entry.
function droppingOf(
  grades: Grade[],
  projected: Assessment,
  planned: Assessment,
  without: (gs: Grade[]) => { projected: Assessment; planned: Assessment },
) {
  const margin = new Map<string, number>();
  for (const r of [...planned.results, ...projected.thesisEntry.results])
    if (r.metric !== "courses" && r.earned !== undefined && r.required !== undefined)
      margin.set(r.id, r.earned - r.required);
  // A condition that is worse once the course is gone: met → not met, or
  // further from its goal (credits, or courses of a 必修 list).
  const gap = (r: Results[number]) =>
    r.missing ?? r.missingCourses?.length ?? 0;
  const worse = (base: Results, next: Results) =>
    next.some((r) => {
      const b = base.find((x) => x.id === r.id);
      return (
        !!b &&
        b.status !== "review" &&
        ((b.status === "met" && r.status !== "met") || gap(r) > gap(b))
      );
    });
  const lower = (base: Results, next: Results) =>
    next
      .filter(
        (r) =>
          (base.find((x) => x.id === r.id)?.earned ?? 0) > (r.earned ?? 0),
      )
      .map((r) => r.id);
  const courses = grades
    .filter((g) => g.status === "enrolled" && g.confirmed)
    .map((g) => {
      const rest = without(grades.filter((x) => x !== g));
      return {
        courseId: g.courseId,
        name: g.name,
        // Credits this course adds (caps applied): 0 when it counts nowhere.
        credits: planned.earned - rest.planned.earned,
        mustPass:
          worse(planned.results, rest.planned.results) ||
          worse(projected.thesisEntry.results, rest.projected.thesisEntry.results),
        // Conditions this course counts toward.
        counts: [
          ...lower(planned.results, rest.planned.results),
          ...lower(
            projected.thesisEntry.results,
            rest.projected.thesisEntry.results,
          ),
        ],
      };
    })
    .filter((x) => x.credits > 0);
  // The others may be dropped together up to the least margin of the
  // conditions they count toward: each loses at most what was dropped.
  const others = courses.filter((x) => !x.mustPass);
  let allowance = others.reduce((a, x) => a + x.credits, 0);
  for (const id of new Set(others.flatMap((x) => x.counts)))
    allowance = Math.min(allowance, Math.max(0, margin.get(id) ?? 0));
  return {
    courses: courses.map(({ counts: _, ...x }) => x),
    allowance,
  };
}
