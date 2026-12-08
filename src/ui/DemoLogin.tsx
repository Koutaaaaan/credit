import { useState } from "react";
import { Button } from "./ds";
import { demoDepartments } from "../data/registry";

// 開発者モード: sign in as any department of any entry year without Google,
// to try every pattern and compare the rules with the handbook. Shown with
// `npm run dev`, and on the published site only when the URL has `?dev`
// (App.tsx). Nothing is sent anywhere: as for a student, the grade PDF is read
// in the browser. The PDF's student number is not checked.
const presets = [
  { number: "JX24001", note: "2024年度・情報学部 学科未定（学科を選ぶ画面）" },
  { number: "J124401", note: "2024年度・転籍/編入学（出席番号401以降）" },
  { number: "J127001", note: "2027年度（未対応→便覧PDFから取り込み）" },
  { number: "DX24001", note: "2024年度・建築学部総合（学科を選ぶ画面）" },
];

const departments = demoDepartments();
const faculties = [...new Set(departments.map((d) => d.facultyLabel))];

export function DemoLogin({ onLogin }: { onLogin: (email: string) => void }) {
  const [faculty, setFaculty] = useState(faculties[0] ?? "");
  const years = [
    ...new Set(
      departments
        .filter((d) => d.facultyLabel === faculty)
        .map((d) => d.entryYear),
    ),
  ].sort();
  const [year, setYear] = useState(years[0] ?? 0);
  const inYear = departments.filter(
    (d) => d.facultyLabel === faculty && d.entryYear === year,
  );
  const [number, setNumber] = useState(inYear[0]?.studentNumber ?? "");
  // Another 学部 or 年度 starts again from its first 学科.
  const pick = (f: string, y?: number) => {
    const ys = departments
      .filter((d) => d.facultyLabel === f)
      .map((d) => d.entryYear);
    const nextYear = y !== undefined && ys.includes(y) ? y : Math.min(...ys);
    setFaculty(f);
    setYear(nextYear);
    setNumber(
      departments.find((d) => d.facultyLabel === f && d.entryYear === nextYear)
        ?.studentNumber ?? "",
    );
  };
  const [free, setFree] = useState("");
  const login = (n: string) =>
    n.trim() && onLogin(`${n.trim().toLowerCase()}@g.kogakuin.jp`);
  return (
    <div className="demo-login">
      <strong>開発者モード</strong>
      <p className="muted">
        学部・入学年度・学科を選ぶと、Googleログインなしでその学生として入ります。成績PDFの学籍番号との照合はしません（PDFはこの端末の中だけで読みます）。
      </p>
      <form
        className="demo-pick"
        onSubmit={(e) => {
          e.preventDefault();
          login(number);
        }}
      >
        <label>
          学部
          <select value={faculty} onChange={(e) => pick(e.target.value, year)}>
            {faculties.map((f) => (
              <option key={f}>{f}</option>
            ))}
          </select>
        </label>
        <label>
          入学年度
          <select
            value={year}
            onChange={(e) => pick(faculty, Number(e.target.value))}
          >
            {years.map((y) => (
              <option key={y} value={y}>
                {y}年度
              </option>
            ))}
          </select>
        </label>
        <label>
          学科
          <select value={number} onChange={(e) => setNumber(e.target.value)}>
            {inYear.map((d) => (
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
