import { describe, expect, it } from "vitest";
import {
  clearScreenSession,
  loadScreenSession,
  saveScreenSession,
  type ScreenSession,
} from "../src/data/screen-session";

const memory = () => {
  const m = new Map<string, string>();
  return {
    m,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
};
const session: ScreenSession = {
  email: "j124000@g.kogakuin.jp",
  step: "result",
  demo: false,
  curriculumId: "kogakuin-2024-information-cs-v1",
  grades: [],
  discarded: [],
  focusIds: [],
  pdfIds: ["J124000"],
  judgedAt: "2026-12-11T05:00:00.000Z",
};

describe("読み込み直したときに戻るための、タブの中の保存", () => {
  it("保存したものを読み出し、ログアウトで消す", () => {
    const s = memory();
    saveScreenSession(session, s);
    expect(loadScreenSession(s)).toEqual(session);
    clearScreenSession(s);
    expect(loadScreenSession(s)).toBeUndefined();
  });
  it("形の違うもの・壊れたものは使わない", () => {
    const s = memory();
    s.setItem("credit-check:screen", "{");
    expect(loadScreenSession(s)).toBeUndefined();
    s.setItem(
      "credit-check:screen",
      JSON.stringify({ version: 0, session }),
    );
    expect(loadScreenSession(s)).toBeUndefined();
    s.setItem(
      "credit-check:screen",
      JSON.stringify({ version: 2, session: { ...session, grades: "x" } }),
    );
    expect(loadScreenSession(s)).toBeUndefined();
  });
  it("ブラウザの保存が使えなくても止まらない", () => {
    const broken = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
      removeItem: () => {
        throw new Error("denied");
      },
    };
    expect(() => saveScreenSession(session, broken)).not.toThrow();
    expect(() => clearScreenSession(broken)).not.toThrow();
    expect(loadScreenSession(broken)).toBeUndefined();
  });
});
