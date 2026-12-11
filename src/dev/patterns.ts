import { masterFor } from "../data/registry";
import { evaluateCurriculum } from "../domain/engine";
import {
  matches,
  units,
  type Curriculum,
  type Expression,
  type Grade,
  type Placement,
} from "../domain/schema";

// 開発者モード「パターンで試す」: grade lists made from a curriculum's own data,
// to see that every department's screens show each kind of student without
// errors. Nothing here is a real student's record. The same lists are run for
// every curriculum by tests/dev-patterns.test.ts.

export interface Pattern {
  id: string;
  label: string;
  group: "基本" | "卒業の条件が足りない" | "卒論着手の条件が足りない" | "そのほか";
}

type Status = "earned" | "enrolled" | "failed";
type Assessment = ReturnType<typeof evaluateCurriculum>;
type Rule = Curriculum["rules"][number];

// Seeded, so a pattern is the same every time (ランダム changes the seed).
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const shuffled = <T>(xs: T[], r: () => number) => {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
};

// The course rows a pattern is made of, in the order they are listed.
interface Row {
  courseId: string;
  status: Status;
}

class Maker {
  // Courses a student of this department can take and have counted, and the
  // 卒業論文 (or 卒業研究).
  readonly pool: Placement[];
  readonly thesis: Placement[];
  private readonly byId: Map<string, Placement>;
  constructor(readonly c: Curriculum) {
    const known = new Set(c.courses.map((x) => x.id));
    const usable = c.placements.filter(
      (p) => p.eligible && !p.external && known.has(p.courseId),
    );
    this.pool = usable.filter((p) => p.section !== "thesis");
    this.thesis = usable.filter((p) => p.section === "thesis");
    this.byId = new Map(usable.map((p) => [p.courseId, p]));
  }

  grades(rows: Row[], extra: Grade[] = []): Grade[] {
    const c = this.c;
    const years = Math.max(1, rows.length);
    return [
      ...rows.map((x, i): Grade => {
        const p = this.byId.get(x.courseId)!;
        const course = c.courses.find((y) => y.id === x.courseId);
        return {
          id: `pattern-${i + 1}`,
          courseId: x.courseId,
          name: course?.name ?? x.courseId,
          code: course?.officialCode ?? "",
          credits: p.credits,
          evaluation:
            x.status === "earned" ? "A" : x.status === "failed" ? "F" : "",
          // 1年次 first; 履修中 in the latest year.
          year: String(
            c.entryYear +
              (x.status === "enrolled" ? 3 : Math.floor((i / years) * 4)),
          ),
          status: x.status,
          confirmed: true,
          provenance: { kind: "manual", raw: "開発者モードのパターン" },
          creditSource: "pdf",
        };
      }),
      ...extra,
    ];
  }

  assess(ids: Iterable<string>) {
    const rows = [...ids].map((courseId) => ({
      courseId,
      status: "earned" as const,
    }));
    return evaluateCurriculum(this.c, this.grades(rows), {
      master: masterFor(this.c),
    });
  }

  // Whether an expression is met by the counted courses.
  private met(e: Expression, a: Assessment): boolean {
    if (e.type === "credits")
      return a.creditsFor(e.selector) >= units(e.minimum);
    if (e.type === "count")
      return (
        a.counted.filter((x) => matches(x.placement, e.selector)).length >=
        e.minimum
      );
    if (e.type === "allCourses")
      return e.courseIds.every((id) => a.accepted.includes(id));
    return e.type === "and"
      ? e.children.every((x) => this.met(x, a))
      : e.children.some((x) => this.met(x, a));
  }

  // Courses to add so an unmet expression is met (or comes closer).
  private needs(
    e: Expression,
    a: Assessment,
    have: Set<string>,
    r: () => number,
  ): string[] {
    if (this.met(e, a)) return [];
    // A course whose 算入上限 is already full adds nothing.
    const full = (p: Placement) =>
      this.c.caps.some(
        (cap, i) =>
          matches(p, cap.selector) &&
          a.caps[i].actual >= a.caps[i].maximum,
      );
    const candidates = (s: Parameters<typeof matches>[1]) =>
      shuffled(
        this.pool.filter(
          (p) => matches(p, s) && !have.has(p.courseId) && !full(p),
        ),
        r,
      );
    if (e.type === "credits") {
      let missing = units(e.minimum) - a.creditsFor(e.selector);
      const out: string[] = [];
      for (const p of candidates(e.selector)) {
        if (missing <= 0) break;
        out.push(p.courseId);
        missing -= units(p.credits);
      }
      return out;
    }
    if (e.type === "count") {
      const have = a.counted.filter((x) =>
        matches(x.placement, e.selector),
      ).length;
      return candidates(e.selector)
        .slice(0, e.minimum - have)
        .map((p) => p.courseId);
    }
    if (e.type === "allCourses")
      return e.courseIds.filter(
        (id) => !a.accepted.includes(id) && this.byId.has(id),
      );
    if (e.type === "and")
      return e.children.flatMap((x) => this.needs(x, a, have, r));
    const child = e.children[Math.floor(r() * e.children.length)];
    return this.needs(child, a, have, r);
  }

