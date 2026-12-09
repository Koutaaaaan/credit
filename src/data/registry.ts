import { validateCurriculum } from "../domain/validate";
import { validateCourseMaster, type CourseMaster } from "../domain/master";
import type { Curriculum } from "../domain/schema";
export { validateCurriculum } from "../domain/validate";

// Every imported entry year: src/data/<faculty>/<entry year>/master.json plus
// one <department>.json each, written by `npm run import-curriculum` from the
// transcription file in curricula/ (docs/adding-a-year.md). Adding a year is
// adding a folder; nothing in this file changes.
const files = import.meta.glob<unknown>("./*/*/*.json", {
  eager: true,
  import: "default",
});
const masters = new Map<string, CourseMaster>();
const all: Curriculum[] = [];
for (const [path, json] of Object.entries(files)) {
  const [, faculty, year, file] = path.split("/");
  if (file === "master.json") {
    masters.set(`${faculty}/${year}`, validateCourseMaster(json));
    continue;
  }
  const c = validateCurriculum(json);
  if (c.faculty !== faculty || String(c.entryYear) !== year)
    throw new Error(`${path}: 学部・入学年度がフォルダと違います`);
  all.push(c);
}
// The course master of the curriculum's faculty and entry year.
export function masterFor(c: Pick<Curriculum, "faculty" | "entryYear">) {
  const m = masters.get(`${c.faculty}/${c.entryYear}`);
  if (!m)
    throw new Error(
      `${c.faculty} ${c.entryYear}年度の科目マスターがありません`,
    );
  return m;
}
export const registry = all.filter((c) => c.releaseStatus === "verified");
// A curriculum the student imported from their own handbook PDF (参考判定) for
// an entry year that has no data here: its master is found by masterFor too.
// Never replaces an imported (official) year.
export function registerSelfImported(c: Curriculum, m: CourseMaster) {
  const key = `${c.faculty}/${c.entryYear}`;
  if (all.some((x) => `${x.faculty}/${x.entryYear}` === key))
    throw new Error("この入学年度は対応済みです");
  masters.set(key, m);
}
// コンピュータ科学科 2024 (hand-checked first, docs/evidence.md): the reference
// curriculum of the tests.
export const official = all.find(
  (c) => c.id === "kogakuin-2024-information-cs-v1",
)!;
export const courseMaster = masterFor(official);
// 2024年度入学・情報学部 by department (ic, cs, id, is), for the tests.
export const curricula: Record<string, Curriculum> = Object.fromEntries(
  all
    .filter((c) => c.faculty === "information" && c.entryYear === 2024)
    .map((c) => [c.department, c]),
);
export const institution = {
  id: "kogakuin",
  name: "工学院大学",
  facultyPrefixes: {
    J: {
      id: "information",
      label: "情報学部",
      // 学科記号 J0〜J3（学生便覧 office2023.pdf「学籍番号」で確認、docs/evidence.md）。
      departments: {
        "0": { id: "ic", label: "情報通信工学科" },
        "1": { id: "cs", label: "コンピュータ科学科" },
        "2": { id: "id", label: "情報デザイン学科" },
        "3": { id: "is", label: "情報科学科" },
      },
      // JX: 2年次後期にJ0〜J3へ振り分けられるが記号は変わらない。学科は本人が選ぶ。
      undecided: "X",
    },
    // 工学部（office2023.pdf「学籍番号」）: 機械工 A1・機械システム工 A2・電気電子工 C4。
    A: {
      id: "technology",
      label: "工学部",
      departments: {
        "1": { id: "me", label: "機械工学科" },
        "2": { id: "ms", label: "機械システム工学科" },
      },
    },
    C: {
      id: "technology",
      label: "工学部",
      departments: { "4": { id: "ee", label: "電気電子工学科" } },
    },
    // 先進工学部（office2023.pdf「学籍番号」）: S1〜S5。SS（大学院接続型）は対象外。
    S: {
      id: "advanced",
      label: "先進工学部",
      departments: {
        "1": { id: "bio", label: "生命化学科" },
        "2": { id: "ac", label: "応用化学科" },
        "3": { id: "ec", label: "環境化学科" },
        "4": { id: "ap", label: "応用物理学科" },
        "5": { id: "mp", label: "機械理工学科" },
      },
    },
    // 建築学部（office2023.pdf「学籍番号」）: 1・2年次は DX（建築学部総合）、
    // 新3年次に DA まちづくり・DB 建築・DC 建築デザインへ変わる。DX の学生は
    // 進む（進んだ）学科を選ぶ。
    D: {
      id: "architecture",
      label: "建築学部",
      departments: {
        A: { id: "urban", label: "まちづくり学科" },
        B: { id: "arch", label: "建築学科" },
        C: { id: "design", label: "建築デザイン学科" },
      },
      undecided: "X",
    },
  },
};
export const studentNumberPolicy = {
  // 学科記号2文字＋入学年度の下2けた＋出席番号3けた（メールアドレスではハイフンなし）。
  pattern: /^([A-Z])([0-9A-Z])(\d{2})(\d{3})$/,
  // Two-digit year → entry year, for every entry year that has data.
  years: Object.fromEntries(
    all.map((c) => [String(c.entryYear).slice(-2), c.entryYear]),
  ) as Record<string, number>,
  // 転籍・編入学の出席番号は401以降。
  transferFrom: 401,
  source:
    "学生便覧（2023年度版）の学籍番号：2文字の学科記号＋入学年度下2けた＋出席番号3けた。情報学部はJ0=情報通信工・J1=コンピュータ科学・J2=情報デザイン・J3=情報科学、JX=学科未定（振り分け後も記号は変わらない）。建築学部はDX=建築学部総合（新3年次にDA=まちづくり・DB=建築・DC=建築デザインへ変わる）。転籍・編入学は出席番号401以降。",
};
interface Faculty {
  id: string;
  label: string;
  departments: Record<string, { id: string; label: string }>;
  undecided?: string;
}
export interface DepartmentChoice {
  curriculumId: string;
  departmentLabel: string;
}
export function parseStudentNumber(input: string) {
  const normalized = input.normalize("NFKC").trim().toUpperCase();
  const m = studentNumberPolicy.pattern.exec(normalized);
  if (!m)
    return {
      normalized,
      supported: false,
      choices: [] as DepartmentChoice[],
      transferred: false,
      label:
        "形式を確認できません。学科記号2文字＋数字5けた（例：J124241）の学籍番号に対応しています。",
    };
  const faculties = institution.facultyPrefixes as Record<string, Faculty>;
  const f = faculties[m[1]],
    year = studentNumberPolicy.years[m[3]];
  const undecided = !!f?.undecided && m[2] === f.undecided;
  const departments = undecided
    ? Object.values(f.departments)
    : [f?.departments[m[2]]].filter((d) => !!d);
  // Curricula this number can use: one for J0〜J3, every department for JX,
  // every コース of a department with コース（機械工学科 など）.
  const found = departments.flatMap((d) =>
    registry
      .filter(
        (x) =>
          x.university === institution.id &&
          x.faculty === f.id &&
          x.department === d.id &&
          x.entryYear === year,
      )
      .map((c) => ({
        curriculumId: c.id,
        departmentLabel: c.track ? `${d.label} ${c.track.label}` : d.label,
      })),
  );
  // The student picks: the department (JX) or the コース.
  const pick = undecided || found.length > 1;
  const choices = pick ? found : [];
  const candidate = pick
    ? undefined
    : registry.find((x) => x.id === found[0]?.curriculumId);
  const supported = found.length > 0;
  // Not supported, but the faculty, entry year and department(s) are known
  // from the number: the student can import the rules from their own handbook
  // PDF and judge for reference (SelfImportScreen).
  // Not for a department with コース: its rules differ by コース, and the
  // import reads one rule table.
  const importable = departments.filter(
    (d) =>
      !all.some((x) => x.faculty === f.id && x.department === d.id && x.track),
  );
  const selfImport =
    !supported && f && importable.length
      ? {
          facultyId: f.id,
          facultyLabel: f.label,
          entryYear: year ?? 2000 + Number(m[3]),
          departments: importable.map((d) => ({ id: d.id, label: d.label })),
        }
      : undefined;
  return {
    normalized,
    supported,
    curriculumId: candidate?.id,
    // Display labels for auto-filling the form after login; present only when supported.
    entryYear: supported ? String(year) : undefined,
    facultyLabel: supported ? f.label : undefined,
    departmentLabel: candidate ? found[0].departmentLabel : undefined,
    // JX: the department cannot be read from the number; the student picks
    // it. A department with コース: the student picks the コース.
    choices,
    choiceKind: (undecided ? "department" : "course") as
      "department" | "course",
    transferred: Number(m[4]) >= studentNumberPolicy.transferFrom,
    selfImport,
    label:
      candidate?.label ??
      (supported
        ? undecided
          ? `学籍番号から学科を判定できません（${m[1]}${m[2]}）。振り分けられた学科を選んでください。`
          : "コースによって条件が違います。コースを選んでください。"
        : "対象外です。別年度・別学科のルールへは切り替えません。"),
  };
}
export const sectionLabels: Record<string, string> = {
  "I-a": "総合文化",
  "I-b": "外国語",
  "I-c": "保健体育",
  "I-d": "キャリア支援",
  "I-e": "自然科学系",
  "II-a": "共通基礎",
  "II-b": "専門基礎",
  "III-A": "専門 A",
  "III-B": "専門 B",
  "III-C": "専門 C",
  "III-common": "専門 共通",
  external: "他学科（学部枠）",
  thesis: "卒業論文",
  excluded: "算入対象外",
};
// A section's display name in this curriculum (its own 第Ⅲ群 区分 names first).
export const sectionLabel = (c: Curriculum, section: string) =>
  c.sectionLabels?.[section] ?? sectionLabels[section];

