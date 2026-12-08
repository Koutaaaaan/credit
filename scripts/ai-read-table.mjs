// Copies a department's course table (学則別表第１) with Claude when the
// program cannot read the PDF's table (courseTable.ts), and checks the copy.
//
//   node scripts/ai-read-table.mjs curricula/technology/2027.json me
//
// What it does:
// 1. Reads the table with the program. When that works (no error, and every
//    row fits: buildCourseMaster), it stops here: no API call, no charge.
// 2. Otherwise it sends each table page to Claude as an image, with the page's
//    text, twice and independently, and checks that both copies have the same
//    rows and that every row fits.
// 3. Writes the copy next to the transcription file
//    (curricula/<faculty>/<year>-<dept>-table.json) and points the
//    department's `courseTableJson` at it, so the importer uses it.
//
// Exit code 0 when the table can be used (read by the program, or copied and
// checked); 1 otherwise. The result for scripts/auto-handbook.mjs:
// .ai-read/<faculty>-<year>/<dept>-table-result.json.
//
//   --pdf <dir>      use PDFs from this folder
//   --runs <n>       independent copies (default 2)
//   --model <id>     default claude-opus-5-5
//   --force          copy with Claude even when the program can read it
//   --prompt-only    write the prompts and page images, no API call
//   --reuse          check copies already in .ai-read/ (<dept>-table-p<page>-<n>.json,
//                    e.g. written by Claude Code), no API call
//
// Credentials as in scripts/ai-read-handbook.mjs (the key is never printed).
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { getDocument, OPS } from "pdfjs-dist/legacy/build/pdf.mjs";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";