  // The rules of one assessment, the total (総取得単位) last: the others
  // usually fill most of it.
  rules(assessment: Rule["assessment"]) {
    const isTotal = (x: Rule) =>
      x.id === this.c.totalRuleId ||
      (x.expression.type === "credits" &&
        !Object.keys(x.expression.selector).length);
    const rs = this.c.rules.filter((x) => x.assessment === assessment);
    return [...rs.filter((x) => !isTotal(x)), ...rs.filter(isTotal)];
  }

  // Adds courses, one unmet rule at a time, until every rule of the
  // assessment is met: about the fewest a student would have.
  fill(assessment: Rule["assessment"], start: string[], seed: number) {
    const r = random(seed);
    const have = new Set(start);
    const rules = this.rules(assessment);
    for (let i = 0; i < 80; i++) {
      const a = this.assess(have);
      const results =
        assessment === "graduation"
          ? a.results
          : assessment === "thesis-entry"
            ? a.thesisEntry.results
            : a.progression.results;
      const unmet = rules.find(
        (x) => results.find((y) => y.id === x.id)?.status !== "met",
      );
      if (!unmet) break;
      const add = this.needs(unmet.expression, a, have, r);
      if (!add.length) break;
      add.forEach((id) => have.add(id));
    }
    return [...have];
  }

  // Takes courses away until the rule is not met.
  shortOf(ids: string[], rule: Rule, seed: number) {
    const r = random(seed);
    const leaves = (e: Expression): Expression[] =>
      e.type === "and" || e.type === "or" ? e.children.flatMap(leaves) : [e];
    const counts = (id: string) => {
      const p = this.byId.get(id)!;
      return leaves(rule.expression).some((e) =>
        e.type === "allCourses"
          ? e.courseIds.includes(id)
          : e.type === "credits" || e.type === "count"
            ? matches(p, e.selector)
            : false,
      );
    };
    const have = new Set(ids);
    const result = (a: Assessment) =>
      [...a.results, ...a.thesisEntry.results, ...a.progression.results].find(
        (x) => x.id === rule.id,
      );
    for (const id of shuffled(ids.filter(counts), r)) {
      if (result(this.assess(have))?.status !== "met") break;
      have.delete(id);
    }
    return [...have];
  }
}

const makers = new Map<string, Maker>();
const maker = (c: Curriculum) => {
  let m = makers.get(c.id);
  if (!m) makers.set(c.id, (m = new Maker(c)));
  return m;
};
// The two base lists, kept per curriculum: just enough to graduate, and just
// enough to start the 卒論.
const bases = new Map<string, { grad: string[]; entry: string[] }>();
const base = (c: Curriculum) => {
  let b = bases.get(c.id);
  if (!b) {
    const m = maker(c);
    b = {
      grad: m.fill(
        "graduation",
        m.thesis.map((p) => p.courseId),
        1,
      ),
      entry: m.rules("thesis-entry").length
        ? m.fill("thesis-entry", [], 2)
        : [],
    };
    bases.set(c.id, b);
  }
  return b;
};

export function patternsFor(c: Curriculum): Pattern[] {
  const m = maker(c);
  const entry = m.rules("thesis-entry");
  return [
    { id: "none", label: "何も取っていない（1年生の最初）", group: "基本" },
    { id: "grad-just", label: "卒業できる（ちょうど）", group: "基本" },
    { id: "grad-all", label: "全部取った", group: "基本" },
    {
      id: "enrolled",
      label: "足りない分を履修中で埋めている（卒論はまだ）",
      group: "基本",
    },
    ...(m.thesis.length
      ? [
          {
            id: "thesis-enrolled",
            label: `${c.thesisEntryName ?? "卒業論文"}を履修中の4年生`,
            group: "基本" as const,
          },
        ]
      : []),
    ...(entry.length
      ? [
          {
            id: "entry-before",
            label: "卒論着手の直前（3年後期）",
            group: "基本" as const,
          },
        ]
      : []),
    ...m.rules("graduation").map((r) => ({
      id: `short:${r.id}`,
      label: `「${r.label}」が足りない`,
      group: "卒業の条件が足りない" as const,
    })),
    ...entry.map((r) => ({
      id: `entry-short:${r.id}`,
      label: `「${r.label}」が足りない`,
      group: "卒論着手の条件が足りない" as const,
    })),
    { id: "failed", label: "不合格の科目がある", group: "そのほか" },
    {
      id: "review",
      label: "読み取れない行がある（要確認）",
      group: "そのほか",
    },
    { id: "random", label: "ランダム（押すたびに変わる）", group: "そのほか" },
  ];
}

