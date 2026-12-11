import { useMemo, useState } from "react";
import { Button } from "./ds";
import { gradesFor, patternsFor, type Pattern } from "../dev/patterns";
import type { Curriculum, Grade } from "../domain/schema";

// 開発者モード only (loaded on demand from App.tsx): instead of a grade PDF,
// a grade list made from the department's own data, to see each kind of
// student on the screens. ランダム is different every time.
export default function DevPatterns({
  c,
  onJudge,
}: {
  c: Curriculum;
  onJudge: (grades: Grade[], label: string) => void;
}) {
  const patterns = useMemo(() => patternsFor(c), [c]);
  const [id, setId] = useState("grad-just");
  const groups = [...new Set(patterns.map((p) => p.group))];
  const judge = () => {
    const p = patterns.find((x) => x.id === id) ?? patterns[0];
    onJudge(gradesFor(c, p.id, Date.now() % 2147483647), p.label);
  };
  return (
    <div className="demo-login dev-patterns">
      <strong>開発者モード：パターンで試す</strong>
      <p className="muted">
        成績PDFの代わりに、この学科のデータから成績を作って判定します。作った成績は「成績を修正する」で直せます。
      </p>
      <form
        className="demo-pick"
        onSubmit={(e) => {
          e.preventDefault();
          judge();
        }}
      >
        <label>
          パターン
          <select value={id} onChange={(e) => setId(e.target.value)}>
            {groups.map((g) => (
              <optgroup key={g} label={g}>
                {patterns
                  .filter((p: Pattern) => p.group === g)
                  .map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.label}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        </label>
        <Button variant="outline" onClick={judge}>
          このパターンで判定
        </Button>
      </form>
    </div>
  );
}