export function selectManualCurriculum(
  year: string,
  faculty: string,
  department: string,
) {
  const clean = (value: string) => value.normalize("NFKC").trim();
  const f = Object.values(institution.facultyPrefixes).find(
    (x) => x.label === clean(faculty),
  );
  const d =
    f &&
    Object.values(f.departments).find((x) => x.label === clean(department));
  return registry.find(
    (c) =>
      c.university === institution.id &&
      c.faculty === f?.id &&
      c.department === d?.id &&
      String(c.entryYear) === clean(year),
  );
}

// 開発者モード（DemoLogin）: every department of every entry year with data,
// with a student number that signs in as it (出席番号001). A department with
// コース asks for the コース after sign-in, as for a student; 学部総合 (JX・DX)
// asks for the department. The year before the first and after the last with
// data try the screen that imports the rules from the student's handbook PDF.
export function demoDepartments() {
  const faculties = institution.facultyPrefixes as Record<string, Faculty>;
  const out: {
    facultyLabel: string;
    entryYear: number;
    departmentLabel: string;
    studentNumber: string;
    // No data for this entry year (the handbook import screen).
    unsupported: boolean;
  }[] = [];
  const allYears = registry.map((c) => c.entryYear);
  const extra = allYears.length
    ? [Math.min(...allYears) - 1, Math.max(...allYears) + 1]
    : [];
  const number = (letter: string, code: string, y: number) =>
    `${letter}${code}${String(y).slice(-2)}001`;
  for (const [letter, f] of Object.entries(faculties)) {
    const ofFaculty = registry.filter((c) => c.faculty === f.id);
    const years = [...new Set(ofFaculty.map((c) => c.entryYear))];
    for (const y of [...years, ...extra].sort((a, b) => a - b)) {
      const unsupported = !years.includes(y);
      for (const [code, d] of Object.entries(f.departments)) {
        const has = ofFaculty.some(
          (c) => c.department === d.id && c.entryYear === y,
        );
        const tracks = ofFaculty.some((c) => c.department === d.id && c.track);
        if (!has && !unsupported) continue;
        out.push({
          facultyLabel: f.label,
          entryYear: y,
          departmentLabel:
            unsupported && tracks
              ? `${d.label}（コース別のため取り込めない）`
              : d.label,
          studentNumber: number(letter, code, y),
          unsupported,
        });
      }
      if (f.undecided)
        out.push({
          facultyLabel: f.label,
          entryYear: y,
          departmentLabel: `${f.label}総合（${letter}${f.undecided}・学科を選ぶ）`,
          studentNumber: number(letter, f.undecided, y),
          unsupported,
        });
    }
  }
  return out;
}
