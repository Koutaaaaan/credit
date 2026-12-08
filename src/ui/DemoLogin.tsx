import { useState } from "react";
import { Button } from "./ds";

// Development only (npm run dev): sign in as any student number without
// Google, to try every pattern. App.tsx renders this only when
// import.meta.env.DEV, so the published build never contains it.
const presets = [
  { number: "J124001", note: "2024年度・コンピュータ科学科（対応済み）" },
  { number: "JX24001", note: "2024年度・学科未定（学科を選ぶ画面）" },
  { number: "J124401", note: "2024年度・転籍/編入学（出席番号401以降）" },
  { number: "C424001", note: "2024年度・電気電子工学科（工学部）" },
  { number: "A124001", note: "2024年度・機械工学科（コースを選ぶ画面）" },
  { number: "J026001", note: "2026年度・情報通信工学科（AIが読み取り）" },
  { number: "J127001", note: "2027年度（未対応→便覧PDFから取り込み）" },
  { number: "S124001", note: "2024年度・生命化学科（先進工学部）" },
  { number: "S524001", note: "2024年度・機械理工学科（創造工学セミナーⅡ）" },
  { number: "DX24001", note: "2024年度・建築学部総合（学科を選ぶ画面）" },
  { number: "DB24001", note: "2024年度・建築学科（建築学部）" },
];

export function DemoLogin({ onLogin }: { onLogin: (email: string) => void }) {
  const [number, setNumber] = useState("");
  const login = (n: string) =>
    n.trim() && onLogin(`${n.trim().toLowerCase()}@g.kogakuin.jp`);
  return (
    <div className="demo-login">
      <strong>デモ用ログイン（このパソコンだけ・公開版には出ません）</strong>
      <p className="muted">
        学籍番号を選ぶか入力すると、Googleログインなしでその学生として入ります。成績PDFの学籍番号との照合はしません。
      </p>
      <div className="demo-presets">
        {presets.map((p) => (
          <button key={p.number} type="button" onClick={() => login(p.number)}>
            <b>{p.number}</b> {p.note}
          </button>
        ))}
      </div>
      <form
        className="demo-free"
        onSubmit={(e) => {
          e.preventDefault();
          login(number);
        }}
      >
        <input
          value={number}
          onChange={(e) => setNumber(e.target.value)}
          placeholder="学籍番号（例：J225123）"
          aria-label="デモ用の学籍番号"
        />
        <Button variant="outline" onClick={() => login(number)}>
          この番号で入る
        </Button>
      </form>
    </div>
  );
}
