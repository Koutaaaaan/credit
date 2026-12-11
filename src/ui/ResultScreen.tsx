import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from "react";
import type { Outlook } from "../domain/outlook";
import { combinedShortfall, shortfallWithin } from "../domain/shortfall";
import { creditText, matches, units, type Curriculum } from "../domain/schema";
import {
  Blob,
  Button,
  Icon,
  RequirementRow,
  Shape,
  StatNumber,
  StatusBadge,
  Tabs,
  Toast,
  useEntered,
  type Status,
} from "./ds";
import { TopBar } from "./TopBar";
import { sectionLabel } from "../data/registry";
import { reportUrl } from "../data/report";
import {
  explainLimits,
  explainRules,
  thesisEntryNames,
} from "../domain/explain";

const GPA_SOURCE =
  "https://www.kogakuin.ac.jp/student/syllabus_binran/u53qdr00000037u3-att/gpa_2024.pdf";
type Assessment = Outlook["projected"];
type Rule = Assessment["results"][number];
type Tab = "grad" | "thesis";
// Courses listed in an opened row before 「すべての科目を表示」.
const COURSE_LIMIT = 9;

const num = (u: number) => Number(creditText(u));
// A rule's earned/required as shown: credits (×100) or, for 「○科目以上」, courses.
const amount = (r: Pick<Rule, "metric">, u: number) =>
  r.metric === "courses" ? u : num(u);
// Engine status → design status. Within 4 credits of a goal reads as あと少し.
const statusOf = (r: Pick<Rule, "status" | "missing">): Status =>
  r.status === "met"
    ? "done"
    : r.status === "review"
      ? "review"
      : (r.missing ?? 0) <= 400 && r.missing
        ? "near"
        : "short";
const lackText = (r: Rule) =>
  r.metric === "courses" || r.missingCourses
    ? `あと${r.missingCourses?.length ?? r.missing}科目`
    : `あと${creditText(r.missing ?? 0)}単位`;
const isTotal = (r: Rule) =>
  r.expression.type === "credits" && !Object.keys(r.expression.selector).length;
// Rule ids are `${curriculum id}-${suffix}`; thesis-entry rules add `entry-`.
const suffix = (c: Curriculum, r: Rule) =>
  r.id.slice(c.id.length + 1).replace(/^entry-/, "");
// The 区分 whose shortfall is listed under 足りない単位 (graduation rules).
const CATEGORIES = [
  ["I-a", "第I群", "総合文化科目"],
  ["I-b", "第I群", "外国語科目"],
  ["I-c", "第I群", "保健体育科目"],
  ["II-a", "第II群", "共通基礎科目"],
  ["special", "第II群＋第III群", "専門基礎＋専門科目"],
] as const;
// 群の表示名（建築学部は A群・B群）: "第II群＋第III群" → "B群".
export const groupLabel = (c: Curriculum, label: string) => {
  const g = c.groupNames;
  if (!g) return label;
  const name: Record<string, string> = {
    第I群: g.I,
    第II群: g.II,
    第III群: g.III,
  };
  return [...new Set(label.split("＋").map((x) => name[x] ?? x))].join("＋");
};
// 第I群 a)〜c)・第II群 a) take this year's name from the condition table
// (2026年度は外国語科目 → 言語コミュニケーション科目); the list above is the usual one.
const ownName = (s: string, r: Rule | undefined, usual: string) =>
  r && /^I{1,2}-[a-d]$/.test(s) ? r.label : usual;

// The 区分 listed under 足りない単位: the 区分 the graduation rules count
// (a whole 区分, or its 必修/選択必修; not named courses), widest first, never
// two that share a 区分. A 区分 whose conditions are only 必修/選択必修
// (先進工学部の第Ⅱ群) is listed too. 情報学部 keeps its usual names
// (CATEGORIES); other faculties use their rules' names.
export function shortCategories(c: Curriculum, results: Rule[]) {
  const known = new Map<string, readonly [string, string]>(
    CATEGORIES.map(([s, group, name]) => [s, [group, name]]),
  );
  const sectionsOf = (r: Rule) =>
    r.expression.type === "credits" &&
    r.expression.selector.sections &&
    Object.keys(r.expression.selector).every((k) =>
      ["sections", "kinds"].includes(k),
    )
      ? r.expression.selector.sections
      : undefined;
  const pure = (r: Rule) =>
    r.expression.type === "credits" && !r.expression.selector.kinds;
  // One rule per set of 区分: the whole-区分 rule when there is one.
  const bySections = new Map<string, Rule>();
  for (const r of results) {
    if (!sectionsOf(r) || isTotal(r)) continue;
    const key = [...sectionsOf(r)!].sort().join();
    const had = bySections.get(key);
    if (!had || (!pure(had) && pure(r))) bySections.set(key, r);
  }
  const candidates = [...bySections.values()];
  const within = (a: string[], b: string[]) => a.every((x) => b.includes(x));
  const widest = (list: Rule[]) =>
    list.filter(
      (r) =>
        !list.some(
          (o) =>
            o !== r &&
            within(sectionsOf(r)!, sectionsOf(o)!) &&
            sectionsOf(o)!.length > sectionsOf(r)!.length,
        ),
    );
  // Whole-区分 rules first; a 必修/選択必修 rule only for 区分 none of them
  // covers (else 「必修科目（共通基礎〜専門）」 would swallow them).
  const chosen: Rule[] = [];
  for (const r of [
    ...widest(candidates.filter(pure)),
    ...widest(candidates.filter((r) => !pure(r))),
  ])
    if (
      !chosen.some((o) =>
        sectionsOf(o)!.some((x) => sectionsOf(r)!.includes(x)),
      )
    )
      chosen.push(r);
  const groupOf = (sections: string[]) => {
    const groups = [
      ...new Set(
        sections.map((x) =>
          x.startsWith("III") || x === "thesis"
            ? "第III群"
            : x.startsWith("II")
              ? "第II群"
              : "第I群",
        ),
      ),
    ];
    return groups.join("＋");
  };
  // 第I群 a)〜d), 第II群 a)〜c), 第III群, 卒業論文.
  const order = (r: Rule) =>
    Math.min(
      ...sectionsOf(r)!.map((x) =>
        x === "thesis"
          ? 99
          : x.startsWith("III")
            ? 50
            : x.startsWith("II")
              ? 10 + x.charCodeAt(3) - 96
              : x.charCodeAt(2) - 96,
      ),
    );
  chosen.sort((a, b) => order(a) - order(b));
  return chosen.map((r) => {
    const s = suffix(c, r);
    const usual = known.get(s);
    return {
      r,
      sections: sectionsOf(r)!,
      group: groupLabel(c, usual?.[0] ?? groupOf(sectionsOf(r)!)),
      name: usual
        ? ownName(s, r, usual[1])
        : r.label.replace(/の(必修|選択必修)(（.*）)?$/, ""),
    };
  });
}

