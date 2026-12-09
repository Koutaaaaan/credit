import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  authConfig,
  authReady,
  mountGoogleButton,
  type LoginFailure,
} from "../auth/session";
import {
  Alert,
  Blob,
  Button,
  ProgressRing,
  Shape,
  StatNumber,
  StatusBadge,
  useEntered,
} from "./ds";
import { DemoLogin } from "./DemoLogin";

// What the student can do about each kind of sign-in failure.
export const loginFailureMessages: Record<
  LoginFailure,
  { title: string; body: string }
> = {
  load: {
    title: "Googleログインを読み込めませんでした",
    body: "広告ブロッカーやブラウザの保護機能（Braveのシールドなど）が、Googleログインを止めていないか確認して、ページを再読み込みしてください。LINEなどのアプリ内で開いている場合は、SafariやChromeで開き直してください。",
  },
  domain: {
    title: "学内アカウントでログインしてください",
    body: "工学院大学のアカウント（@g.kogakuin.jp）を選んでください。個人のGoogleアカウントでは利用できません。",
  },
  clock: {
    title: "端末の時刻がずれています",
    body: "端末の日付と時刻を「自動で設定」にしてから、もう一度ログインしてください。",
  },
  verify: {
    title: "Googleログインを確認できませんでした",
    body: "ページを再読み込みして、もう一度ログインしてください。続く場合は、別のブラウザでお試しください。",
  },
};