// The grade list of a pattern. `seed` changes ランダム only.
export function gradesFor(c: Curriculum, id: string, seed = 1): Grade[] {
  const m = maker(c);
  const earned = (ids: string[]): Row[] =>
    ids.map((courseId) => ({ courseId, status: "earned" }));
  const thesisIds = new Set(m.thesis.map((p) => p.courseId));
  // Some of the courses (the 卒論 aside) as this term's 履修中.
  const someEnrolled = (ids: string[], share: number, s: number): Row[] => {
    const r = random(s);
    const now = new Set(
      shuffled(
        ids.filter((x) => !thesisIds.has(x)),
        r,
      ).slice(0, Math.ceil(ids.length * share)),
    );
    return ids.map((courseId) => ({
      courseId,
      status: now.has(courseId) ? "enrolled" : "earned",
    }));
  };
  if (id === "none") return [];
  if (id === "grad-just") return m.grades(earned(base(c).grad));
  if (id === "grad-all")
    return m.grades(earned([...m.pool, ...m.thesis].map((p) => p.courseId)));
  if (id === "enrolled")
    return m.grades(
      someEnrolled(
        base(c).grad.filter((x) => !thesisIds.has(x)),
        0.15,
        3,
      ),
    );
  if (id === "thesis-enrolled")
    return m.grades(
      someEnrolled(base(c).grad, 0.08, 4).map((x) =>
        thesisIds.has(x.courseId) ? { ...x, status: "enrolled" } : x,
      ),
    );
  if (id === "entry-before")
    return m.grades(someEnrolled(base(c).entry, 0.2, 5));
  if (id.startsWith("short:") || id.startsWith("entry-short:")) {
    const ruleId = id.slice(id.indexOf(":") + 1);
    const rule = c.rules.find((x) => x.id === ruleId);
    if (!rule) return [];
    const from = id.startsWith("short:") ? base(c).grad : base(c).entry;
    return m.grades(earned(m.shortOf(from, rule, 6)));
  }
  if (id === "failed") {
    const r = random(7);
    const have = base(c).grad;
    const others = shuffled(
      m.pool.filter((p) => !have.includes(p.courseId)),
      r,
    ).slice(0, 4);
    // One course failed once and passed when taken again.
    const again = have.find((x) => !thesisIds.has(x));
    return m.grades([
      ...(again ? [{ courseId: again, status: "failed" as const }] : []),
      ...earned(have),
      ...others.map((p) => ({ courseId: p.courseId, status: "failed" as const })),
    ]);
  }
  if (id === "review")
    return m.grades(earned(base(c).grad), [
      {
        id: "pattern-unknown-course",
        courseId: "",
        name: "読み取れなかった科目",
        code: "",
        credits: "2",
        evaluation: "A",
        year: String(c.entryYear + 1),
        status: "earned",
        confirmed: true,
        provenance: { kind: "manual", raw: "開発者モードのパターン" },
      },
      {
        id: "pattern-unknown-status",
        courseId: "",
        name: "評価が読み取れなかった行",
        code: "",
        credits: "",
        evaluation: "?",
        year: String(c.entryYear + 2),
        status: "unknown",
        confirmed: true,
        provenance: { kind: "manual", raw: "開発者モードのパターン" },
      },
    ]);
  if (id === "random") {
    const r = random(seed);
    const share = r();
    const rows: Row[] = shuffled(m.pool, r)
      .filter(() => r() < share)
      .map((p) => {
        const x = r();
        return {
          courseId: p.courseId,
          status: x < 0.7 ? "earned" : x < 0.85 ? "enrolled" : "failed",
        };
      });
    const t = r();
    for (const p of m.thesis)
      if (t > 1 / 3)
        rows.push({
          courseId: p.courseId,
          status: t > 2 / 3 ? "earned" : "enrolled",
        });
    // Now and then the same course twice (再履修).
    if (rows.length && r() < 0.3)
      rows.unshift({ courseId: rows[0].courseId, status: "failed" });
    return m.grades(rows);
  }
  return [];
}
