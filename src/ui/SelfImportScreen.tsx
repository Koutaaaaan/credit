import { useMemo, useState } from "react";
import type { RuleCell, RuleSpec, ImportSpec } from "../curriculum-import/spec";
import {
  buildSelfCurriculum,
  draftSelfSpec,
  HANDBOOK_INDEX,
  templateSpec,
  type SelfImported,
} from "../curriculum-import/selfImport";
import type { TableRow } from "../curriculum-import/courseTable";
import { Alert, Button, FileDropzone } from "./ds";
import { TopBar } from "./TopBar";

type Built =
  | { ok: ReturnType<typeof buildSelfCurriculum>; error?: undefined }
  | { ok?: undefined; error: string };

interface Read {
  fileName: string;
  sha256: string;
  table: { page: number; rows: TableRow[] }[];
  rulePage: number;
  ruleImage: string;
  title: { entryYear?: number; department?: string };
}

const KIND_LABEL: Record<string, string> = {
  required: "必修",
  selective: "選択必修",
};
const cellValue = (c: RuleCell | boolean | undefined) =>
  c === undefined || typeof c === "boolean"
    ? ""
    : typeof c === "string"
      ? c
      : c.minimum;

// For a student whose entry year has no data: read the rules from their own
// handbook PDF, check the numbers against the conditions page, and judge for
// reference. Everything stays in this browser.
export function SelfImportScreen({
  email,
  facultyId,
  facultyLabel,
  entryYear,
  departments,
  transferred,
  onLogout,
  onDone,
}: {
  email: string;
  facultyId: string;
  facultyLabel: string;
  entryYear: number;
  departments: { id: string; label: string }[];
  transferred: boolean;
  onLogout: () => void;
  onDone: (imported: SelfImported, departmentLabel: string) => void;
}) {
  const [dept, setDept] = useState(
    departments.length === 1 ? departments[0].id : "",
  );
  const [phase, setPhase] = useState<"choose" | "reading" | "check">("choose");
  const [error, setError] = useState("");
  const [read, setRead] = useState<Read | null>(null);
  const [spec, setSpec] = useState<ImportSpec | null>(null);
  const [notes, setNotes] = useState<string[]>([]);
  const [zoom, setZoom] = useState(false);
  const deptLabel = departments.find((d) => d.id === dept)?.label ?? "";
  const template = dept ? templateSpec(facultyId, dept) : undefined;

  const pick = async (file: File) => {
    if (!template) return;
    setError("");
    setPhase("reading");
    try {
      const { readHandbook } = await import("../pdf/handbook");
      const r = await readHandbook(
        file,
        departments.map((d) => d.label),
      );
      const draft = draftSelfSpec(
        template,
        dept,
        entryYear,
        r.table,
        r.rulePage,
      );
      setRead({ ...r, fileName: file.name });
      setSpec(draft.spec);
      setNotes(draft.notes);
      setPhase("check");
    } catch (e) {
      setError(e instanceof Error ? e.message : "PDFを読み取れませんでした。");
      setPhase("choose");
    }
  };

  const rules = spec?.departments[dept]?.rules ?? [];
  const setRules = (next: RuleSpec[]) =>
    spec &&
    setSpec({
      ...spec,
      departments: {
        ...spec.departments,
        [dept]: { ...spec.departments[dept], rules: next },
      },
    });
  const setCell = (
    i: number,
    column: "graduation" | "thesisEntry",
    value: string,
  ) => {
    const r = rules[i];
    if (r.type === "allRequired" || r.type === "courses") return;
    const old = r[column];
    const v = value.normalize("NFKC").trim();
    const cell: RuleCell | undefined = !v
      ? undefined
      : typeof old === "object"
        ? { ...old, minimum: v }
        : v;
    const next = { ...r, [column]: cell };
    if (cell === undefined) delete next[column];
    setRules(rules.map((x, j) => (j === i ? next : x)));
  };

  // Rebuilt on every change: the warnings follow the numbers being typed.
  const built = useMemo((): Built | null => {
    if (!spec || !read) return null;
    try {
      return {
        ok: buildSelfCurriculum(spec, dept, {
          sha256: read.sha256,
          pages: read.table,
        }),
      };
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) };
    }
  }, [spec, read, dept]);

  const wrongYear =
    read?.title.entryYear !== undefined && read.title.entryYear !== entryYear;
  const wrongDept =
    !!read?.title.department && read.title.department !== deptLabel;
  const badNumber = rules.some(
    (r) =>
      (r.type === undefined || r.type === "credits") &&
      [r.graduation, r.thesisEntry].some(
        (c) => c !== undefined && !/^\d+(\.\d{1,2})?$/.test(cellValue(c)),
      ),
  );
  const courseCount = read?.table.reduce((a, p) => a + p.rows.length, 0) ?? 0;
  const thirdGroup = spec?.departments[dept]?.thirdGroup ?? [];
  const sectionName = (s: string) =>
    ({
      "I-a": "総合文化",
      "I-b": "外国語・言語コミュニケーション",
      "I-c": "保健体育",
      "I-d": "キャリア支援",
      "II-a": "共通基礎",
      "II-b": "専門基礎",
      "II-c": "専門共通基礎",
      "@special": "専門基礎＋専門（卒論除く）",
      "III-common": "専門（区分なし）",
      thesis: "卒業論文",
      external: "他学科科目",
    })[s] ??
    thirdGroup.find((a) => a.section === s)?.label ??
    s;
  const describe = (r: RuleSpec) =>
    r.type === "allRequired"
      ? `表の必修科目すべて`
      : r.type === "courses" || r.type === "count"
        ? r.courses.join("・")
        : [
            r.sections?.length
              ? r.sections
                  .filter((s) => s !== "external")
                  .map(sectionName)
                  .join("＋")
              : "すべての区分の合計",
            r.kinds?.map((k) => KIND_LABEL[k]).join("・"),
          ]
            .filter(Boolean)
            .join("・");

  const [adding, setAdding] = useState({
    label: "",
    section: "I-b",
    kind: "selective",
    graduation: "",
    thesisEntry: "",
  });
  const addRule = () => {
    const g = adding.graduation.normalize("NFKC").trim();
    const t = adding.thesisEntry.normalize("NFKC").trim();
    if (!adding.label.trim() || (!g && !t)) return;
    setRules([
      ...rules,
      {
        id: `added-${rules.length + 1}`,
        label: adding.label.trim(),
        ...(adding.section ? { sections: [adding.section] } : {}),
        ...(adding.kind
          ? { kinds: [adding.kind as "required" | "selective"] }
          : {}),
        ...(g ? { graduation: g } : {}),
        ...(t ? { thesisEntry: t } : {}),
      },
    ]);
    setAdding({ ...adding, label: "", graduation: "", thesisEntry: "" });
  };

  return (
    <div className="page">
      <TopBar email={email} onLogout={onLogout} />
      <main className="container editor self-import">
        <div className="editor-head">
          <div>
            <span className="eyebrow">SETUP</span>
            <h1>
              <span className="num">{entryYear}</span>
              年度入学の卒業条件は、まだ入っていません
            </h1>
            <p className="lead">
              {facultyLabel}
              {deptLabel && ` ${deptLabel}`}の
              <span className="num">{entryYear}</span>
              年度入学生用の卒業条件は、このサイトにまだありません。学生便覧のPDFを読み込めば、自分で判定できます。結果は、大学やこのサイトが確認したものではない「参考」です。
            </p>
          </div>
        </div>

        {transferred && (
          <Alert tone="near" title="転籍・編入学の学籍番号です">
            認定された単位や適用されるカリキュラムは、教務窓口で確認してください。
          </Alert>
        )}

        {phase !== "check" && (
          <div className="self-steps">
            {departments.length > 1 && (
              <section className="self-step">
                <h2>
                  <span className="num">1</span> 学科を選ぶ
                </h2>
                <div
                  role="radiogroup"
                  aria-label="学科"
                  className="dept-options"
                >
                  {departments.map((d) => (
                    <label
                      key={d.id}
                      className={"dept-option" + (dept === d.id ? " on" : "")}
                    >
                      <input
                        type="radio"
                        name="department"
                        value={d.id}
                        checked={dept === d.id}
                        onChange={() => setDept(d.id)}
                      />
                      <span className="dept-dot" aria-hidden="true" />
                      <span>{d.label}</span>
                    </label>
                  ))}
                </div>
              </section>
            )}
            <section className="self-step">
              <h2>
                <span className="num">{departments.length > 1 ? 2 : 1}</span>{" "}
                学生便覧のPDFを用意する
              </h2>
              <p className="muted">
                大学の
                <a href={HANDBOOK_INDEX} target="_blank" rel="noreferrer">
                  学生便覧のページ
                </a>
                から「<span className="num">{entryYear}</span>年度」を開き、
                {facultyLabel}の{deptLabel ? `「${deptLabel}」` : "自分の学科"}
                のPDFを保存してください。PDFはこの端末の中だけで読み取り、どこにも送りません。
              </p>
            </section>
            <section className="self-step">
              <h2>
                <span className="num">{departments.length > 1 ? 3 : 2}</span>{" "}
                PDFを読み込む
              </h2>
              {!dept ? (
                <p className="muted">先に学科を選んでください。</p>
              ) : !template ? (
                <Alert tone="short" title="この学科は取り込めません">
                  取り込みのもとになる、ほかの年度の{deptLabel}
                  のデータがありません。
                </Alert>
              ) : phase === "reading" ? (
                <Alert title="読み取っています">
                  カリキュラム表と進級・卒業条件表を探しています。ページ数の多いPDFは少し時間がかかります。
                </Alert>
              ) : (
                <FileDropzone
                  label="便覧PDF"
                  onFile={(f) => void pick(f)}
                  error={error || undefined}
                  description={`${entryYear}年度入学生用・${deptLabel}の学生便覧PDF`}
                />
              )}
            </section>
          </div>
        )}

        {phase === "check" && read && spec && (
          <>
            <div className="self-summary">
              <p className="muted">
                {read.fileName}：カリキュラム表（
                {read.table.map((t) => `p${t.page}`).join("・")}）から
                <span className="num"> {courseCount} </span>
                科目を読み取りました。卒業条件の数字は、
                <span className="num">{templateYear(spec, dept)}</span>
                年度入学の値を入れてあります。右の進級・卒業条件表（p
                {read.rulePage}）と見比べて、違うところを直してください。
              </p>
              <Button
                variant="ghost"
                size="sm"
                iconLeft="refresh-cw"
                onClick={() => {
                  setRead(null);
                  setSpec(null);
                  setPhase("choose");
                }}
              >
                別のPDFを読み込む
              </Button>
            </div>
            {wrongYear && (
              <Alert tone="short" title="入学年度が違うPDFです">
                このPDFは
                <span className="num">{read.title.entryYear}</span>
                年度入学生用です。あなたは
                <span className="num">{entryYear}</span>
                年度入学なので、
                <span className="num">{entryYear}</span>
                年度の便覧を選んでください。
              </Alert>
            )}
            {wrongDept && (
              <Alert tone="short" title="学科が違うPDFです">
                このPDFは{read.title.department}のものです。{deptLabel}
                のPDFを選んでください。
              </Alert>
            )}
            {notes.length > 0 && (
              <Alert
                tone="near"
                title="次の条件は、この便覧の表と合わないため外しました"
              >
                {notes.join("、")}
                。必要なら下の「条件を追加」で入れてください。
              </Alert>
            )}
            <div className="self-grid">
              <section>
                <div className="rule-list" role="table" aria-label="卒業条件">
                  <div className="rule-row rule-head" role="row">
                    <span role="columnheader">条件</span>
                    <span role="columnheader">卒論着手</span>
                    <span role="columnheader">卒業</span>
                    <span />
                  </div>
                  {rules.map((r, i) => (
                    <div className="rule-row" role="row" key={r.id}>
                      <span role="cell" className="rule-name">
                        <strong>{r.label}</strong>
                        <small>{describe(r)}</small>
                      </span>
                      {(["thesisEntry", "graduation"] as const).map((col) => (
                        <span role="cell" key={col}>
                          {r.type === "allRequired" || r.type === "courses" ? (
                            <span className="rule-flag">
                              {r[col] ? "すべて取る" : "—"}
                            </span>
                          ) : (
                            <input
                              inputMode="decimal"
                              aria-label={`${r.label}（${col === "graduation" ? "卒業" : "卒論着手"}）`}
                              value={cellValue(r[col])}
                              placeholder="—"
                              onChange={(e) => setCell(i, col, e.target.value)}
                            />
                          )}
                        </span>
                      ))}
                      <span role="cell">
                        {r.id !== "total" && (
                          <button
                            type="button"
                            className="rule-remove"
                            aria-label={`${r.label}を外す`}
                            onClick={() =>
                              setRules(rules.filter((_, j) => j !== i))
                            }
                          >
                            外す
                          </button>
                        )}
                      </span>
                    </div>
                  ))}
                </div>
                <details className="rule-add">
                  <summary>条件を追加</summary>
                  <div className="grade-fields">
                    <label className="course-field">
                      名前
                      <input
                        value={adding.label}
                        placeholder="例：言語コミュニケーション科目の選択必修"
                        onChange={(e) =>
                          setAdding({ ...adding, label: e.target.value })
                        }
                      />
                    </label>
                    <label>
                      区分
                      <select
                        value={adding.section}
                        onChange={(e) =>
                          setAdding({ ...adding, section: e.target.value })
                        }
                      >
                        <option value="">すべての区分の合計</option>
                        {[
                          "I-a",
                          "I-b",
                          "I-c",
                          "I-d",
                          "II-a",
                          "@special",
                          ...thirdGroup.map((a) => a.section),
                          "thesis",
                        ].map((s) => (
                          <option key={s} value={s}>
                            {sectionName(s)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      種類
                      <select
                        value={adding.kind}
                        onChange={(e) =>
                          setAdding({ ...adding, kind: e.target.value })
                        }
                      >
                        <option value="">すべて（必修＋選択必修＋選択）</option>
                        <option value="required">必修</option>
                        <option value="selective">選択必修</option>
                      </select>
                    </label>
                    <label>
                      卒論着手
                      <input
                        inputMode="decimal"
                        value={adding.thesisEntry}
                        onChange={(e) =>
                          setAdding({ ...adding, thesisEntry: e.target.value })
                        }
                      />
                    </label>
                    <label>
                      卒業
                      <input
                        inputMode="decimal"
                        value={adding.graduation}
                        onChange={(e) =>
                          setAdding({ ...adding, graduation: e.target.value })
                        }
                      />
                    </label>
                  </div>
                  <Button variant="outline" size="sm" onClick={addRule}>
                    追加する
                  </Button>
                </details>
                {built?.ok && built.ok.warnings.length > 0 && (
                  <Alert tone="near" title="数字を確かめてください">
                    {built.ok.warnings.map((w) => (
                      <div key={w}>{w}</div>
                    ))}
                  </Alert>
                )}
                {built?.error && (
                  <Alert tone="short" title="この内容では判定できません">
                    {built.error}
                  </Alert>
                )}
                {badNumber && (
                  <Alert tone="short" title="数字以外が入っています">
                    単位数は半角・全角の数字で入れてください。
                  </Alert>
                )}
                <div className="self-submit">
                  <Button
                    size="lg"
                    iconRight="arrow-right"
                    disabled={!built?.ok || wrongYear || wrongDept || badNumber}
                    onClick={() =>
                      built?.ok &&
                      onDone(
                        {
                          curriculum: built.ok.curriculum,
                          master: built.ok.master,
                        },
                        deptLabel,
                      )
                    }
                  >
                    この条件で成績PDFの読み込みへ
                  </Button>
                  <p className="muted">
                    取り込んだ条件はこの端末のブラウザにだけ保存し、次回のログインでも使います。
                  </p>
                </div>
              </section>
              <aside className={"self-image" + (zoom ? " zoom" : "")}>
                <div className="row-between">
                  <span className="label-muted">
                    進級・卒業条件表（p{read.rulePage}）
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    iconLeft={zoom ? "zoom-out" : "zoom-in"}
                    onClick={() => setZoom(!zoom)}
                  >
                    {zoom ? "縮小" : "拡大"}
                  </Button>
                </div>
                <div className="self-image-frame">
                  <img
                    src={read.ruleImage}
                    alt={`便覧 p${read.rulePage} 進級・卒業条件表`}
                  />
                </div>
              </aside>
            </div>
          </>
        )}
      </main>
    </div>
  );
}

// The year whose numbers were filled in as the starting point.
function templateYear(spec: ImportSpec, dept: string) {
  return templateSpec(spec.faculty.id, dept)?.entryYear ?? spec.entryYear;
}