// 01 ログイン. Google sign-in is required; the decorative card shows sample values.
export function LoginScreen({
  onLogin,
  blocked,
  onLogout,
  overlay,
  onDemoLogin,
}: {
  onLogin: (email: string) => void;
  // npm run dev only: sign in as any student number, without Google.
  onDemoLogin?: (email: string) => void;
  // Set after a sign-in whose student number is outside the supported range.
  blocked?: string;
  onLogout: () => void;
  // The department dialog shown over this screen right after sign-in.
  overlay?: ReactNode;
}) {
  const entered = useEntered();
  const [hover, setHover] = useState(false);
  const [ring, setRing] = useState(0);
  const [error, setError] = useState<LoginFailure | null>(null);
  const slot = useRef<HTMLDivElement>(null);
  const configured = authReady(authConfig);
  useEffect(() => {
    const t = setTimeout(() => setRing(94), entered ? 1100 : 0);
    return () => clearTimeout(t);
  }, [entered]);
  useEffect(() => {
    if (!configured || blocked || !slot.current) return;
    return mountGoogleButton(
      slot.current,
      onLogin,
      setError,
      slot.current.clientWidth,
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [configured, blocked]);
  const rise = (delay: number) => ({
    opacity: entered ? 1 : 0,
    transform: entered ? "none" : "translateY(28px)",
    transition: `opacity 900ms var(--ease-out) ${delay}ms, transform 900ms var(--ease-out) ${delay}ms`,
  });
  return (
    <div className="page login">
      <Shape
        entered={entered}
        hover={hover}
        delay={0}
        className="login-lilac"
        moved="translate(-36px, -30px) rotate(-14deg) scale(1.08)"
      >
        <Blob shape={2} color="lilac" size={240} rotate={18} />
      </Shape>
      <main className="login-grid">
        <section className="login-copy">
          <p className="login-credit" style={rise(200)}>
            開発：高信頼ソフトウェア開発工学研究室 2026年度ゼミ生
          </p>
          <h1>
            <span className="login-title" style={rise(320)}>
              <span className={"marker" + (entered ? " on" : "")}>
                あと何単位？
              </span>
            </span>
            <span className="login-sub" style={rise(460)}>
              が、すぐわかる。
            </span>
          </h1>
          <p className="login-lead phrases" style={rise(600)}>
            <span>成績PDFをアップロードするだけで、</span>
            <span>卒業までに</span>
            <span>何をあと何単位</span>
            <span>取ればいいかがわかります。</span>
          </p>
          <div className="login-action" style={rise(740)}>
            {!configured ? (
              <Alert tone="near" title="ログインの設定がありません">
                GoogleのクライアントID（VITE_GOOGLE_CLIENT_ID）を設定してください。
              </Alert>
            ) : blocked ? (
              <>
                <Alert tone="short" title="このアカウントは対象外です">
                  {blocked}
                </Alert>
                <Button variant="outline" iconLeft="log-out" onClick={onLogout}>
                  別のアカウントでログイン
                </Button>
              </>
            ) : (
              <>
                <div ref={slot} className="google-slot" />
                {error && (
                  <Alert tone="short" title={loginFailureMessages[error].title}>
                    {loginFailureMessages[error].body}
                  </Alert>
                )}
              </>
            )}
            {onDemoLogin && !blocked && <DemoLogin onLogin={onDemoLogin} />}
            <p className="muted login-note phrases">
              <span>このサービスを利用するには、</span>
              <span>工学院のGmailアドレス</span>
              <span>（@g.kogakuin.jp）での</span>
              <span>ログインが必要です。</span>
              <span>成績PDFは判定にだけ使い、</span>
              <span>保存しません。</span>
            </p>
          </div>
          <p
            className="login-disclaimer phrases"
            style={{
              opacity: entered ? 1 : 0,
              transition: "opacity 900ms var(--ease-out) 1300ms",
            }}
          >
            <span>本サービスは</span>
            <span>工学院大学の公式サービスではなく、</span>
            <span>学生が運営する</span>
            <span>非公式のツールです。</span>
            <br />
            <span>判定結果は目安のため、</span>
            <span>最終的な卒業要件の確認は</span>
            <span>ご自身で行ってください。</span>
          </p>
        </section>
        <aside
          className="login-art"
          aria-hidden="true"
          onMouseEnter={() => setHover(true)}
          onMouseLeave={() => setHover(false)}
        >
          <div className="login-art-inner">
            <Shape
              entered={entered}
              hover={hover}
              delay={120}
              className="art-teal"
              moved="scale(1.05) rotate(8deg)"
            >
              <Blob shape={1} color="teal" size={580} />
            </Shape>
            <Shape
              entered={entered}
              hover={hover}
              delay={380}
              className="art-sun"
              moved="translate(-22px, 18px) rotate(-24deg)"
            >
              <Blob shape={3} color="sun" size={170} rotate={-20} />
            </Shape>
            <Shape
              entered={entered}
              hover={hover}
              delay={520}
              className="art-coral"
              moved="translate(18px, -22px) scale(1.2)"
            >
              <Blob shape={4} color="coral" size={80} />
            </Shape>
            <div
              className="art-card"
              style={{
                opacity: entered ? 1 : 0,
                transform: entered ? "none" : "translateY(56px) rotate(-6deg)",
                transition:
                  "opacity 900ms var(--ease-out) 700ms, transform 1000ms var(--ease-out) 700ms",
              }}
            >
              <div
                style={{
                  transform: hover ? "translateY(-10px)" : "rotate(-2deg)",
                  transition: "transform 600ms var(--ease-out)",
                }}
                className="art-card-body"
              >
                <div className="row-between">
                  <span className="label-strong">卒業要件の達成率</span>
                  <span className="eyebrow subtle">SAMPLE</span>
                </div>
                <div style={{ display: "flex", justifyContent: "center" }}>
                  <ProgressRing value={ring} size={188} stroke={14}>
                    <StatNumber value="94" unit="%" size="md" align="center" />
                  </ProgressRing>
                </div>
                <div className="row-between dotted-top">
                  <span className="label-muted">取得単位</span>
                  <StatNumber value="116" total="124" unit="単位" size="sm" />
                </div>
              </div>
            </div>
            <div
              className="art-chip"
              style={{
                opacity: entered ? 1 : 0,
                transform: entered ? "none" : "translateY(-28px) rotate(6deg)",
                transition:
                  "opacity 800ms var(--ease-out) 960ms, transform 900ms var(--ease-out) 960ms",
              }}
            >
              <div
                style={{
                  transform: hover ? "translate(20px, -14px)" : "rotate(4deg)",
                  transition: "transform 600ms var(--ease-out)",
                }}
                className="art-chip-body"
              >
                <StatusBadge status="done" />
                <span className="chip-text">
                  <small>必修科目</small>
                  <span>すべて履修済み</span>
                </span>
              </div>
            </div>
            <div className="art-ink" style={rise(1100)}>
              <div
                style={{
                  transform: hover
                    ? "translate(-20px, 14px) rotate(-1deg)"
                    : "rotate(-4deg)",
                  transition: "transform 600ms var(--ease-out)",
                }}
                className="art-ink-body"
              >
                <small>選択科目</small>
                <span>
                  あと<b>8</b>単位
                </span>
              </div>
            </div>
          </div>
        </aside>
      </main>
      {overlay}
    </div>
  );
}