interface Detail {
  label: string;
  value: string;
  status?: Status;
  badge?: string;
}
interface Course {
  id: string;
  name: string;
  credits: string;
  enrolled: boolean;
  // 履修中 and failing it leaves a condition short.
  mustPass?: boolean;
}
interface Row {
  key: string;
  name: string;
  rule?: Rule;
  // A row with no 必要単位: its text (in place of the bar) and 履修中 credits.
  // With courses it opens like the other rows.
  noReq?: { earned: string; text?: string; pending?: number; badge: string };
  details: Detail[];
  note?: string;
  courses?: Course[];
}
// A rule's badge as the hero reads it (履修中 and the 卒論 taken as given).
type Look = (r: Rule) => [Status, string];
const ruleDetail = (r: Rule, look: Look, label = r.label): Detail => {
  const [status, badge] = look(r);
  return {
    label,
    value:
      r.expression.type === "allCourses"
        ? `${r.expression.courseIds.length - (r.missingCourses?.length ?? 0)} / ${r.expression.courseIds.length} 科目`
        : r.metric === "courses"
          ? `${r.earned ?? 0} / ${r.required ?? 0} 科目`
          : `${creditText(r.earned ?? 0)} / ${creditText(r.required ?? 0)} 単位`,
    status,
    badge,
  };
};

