// Reads one department's 進級・卒業条件表 from the official handbook PDF with
// Claude, instead of a person typing the transcription file, and checks the
// answer.
//
//   npm run ai-read-handbook -- curricula/information/2024.json ic
//   npm run ai-read-handbook -- curricula/information/2024.json ic --example cs
//
// What it does:
// 1. Downloads the department PDFs (or uses .pdf-cache/), checks their SHA-256.
// 2. Sends the curriculum table pages and the 進級・卒業条件表 page to Claude as
//    images, with the page's text, the course list read by courseTable.ts and an
//    example transcription. The department's own transcription is never sent.
// 3. Asks twice, independently, and checks:
//    - both answers say the same thing,
//    - every number in the rules is printed on the page,
//    - the answer builds into a curriculum (the importer's checks).
// 4. Prints the answer's differences from the transcription file, if there is
//    one (how well Claude read it), and writes the answers to .ai-read/.
//
// Exit code 0 only when every check passes, so automation can stop otherwise.
//
//   --example <学科>  example transcription to show (default: the same
//                     department in the previous entry year, else another
//                     department of this file)
//   --runs <n>        independent readings (default 2)
//   --model <id>      default claude-opus-5-5
//   --pdf <dir>       use PDFs from this folder
//   --prompt-only     print the prompt and write the page images, no API call
//   --reuse           check the answers already in .ai-read/ again, no API call
//   --draft           the department in the file is only a placeholder (a new
//                     year, scripts/auto-handbook.mjs): compare with the
//                     previous year instead of with it
//
// Besides the printout it writes .ai-read/<faculty>-<year>/<dept>-result.json
// (checks, differences, Claude's notes) for scripts/auto-handbook.mjs.
//
// Credentials (Claude Console; billed separately from a Claude subscription):
// ANTHROPIC_API_KEY in the environment (GitHub Actions secret), or a line
// `ANTHROPIC_API_KEY=...` in .env.local (not committed), or an
// `ant auth login` profile.
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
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
const promptOnly = args.includes("--prompt-only");
const reuse = args.includes("--reuse");
const draft = args.includes("--draft");
if (!specPath || !dept) {
  console.error(
    "使い方: npm run ai-read-handbook -- curricula/<学部>/<入学年度>.json <学科> [--example <学科>] [--runs 2] [--prompt-only]",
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
let failed = false;
try {
  const { parseImportSpec, pagesOf } = await load(
    "/src/curriculum-import/spec.ts",
  );
  const { readCourseTable } = await load(
    "/src/curriculum-import/courseTable.ts",
  );
  const { buildCourseMaster, buildCurriculum } = await load(
    "/src/curriculum-import/build.ts",
  );
  const { validateCurriculum } = await load("/src/domain/validate.ts");
  const ai = await load("/src/curriculum-import/aiRead.ts");
  const { readCourseTableJson } = await load(
    "/src/curriculum-import/tableJson.ts",
  );

  const spec = parseImportSpec(
    JSON.parse(await readFile(resolve(specPath), "utf8")),
  );
  const target = spec.departments[dept];
  if (!target) throw new Error(`${dept} が書き写しファイルにありません`);
  const tag = `${spec.faculty.label}${target.label} ${spec.entryYear}年度入学`;
  console.log(`■ ${tag}（${model}、${runs}回読む）`);

  // The example: same department a year before, or another department.
  const example = await (async () => {
    const chosen = option("--example");
    if (chosen) {
      if (draft) throw new Error("--draft と --example は一緒に使えません");
      const d = spec.departments[chosen];
      if (!d || chosen === dept)
        throw new Error(`--example ${chosen} は使えません`);
      return { label: `${d.label}（${spec.entryYear}年度）`, d };
    }
    const dir = dirname(resolve(specPath));
    const years = (await readdir(dir))
      .map((f) => Number(f.replace(/\.json$/, "")))
      .filter((y) => y < spec.entryYear)
      .sort((a, b) => b - a);
    for (const y of years) {
      const s = parseImportSpec(
        JSON.parse(await readFile(join(dir, `${y}.json`), "utf8")),
      );
      if (s.departments[dept])
        return {
          label: `${target.label}（${y}年度）`,
          d: s.departments[dept],
          previousYear: y,
        };
    }
    if (draft) throw new Error("前の年度の同じ学科の書き写しがありません");
    const other = Object.keys(spec.departments).find((k) => k !== dept);
    if (!other) throw new Error("例にできる書き写しがありません");
    return {
      label: `${spec.departments[other].label}（${spec.entryYear}年度）`,
      d: spec.departments[other],
    };
  })();
  console.log(`  例として見せる書き写し: ${example.label}`);

  // 1. PDFs (every department's course table is needed for the build check).
  const pdfDir = resolve(
    option("--pdf") ??
      join(root, ".pdf-cache", `${spec.faculty.id}-${spec.entryYear}`),
  );
  await mkdir(pdfDir, { recursive: true });
  const docs = {};
  const tables = {};
  for (const [k, d] of Object.entries(spec.departments)) {
    const file = join(pdfDir, basename(new URL(d.pdf.url).pathname));
    if (!existsSync(file)) {
      console.log(`  ダウンロード: ${d.pdf.url}`);
      const res = await fetch(d.pdf.url);
      if (!res.ok)
        throw new Error(`${d.label}: ダウンロード失敗（HTTP ${res.status}）`);
      await writeFile(file, Buffer.from(await res.arrayBuffer()));
    }
    const data = await readFile(file);
    const sha256 = createHash("sha256").update(data).digest("hex");
    if (d.pdf.sha256 && d.pdf.sha256 !== sha256)
      throw new Error(`${d.label}: PDFが記録と違います（${sha256}）`);
    const pdf = await getDocument({
      data: new Uint8Array(data),
      verbosity: 0,
      // pdf.js wants these with forward slashes and a trailing slash.
      cMapUrl: `${assets}cmaps/`,
      cMapPacked: true,
      standardFontDataUrl: `${assets}standard_fonts/`,
    }).promise;
    docs[k] = pdf;
    let pages = [];
    // A table Claude copied (scripts/ai-read-table.mjs) when the program
    // could not read the PDF's.
    if (d.courseTableJson)
      pages = readCourseTableJson(
        await readFile(
          resolve(dirname(resolve(specPath)), d.courseTableJson),
          "utf8",
        ),
      );
    else
      for (const page of pagesOf(spec, k).courseTablePages)
        pages.push({
          page,
          rows: await readCourseTable(await pdf.getPage(page), OPS),
        });
    tables[k] = { sha256, pages };
  }
  // The course master as a transcription sees it. A 第Ⅲ群 区分 the file does
  // not know yet (a new year whose table changed form) is not a problem here:
  // the 区分 are what Claude reads, and an answer is built with its own
  // (`masterOf(s, label)` then counts that department's).
  const masterOf = (s, label) => {
    const { master, problems } = buildCourseMaster(s, tables);
    const bad = problems.filter(
      (p) =>
        !/thirdGroup にありません/.test(p) ||
        (label !== undefined && p.startsWith(`${label} p`)),
    );
    return { master, bad };
  };
  const { master, bad: problems } = masterOf(spec);
  if (problems.length)
    throw new Error(
      `科目の表を読み取れない行があります:\n${problems.join("\n")}`,
    );

  // 2. What Claude sees.
  const pdf = docs[dept];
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
  const { courseTablePages, rulePage } = pagesOf(spec, dept);
  // A コース with its own 進級・卒業条件表 page (機械システム工学科 総合コース).
  const rulePages = [
    ...new Set([
      rulePage,
      ...(target.tracks ?? []).flatMap((t) => (t.rulePage ? [t.rulePage] : [])),
    ]),
  ];
  const tablePages = tables[dept].pages.map((p) => p.page);
  const imagePages = [
    ...(tablePages.every((p) => p > 0) ? tablePages : courseTablePages),
    ...rulePages,
  ];
  const images = await Promise.all(imagePages.map(render));
  const rulePageText = (await Promise.all(rulePages.map(pageText))).join("\n");
  // Numbers are looked for on the course table pages too: a 備考 there can
  // hold a condition (「10単位以上の修得を要する」), and a sum's parts are often
  // the table's 単位数.
  const numberText = [
    rulePageText,
    ...(await Promise.all(
      imagePages.filter((p) => !rulePages.includes(p)).map(pageText),
    )),
  ].join("\n");
  const courses = tables[dept].pages.flatMap((p) =>
    p.rows.map((r) => ({
      name: r.name,
      group: r.group,
      section: r.section,
      kind: r.kind,
      credits: r.credits,
      ...(r.type ? { type: r.type } : {}),
    })),
  );
  // 第Ⅰ群・第Ⅱ群の区分 id, in words (建築学部: A群 a）〜e）).
  const sectionGuide = spec.firstGroupSections
    ? `${Object.entries(spec.firstGroupSections)
        .map(
          ([letter, id]) =>
            `${id}（${spec.groupNames?.I ?? "第Ⅰ群"} ${letter}））`,
        )
        .join("、")}。そのほかの群の区分は例と同じ id（II-b など）`
    : undefined;
  const layout = tables[dept].pages[0]?.rows[0]?.layout;
  const prompt = ai.buildPrompt({
    facultyLabel: spec.faculty.label,
    departmentLabel: target.label,
    entryYear: spec.entryYear,
    rulePageText,
    rulePages: rulePages.length,
    sectionGuide,
    layout: layout === "columns" ? "columns" : "ruled",
    courses,
    example: {
      label: example.label,
      sameDepartment: example.previousYear !== undefined,
      department: ai.fromDepartmentSpec(example.d),
    },
  });
  const outDir = join(root, ".ai-read", `${spec.faculty.id}-${spec.entryYear}`);
  await mkdir(outDir, { recursive: true });
  if (promptOnly) {
    await writeFile(join(outDir, `${dept}-prompt.txt`), prompt);
    for (const [i, img] of images.entries())
      await writeFile(join(outDir, `${dept}-p${imagePages[i]}.png`), img);
    console.log(`  指示文とページ画像を書き出しました: ${outDir}`);
  } else {
    // 3. Ask Claude, independently, `runs` times.
    // ANTHROPIC_API_KEY from the environment (GitHub Actions secret), else
    // from .env.local (not committed), so the key never has to be exported in
    // a shell where Claude Code could pick it up. The key is never printed.
    const localKey = async () => {
      const file = join(root, ".env.local");
      if (!existsSync(file)) return undefined;
      const line = (await readFile(file, "utf8"))
        .split(/\r?\n/)
        .find((l) => /^ANTHROPIC_API_KEY\s*=/.test(l));
      return line?.replace(/^ANTHROPIC_API_KEY\s*=\s*/, "").trim() || undefined;
    };
    const apiKey = process.env.ANTHROPIC_API_KEY || (await localKey());
    const client = new Anthropic(apiKey ? { apiKey } : {});
    const ask = async () => {
      const stream = client.beta.messages.stream({
        model,
        max_tokens: 64000,
        betas: ["server-side-fallback-2026-07-01"],
        // On a safety decline, the API retries on a fallback model.
        fallbacks: "default",
        output_config: {
          effort: "high",
          format: betaZodOutputFormat(ai.aiDepartmentSchema),
        },
        messages: [
          {
            role: "user",
            content: [
              ...images.map((img) => ({
                type: "image",
                source: {
                  type: "base64",
                  media_type: "image/png",
                  data: img.toString("base64"),
                },
              })),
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
        answer: ai.aiDepartmentSchema.parse(JSON.parse(text)),
        usage: message.usage,
      };
    };
    let results;
    let tokens = null;
    if (reuse) {
      results = [];
      for (let i = 1; i <= runs; i++)
        results.push(
          JSON.parse(await readFile(join(outDir, `${dept}-${i}.json`), "utf8")),
        );
      console.log(`  前回の答えを使います（APIは呼びません）: ${outDir}`);
    } else {
      const answers = await Promise.all(Array.from({ length: runs }, ask));
      tokens = answers.reduce(
        (a, { usage }) => ({
          input: a.input + usage.input_tokens,
          output: a.output + usage.output_tokens,
        }),
        { input: 0, output: 0 },
      );
      console.log(
        `  使ったトークン: 入力 ${tokens.input}・出力 ${tokens.output}（${runs}回分）`,
      );
      results = answers.map(({ answer }) =>
        ai.toDepartmentSpec(answer, target),
      );
    }
    // Course names the 注記 shortened (「(PBL)」 left out) → the official ones.
    // Which PDF, its pages and the date come from the file, never the answer
    // (an answer written by hand may start from another year's department).
    results = results.map((d) => {
      const { pages, courseTableCsv, courseTableJson, ...rest } =
        ai.fixSimilarNames(d, master);
      return {
        ...rest,
        label: target.label,
        pdf: target.pdf,
        checkedAt: target.checkedAt,
        ...(target.pages ? { pages: target.pages } : {}),
        ...(target.courseTableCsv
          ? { courseTableCsv: target.courseTableCsv }
          : {}),
        ...(target.courseTableJson
          ? { courseTableJson: target.courseTableJson }
          : {}),
      };
    });
    for (const [i, d] of results.entries())
      await writeFile(
        join(outDir, `${dept}-${i + 1}.json`),
        JSON.stringify(d, null, 2) + "\n",
      );
    if (!reuse) console.log(`  答えを書き出しました: ${outDir}`);

    // 4. Checks.
    const problemsFound = [];
    // One curriculum per コース (or one for the department).
    const build = (d) => {
      const s = parseImportSpec({
        ...spec,
        departments: { ...spec.departments, [dept]: d },
      });
      const own = masterOf(s, d.label);
      if (own.bad.length) throw new Error(own.bad.slice(0, 5).join("／"));
      return (d.tracks?.map((t) => t.id) ?? [undefined]).map((track) => {
        const { curriculum, warnings } = buildCurriculum(s, dept, own.master, {
          track,
        });
        return {
          track: track ?? "",
          curriculum: validateCurriculum(curriculum),
          warnings,
        };
      });
    };
    const built = results.map((d, i) => {
      const name = `${i + 1}回目`;
      const stray = ai.numbersNotOnPage(d, numberText);
      if (stray.length)
        problemsFound.push(`${name}：ページにない数字 ${stray.join("、")}`);
      try {
        const variants = build(d);
        for (const v of variants)
          for (const w of v.warnings) problemsFound.push(`${name}：${w}`);
        return variants;
      } catch (e) {
        problemsFound.push(`${name}：判定データにできません（${e.message}）`);
        return undefined;
      }
    });
    // Compare what the rules count, コース by コース; how they are written may
    // differ. When one does not build (or the コース differ), the files.
    const compare = (i, j, a, b, names) => {
      const same =
        a && b && a.map((v) => v.track).join() === b.map((v) => v.track).join();
      if (!same) return ai.compareDepartments(i, j, names);
      return a.flatMap((v, k) =>
        ai
          .compareCurricula(v.curriculum, b[k].curriculum, names)
          .map((line) =>
            v.track
              ? `${i.tracks.find((t) => t.id === v.track).label}：${line}`
              : line,
          ),
      );
    };
    for (let i = 1; i < results.length; i++)
      for (const line of compare(results[0], results[i], built[0], built[i], [
        "1回目",
        `${i + 1}回目`,
      ]))
        problemsFound.push(`読み取りが一致しない：${line}`);
    // 学部枠 is kept from the previous year's file: its number must be on the page.
    if (
      spec.facultyQuota !== undefined &&
      !ai.pageNumbers(rulePageText).has(String(Number(spec.facultyQuota)))
    )
      problemsFound.push(
        `学部枠の上限 ${spec.facultyQuota}単位 がページにありません（前の年度から変わったかもしれません）`,
      );
    const unresolved = [
      ...results[0].unresolved,
      ...(results[0].tracks ?? []).flatMap((t) =>
        t.unresolved.map((u) => `${t.label}：${u}`),
      ),
    ];
    if (unresolved.length)
      console.log(
        `\n■ Claudeが「この形では表せない」とした条件:\n${unresolved.map((u) => `  - ${u}`).join("\n")}`,
      );

    // How it compares with the previous year (what changed this year).
    const previousYear =
      example.previousYear === undefined
        ? null
        : ai.compareDepartments(example.d, results[0], [
            `${example.previousYear}年度`,
            `${spec.entryYear}年度`,
          ]);
    if (previousYear) {
      console.log(
        `
■ ${example.previousYear}年度との違い: ${previousYear.length ? "" : "なし（同じ）"}`,
      );
      for (const l of previousYear) console.log(`  ${l}`);
    }

    // How it compares with the transcription a person made (if any).
    let transcribed;
    try {
      transcribed = build(target);
    } catch {
      transcribed = undefined;
    }
    const lines = draft
      ? null
      : compare(target, results[0], transcribed, built[0], [
          "書き写しファイル",
          "Claude",
        ]);
    if (lines) {
      console.log(
        `\n■ 書き写しファイルとの違い: ${lines.length ? "" : "なし（一致）"}`,
      );
      for (const l of lines) console.log(`  ${l}`);
    }
    await writeFile(
      join(outDir, `${dept}-result.json`),
      JSON.stringify(
        {
          department: dept,
          label: target.label,
          model,
          ok: problemsFound.length === 0,
          problems: problemsFound,
          unresolved,
          previousYear: example.previousYear ?? null,
          previousYearChanges: previousYear,
          transcriptionChanges: lines,
          tokens,
        },
        null,
        2,
      ) + "\n",
    );

    if (problemsFound.length) {
      failed = true;
      console.log(
        `\n■ 確かめで止まりました（人が便覧と見比べてください）:\n${problemsFound.map((p) => `  - ${p}`).join("\n")}`,
      );
    } else console.log("\n■ 確かめはすべて通りました。");
  }
} catch (e) {
  failed = true;
  console.error(`\n中止しました: ${e.message}`);
} finally {
  await vite.close();
}
process.exit(failed ? 1 : 0);
