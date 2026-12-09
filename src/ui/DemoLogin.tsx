import { useState } from "react";
import { Button } from "./ds";
import { demoDepartments } from "../data/registry";

// 開発者モード: sign in as any department of any entry year without Google,
// to try every pattern and compare the rules with the handbook. Shown with
// `npm run dev`, and on the published site only when the URL has `?dev`
// (App.tsx). Nothing is sent anywhere: as for a student, the grade PDF is read
// in the browser. The PDF's student number is not checked.
// 学部総合 (JX・DX) and entry years without data are in the pickers.
const presets = [
  { number: "J124401", note: "2024年度・転籍/編入学（出席番号401以降）" },
];

const departments = demoDepartments();
const years = [...new Set(departments.map((d) => d.entryYear))].sort();

export function DemoLogin({ onLogin }: { onLogin: (email: string) => void }) {
  // 入学年度 first: it decides which 学部 and 学科 have data.
  const firstYear = departments.find((d) => !d.unsupported)?.entryYear ?? 0;
  const [year, setYear] = useState(firstYear);
  const inYear = departments.filter((d) => d.entryYear === year);
  const faculties = [...new Set(inYear.map((d) => d.facultyLabel))];
  const [faculty, setFaculty] = useState(faculties[0] ?? "");
  const inFaculty = inYear.filter((d) => d.facultyLabel === faculty);
  const [number, setNumber] = useState(inFaculty[0]?.studentNumber ?? "");
  // Another 年度 keeps the 学部 when it has that year; another 年度 or 学部
  // starts again from its first 学科.
  const pick = (y: number, f: string) => {
    const fs = departments.filter((d) => d.entryYear === y);
    const nextFaculty = fs.some((d) => d.facultyLabel === f)
      ? f
      : (fs[0]?.facultyLabel ?? "");
    setYear(y);
    setFaculty(nextFaculty);
    setNumber(
      fs.find((d) => d.facultyLabel === nextFaculty)?.studentNumber ?? "",
    );
  };
  const [free, setFree] = useState("");
  const login = (n: string) =>
    n.trim() && onLogin(`${n.trim().toLowerCase()}@g.kogakuin.jp`);
  return (
    <div className="demo-login">
      <strong>開発者モード</strong>
      <p className="muted">
        入学年度・学部・学科を選ぶと、Googleログインなしでその学生として入ります。成績PDFの学籍番号との照合はしません（PDFはこの端末の中だけで読みます）。
      </p>
      <form
        className="demo-pick"
        onSubmit={(e) => {
          e.preventDefault();
          login(number);
        }}
      >
        <label>
          入学年度
          <select
            value={year}
            onChange={(e) => pick(Number(e.target.value), faculty)}
          >
            {years.map((y) => (
              <option key={y} value={y}>
                {y}年度
                {departments.some((d) => d.entryYear === y && d.unsupported)
                  ? "（未対応）"
                  : ""}
              </option>
            ))}
          </select>
        </label>
        <label>
          学部
          <select value={faculty} onChange={(e) => pick(year, e.target.value)}>
            {faculties.map((f) => (
              <option key={f}>{f}</option>
            ))}
          </select>
        </label>
        <label>
          学科
          <select value={number} onChange={(e) => setNumber(e.target.value)}>
            {inFaculty.map((d) => (
              <option key={d.studentNumber} value={d.studentNumber}>
                {d.departmentLabel}
              </option>
            ))}
          </select>
        </label>
        <Button variant="outline" onClick={() => login(number)}>
          この学科で入る
        </Button>
      </form>
      <details>
        <summary>そのほかの画面を試す（学籍番号で入る）</summary>
        <div className="demo-presets">
          {presets.map((p) => (
            <button
              key={p.number}
              type="button"
              onClick={() => login(p.number)}
            >
              <b>{p.number}</b> {p.note}
            </button>
          ))}
        </div>
        <form
          className="demo-free"
          onSubmit={(e) => {
            e.preventDefault();
            login(free);
          }}
        >
          <input
            value={free}
            onChange={(e) => setFree(e.target.value)}
            placeholder="学籍番号（例：J225123）"
            aria-label="開発者モードの学籍番号"
          />
          <Button variant="outline" onClick={() => login(free)}>
            この番号で入る
          </Button>
        </form>
      </details>
    </div>
  );
}
