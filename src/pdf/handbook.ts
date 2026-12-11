// Reads a student's own handbook PDF (学生便覧, the department's file) in the
// browser: finds the curriculum table and the 進級・卒業条件表, reads the table,
// and draws the conditions page so the student can check the numbers against
// it. Nothing is sent anywhere.
// The same legacy build as read.ts, which also sets its worker.
import "./polyfills";
import { getDocument, OPS } from "pdfjs-dist/legacy/build/pdf.mjs";
import { documentOptions } from "./read";
import { readCourseTable } from "../curriculum-import/courseTable";
import {
  findHandbookPages,
  handbookTitle,
  type HandbookPage,
} from "../curriculum-import/selfImport";
import { validatePdfFile } from "./normalize";

export async function readHandbook(file: File, departments: string[]) {
  validatePdfFile(file);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (new TextDecoder().decode(bytes.slice(0, 5)) !== "%PDF-")
    throw new Error("PDF形式を確認できません。便覧のPDFを選び直してください。");
  const sha = await crypto.subtle.digest("SHA-256", bytes.slice());
  const sha256 = [...new Uint8Array(sha)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  const task = getDocument(documentOptions(bytes));
  try {
    const pdf = await task.promise;
    if (pdf.numPages > 80)
      throw new Error(
        "ページが多すぎます。学生便覧のうち、自分の学科のPDFを選んでください。",
      );
    const pages: HandbookPage[] = [];
    for (let p = 1; p <= pdf.numPages; p++) {
      const content = await (await pdf.getPage(p)).getTextContent();
      pages.push({
        page: p,
        items: content.items.filter(
          (i): i is { str: string } & (typeof content.items)[number] =>
            "str" in i,
        ),
      });
    }
    const { tablePages, rulePage } = findHandbookPages(pages);
    if (!tablePages.length || rulePage === undefined)
      throw new Error(
        "カリキュラム表と進級・卒業条件表が見つかりません。学生便覧のうち、自分の学科のPDFか確認してください。",
      );
    const table = [];
    for (const page of tablePages)
      table.push({
        page,
        rows: await readCourseTable(await pdf.getPage(page), OPS),
      });
    if (!table.some((t) => t.rows.length))
      throw new Error(
        "カリキュラム表から科目を読み取れませんでした。この便覧の形式にはまだ対応していません。",
      );
    const ruleText = pages[rulePage - 1].items.map((i) => i.str).join("");
    const image = await drawPage(await pdf.getPage(rulePage));
    return {
      sha256,
      table,
      tablePages,
      rulePage,
      ruleImage: image,
      title: handbookTitle(ruleText, departments),
    };
  } catch (e) {
    if (e instanceof Error && e.name === "PasswordException")
      throw new Error("パスワード付きのPDFは読み取れません。");
    if (e instanceof Error && e.name === "InvalidPDFException")
      throw new Error(
        "PDFが破損している可能性があります。保存し直してください。",
      );
    throw e;
  } finally {
    await task.destroy();
  }
}

type Page = Awaited<
  ReturnType<Awaited<ReturnType<typeof getDocument>["promise"]>["getPage"]>
>;
// The page as a PNG data URL, sharp enough to read the small table numbers.
async function drawPage(page: Page) {
  const viewport = page.getViewport({ scale: 2 });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  await page.render({ canvas, viewport }).promise;
  return canvas.toDataURL("image/png");
}
