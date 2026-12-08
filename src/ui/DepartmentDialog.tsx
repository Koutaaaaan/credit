import { useState } from "react";
import { Button, Dialog } from "./ds";
import type { DepartmentChoice } from "../data/registry";

// JX students' department, asked once after Google sign-in (the student
// number does not say which department they were assigned to). The same for
// the コース of a department whose conditions differ by コース.
export function DepartmentDialog({
  email,
  faculty,
  entryYear,
  choices,
  kind = "department",
  initial = "",
  onDecide,
  onChangeAccount,
  onClose,
}: {
  email: string;
  faculty: string;
  entryYear: number;
  choices: DepartmentChoice[];
  kind?: "department" | "course";
  initial?: string;
  onDecide: (curriculumId: string) => void;
  onChangeAccount: () => void;
  // Only when reopened from the upload screen; the first time it must be answered.
  onClose?: () => void;
}) {
  const [picked, setPicked] = useState(initial);
  return (
    <Dialog
      title={
        kind === "course" ? "コースを選んでください" : "学科を選んでください"
      }
      width={600}
      onClose={onClose}
    >
      <div className="dept-dialog">
        <p className="dept-lead">
          {kind === "course"
            ? "この学科は、コースによって卒業の条件が違います。所属しているコースを選んでください。まだ決まっていない場合は、進みたいコースを選んでください（あとで変えられます）。"
            : "学科未定（JX・DX）で入学した方は、メールアドレスから学科がわかりません。いま所属している学科を選んでください。まだ決まっていない場合は、進みたい学科を選んでください（あとで変えられます）。"}
        </p>
        <div className="dept-meta">
          <span>
            学部 <b>{faculty}</b>
          </span>
          <span>
            入学年度{" "}
            <b>
              <span className="num">{entryYear}</span>年度
            </b>
          </span>
        </div>
        <div
          role="radiogroup"
          aria-label={kind === "course" ? "コース" : "学科"}
          className="dept-options"
        >
          {choices.map((x) => (
            <label
              key={x.curriculumId}
              className={
                "dept-option" + (picked === x.curriculumId ? " on" : "")
              }
            >
              <input
                type="radio"
                name="department"
                value={x.curriculumId}
                checked={picked === x.curriculumId}
                onChange={() => setPicked(x.curriculumId)}
              />
              <span className="dept-dot" aria-hidden="true" />
              <span>{x.departmentLabel}</span>
            </label>
          ))}
        </div>
        <div className="dept-footer">
          <span className="dept-account">
            <span className="num">{email}</span>
            <button type="button" onClick={onChangeAccount}>
              アカウントを変更
            </button>
          </span>
          <Button
            size="lg"
            iconRight="arrow-right"
            disabled={!picked}
            onClick={() => picked && onDecide(picked)}
          >
            判定をはじめる
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
