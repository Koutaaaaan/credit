import type { Grade } from "../domain/schema";

// What the open tab needs to come back to the same screen after the page is
// loaded again (更新, or a phone's browser reloading a tab left in the
// background). Kept in this tab only (sessionStorage): never sent anywhere,
// and gone when the tab is closed or the student signs out.
export interface ScreenSession {
  email: string;
  // The screen open when the page was left (upload, editor, result…).
  step: string;
  // 開発者モード: the PDF's student number is not checked.
  demo: boolean;
  // The curriculum the grades were judged under.
  curriculumId?: string;
  grades: Grade[];
  discarded: Grade[];
  focusIds: string[];
  pdfIds: string[];
  // ISO time of the judgement.
  judgedAt: string;
}

const key = "credit-check:screen";
const version = 2;

export function loadScreenSession(
  storage: Pick<Storage, "getItem"> | undefined = globalThis.sessionStorage,
): ScreenSession | undefined {
  try {
    const raw = storage?.getItem(key);
    if (!raw) return undefined;
    const v = JSON.parse(raw) as { version?: number; session?: ScreenSession };
    const s = v.version === version ? v.session : undefined;
    // Anything else (an older shape, a hand-edited value) starts over.
    return s &&
      typeof s.email === "string" &&
      typeof s.step === "string" &&
      Array.isArray(s.grades) &&
      Array.isArray(s.discarded) &&
      Array.isArray(s.focusIds) &&
      Array.isArray(s.pdfIds) &&
      !Number.isNaN(Date.parse(s.judgedAt))
      ? s
      : undefined;
  } catch {
    return undefined;
  }
}

export function saveScreenSession(
  s: ScreenSession,
  storage: Pick<Storage, "setItem"> | undefined = globalThis.sessionStorage,
) {
  try {
    storage?.setItem(key, JSON.stringify({ version, session: s }));
  } catch {
    // Private mode or storage full: a reload simply starts from the login.
  }
}

export function clearScreenSession(
  storage: Pick<Storage, "removeItem"> | undefined = globalThis.sessionStorage,
) {
  try {
    storage?.removeItem(key);
  } catch {
    // Nothing kept, nothing to clear.
  }
}