export function ResultScreen({
  c,
  result,
  email,
  department,
  judgedAt,
  unverifiedId,
  transferred,
  selfImported = false,
  toast,
  onCloseToast,
  onLogout,
  onReupload,
  onEdit,
}: {
  c: Curriculum;
  result: Outlook;
  email: string;
  department: string;
  judgedAt: Date;
  unverifiedId: boolean;
  // 出席番号401以降（転籍・編入学）.
  transferred: boolean;
  // Rules imported by the student from their own handbook PDF (参考).
  selfImported?: boolean;
  toast: string;
  onCloseToast: () => void;
  onLogout: () => void;
  onReupload: () => void;
  onEdit: () => void;
}) {
  const entered = useEntered();
  const entryNames = thesisEntryNames(c);
  // 卒業論文 under this faculty's name (建築学部「卒業研究」).
  const thesisName = c.thesisEntryName ?? "卒業論文";
  const thesisShort = c.thesisEntryName ?? "卒論";
  const [hover, setHover] = useState(false);
  const [tab, setTab] = useState<Tab>("grad");
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [showAll, setShowAll] = useState<Record<string, boolean>>({});
  const reqRef = useRef<HTMLElement>(null);
  const { projected, planned } = result;
  // The 卒論 on the grade PDF (履修中 or passed): the student has started it,
  // so its 着手条件 is behind them. Being taken in the 後期 means this is the
  // last term before graduation.
  const thesisRows = projected.counted.filter(
    (x) => x.placement.section === "thesis",
  );
  const thesisStarted = thesisRows.length > 0;
  const month = judgedAt.getMonth() + 1;
  const lastTerm =
    thesisRows.some((x) => x.enrolled) && (month >= 10 || month <= 3);
  const hasThesis = result.thesisEntry.results.length > 0 && !thesisStarted;
  const onThesisTab = tab === "thesis" && hasThesis;
  const rules = onThesisTab ? result.thesisEntry.results : result.results;
  // The same rules once the 履修中 courses are passed.
  const projectedRules = onThesisTab
    ? projected.thesisEntry.results
    : projected.results;
  const projectedOf = (r: Rule) => projectedRules.find((x) => x.id === r.id);
  // And once the 卒論 is passed too (graduation only: the 卒論 never counts
  // toward its own entry).
  const plannedRules = onThesisTab
    ? projected.thesisEntry.results
    : planned.results;
  // Rows, boxes and lists read like the hero: 達成 now, 履修中で達成 once the
  // 履修中 courses pass, the 卒論 still to come, or what is missing even then.
  const look: Look = (r) => {
    if (r.status === "met") return ["done", "達成"];
    if (r.status === "review") return ["review", "要確認"];
    const p = plannedRules.find((x) => x.id === r.id) ?? r;
    if (p.status === "review") return ["review", "要確認"];
    if (p.status !== "met") return ["short", lackText(p)];
    if (projectedOf(r)?.status === "met") return ["near", "履修中で達成"];
    return [
      "none",
      suffix(c, r) === "thesis"
        ? `${thesisShort}を取る前提`
        : `${thesisShort}で達成`,
    ];
  };
  // 履修中 credits a rule gains (0 for 科目数 or 必修 lists).
  const gainOf = (r: Rule) =>
    r.metric === "courses" || r.expression.type !== "credits"
      ? 0
      : (projectedOf(r)?.earned ?? 0) - (r.earned ?? 0);
  // And the 卒論's credits on top of that (0 on the 卒論着手 tab).
  const thesisGainOf = (r: Rule) =>
    r.metric === "courses" || r.expression.type !== "credits"
      ? 0
      : (plannedRules.find((x) => x.id === r.id)?.earned ?? 0) -
        (projectedOf(r)?.earned ?? 0);
  // Course ids being taken this term, and the 卒論 assumed.
  const enrolledIds = new Set(
    projected.counted.filter((x) => x.enrolled).map((x) => x.placement.courseId),
  );
  const assumedIds = new Set(
    planned.counted.filter((x) => x.assumed).map((x) => x.placement.courseId),
  );
  // 履修中 courses that cannot be failed (落とせない).
  const mustPassIds = new Set(
    result.dropping.courses
      .filter((x) => x.mustPass)
      .map((x) => x.courseId),
  );
  const bySuffix = (s: string) => rules.find((r) => suffix(c, r) === s);
  const gradTotal = result.results.find(isTotal);
  const thesisTotal = result.thesisEntry.results.find(isTotal);
  const goal = gradTotal?.required ?? 0;
  // Its mark on the bar, until the 卒論 has started.
  const entryGoal = thesisStarted ? undefined : thesisTotal?.required;

  // Credits (×100) passed, being taken this term, and the 卒論 assumed.
  const earnedU = result.earned;
  const nowU = projected.earned - result.earned;
  const thesisU = planned.earned - projected.earned;
  // 不足 = what is still missing once 履修中 and the 卒論 are passed.
  const need = combinedShortfall(c, planned.results);
  const shorts = shortCategories(c, result.results).flatMap(
    ({ r, sections, group, name }) => {
      const short = shortfallWithin(c, planned.results, { sections });
      return short > 0 ? [{ id: r.id, group, name, short }] : [];
    },
  );
  const catShort = shorts.reduce((a, x) => a + x.short, 0);
  const free = Math.max(0, need - catShort);
  const isShort = need > 0;
  // Which 履修中 courses may be failed: those whose failing alone leaves a
  // condition short (卒業, or 卒論着手) cannot; the others, up to the least
  // margin of the conditions they count toward.
  const mustPass = result.dropping.courses.filter((x) => x.mustPass);
  const canDrop = result.dropping.courses.filter((x) => !x.mustPass);
  const canDropU = canDrop.reduce((a, x) => a + x.credits, 0);
  const allowance = result.dropping.allowance;
  const dropText = (() => {
    if (!canDrop.length)
      return `履修中の${creditText(nowU)}単位は、1単位も落とせません。1科目でも落とすと不足になります。`;
    const head = mustPass.length
      ? `落とせない科目：${mustPass.map((x) => x.name).join("、")}。ほかの科目は、`
      : "履修中の科目は、";
    return (
      head +
      (allowance >= canDropU
        ? "すべて落としても条件を満たします。"
        : allowance >= Math.min(...canDrop.map((x) => x.credits))
          ? `合わせて${creditText(allowance)}単位までなら落としても条件を満たします。`
          : "1科目までなら落としても条件を満たします。")
    );
  })();
  // 卒論着手: shortfall now and once the 履修中 courses are passed.
  const entryGap = combinedShortfall(c, result.thesisEntry.results);
  const entryGapNow = combinedShortfall(c, projected.thesisEntry.results);

  const sectionCredits = (sections: string[]) =>
    creditText(result.creditsFor({ sections }));
  const pendingCredits = (sections: string[]) =>
    projected.creditsFor({ sections }) - result.creditsFor({ sections });
  // 第Ⅲ群 sections other than the thesis (区分 names differ by department).
  const thirdSections = [
    ...new Set(
      c.placements.map((p) => p.section).filter((s) => s.startsWith("III-")),
    ),
  ];
  // Per-区分 選択必修 conditions (CS: III-A〜C, 情報科学科: 経営情報など,
  // 情報通信工学科: area-*). 情報デザイン学科 has none.
  const areaSuffixes = rules
    .map((r) => suffix(c, r))
    .filter((s) => /^III-.+-selective$|^area-/.test(s));
  // 情報科学科 p4 注4: the 卒論着手 65単位 leaves out other departments' courses.
  const specialExpr = bySuffix("special")?.expression;
  const externalCounts =
    specialExpr?.type !== "credits" ||
    !!specialExpr.selector.sections?.includes("external");
  // Counted and 履修中 courses a selector picks, 履修中 first.
  const coursesIn = (selector: Parameters<typeof matches>[1]): Course[] =>
    projected.counted
      .filter((x) => !x.assumed && matches(x.placement, selector))
      .map((x) => ({
        id: x.placement.courseId,
        name: x.name,
        credits: `${creditText(units(x.placement.credits))}単位`,
        enrolled: x.enrolled,
        mustPass: x.enrolled && mustPassIds.has(x.placement.courseId),
      }))
      .sort((a, b) => Number(b.enrolled) - Number(a.enrolled));
  // Those of a rule.
  const coursesOf = (r: Rule): Course[] => {
    const e = r.expression;
    return e.type === "credits" ? coursesIn(e.selector) : [];
  };

  // Rows of the requirement groups for the selected tab. Rules not placed in a
  // group are listed under その他 so nothing the engine checks goes unseen.
  const used = new Set<string>();
  const take = (s: string) => {
    const r = bySuffix(s);
    if (r) used.add(r.id);
    return r;
  };
  const row = (
    s: string,
    name: string,
    subs: string[] = [],
    note?: string,
    info: Detail[] = [],
  ): Row | null => {
    const rule = take(s);
    if (!rule) return null;
    name = ownName(s, rule, name);
    const required = rule.required ?? 0;
    const earned = rule.earned ?? 0;
    const gain = (projectedOf(rule)?.earned ?? 0) - earned;
    const details: Detail[] = [
      { label: "必要単位", value: `${creditText(required)}単位以上` },
    ];
    if (gain > 0)
      details.push({ label: "履修中", value: `${creditText(gain)} 単位` });
    for (const x of subs) {
      const sub = take(x);
      if (sub) details.push(ruleDetail(sub, look));
    }
    const nowNote =
      gain > 0 && rule.status !== "met"
        ? earned + gain >= required
          ? `履修中の${creditText(gain)}単位を取得すると達成します。`
          : `履修中の${creditText(gain)}単位を取得しても、あと${creditText(required - earned - gain)}単位足りません。`
        : "";
    return {
      key: rule.id,
      name,
      rule,
      details: details.concat(info),
      note: [note, nowNote].filter(Boolean).join("") || undefined,
      courses: coursesOf(rule),
    };
  };
  const required = (s: string) => {
    const r = bySuffix(s);
    return r ? [r] : [];
  };
  const groups: { label: string; name: string; rows: Row[] }[] = [
    {
      label: "第I群",
      name: "総合教育科目",
      rows: [
        row("I-a", "総合文化科目"),
        row("I-b", "外国語科目", ["I-b-required"]),
        row("I-c", "保健体育科目"),
        {
          key: "I-d",
          name: "キャリア支援科目",
          noReq: {
            earned: sectionCredits(["I-d"]),
            pending: num(pendingCredits(["I-d"])),
            badge: "条件なし",
          },
          details: [
            { label: "必要単位", value: "なし" },
            ...(pendingCredits(["I-d"]) > 0
              ? [
                  {
                    label: "履修中",
                    value: `${creditText(pendingCredits(["I-d"]))} 単位`,
                  },
                ]
              : []),
          ],
          note: "取得した単位は総取得単位に含まれます。",
          courses: coursesIn({ sections: ["I-d"] }),
        },
      ].filter((x): x is Row => !!x),
    },
    {
      label: "第II群",
      name: "専門共通科目",
      rows: [row("II-a", "共通基礎科目", ["II-a-required"])].filter(
        (x): x is Row => !!x,
      ),
    },
    {
      label: "第II群＋第III群",
      name: "合算して判定",
      rows: [
        row(
          "special",
          "専門基礎＋専門科目（卒論以外）",
          [
            "mandatory-special",
            "mandatory-named",
            "selective",
            ...areaSuffixes,
          ],
          externalCounts
            ? "専門基礎科目と専門科目（卒業論文以外）は、合算した単位数で判定します。他学科の科目は学部枠として最大6単位まで含みます。"
            : "専門基礎科目と専門科目（卒業論文以外）は、合算した単位数で判定します。卒業論文着手の条件には、他学科の科目を含みません。",
          [
            {
              label: "内訳：専門基礎科目",
              value: `${sectionCredits(["II-b"])} 単位`,
            },
            {
              label: "内訳：専門科目（卒業論文以外）",
              value: `${sectionCredits(thirdSections)} 単位`,
            },
            ...(externalCounts
              ? [
                  {
                    label: "内訳：他学科の科目（学部枠）",
                    value: `${sectionCredits(["external"])} 単位`,
                  },
                ]
              : []),
          ],
        ),
      ].filter((x): x is Row => !!x),
    },
    {
      label: "第III群",
      name: "専門科目",
      rows: [
        !onThesisTab
          ? row(
              "thesis",
              thesisName,
              [],
              `${thesisName}は、ほかの区分とは別の卒業要件として判定します。`,
            )
          : {
              key: "thesis-none",
              name: thesisName,
              noReq: {
                earned: sectionCredits(["thesis"]),
                text: `${entryNames.full}には含まれません。`,
                badge: "対象外",
              },
              details: [],
            },
      ].filter((x): x is Row => !!x),
    },
  ];
  // Mark the rules shown elsewhere (total in the hero, required lists below).
  rules.filter(isTotal).forEach((r) => used.add(r.id));
  const mandatoryBoxes = [
    ...required("I-b-required"),
    ...required("II-a-required"),
    ...required("mandatory-special"),
    ...required("selective"),
    ...areaSuffixes.flatMap(required),
  ];
  const courseLists = rules.filter((r) => r.expression.type === "allCourses");
  [...mandatoryBoxes, ...courseLists].forEach((r) => used.add(r.id));
  // A rule counting only 第I群 区分 is listed under 第I群; only 第III群 and the
  // 卒業論文 (建築学部: all of B群, 専門基礎 included) under 第III群. Other
  // rules (several 群, named courses) stay under その他.
  const oneB = !!c.groupNames && c.groupNames.II === c.groupNames.III;
  const groupIndexOf = (r: (typeof rules)[number]) => {
    const e = r.expression;
    if (e.type !== "credits" || e.selector.courseIds) return -1;
    const s = e.selector.sections;
    if (!s?.length) return -1;
    if (s.every((x) => x.startsWith("I-")))
      return groups.findIndex((g) => g.label === "第I群");
    if (
      s.every(
        (x) =>
          x.startsWith("III") ||
          x === "thesis" ||
          (oneB && x.startsWith("II-")),
      )
    )
      return groups.findIndex((g) => g.label === "第III群");
    return -1;
  };
  for (const r of rules.filter((r) => !used.has(r.id))) {
    const i = groupIndexOf(r);
    const x = i >= 0 ? row(suffix(c, r), r.label) : null;
    if (x) groups[i].rows.push(x);
  }
  const rest = rules.filter((r) => !used.has(r.id));
  if (rest.length)
    groups.push({
      label: "その他",
      name: "その他の条件",
      rows: rest.map((r) => ({
        key: r.id,
        name: r.label,
        rule: r,
        details: [],
      })),
    });
  const courseName = (id: string) =>
    c.courses.find((x) => x.id === id)?.name ?? id;

  const toggle = (k: string) => setOpen((o) => ({ ...o, [k]: !o[k] }));
  const reviewCount = result.issues.length;
  const review = result.status === "review";
  const scrollToRequirements = () => {
    const el = reqRef.current;
    if (el)
      window.scrollTo({
        top: el.getBoundingClientRect().top + window.scrollY - 24,
        behavior: "smooth",
      });
  };
  const showThesis = (e: MouseEvent) => {
    e.preventDefault();
    setTab("thesis");
    scrollToRequirements();
  };
  // A 足りない単位 row opens its 区分 on the 卒業条件 tab.
  const jump = (id: string) => {
    setTab("grad");
    setOpen((o) => ({ ...o, [id]: true }));
    scrollToRequirements();
  };

  const t = creditText;
  const heroBadge: [Status, string] = review
    ? ["review", "要確認"]
    : isShort
      ? ["short", `不足 ${t(need)}単位`]
      : ["done", "不足なし"];
  // What the shortfall takes as given, for the lead text.
  const assumptions = [
    nowU > 0 && `履修中の${t(nowU)}単位`,
    thesisU > 0 && `${thesisName}（${t(thesisU)}単位）`,
  ].filter(Boolean);
  const lead = isShort
    ? (shorts.length
        ? `${shorts.length}つの区分で${t(catShort)}単位が不足しています。`
        : "") +
      (free > 0
        ? `${shorts.length ? "残りの" : ""}${t(free)}単位は、どの区分の科目でも構いません。`
        : "") +
      (assumptions.length
        ? `${assumptions.join("と")}は、すべて取得する前提です。`
        : "")
    : result.status === "met"
      ? "登録済みの卒業要件（単位数・区分・必修・選択必修）をすべて満たしています。"
      : assumptions.length
        ? `${[nowU > 0 && `今学期の履修中科目（${t(nowU)}単位）`, thesisU > 0 && `${thesisName}（${t(thesisU)}単位）`].filter(Boolean).join("と")}を取得すれば、卒業条件をすべて満たします。`
        : "";

  // 足りない単位: what the total is left after (the same as the hero's), and
  // that it is the sum of the rows listed.
  const shortTitle = `${[nowU > 0 && "履修中の科目", thesisU > 0 && thesisShort].filter(Boolean).join("と")}${nowU > 0 || thesisU > 0 ? "をすべて取っても、" : ""}あと${t(need)}単位足りません`;
  const rowCount = shorts.length + (free > 0 ? 1 : 0);
  const shortSum =
    rowCount > 1 && catShort + free === need
      ? `並んでいる${rowCount}つを合わせた単位数です。`
      : "";

  // The bar: passed, 履修中, still missing, then the 卒論 assumed.
  const scale = Math.max(goal, earnedU + nowU + need + thesisU, 1);
  const at = (u: number) => `${(u / scale) * 100}%`;
  const noteTone = isShort
    ? "short"
    : nowU > 0 && (mustPass.length || !canDrop.length)
      ? "tight"
      : "ok";
  const barNote = isShort
    ? nowU > 0
      ? `履修中の${t(nowU)}単位をすべて取得しても、卒業条件まであと${t(need)}単位足りません。`
      : `卒業条件まで、あと${t(need)}単位足りません。`
    : nowU === 0
      ? thesisU > 0
        ? `${thesisName}（${t(thesisU)}単位）を取得すれば、卒業条件を満たします。`
        : "取得済みの単位で、卒業条件を満たしています。"
      : dropText;

  // 卒論着手 pill: 達成 / 履修中で届く (あと少し) / 不足.
  const entryState: Status =
    result.thesisEntry.status === "review"
      ? "review"
      : result.thesisEntry.status === "met"
        ? "done"
        : entryGapNow === 0
          ? "near"
          : "short";
  const entryBadge =
    entryState === "review"
      ? "要確認"
      : entryState === "done"
        ? "達成"
        : `あと${t(entryGap)}単位`;
  const entryText =
    entryState === "review"
      ? "読み取れなかった成績があるため、確定できません"
      : entryState === "done"
        ? `${entryGoal ? t(entryGoal) : ""}単位以上・科目区分の条件をすべて満たしています`
        : entryState === "near"
          ? `履修中の${t(nowU)}単位を取得すると、着手条件を満たします`
          : nowU > 0
            ? `履修中の${t(nowU)}単位を取得しても、着手条件まであと${t(entryGapNow)}単位です`
            : `着手条件まで、あと${t(entryGap)}単位です`;

  const entryLabel = entryGoal ? `（${t(entryGoal)}単位）` : "";

  // 3年次科目履修条件 (工学部など): the same pill, without a tab of its own.
  const hasProgression = result.progression.results.length > 0;
  const progressGap = combinedShortfall(c, result.progression.results);
  const progressGapNow = combinedShortfall(c, projected.progression.results);
  const progressState: Status =
    result.progression.status === "review"
      ? "review"
      : result.progression.status === "met"
        ? "done"
        : progressGapNow === 0
          ? "near"
          : "short";
  const progressBadge =
    progressState === "review"
      ? "要確認"
      : progressState === "done"
        ? "達成"
        : `あと${t(progressGap)}単位`;
  const progressText =
    progressState === "review"
      ? "読み取れなかった成績があるため、確定できません"
      : progressState === "done"
        ? "3年次の科目を履修する条件を満たしています"
        : progressState === "near"
          ? `履修中の${t(nowU)}単位を取得すると、条件を満たします`
          : nowU > 0
            ? `履修中の${t(nowU)}単位を取得しても、あと${t(progressGapNow)}単位です`
            : `条件まで、あと${t(progressGap)}単位です`;
  const nextSteps: [string, string][] = isShort && lastTerm
    ? [
        [
          "今期の卒業に足りない分を、教務窓口に相談する",
          `${nowU > 0 ? `履修中の${t(nowU)}単位をすべて取得しても、` : ""}今期の卒業にはあと${t(need)}単位足りません${shorts.length ? `（${shorts.map((x) => x.name).join("・")}${free > 0 ? "・区分を問わない分" : ""}）` : ""}。卒業の時期と履修のしかたを、早めに教務窓口で確認してください。`,
        ],
        ...(nowU > 0
          ? [
              [
                `履修中の${t(nowU)}単位を取り切る`,
                "不足の計算は、履修中の単位をすべて取得する前提です。落とすと、その分だけ不足が増えます。",
              ] as [string, string],
            ]
          : []),
      ]
    : isShort
    ? [
        [
          "来期の履修登録で、不足分を優先する",
          shorts.length
            ? `${shorts.map((x) => x.name).join("・")}の科目を先に登録してください。${free > 0 ? `区分を問わない${t(free)}単位は、そのあとで選べます。` : ""}`
            : `どの区分の科目でも構いません。あと${t(free)}単位を登録してください。`,
        ],
        ...(hasThesis && entryState !== "done" && entryState !== "review"
          ? [
              [
                nowU > 0
                  ? `履修中の${t(nowU)}単位を取り切る`
                  : `${thesisName}の着手条件を満たす`,
                entryGapNow === 0
                  ? `取得すると${thesisName}の着手条件${entryLabel}を満たし、${thesisShort}をはじめられます。`
                  : `${nowU > 0 ? "取得しても" : ""}着手条件まであと${t(entryGapNow)}単位です。来期は${t(entryGapNow)}単位以上の上積みが必要です。`,
              ] as [string, string],
            ]
          : nowU > 0
            ? [
                [
                  `履修中の${t(nowU)}単位を取り切る`,
                  "不足の計算は、履修中の単位をすべて取得する前提です。落とすと、その分だけ不足が増えます。",
                ] as [string, string],
              ]
            : []),
        [
          "教務窓口で履修計画を確認する",
          "判定は目安です。来期に取る科目が条件に合うか、履修登録の前に教務窓口で確認してください。",
        ],
      ]
    : [
        ...(nowU > 0
          ? [
              [
                mustPass.length && canDrop.length
                  ? "落とせない科目を取り切る"
                  : `履修中の${t(nowU)}単位を取り切る`,
                !canDrop.length
                  ? "1科目でも落とすと不足になります。出席と課題の提出を優先してください。"
                  : mustPass.length
                    ? `${mustPass.map((x) => x.name).join("、")}は、1科目でも落とすと不足になります。出席と課題の提出を優先してください。`
                    : dropText,
              ] as [string, string],
            ]
          : []),
        ...(thesisU > 0
          ? [
              [
                `${thesisName}の着手手続きをする`,
                "研究室配属と着手届の時期を、学科の案内で確認してください。",
              ] as [string, string],
            ]
          : []),
        [
          "教務窓口で最終確認する",
          "判定は目安です。卒業見込みの正式な確認は、教務窓口で行ってください。",
        ],
      ];

  return (
    <div className="page result">
      <Shape
        entered={entered}
        hover={hover}
        delay={300}
        className="result-sun"
        moved="translate(-22px, 18px) rotate(-20deg)"
      >
        <Blob shape={3} color="sun" size={300} rotate={-16} />
      </Shape>
      <TopBar email={email} onLogout={onLogout} />
      <main className="container">
        <div className="result-meta">
          <div className="meta-items">
            <span className="meta-strong">
              {c.label.split("・")[0]} {department}（{c.entryYear}年度入学）
            </span>
            <span>
              判定日：
              <span className="num">
                {judgedAt.getFullYear()}.
                {String(judgedAt.getMonth() + 1).padStart(2, "0")}.
                {String(judgedAt.getDate()).padStart(2, "0")}
              </span>
            </span>
            {unverifiedId && (
              <span className="meta-warn">
                PDF内の学籍番号を照合できませんでした
              </span>
            )}
            {transferred && (
              <span className="meta-warn">
                転籍・編入学の学籍番号：認定単位などは教務窓口で確認してください
              </span>
            )}
            {selfImported && (
              <span className="meta-warn">
                参考判定：卒業条件はあなたが学生便覧から取り込んだもので、大学・このサイトは確認していません
              </span>
            )}
            {!selfImported && c.automatic && (
              <span className="meta-warn">
                自動読み取り：この入学年度の卒業条件は学生便覧をAIが読み取ったもので、人による確認はまだです
              </span>
            )}
          </div>
          <div className="actions">
            <Button
              variant="neutral"
              size="sm"
              iconLeft="pencil"
              onClick={onEdit}
            >
              成績を修正する{reviewCount ? `（要確認 ${reviewCount}件）` : ""}
            </Button>
            <Button
              variant="neutral"
              size="sm"
              iconLeft="upload"
              onClick={onReupload}
            >
              別のPDFをアップロード
            </Button>
          </div>
        </div>

        <section className="hero">
          <div className="hero-copy">
            <StatusBadge status={heroBadge[0]} size="lg">
              {heroBadge[1]}
            </StatusBadge>
            <h1>
              {isShort ? (
                <>
                  卒業まで、
                  <br />
                  <mark>あと{t(need)}単位</mark>。
                </>
              ) : review ? (
                <>
                  確認が必要な
                  <br />
                  <mark>成績があります</mark>。
                </>
              ) : result.status === "met" ? (
                <>
                  卒業条件を、
                  <br />
                  <mark>すべて満たしています</mark>。
                </>
              ) : (
                <>
                  このまま進めば、
                  <br />
                  <mark>卒業できます</mark>。
                </>
              )}
            </h1>
            <p className="hero-lead">
              {lead}
              {review &&
                ` 読み取れなかった行（${reviewCount}件）は算入していません。「成績を修正する」から確認してください。`}
            </p>
            {hasThesis && (
              <div className="thesis-pill">
                <StatusBadge status={entryState} size="lg">
                  {entryBadge}
                </StatusBadge>
                <span className="pill-text">
                  <strong>{entryNames.full}</strong>
                  <small>{entryText}</small>
                </span>
                <a href="#requirements" onClick={showThesis}>
                  内訳を見る
                </a>
              </div>
            )}
            {/* A 4年生 (卒論 started) is past it, like the 卒論着手条件. */}
            {hasProgression && !thesisStarted && (
              <div className="thesis-pill">
                <StatusBadge status={progressState} size="lg">
                  {progressBadge}
                </StatusBadge>
                <span className="pill-text">
                  <strong>3年次科目履修条件</strong>
                  <small>{progressText}</small>
                </span>
                <a href="#how">条件を見る</a>
              </div>
            )}
          </div>
          <div
            className="hero-art"
            onMouseEnter={() => setHover(true)}
            onMouseLeave={() => setHover(false)}
          >
            <Shape
              entered={entered}
              hover={hover}
              delay={80}
              className="hero-teal"
              moved="scale(1.05) rotate(8deg)"
            >
              <Blob shape={1} color="teal" size={560} />
            </Shape>
            <Shape
              entered={entered}
              hover={hover}
              delay={520}
              className="hero-coral"
              moved="translate(18px, -20px) scale(1.2)"
            >
              <Blob shape={4} color="coral" size={80} />
            </Shape>
            <div
              className="credit-card-wrap"
              style={{
                opacity: entered ? 1 : 0,
                transform: entered ? "none" : "translateY(40px)",
                transition:
                  "opacity 900ms var(--ease-out) 360ms, transform 1000ms var(--ease-out) 360ms",
              }}
            >
              <div
                className="credit-card"
                style={{ transform: hover ? "translateY(-8px)" : "none" }}
              >
                <span className="label-muted">総取得単位</span>
                <StatNumber
                  value={t(earnedU)}
                  total={goal ? t(goal) : undefined}
                  unit="単位"
                  size="xl"
                />
                <div className="credit-bar">
                  <div
                    className="seg-bar"
                    role="img"
                    aria-label={`取得済み${t(earnedU)}単位、履修中${t(nowU)}単位、不足${t(need)}単位、${thesisName}${t(thesisU)}単位（卒業条件${t(goal)}単位）`}
                  >
                    <div className="seg-track">
                      {(
                        [
                          ["earned", earnedU],
                          ["now", nowU],
                          ["short", need],
                          ["thesis", thesisU],
                        ] as const
                      )
                        .filter(([, u]) => u > 0)
                        .map(([k, u]) => (
                          <div
                            key={k}
                            className={`seg ${k}`}
                            style={{ flex: u }}
                          />
                        ))}
                    </div>
                    {entryGoal != null && goal > 0 && (
                      <div
                        className="seg-mark"
                        style={{ left: at(entryGoal) }}
                      />
                    )}
                    {goal > 0 && goal < scale && (
                      <div className="seg-mark" style={{ left: at(goal) }} />
                    )}
                  </div>
                  <BarLabels
                    entry={
                      entryGoal != null && goal > 0
                        ? {
                            at: entryGoal / scale,
                            label: (
                              <>
                                <span className="num">{t(entryGoal)}</span>
                                <span>{entryNames.short}</span>
                              </>
                            ),
                          }
                        : undefined
                    }
                    goal={{ at: goal / scale, label: t(goal) }}
                  />
                </div>
                <div className={thesisStarted ? "legend three" : "legend"}>
                  {(
                    [
                      ["earned", "取得済み", earnedU],
                      ["now", "履修中", nowU],
                      ["thesis", thesisName, thesisU],
                      ["short", "不足", need],
                    ] as const
                  )
                    // A 卒論 already taken is in 取得済み or 履修中.
                    .filter(([k]) => !(k === "thesis" && thesisStarted))
                    .map(([k, label, u]) => (
                    <span key={k}>
                      <span className="legend-key">
                        <i className={`seg ${k}`} />
                        {label}
                      </span>
                      <b className={k === "short" && !u ? "zero" : k}>{t(u)}</b>
                    </span>
                  ))}
                </div>
                <div className={`bar-note ${noteTone}`}>
                  <i />
                  <span>{barNote}</span>
                </div>
              </div>
            </div>
          </div>
        </section>

        {isShort && (
          <section className="block">
            <Heading eyebrow="SHORTAGE" tone="coral" title="足りない単位" />
            <div className="short-grid">
              <div className="rows">
                {shorts.map((s) => (
                  <button
                    type="button"
                    className="short-row"
                    key={s.id}
                    onClick={() => jump(s.id)}
                  >
                    <span className="short-name">
                      <small>{s.group}</small>
                      <strong>{s.name}</strong>
                    </span>
                    <ShortAmount value={t(s.short)} />
                    <span className="short-hint">
                      {lastTerm ? "卒業までに必要" : "来期に履修"}
                    </span>
                  </button>
                ))}
                {free > 0 && (
                  <div className="short-row free">
                    <span className="short-name">
                      <small>区分を問わない</small>
                      <strong>総取得単位の残り</strong>
                    </span>
                    <ShortAmount value={t(free)} />
                    <span className="short-hint">どの区分の科目でも可</span>
                  </div>
                )}
              </div>
              <div className="short-note">
                <strong>{shortTitle}</strong>
                <span>
                  {shortSum}
                  {shorts.length
                    ? `区分の条件がある${t(catShort)}単位を先に埋めてください。行をクリックすると、その区分の取得状況に移動します。`
                    : "区分の条件はすべて満たしています。総取得単位だけが不足しています。"}
                </span>
              </div>
            </div>
          </section>
        )}

        <section id="requirements" ref={reqRef} className="block">
          <div className="req-head">
            <Heading eyebrow="REQUIREMENTS" title="科目区分別の取得状況" />
            {hasThesis && (
              <div className="tab-box">
                <span className="label-muted">判定の基準</span>
                <Tabs
                  items={[
                    { value: "grad" as Tab, label: "卒業条件" },
                    {
                      value: "thesis" as Tab,
                      label: `${entryNames.short}条件`,
                    },
                  ]}
                  value={tab}
                  onChange={setTab}
                />
              </div>
            )}
          </div>
          <p className="muted req-lead">
            {!onThesisTab
              ? `卒業条件（総取得単位${t(goal)}単位以上）に対する各区分の状況です。`
              : `${entryNames.full}（総取得単位${entryGoal ? t(entryGoal) : ""}単位以上）に対する各区分の状況です。`}
            行をクリックすると、条件の内訳と対象の科目を確認できます。
          </p>
          <div className="req-legend">
            {(
              [
                ["earned", "取得済み"],
                ["now", "履修中"],
                ...(onThesisTab || thesisU <= 0
                  ? []
                  : [["thesis", thesisName] as const]),
                ["short", "不足"],
              ] as const
            ).map(([k, label]) => (
              <span key={k} className="legend-key">
                <i className={`seg ${k}`} />
                {label}
              </span>
            ))}
          </div>
          <div className="groups">
            {groups
              .filter((g) => g.rows.length)
              .map((g) => (
                <div className="group" key={`${g.label}-${g.name}`}>
                  <div className="group-label">
                    <span>{groupLabel(c, g.label)}</span>
                    <strong>{g.name}</strong>
                  </div>
                  <div className="rows">
                    {g.rows.map((r) => (
                      <div key={r.key}>
                        {r.rule ? (
                          <RequirementRow
                            name={r.name}
                            earned={amount(r.rule, r.rule.earned ?? 0)}
                            required={amount(r.rule, r.rule.required ?? 0)}
                            status={look(r.rule)[0]}
                            lack={look(r.rule)[1]}
                            pending={num(gainOf(r.rule))}
                            thesis={num(thesisGainOf(r.rule))}
                            thesisLabel={thesisShort}
                            open={!!open[r.key]}
                            onClick={() => toggle(r.key)}
                          />
                        ) : (
                          r.noReq && (
                            <NoReqRow
                              name={r.name}
                              {...r.noReq}
                              open={!!open[r.key]}
                              onClick={
                                r.courses ? () => toggle(r.key) : undefined
                              }
                            />
                          )
                        )}
                        {(r.rule || r.courses) && open[r.key] && (
                          <div className="details">
                            {r.details.map((d) => (
                              <div className="detail" key={d.label}>
                                <span>{d.label}</span>
                                <span className="detail-value">{d.value}</span>
                                <span>
                                  {d.status && (
                                    <StatusBadge status={d.status}>
                                      {d.badge}
                                    </StatusBadge>
                                  )}
                                </span>
                              </div>
                            ))}
                            {r.note && (
                              <span className="detail-note">{r.note}</span>
                            )}
                            {!!r.courses?.length && (
                              <CourseChips
                                courses={r.courses}
                                all={!!showAll[r.key]}
                                onToggle={() =>
                                  setShowAll((o) => ({
                                    ...o,
                                    [r.key]: !o[r.key],
                                  }))
                                }
                              />
                            )}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
          </div>

          <div className="mandatory">
            <div className="row-between wrap">
              <h3>必修・選択必修の充足状況</h3>
              <span className="muted">
                {!onThesisTab ? "卒業条件" : entryNames.full}の基準
              </span>
            </div>
            <div className="mandatory-grid">
              {mandatoryBoxes.map((r) => (
                <div className="mandatory-box" key={r.id}>
                  <span className="label-muted">
                    {r.label.replace("専門基礎＋専門の", "専門分野の")}
                  </span>
                  <StatNumber
                    value={t(r.earned ?? 0)}
                    total={t(r.required ?? 0)}
                    unit="単位"
                    size="md"
                  />
                  <StatusBadge status={look(r)[0]}>{look(r)[1]}</StatusBadge>
                </div>
              ))}
            </div>
            {courseLists.map((r) => (
              <div className="course-list" key={r.id}>
                <div className="row-between wrap">
                  <strong>{r.label}</strong>
                  <StatusBadge status={look(r)[0]}>
                    {r.status === "met" ? "すべて修得" : look(r)[1]}
                  </StatusBadge>
                </div>
                {!!r.missingCourses?.length && (
                  <p>
                    {r.status === "review"
                      ? "修得を確認できない必修科目"
                      : "未修得の必修科目"}
                    ：
                    {r.missingCourses
                      .map(
                        (id) =>
                          courseName(id) +
                          (enrolledIds.has(id)
                            ? mustPassIds.has(id)
                              ? "（履修中・落とせない）"
                              : "（履修中）"
                            : assumedIds.has(id)
                              ? "（これから履修）"
                              : ""),
                      )
                      .join("、")}
                  </p>
                )}
              </div>
            ))}
          </div>
        </section>

        <section className="block">
          <Heading eyebrow="NEXT" title="次にやること" />
          <ol className="next-grid">
            {nextSteps.map(([title, text], i) => (
              <li className="next-step" key={title}>
                <span className="next-num">
                  {String(i + 1).padStart(2, "0")}
                </span>
                <strong>{title}</strong>
                <span>{text}</span>
              </li>
            ))}
          </ol>
        </section>

        {/* Reference, next to the footer's sources: after what to do next. */}
        <HowJudged c={c} department={department} />

        <footer className="result-footer">
          <span>
            本サービスの判定結果は、成績PDFと登録済みの卒業要件にもとづく参考情報です。正式な卒業要件は、大学の履修要項等で確認してください。
          </span>
          <span>本サービスは工学院大学の公式サービスではありません。</span>
          <span>
            判定の根拠：
            <a href={c.source.url} target="_blank" rel="noreferrer">
              {c.entryYear}年度入学生用 カリキュラム表・進級卒業条件表（公式PDF
              p{c.source.pages.join("・")}）↗
            </a>
            {" ／ 合否の基準："}
            <a href={GPA_SOURCE} target="_blank" rel="noreferrer">
              成績評価の種類（公式PDF）↗
            </a>
          </span>
        </footer>
      </main>
      <div className={"toast-wrap" + (toast ? " on" : "")}>
        {toast && <Toast onClose={onCloseToast}>{toast}</Toast>}
      </div>
    </div>
  );
}

// 「このサイトの判定のしかた」: every condition in words, what the site cannot
// check, and a link to tell the maintainer when something looks wrong.
function HowJudged({ c, department }: { c: Curriculum; department: string }) {
  const [open, setOpen] = useState(false);
  const rows = explainRules(c, (s) => sectionLabel(c, s) ?? s);
  const hasProgression = rows.some((r) => r.progression);
  const limits = explainLimits(c);
  const target = `${c.entryYear}年度入学・${department}`;
  const report = (condition = "") => reportUrl(target, condition);
  return (
    <section className="block how-judged" id="how">
      <Heading eyebrow="HOW" title="このサイトの判定のしかた" />
      <p className="how-lead">
        {target}の進級・卒業条件表を、次の条件として判定しています。
        {c.automatic &&
          "この条件は学生便覧をAIが読み取ったもので、人による確認はまだです。"}
        便覧と違うところに気づいたら、知らせてもらえると直せます。
      </p>
      <button
        type="button"
        className="how-toggle"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        {open ? "条件の一覧を閉じる" : `条件の一覧を見る（${rows.length}件）`}
      </button>
      {open && (
        <>
          <div
            className={
              "how-table" +
              (hasProgression ? " with-progression" : "") +
              (report() ? " with-report" : "")
            }
            role="table"
          >
            <div className="how-row how-head" role="row">
              <span role="columnheader">条件</span>
              <span role="columnheader">卒業</span>
              <span role="columnheader">{thesisEntryNames(c).short}</span>
              {hasProgression && <span role="columnheader">3年次履修</span>}
              <span role="columnheader">数える科目</span>
              {report() && <span />}
            </div>
            {rows.map((r) => {
              const url = report(r.label);
              return (
                <div className="how-row" role="row" key={r.key}>
                  <span role="cell">{r.label}</span>
                  <span role="cell">{r.graduation ?? "—"}</span>
                  <span role="cell">{r.thesisEntry ?? "—"}</span>
                  {hasProgression && (
                    <span role="cell">{r.progression ?? "—"}</span>
                  )}
                  <span role="cell" className="how-counts">
                    {r.counts}
                  </span>
                  {url && (
                    <span role="cell">
                      <a href={url} target="_blank" rel="noreferrer">
                        違うと思ったら知らせる
                      </a>
                    </span>
                  )}
                </div>
              );
            })}
          </div>
          {!!limits.length && (
            <ul className="how-notes">
              {limits.map((l) => (
                <li key={l}>{l}</li>
              ))}
            </ul>
          )}
          {!!c.unresolved.length && (
            <div className="how-notes">
              <strong>このサイトでは判定できていないこと・注意</strong>
              <ul>
                {c.unresolved.map((u) => (
                  <li key={u}>{u}</li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
      <p className="how-source">
        もとの資料：
        <a href={c.source.url} target="_blank" rel="noreferrer">
          {c.entryYear}年度入学生用 学生便覧（公式PDF p
          {c.source.pages.join("・")}）↗
        </a>
        {report() && (
          <>
            {" ／ "}
            <a href={report()} target="_blank" rel="noreferrer">
              判定が違うと思ったら知らせる ↗
            </a>
          </>
        )}
      </p>
    </section>
  );
}

function Heading({
  eyebrow,
  title,
  tone,
}: {
  eyebrow: string;
  title: ReactNode;
  tone?: "coral";
}) {
  return (
    <div className="heading">
      <span className={"eyebrow" + (tone ? ` ${tone}` : "")}>{eyebrow}</span>
      <h2>{title}</h2>
    </div>
  );
}

function ShortAmount({ value }: { value: string }) {
  return (
    <span className="short-amount">
      <span>あと</span>
      <b>{value}</b>
      <small>単位</small>
    </span>
  );
}

// The counted and 履修中 courses of an opened row.
function CourseChips({
  courses,
  all,
  onToggle,
}: {
  courses: Course[];
  all: boolean;
  onToggle: () => void;
}) {
  const now = courses.filter((x) => x.enrolled).length;
  const shown = all ? courses : courses.slice(0, COURSE_LIMIT);
  return (
    <div className="course-chips">
      <div className="chips-head">
        <span>対象の科目</span>
        <span>
          取得済み <b>{courses.length - now}科目</b>
        </span>
        {now > 0 && (
          <span>
            履修中 <b className="now">{now}科目</b>
          </span>
        )}
      </div>
      <div className="chips">
        {shown.map((x) => (
          <div
            className={
              "chip" + (x.enrolled ? " now" : "") + (x.mustPass ? " must" : "")
            }
            key={x.id}
          >
            <span className="chip-name">
              {x.enrolled && (
                <small>{x.mustPass ? "履修中・落とせない" : "履修中"}</small>
              )}
              <span>{x.name}</span>
            </span>
            <span className="chip-credits">{x.credits}</span>
          </div>
        ))}
      </div>
      {courses.length > COURSE_LIMIT && (
        <button type="button" className="text-button" onClick={onToggle}>
          {all ? "折りたたむ" : `すべての科目を表示（${courses.length}科目）`}
        </button>
      )}
    </div>
  );
}

// A row with no 必要単位 (キャリア支援科目, the 卒論 on the 卒論着手 tab): text or
// nothing in place of the bar, the credits with 履修中 as 「+○」, and a
// chevron when it opens.
function NoReqRow({
  name,
  earned,
  text,
  pending,
  badge,
  open,
  onClick,
}: {
  name: string;
  earned: string;
  text?: string;
  pending?: number;
  badge: string;
  open: boolean;
  onClick?: () => void;
}) {
  return (
    <div
      className={"req-row none" + (onClick ? " clickable" : "")}
      role={onClick ? "button" : undefined}
      tabIndex={onClick ? 0 : undefined}
      aria-expanded={onClick ? open : undefined}
      onClick={onClick}
      onKeyDown={(e) => {
        if (onClick && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault();
          onClick();
        }
      }}
    >
      <span className="req-name">
        <span>{name}</span>
      </span>
      <span className="req-bar none-text">{text}</span>
      <span className="req-value">
        <strong>{earned}</strong>
        {!!pending && (
          <em className="req-now" title="履修中">
            +{pending}
          </em>
        )}
        <small>単位</small>
      </span>
      <span className="req-badge">
        <StatusBadge status="none">{badge}</StatusBadge>
      </span>
      {onClick ? (
        <Icon
          name="chevron-right"
          size={20}
          color="var(--text-subtle)"
          style={{
            transform: open ? "rotate(90deg)" : "none",
            transition: "transform var(--dur-base) var(--ease-out)",
          }}
        />
      ) : (
        <span />
      )}
    </div>
  );
}

// Hides the toast a few seconds after it appears.
export function useToast() {
  const [toast, setToast] = useState("");
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(""), 3400);
    return () => clearTimeout(t);
  }, [toast]);
  return [toast, setToast] as const;
}

// Under the 総取得単位 bar: the 卒論着手 and the goal labels, each centred
// under its mark (`at`, 0–1 of the bar). The goal's label may stick out past
// the bar's end (the card's padding has room); at the very end, where no mark
// is drawn, it ends with the bar instead. The 卒論着手 label moves left only
// when it would run into the goal's, just enough to clear it.
function BarLabels({
  entry,
  goal,
}: {
  entry?: { at: number; label: ReactNode };
  goal: { at: number; label: string };
}) {
  const box = useRef<HTMLDivElement>(null);
  const entryRef = useRef<HTMLSpanElement>(null);
  const goalRef = useRef<HTMLSpanElement>(null);
  const [shift, setShift] = useState({ entry: 0, goal: 0 });
  useLayoutEffect(() => {
    const b = box.current,
      e = entryRef.current,
      g = goalRef.current;
    if (!b || !g) return;
    // How far left a label centred at `centre` must move to end by `limit`.
    const over = (centre: number, half: number, limit: number) =>
      centre + half > limit ? centre + half - limit : Math.min(0, centre - half);
    const fit = () => {
      const width = b.clientWidth;
      const goalCentre = width * goal.at;
      const goalHalf = g.offsetWidth / 2;
      const goalShift = goal.at >= 1 ? goalHalf : 0;
      const goalLeft = goalCentre - goalShift - goalHalf;
      // Only the 卒論着手 label's first line (its number) shares a line with
      // the goal's; the name below it does not collide.
      const first = e?.querySelector<HTMLElement>(".num") ?? e;
      setShift({
        goal: goalShift,
        entry:
          first && entry
            ? over(width * entry.at, first.offsetWidth / 2, goalLeft - 4)
            : 0,
      });
    };
    fit();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(fit);
    [b, e, g].forEach((x) => x && ro.observe(x));
    return () => ro.disconnect();
  }, [entry?.at, goal.at, goal.label]);
  return (
    <div className="bar-labels" ref={box}>
      {entry && (
        <span
          ref={entryRef}
          style={{ left: `calc(${entry.at * 100}% - ${shift.entry}px)` }}
        >
          {entry.label}
        </span>
      )}
      <span
        ref={goalRef}
        className="num"
        style={{ left: `calc(${goal.at * 100}% - ${shift.goal}px)` }}
      >
        {goal.label}
      </span>
    </div>
  );
}
