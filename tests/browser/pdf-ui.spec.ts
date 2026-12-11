import { gradeRow, pdf } from "./pdf-fixture";
import { test, expect } from "@playwright/test";
import { encryptedPdf } from "./encrypted-fixture";
import { signIn } from "./google-fixture";

test("暗号化・破損PDFは理由を示し、別のPDFを選び直せる", async ({ page }) => {
  await signIn(page);
  const input = page.getByLabel("成績PDF", { exact: true });
  await input.setInputFiles({
    name: "synthetic-encrypted.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from(encryptedPdf, "base64"),
  });
  await expect(page.getByRole("alert")).toContainText("暗号化");
  await page.getByRole("button", { name: "別のPDFを選ぶ" }).click();
  await input.setInputFiles({
    name: "synthetic-corrupt.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("%PDF-corrupt"),
  });
  await expect(page.getByRole("alert")).toContainText("PDF");
});

// Features older phones lack (iOS before 18.2, Chrome before 140), removed in
// the page and in the PDF worker alike.
const OLD_BROWSER = `
  delete Promise.try;
  delete Uint8Array.prototype.toHex;
  delete Uint8Array.prototype.toBase64;
  delete Uint8Array.fromBase64;
  delete Map.prototype.getOrInsert;
  delete Map.prototype.getOrInsertComputed;
  delete WeakMap.prototype.getOrInsert;
  delete WeakMap.prototype.getOrInsertComputed;
  delete Math.sumPrecise;
`;
// Safari cannot iterate a ReadableStream with for await, which pdf.js uses
// for page text. Removed in the page only: pdf.js may run its worker code in
// the page, where removing it again would undo the app's polyfill.
const SAFARI = `
  delete ReadableStream.prototype[Symbol.asyncIterator];
  delete ReadableStream.prototype.values;
`;
test("古いスマートフォンのブラウザでも成績PDFを読める", async ({ page }) => {
  await page.addInitScript(SAFARI + OLD_BROWSER);
  await page.route("**/pdf.worker*", async (route) => {
    const res = await route.fetch();
    await route.fulfill({
      response: res,
      body: OLD_BROWSER + (await res.text()),
    });
  });
  await signIn(page);
  await page.getByLabel("成績PDF", { exact: true }).setInputFiles({
    name: "fictional.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from(pdf(gradeRow("Fictional course"))),
  });
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    "卒業まで",
  );
});

test("PDF以外のファイルは選べない", async ({ page }) => {
  await signIn(page);
  await page.getByLabel("成績PDF", { exact: true }).setInputFiles({
    name: "notes.txt",
    mimeType: "text/plain",
    buffer: Buffer.from("not a pdf"),
  });
  await expect(page.getByRole("alert")).toContainText(
    "PDF以外のファイルは読み取れません",
  );
  // Nothing is judged; the drop area stays for another file.
  await expect(page.getByLabel("成績PDF", { exact: true })).toBeAttached();
  await expect(page.getByText("判定しています")).toHaveCount(0);
});

test("結果のスマートフォン表示", async ({ page }, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await page.getByLabel("成績PDF", { exact: true }).setInputFiles({
    name: "fictional.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from(pdf(gradeRow("Fictional course"))),
  });
  await expect(page.getByRole("heading", { level: 1 })).toContainText(
    "卒業まで",
  );
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: info.outputPath("mobile-result.png"),
    fullPage: true,
  });
});

test("成績PDFの出し方：ポップアップで手順を見て、閉じても画面はそのまま", async ({
  page,
}) => {
  await signIn(page);
  await page.getByRole("button", { name: "成績PDFの出し方を見る" }).click();
  const dialog = page.getByRole("dialog", { name: "成績PDFの出し方" });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("listitem")).toHaveCount(4);
  await expect(dialog.getByRole("img")).toHaveCount(3);
  // Only Ku-Port opens in a new tab; the upload screen stays.
  const link = dialog.getByRole("link", { name: /キューポートを開く/ });
  await expect(link).toHaveAttribute(
    "href",
    "https://ku-port.sc.kogakuin.ac.jp/",
  );
  await expect(link).toHaveAttribute("target", "_blank");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByLabel("成績PDF", { exact: true })).toBeAttached();

  // After a reading error, the same dialog opens next to 「別のPDFを選ぶ」.
  await page.getByLabel("成績PDF", { exact: true }).setInputFiles({
    name: "notice.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from(pdf("Fictional course")),
  });
  await expect(page.getByRole("alert")).toBeVisible();
  await page
    .getByRole("button", { name: "成績PDFの出し方を見る" })
    .last()
    .click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "閉じる" }).click();
  await expect(
    page.getByRole("button", { name: "別のPDFを選ぶ" }),
  ).toBeVisible();
});
