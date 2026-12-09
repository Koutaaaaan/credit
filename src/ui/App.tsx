import { useEffect, useState } from "react";
import {
  registry,
  masterFor,
  parseStudentNumber,
  registerSelfImported,
  type DepartmentChoice,
} from "../data/registry";
import {
  loadSelfCurriculum,
  saveSelfCurriculum,
} from "../data/self-curriculum";
import type { SelfImported } from "../curriculum-import/selfImport";
import { SelfImportScreen } from "./SelfImportScreen";
import type { Curriculum, Grade } from "../domain/schema";
import { evaluateOutlook, type Outlook } from "../domain/outlook";
import { identityIssue } from "../pdf/normalize";
import {
  loadChosenDepartment,
  saveChosenDepartment,
} from "../data/chosen-department";
import { DepartmentDialog } from "./DepartmentDialog";
import { logout } from "../auth/session";
import { LoginScreen } from "./LoginScreen";
import { UploadScreen } from "./UploadScreen";
import { ResultScreen, useToast } from "./ResultScreen";
import { EditorScreen, needsReview } from "./EditorScreen";

type Result = Outlook;
type Step = "login" | "department" | "self" | "upload" | "editor" | "result";
type SelfImportInfo = NonNullable<
  ReturnType<typeof parseStudentNumber>["selfImport"]
>;
interface Account {
  email: string;
  student: string;
  // null until a JX student picks the department they were assigned to.
  curriculum: Curriculum | null;
  faculty: string;
  department: string;
  entryYear: number;
  // JX: the departments the student can pick from; a department with コース:
  // its コース.
  choices: DepartmentChoice[];
  choiceKind: "department" | "course";
  // 出席番号401以降（転籍・編入学）.
  transferred: boolean;
  // Entry year without data: what is known from the number, for importing
  // the rules from the student's own handbook PDF.
  selfImport?: SelfImportInfo;
  // The curriculum was imported by the student (参考).
  selfImported?: boolean;
}
// The account with a JX student's chosen department applied.
const withDepartment = (a: Account, curriculumId: string): Account => {
  const choice = a.choices.find((x) => x.curriculumId === curriculumId);
  return {
    ...a,
    curriculum: choice
      ? (registry.find((x) => x.id === curriculumId) ?? null)
      : null,
    department: choice ? `${a.faculty} ${choice.departmentLabel}` : "",
  };
};

// 開発者モード (DemoLogin): `npm run dev`, or the published site with `?dev`
// in its URL (https://…/kute-sotsugyo-check/?dev).
const devMode =
  import.meta.env.DEV || new URLSearchParams(location.search).has("dev");

