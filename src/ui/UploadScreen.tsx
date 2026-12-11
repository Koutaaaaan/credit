import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Alert,
  Blob,
  Button,
  FileDropzone,
  FileItem,
  Icon,
  Shape,
  useEntered,
} from "./ds";
import { PdfHowTo } from "./PdfHowTo";
import { TopBar } from "./TopBar";

type Phase = "empty" | "selected" | "processing" | "error";
const sizeText = (n: number) =>
  n > 1048576
    ? (n / 1048576).toFixed(1) + " MB"
    : Math.max(1, Math.round(n / 1024)) + " KB";
// How long a chosen file can still be swapped before judging starts.
export const AUTO_JUDGE_DELAY = 500;

// 02 PDFアップロード: only one file is needed, so choosing it starts judging.
export function UploadScreen({
  email,
  department,
  entryYear,
  onChangeDepartment,
  onRedoImport,
  transferred,
  onLogout,
  onJudge,
  extra,
}: {
  email: string;
  department: string;
  entryYear: number;
  // JX students picked the department themselves and may change it here.
  onChangeDepartment?: () => void;
  // The rules were imported from the student's handbook PDF (参考): redo it.
  onRedoImport?: () => void;
  // 出席番号401以降（転籍・編入学）.
  transferred: boolean;
  onLogout: () => void;
  // Reads and assesses the file; resolves with the step that shows the result.
  onJudge: (file: File) => Promise<() => void>;
  // Shown under the drop area while no file is chosen (開発者モード).
  extra?: ReactNode;
}) {
  const entered = useEntered();
  const [hover, setHover] = useState(false);
  const [phase, setPhase] = useState<Phase>("empty");
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState(0);
  const [fileError, setFileError] = useState("");
  const [readError, setReadError] = useState("");
  // 成績PDFの出し方; the screen keeps its state while it is open.
  const [howTo, setHowTo] = useState(false);
  const timers = useRef<number[]>([]);
  useEffect(() => () => timers.current.forEach(clearInterval), []);
  const pick = (f: File) => {
    const isPdf = f.type === "application/pdf" || /\.pdf$/i.test(f.name);
    if (!isPdf) {
      setPhase("empty");
      setFile(null);
      setFileError(
        "PDF以外のファイルは読み取れません。Ku-portから出力した成績PDFを選んでください。",
      );
      return;
    }
    setFile(f);
    setFileError("");
    setPhase("selected");
    timers.current.push(
      window.setTimeout(() => void judge(f), AUTO_JUDGE_DELAY),
    );
  };
  const reset = () => {
    timers.current.forEach(clearInterval);
    timers.current = [];
    setPhase("empty");
    setFile(null);
    setProgress(0);
    setReadError("");
  };
  const judge = async (file: File) => {
    setPhase("processing");
    setProgress(0);
    // Reading has no byte-level progress; ease toward 90% until it finishes.
    const iv = window.setInterval(
      () => setProgress((p) => (p < 90 ? p + 3 : p)),
      90,
    );
    timers.current.push(iv);
    try {
      const show = await onJudge(file);
      clearInterval(iv);
      setProgress(100);
      timers.current.push(window.setTimeout(show, 350));
    } catch (e) {
      clearInterval(iv);
      setProgress(100);
      setReadError(e instanceof Error ? e.message : "読み取りに失敗しました。");
      setPhase("error");
    }
  };
  const busy = phase === "processing";
  const rise = (delay: number) => ({
    opacity: entered ? 1 : 0,
    transform: entered ? "none" : "translateY(28px)",
    transition: `opacity 900ms var(--ease-out) ${delay}ms, transform 900ms var(--ease-out) ${delay}ms`,
  });
  const moving = hover || busy;
  return (
    <div className="page upload">
      <Shape
        entered={entered}
        hover={moving}
        delay={100}
        className="upload-sun"
        moved="translate(-24px, 22px) rotate(-14deg) scale(1.05)"
      >
        <Blob shape={3} color="sun" size={380} rotate={24} />
      </Shape>
      <Shape
        entered={entered}
        hover={moving}
        delay={0}
        className="upload-lilac"
        moved="translate(-26px, -22px) rotate(-12deg)"
      >
        <Blob shape={2} color="lilac" size={240} rotate={18} />
      </Shape>
      <Shape
        entered={entered}
        hover={moving}
        delay={420}
        className="upload-mint"
        moved="translate(18px, 18px) scale(1.25)"
      >
        <Blob shape={4} color="mint" size={90} />
      </Shape>
      <TopBar email={email} onLogout={onLogout} />
      <main className="upload-grid">
        <section className="upload-copy">
          <span className="eyebrow" style={rise(200)}>
            UPLOAD
          </span>
          <h1 style={rise(320)}>
            成績PDFを
            <br />
            アップロード
          </h1>
          <p className="lead-lg phrases" style={rise(460)}>
            <span>Ku-portから出力した</span>
            <span>成績PDFを選ぶだけ。</span>
            <span>卒業要件との照合は</span>
            <span>自動で行います。</span>
          </p>
          {/* The entrance motion sits on a wrapper so the button keeps its own
              hover and press transitions. */}
          <div style={rise(530)}>
            <button
              type="button"
              className="howto-button"
              onClick={() => setHowTo(true)}
            >
              <Icon name="circle-help" size={20} />
              成績PDFの出し方を見る
            </button>
          </div>
          <div className="account-info" style={rise(600)}>
            <div className="account-head">
              <span className="label-muted">
                {onRedoImport
                  ? "便覧から取り込んだ条件（参考）"
                  : onChangeDepartment
                    ? "選択した所属"
                    : "Googleアカウントから確認した情報"}
              </span>
              {onRedoImport && (
                <Button
                  variant="ghost"
                  size="sm"
                  iconLeft="refresh-cw"
                  disabled={phase === "selected" || busy}
                  onClick={onRedoImport}
                >
                  取り込み直す
                </Button>
              )}
              {onChangeDepartment && (
                <Button
                  variant="ghost"
                  size="sm"
                  iconLeft="pencil"
                  // The chosen file is judged with the department it was chosen under.
                  disabled={phase === "selected" || busy}
                  onClick={onChangeDepartment}
                >
                  変更
                </Button>
              )}
            </div>
            <dl>
              <dt>学部・学科</dt>
              <dd>{department}</dd>
              <dt>入学年度</dt>
              <dd>
                <span className="num">{entryYear}</span>年度
              </dd>
            </dl>
            {onRedoImport && (
              <p className="account-note warn">
                この入学年度の卒業条件は、あなたが学生便覧から取り込んだものです。大学やこのサイトが確認したものではないため、結果は参考にとどめてください。
              </p>
            )}
            {transferred && (
              <p className="account-note warn">
                転籍・編入学の学籍番号（出席番号401以降）です。認定された単位や適用されるカリキュラムは、教務窓口で確認してください。
              </p>
            )}
          </div>
        </section>
        <section
          className="upload-panel"
          onMouseEnter={() => setHover(true)}
          onMouseLeave={() => setHover(false)}
          style={{
            opacity: entered ? 1 : 0,
            transform: entered ? "none" : "translateY(40px)",
            transition:
              "opacity 900ms var(--ease-out) 520ms, transform 1000ms var(--ease-out) 520ms",
          }}
        >
          {phase === "empty" ? (
            <>
              <FileDropzone
                onFile={pick}
                error={fileError || undefined}
                description="またはボタンからファイルを選択してください（PDF形式・1ファイル）"
              />
              {extra}
            </>
          ) : (
            <div className="file-panel">
              <div className="row-between">
                <span className="file-title">
                  {phase === "processing"
                    ? "判定しています"
                    : phase === "error"
                      ? "読み取り結果を確認してください"
                      : "選択したファイル"}
                </span>
                {phase === "selected" && (
                  <Button
                    variant="ghost"
                    size="sm"
                    iconLeft="refresh-cw"
                    onClick={reset}
                  >
                    ファイルを変更
                  </Button>
                )}
              </div>
              <FileItem
                name={file?.name ?? ""}
                size={file ? sizeText(file.size) : ""}
                status={
                  phase === "processing"
                    ? "analyzing"
                    : phase === "error"
                      ? "error"
                      : "done"
                }
                progress={progress}
                message={
                  phase === "selected"
                    ? "選択済み"
                    : phase === "processing"
                      ? progress < 55
                        ? "成績を読み取り中"
                        : "卒業要件と照合中"
                      : phase === "error"
                        ? "要確認"
                        : undefined
                }
                onRemove={busy ? undefined : reset}
              />
              {phase === "selected" && (
                <p className="muted">
                  このファイルで判定を始めます。別のファイルを使う場合は「ファイルを変更」から選び直してください。
                </p>
              )}
              {busy && (
                <p className="muted">
                  成績を読み取り、卒業論文着手条件と卒業条件を照合しています。このままお待ちください。
                </p>
              )}
              {phase === "error" && (
                <>
                  <Alert
                    tone="near"
                    title="判定に必要な成績情報を読み取れませんでした"
                  >
                    {readError}
                  </Alert>
                  <div className="error-actions">
                    <Button
                      variant="outline"
                      iconLeft="folder-open"
                      onClick={reset}
                    >
                      別のPDFを選ぶ
                    </Button>
                    <Button
                      variant="ghost"
                      iconLeft="circle-help"
                      onClick={() => setHowTo(true)}
                    >
                      成績PDFの出し方を見る
                    </Button>
                  </div>
                </>
              )}
            </div>
          )}
        </section>
      </main>
      {howTo && <PdfHowTo onClose={() => setHowTo(false)} />}
    </div>
  );
}
