import { Dialog, Icon } from "./ds";
import tipMenu from "./assets/tip-menu.png";
import tipNext from "./assets/tip-next.png";
import tipPdf from "./assets/tip-pdf.png";

export const KUPORT_URL = "https://ku-port.sc.kogakuin.ac.jp/";

// Screenshots of Ku-Port, cropped so no name or grade shows, the spot to press
// circled in red. Replace them when Ku-Port's screens change.
const steps: {
  title: string;
  note: string;
  img?: { src: string; alt: string; width: number; height: number };
}[] = [
  {
    title: "キューポートにログイン",
    note: "工学院大学の学生ポータル（Ku-Port）に、いつものアカウントでログインします。",
  },
  {
    title: "上のメニューから「成績メニュー」を選ぶ",
    note: "「履修メニュー」の右にあります。",
    img: {
      src: tipMenu,
      alt: "キューポートの上部メニュー。成績メニューを囲んでいる",
      width: 783,
      height: 58,
    },
  },
  {
    title: "右上の「>」を押して「4 成績照会」まで進む",
    note: "「はじめに」から3回押すと、成績照会の画面になります。",
    img: {
      src: tipNext,
      alt: "1から4のステップと、右端の次へボタン",
      width: 1375,
      height: 123,
    },
  },
  {
    title: "右上の「PDF」ボタンを押して保存",
    note: "保存したPDFを、そのままこの画面にドロップしてください。",
    img: {
      src: tipPdf,
      alt: "成績照会画面の右上にあるPDFボタン",
      width: 783,
      height: 123,
    },
  },
];

// 成績PDFの出し方: a dialog over the upload screen, so the student stays here;
// only Ku-Port opens in a new tab. Closing it leaves the screen as it was.
export function PdfHowTo({ onClose }: { onClose: () => void }) {
  return (
    <Dialog title="成績PDFの出し方" width={680} onClose={onClose}>
      <div className="howto">
        <p className="howto-lead">
          キューポート（学生ポータル）から、4ステップで出力できます。
        </p>
        {/* Only the steps scroll; the title and the footer stay in view. */}
        <ol className="howto-steps">
          {steps.map((s, i) => (
            <li key={s.title}>
              <span className="howto-num">
                {String(i + 1).padStart(2, "0")}
              </span>
              <span className="howto-body">
                <strong>{s.title}</strong>
                <span>{s.note}</span>
                {s.img && (
                  <img
                    src={s.img.src}
                    alt={s.img.alt}
                    width={s.img.width}
                    height={s.img.height}
                  />
                )}
              </span>
            </li>
          ))}
        </ol>
        <div className="howto-footer">
          <span>キューポートは新しいタブで開きます。</span>
          <a
            className="howto-open"
            href={KUPORT_URL}
            target="_blank"
            rel="noopener noreferrer"
          >
            キューポートを開く
            <Icon name="external-link" size={18} />
          </a>
        </div>
      </div>
    </Dialog>
  );
}