export default function App() {
  const [step, setStep] = useState<Step>("login");
  const [account, setAccount] = useState<Account | null>(null);
  const [blocked, setBlocked] = useState("");
  const [grades, setGrades] = useState<Grade[]>([]);
  const [discarded, setDiscarded] = useState<Grade[]>([]);
  // Rows needing review when the correction screen opened. Kept fixed so a row
  // does not vanish from the list the moment it is fixed.
  const [focusIds, setFocusIds] = useState<string[]>([]);
  const [pdfIds, setPdfIds] = useState<string[]>([]);
  const [pdfName, setPdfName] = useState("");
  const [judgedAt, setJudgedAt] = useState(new Date());
  const [result, setResult] = useState<Result | null>(null);
  const [toast, setToast] = useToast();
  // The department dialog reopened from the upload screen (変更).
  const [deptOpen, setDeptOpen] = useState(false);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [step]);

  // The signed-in student number decides the curriculum. Only a JX student
  // (department not in the number) picks the department, in a dialog right
  // after sign-in; the pick is kept in this browser for the next sign-in.
  const onLogin = (email: string) => {
    const parsed = parseStudentNumber(email.split("@")[0] ?? "");
    const curriculum =
      registry.find((x) => x.id === parsed.curriculumId) ?? null;
    // Entry year without data: import from the student's own handbook PDF,
    // or reuse what they imported on this device before.
    if (!parsed.supported && parsed.selfImport) {
      const info = parsed.selfImport;
      const base: Account = {
        email,
        student: parsed.normalized,
        curriculum: null,
        faculty: info.facultyLabel,
        department: "",
        entryYear: info.entryYear,
        choices: [],
        choiceKind: "department",
        transferred: parsed.transferred,
        selfImport: info,
      };
      const saved = loadSelfCurriculum(parsed.normalized);
      if (
        saved &&
        saved.curriculum.entryYear === info.entryYear &&
        info.departments.some((d) => d.id === saved.curriculum.department)
      ) {
        setAccount(withImported(base, saved));
        setStep("upload");
      } else {
        setAccount(base);
        setStep("self");
      }
      return;
    }
    if (!parsed.supported || (!curriculum && !parsed.choices.length)) {
      setBlocked(
        `${email} の学籍番号から、対応しているカリキュラムを判定できませんでした。現在の対応範囲は ${registry.map((x) => x.label).join("、")} です。別年度・別学科のルールへは切り替えません。`,
      );
      return;
    }
    const base: Account = {
      email,
      student: parsed.normalized,
      curriculum,
      faculty: parsed.facultyLabel ?? "",
      department: curriculum
        ? `${parsed.facultyLabel} ${parsed.departmentLabel}`
        : "",
      entryYear: Number(parsed.entryYear),
      choices: parsed.choices,
      choiceKind: parsed.choiceKind ?? "department",
      transferred: parsed.transferred,
    };
    const saved = parsed.choices.length
      ? loadChosenDepartment(
          parsed.normalized,
          parsed.choices.map((x) => x.curriculumId),
        )
      : undefined;
    setAccount(saved ? withDepartment(base, saved) : base);
    setStep(curriculum || saved ? "upload" : "department");
  };
  const chooseDepartment = (curriculumId: string) => {
    if (!account) return;
    saveChosenDepartment(account.student, curriculumId);
    setAccount(withDepartment(account, curriculumId));
    // A result judged under the previous department no longer applies.
    setResult(null);
    setDeptOpen(false);
    setStep("upload");
  };
  // 開発者モード only: any student number, without Google. The PDF's student
  // number is not checked, so one PDF can be tried under every pattern.
  const [demo, setDemo] = useState(false);
  const onDemoLogin = (email: string) => {
    setDemo(true);
    onLogin(email);
  };
  // A mark on every screen, so a screenshot is not taken for a student's.
  useEffect(() => {
    document.body.classList.toggle("dev-mode", demo);
  }, [demo]);
  // The student's imported rules become the account's curriculum (参考).
  const withImported = (a: Account, v: SelfImported): Account => {
    registerSelfImported(v.curriculum, v.master);
    const label =
      a.selfImport?.departments.find((d) => d.id === v.curriculum.department)
        ?.label ?? "";
    return {
      ...a,
      curriculum: v.curriculum,
      department: `${a.faculty} ${label}`,
      selfImported: true,
    };
  };
  const signOut = () => {
    setDeptOpen(false);
    setAccount(null);
    setBlocked("");
    setGrades([]);
    setDiscarded([]);
    setPdfIds([]);
    setPdfName("");
    setResult(null);
    setToast("");
    setDemo(false);
    setStep("login");
    void logout();
  };
  const evaluate = (c: Curriculum, gs: Grade[]) => {
    try {
      return evaluateOutlook(c, gs, { master: masterFor(c) });
    } catch {
      throw new Error(
        "ルールデータの検証に失敗しました。判定せず、管理者へ確認してください。",
      );
    }
  };

  const departmentDialog = (a: Account, onClose?: () => void) => (
    <DepartmentDialog
      email={a.email}
      faculty={a.faculty}
      entryYear={a.entryYear}
      choices={a.choices}
      kind={a.choiceKind}
      initial={a.curriculum?.id}
      onDecide={chooseDepartment}
      onChangeAccount={signOut}
      onClose={onClose}
    />
  );
  if (step === "self" && account?.selfImport) {
    const info = account.selfImport;
    return (
      <SelfImportScreen
        email={account.email}
        facultyId={info.facultyId}
        facultyLabel={info.facultyLabel}
        entryYear={info.entryYear}
        departments={info.departments}
        transferred={account.transferred}
        onLogout={signOut}
        onDone={(v) => {
          saveSelfCurriculum(account.student, v);
          setAccount(withImported(account, v));
          setResult(null);
          setStep("upload");
        }}
      />
    );
  }
  // The dialog opens over the login screen, which stays as it was behind it.
  if (step === "login" || step === "department" || step === "self" || !account)
    return (
      <LoginScreen
        onLogin={onLogin}
        onDemoLogin={devMode ? onDemoLogin : undefined}
        blocked={blocked || undefined}
        onLogout={signOut}
        overlay={
          step === "department" && account
            ? departmentDialog(account)
            : undefined
        }
      />
    );
  const c = account.curriculum;
  // Shown with results so a self-reported department is not mistaken for one
  // read from the student number.
  const selfChosen = account.choices.length > 0;

  // Reads the PDF, checks it is the signed-in student's, and assesses it.
  const judge = async (file: File) => {
    if (!c) throw new Error("学科を選んでから判定してください。");
    const { readPdf } = await import("../pdf/read");
    const parsed = await readPdf(file, c);
    if (!demo && identityIssue(account.student, parsed.identifiers))
      throw new Error(
        `PDF内の学籍番号が、ログイン中のアカウント（${account.student}）と一致しません。ご自身の成績PDFを選んでください。`,
      );
    if (!parsed.grades.length)
      throw new Error(
        "Ku-portの成績一覧表のPDFではないようです。Ku-portから成績一覧表をPDFで出力して選んでください。",
      );
    const gs = parsed.grades.map((g) => ({ ...g, confirmed: true }));
    const r = evaluate(c, gs);
    return () => {
      setGrades(gs);
      setDiscarded([]);
      setPdfIds(parsed.identifiers);
      setPdfName(file.name);
      setJudgedAt(new Date());
      setResult(r);
      setToast("成績PDFを読み込み、判定しました");
      setStep("result");
    };
  };

  if (step === "upload")
    return (
      <>
        <UploadScreen
          email={account.email}
          department={account.department}
          entryYear={account.entryYear}
          onChangeDepartment={selfChosen ? () => setDeptOpen(true) : undefined}
          onRedoImport={
            account.selfImported ? () => setStep("self") : undefined
          }
          transferred={account.transferred}
          onLogout={signOut}
          onJudge={judge}
        />
        {deptOpen && departmentDialog(account, () => setDeptOpen(false))}
      </>
    );
  if (!c) return null;
  if (step === "editor")
    return (
      <EditorScreen
        c={c}
        email={account.email}
        grades={grades}
        setGrades={setGrades}
        discarded={discarded}
        setDiscarded={setDiscarded}
        focusIds={focusIds}
        onLogout={signOut}
        onReupload={() => setStep("upload")}
        onSubmit={() => {
          setResult(evaluate(c, grades));
          setJudgedAt(new Date());
          setToast("成績を修正し、再判定しました");
          setStep("result");
        }}
      />
    );
  if (!result) return null;
  return (
    <ResultScreen
      c={c}
      result={result}
      email={account.email}
      department={
        selfChosen ? `${account.department}（本人が選択）` : account.department
      }
      selfImported={!!account.selfImported}
      pdfName={pdfName}
      judgedAt={judgedAt}
      unverifiedId={!pdfIds.length}
      transferred={account.transferred}
      toast={toast}
      onCloseToast={() => setToast("")}
      onLogout={signOut}
      onReupload={() => setStep("upload")}
      onEdit={() => {
        setFocusIds(grades.filter((g) => needsReview(c, g)).map((g) => g.id));
        setStep("editor");
      }}
    />
  );
}