const root = fileURLToPath(new URL("..", import.meta.url));
const assets = `${root.replaceAll("\\", "/")}node_modules/pdfjs-dist/`;
const args = process.argv.slice(2);
const option = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const positional = args.filter(
  (a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--"),
);
const [specPath, dept] = positional;
const runs = Number(option("--runs") ?? 2);
const model = option("--model") ?? "claude-opus-5-5";
const force = args.includes("--force");
const promptOnly = args.includes("--prompt-only");
const reuse = args.includes("--reuse");
if (!specPath || !dept) {
  console.error(
    "使い方: node scripts/ai-read-table.mjs curricula/<学部>/<入学年度>.json <学科> [--pdf <dir>] [--force]",
  );
  process.exit(2);
}

const vite = await createServer({
  root,
  configFile: false,
  logLevel: "error",
  appType: "custom",
  server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true, include: [] },
});
const load = (path) => vite.ssrLoadModule(path);
let ok = false;
try {
  const { parseImportSpec, pagesOf } = await load(
    "/src/curriculum-import/spec.ts",
  );
  const { readCourseTable } = await load(
    "/src/curriculum-import/courseTable.ts",
  );
  const { buildCourseMaster } = await load("/src/curriculum-import/build.ts");
  const t = await load("/src/curriculum-import/tableJson.ts");

  const file = resolve(specPath);
  const raw = await readFile(file, "utf8");
  const spec = parseImportSpec(JSON.parse(raw));
  const d = spec.departments[dept];
  if (!d) throw new Error(`${dept} が書き写しファイルにありません`);
  const tag = `${spec.faculty.label}${d.label} ${spec.entryYear}年度入学`;
  const outDir = join(root, ".ai-read", `${spec.faculty.id}-${spec.entryYear}`);
  await mkdir(outDir, { recursive: true });
  const result = async (fields) => {
    await writeFile(
      join(outDir, `${dept}-table-result.json`),
      JSON.stringify({ department: dept, label: d.label, ...fields }, null, 2) +
        "\n",
    );
  };
  console.log(`■ ${tag}：科目の表`);

  const pdfDir = resolve(
    option("--pdf") ??
      join(root, ".pdf-cache", `${spec.faculty.id}-${spec.entryYear}`),
  );
  const pdfFile = join(pdfDir, basename(new URL(d.pdf.url).pathname));
  if (!existsSync(pdfFile)) {
    await mkdir(pdfDir, { recursive: true });
    const res = await fetch(d.pdf.url);
    if (!res.ok) throw new Error(`ダウンロード失敗（HTTP ${res.status}）`);
    await writeFile(pdfFile, Buffer.from(await res.arrayBuffer()));
  }
  const data = await readFile(pdfFile);
  const sha256 = createHash("sha256").update(data).digest("hex");
  if (d.pdf.sha256 && d.pdf.sha256 !== sha256)
    throw new Error(`PDFが記録と違います（${sha256}）`);
  const pdf = await getDocument({
    data: new Uint8Array(data),
    verbosity: 0,
    cMapUrl: `${assets}cmaps/`,
    cMapPacked: true,
    standardFontDataUrl: `${assets}standard_fonts/`,
  }).promise;
  const { courseTablePages } = pagesOf(spec, dept);
  // Only this department's rows: does every row fit?
  // (A file with only this department, so the others' tables are not missed.)
  const alone = { ...spec, departments: { [dept]: d } };
  // A 第Ⅲ群 区分 the transcription does not know yet is not a reading problem:
  // the 区分 are read again with the 進級・卒業条件表 (ai-read-handbook.mjs).
  const fits = (pages) =>
    buildCourseMaster(alone, { [dept]: { sha256, pages } }).problems.filter(
      (p) => !/thirdGroup にありません/.test(p),
    );

  // 1. The program first.
  let why;
  if (!force) {
    try {
      const pages = [];
      for (const page of courseTablePages)
        pages.push({
          page,
          rows: await readCourseTable(await pdf.getPage(page), OPS),
        });
      const problems = fits(pages);
      if (!problems.length) {
        console.log("  プログラムで読めました（AIは使いません）。");
        await result({ needed: false, ok: true, problems: [] });
        ok = true;
      } else
        why = `読み取れない行があります：${problems.slice(0, 5).join("／")}`;
    } catch (e) {
      why = e.message;
    }
    if (!ok) console.log(`  プログラムで読めません：${why}`);
  }

  if (!ok) {
    // 2. Claude copies each page.
    const render = async (n) => {
      const page = await pdf.getPage(n);
      const viewport = page.getViewport({ scale: 2 });
      const { canvas, context } = pdf.canvasFactory.create(
        viewport.width,
        viewport.height,
      );
      await page.render({ canvasContext: context, viewport, canvas }).promise;
      return canvas.toBuffer("image/png");
    };
    const pageText = async (n) => {
      const { items } = await (await pdf.getPage(n)).getTextContent();
      const rows = new Map();
      for (const i of items) {
        if (!i.str?.trim()) continue;
        const y = Math.round(i.transform[5]);
        if (!rows.has(y)) rows.set(y, []);
        rows.get(y).push([i.transform[4], i.str]);
      }
      return [...rows.entries()]
        .sort((a, b) => b[0] - a[0])
        .map(([, r]) =>
          r
            .sort((a, b) => a[0] - b[0])
            .map((x) => x[1])
            .join(" "),
        )
        .join("\n");
    };
    // 第Ⅲ群 区分 by `match` needs the 区分 text of each row ("columns");
    // otherwise rows in table order are split by `first` ("ruled").
    const all = [d, ...(d.tracks ?? [])];
    const layout = all.some(
      (x) => x.thirdGroupCommon || x.thirdGroup?.some((g) => g.match),
    )
      ? "columns"
      : "ruled";
    const key = process.env.ANTHROPIC_API_KEY || (await localKey());
    const client =
      promptOnly || reuse ? null : new Anthropic(key ? { apiKey: key } : {});
    let tokens = { input: 0, output: 0 };
    const problems = [];
    const pages = [];
    for (const n of courseTablePages) {
      const image = await render(n);
      const prompt = t.buildTablePrompt({
        facultyLabel: spec.faculty.label,
        departmentLabel: d.label,
        entryYear: spec.entryYear,
        page: n,
        pageText: await pageText(n),
      });
      if (promptOnly) {
        await writeFile(join(outDir, `${dept}-table-p${n}-prompt.txt`), prompt);
        await writeFile(join(outDir, `${dept}-table-p${n}.png`), image);
        continue;
      }
      const copies = [];
      for (let i = 1; i <= runs; i++) {
        const saved = join(outDir, `${dept}-table-p${n}-${i}.json`);
        if (reuse) {
          copies.push(
            t.aiTablePageSchema.parse(
              JSON.parse(await readFile(saved, "utf8")),
            ),
          );
          continue;
        }
      }
      if (!reuse) {
        const answers = await Promise.all(
          Array.from({ length: runs }, () => ask(client, image, prompt, t)),
        );
        for (const [i, a] of answers.entries()) {
          tokens.input += a.usage.input_tokens;
          tokens.output += a.usage.output_tokens;
          copies.push(a.answer);
          await writeFile(
            join(outDir, `${dept}-table-p${n}-${i + 1}.json`),
            JSON.stringify(a.answer, null, 2) + "\n",
          );
        }
      }
      const rows = copies.map((c) => t.toTableRows(c, layout));
      for (let i = 1; i < rows.length; i++)
        for (const line of t.compareTableRows(rows[0], rows[i], [
          "1回目",
          `${i + 1}回目`,
        ]))
          problems.push(`p${n}の書き写しが一致しない：${line}`);
      if (!rows[0].length) problems.push(`p${n}：科目が1つもありません`);
      pages.push({ page: n, rows: rows[0] });
    }
    if (promptOnly) {
      console.log(`  指示文とページ画像を書き出しました: ${outDir}`);
      await result({ needed: true, ok: false, problems: ["--prompt-only"] });
    } else {
      if (!problems.length)
        for (const p of fits(pages)) problems.push(`読み取れない行：${p}`);
      const n = pages.reduce((a, p) => a + p.rows.length, 0);
      if (!reuse)
        console.log(
          `  使ったトークン: 入力 ${tokens.input}・出力 ${tokens.output}（${runs}回分）`,
        );
      if (problems.length) {
        console.log(
          `\n■ 書き写しの確かめで止まりました:\n${problems.map((p) => `  - ${p}`).join("\n")}`,
        );
        await result({ needed: true, ok: false, why, problems, tokens });
      } else {
        // 3. Next to the transcription file, which then points at it.
        const name = `${spec.entryYear}-${dept}-table.json`;
        await writeFile(
          join(dirname(file), name),
          JSON.stringify(
            {
              $comment: `${tag}のカリキュラム表を、プログラムで読めなかったため AI（${model}）が便覧PDFから書き写したもの（${runs}回書き写して一致を確かめた）。プログラムで読めなかった理由：${why ?? "（--force）"}`,
              pages,
            },
            null,
            2,
          ) + "\n",
        );
        const json = JSON.parse(raw);
        json.departments[dept].courseTableJson = name;
        await writeFile(file, JSON.stringify(json, null, 2) + "\n");
        console.log(`  書き写しました（${n}行）: ${join(dirname(file), name)}`);
        await result({
          needed: true,
          ok: true,
          why,
          problems: [],
          rows: n,
          tokens,
        });
        ok = true;
      }
    }
  }
} catch (e) {
  console.error(`\n中止しました: ${e.message}`);
} finally {
  await vite.close();
}
process.exit(ok ? 0 : 1);

async function localKey() {
  const file = join(root, ".env.local");
  if (!existsSync(file)) return undefined;
  const line = (await readFile(file, "utf8"))
    .split(/\r?\n/)
    .find((l) => /^ANTHROPIC_API_KEY\s*=/.test(l));
  return line?.replace(/^ANTHROPIC_API_KEY\s*=\s*/, "").trim() || undefined;
}

async function ask(client, image, prompt, t) {
  const stream = client.beta.messages.stream({
    model,
    max_tokens: 64000,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: {
      effort: "high",
      format: betaZodOutputFormat(t.aiTablePageSchema),
    },
    messages: [
      {
        role: "user",
        content: [
          {
            type: "image",
            source: {
              type: "base64",
              media_type: "image/png",
              data: image.toString("base64"),
            },
          },
          { type: "text", text: prompt },
        ],
      },
    ],
  });
  const message = await stream.finalMessage();
  if (message.stop_reason !== "end_turn")
    throw new Error(
      `Claudeの答えが途中で止まりました（${message.stop_reason}）`,
    );
  const text = message.content
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("");
  return {
    answer: t.aiTablePageSchema.parse(JSON.parse(text)),
    usage: message.usage,
  };
}
