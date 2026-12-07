// The rules a student imported from their own handbook PDF (参考), kept in this
// browser only (no server) so the next sign-in does not ask again. Keyed by
// student number. Anything that no longer validates is ignored.
import { validateCourseMaster } from "../domain/master";
import { validateCurriculum } from "../domain/validate";
import type { SelfImported } from "../curriculum-import/selfImport";

const key = (student: string) => `credit-check:self-curriculum:${student}`;

export function loadSelfCurriculum(
  student: string,
  storage: Pick<Storage, "getItem"> | undefined = globalThis.localStorage,
): SelfImported | undefined {
  try {
    const raw = storage?.getItem(key(student));
    if (!raw) return undefined;
    const v = JSON.parse(raw) as SelfImported;
    return {
      curriculum: validateCurriculum(v.curriculum),
      master: validateCourseMaster(v.master),
    };
  } catch {
    return undefined;
  }
}

export function saveSelfCurriculum(
  student: string,
  value: SelfImported,
  storage: Pick<Storage, "setItem"> | undefined = globalThis.localStorage,
) {
  try {
    storage?.setItem(key(student), JSON.stringify(value));
  } catch {
    // Private mode or storage full: the student imports again next time.
  }
}

export function clearSelfCurriculum(
  student: string,
  storage: Pick<Storage, "removeItem"> | undefined = globalThis.localStorage,
) {
  try {
    storage?.removeItem(key(student));
  } catch {
    // Nothing to clear.
  }
}
