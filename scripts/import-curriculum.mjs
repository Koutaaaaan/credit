// Imports one entry year of a faculty from the official handbook PDFs.
//
//   npm run import-curriculum -- curricula/information/2024.json
//   npm run import-curriculum -- curricula/information/2025.json --dry-run
//
// Reads the transcription file (what a person copied from p3・p4), downloads
// each department's PDF into .pdf-cache/ (or uses --pdf <dir>), checks its
// SHA-256, reads the course table (p2・p3) automatically, builds the rules and
// writes src/data/<faculty>/<entry year>/master.json and <department>.json.
// Then it lists what changed against the files already there and against the
// previous entry year, so a reviewer only has to read the differences.
//
//   --pdf <dir>      use PDFs from this folder (file names as in the URLs)
//   --no-download    never download; stop when a PDF is missing
//   --dry-run        build and check, but write nothing
//   --export-csv <dir>
//                    also write each department's course table as CSV (opens
//                    in Excel): the starting point when a later year's PDF
//                    table cannot be read and has to be typed in instead
//
// A department with `courseTableCsv` in the transcription file takes its course
// table from that CSV instead of the PDF (the PDF is still downloaded and its
// SHA-256 checked, as the source of record).
//
// The logic lives in src/curriculum-import/ (shared with the browser); this
// script only does the file and network work around it.
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { getDocument, OPS } from "pdfjs-dist/legacy/build/pdf.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2);
const specPath = args.find((a) => a.endsWith(".json"));
const option = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const dryRun = args.includes("--dry-run");
const noDownload = args.includes("--no-download");
if (!specPath) {
  console.error(
    "使い方: npm run import-curriculum -- curricula/<学部>/<入学年度>.json [--pdf <フォルダ>] [--no-download] [--dry-run] [--export-csv <フォルダ>]",
  );
  process.exit(2);
}

// Load the TypeScript modules through Vite so they are the exact code the site runs.
const vite = await createServer({
  root,
  configFile: false,
  logLevel: "error",
  appType: "custom",
  server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true, include: [] },
});
let failed = false;
try {
  const { parseImportSpec, pagesOf, variantsOf } = await vite.ssrLoadModule(
    "/src/curriculum-import/spec.ts",
  );
  const { readCourseTable } = await vite.ssrLoadModule(
    "/src/curriculum-import/courseTable.ts",
  );
  const { buildCourseMaster, buildCurriculum } = await vite.ssrLoadModule(
    "/src/curriculum-import/build.ts",
  );
  const { validateCurriculum } = await vite.ssrLoadModule(
    "/src/domain/validate.ts",
  );
  const { validateCourseMaster } = await vite.ssrLoadModule(
    "/src/domain/master.ts",
  );
  const { diffYears } = await vite.ssrLoadModule(
    "/src/curriculum-import/diff.ts",
  );
  const { exportCourseTableCsv, readCourseTableCsv } = await vite.ssrLoadModule(
    "/src/curriculum-import/csv.ts",
  );
  const { readCourseTableJson } = await vite.ssrLoadModule(
    "/src/curriculum-import/tableJson.ts",
  );

  const spec = parseImportSpec(
    JSON.parse(await readFile(resolve(specPath), "utf8")),
  );
  const tag = `${spec.faculty.label} ${spec.entryYear}年度入学`;
  console.log(`■ ${tag}（${specPath}）`);
  const pdfDir = resolve(
    option("--pdf") ??
      join(root, ".pdf-cache", `${spec.faculty.id}-${spec.entryYear}`),
  );
  await mkdir(pdfDir, { recursive: true });

  // 1. PDFs: download if needed, then check the SHA-256 against the record.
  const tables = {};
  const newHashes = [];
  for (const [dept, d] of Object.entries(spec.departments)) {
    const file = join(pdfDir, basename(new URL(d.pdf.url).pathname));
    if (!existsSync(file)) {
      if (noDownload) throw new Error(`${d.label}: ${file} がありません`);
      console.log(`  ダウンロード: ${d.pdf.url}`);
      const res = await fetch(d.pdf.url);
      if (!res.ok)
        throw new Error(`${d.label}: ダウンロード失敗（HTTP ${res.status}）`);
      await writeFile(file, Buffer.from(await res.arrayBuffer()));
    }
    const data = await readFile(file);
    const sha256 = createHash("sha256").update(data).digest("hex");
    if (!d.pdf.sha256) newHashes.push(`  ${dept}: "${sha256}"`);
    else if (d.pdf.sha256 !== sha256)
      throw new Error(
        `${d.label}: PDFが記録と違います（大学が差し替えた可能性）。内容を確認してから sha256 を "${sha256}" に書き換えてください`,
      );
    // 2. The course table is read from the PDF, or from the CSV a person made.
    let pages = [];
    if (d.courseTableJson) {
      // Copied by Claude when the program could not read the PDF's table
      // (scripts/ai-read-table.mjs).
      const json = resolve(dirname(resolve(specPath)), d.courseTableJson);
      try {
        pages = readCourseTableJson(await readFile(json, "utf8"));
      } catch (e) {
        throw new Error(`${d.label}: ${json}: ${e.message}`);
      }
    } else if (d.courseTableCsv) {
      const csv = resolve(dirname(resolve(specPath)), d.courseTableCsv);
      try {
        pages = readCourseTableCsv(await readFile(csv, "utf8"));
      } catch (e) {
        throw new Error(`${d.label}: ${csv}: ${e.message}`);
      }
    } else {
      const pdf = await getDocument({
        data: new Uint8Array(data),
        verbosity: 0,
      }).promise;
      for (const page of pagesOf(spec, dept).courseTablePages)
        try {
          pages.push({
            page,
            rows: await readCourseTable(await pdf.getPage(page), OPS),
          });
        } catch (e) {
          throw new Error(
            `${d.label} p${page}: ${e.message}。自動で読めないときは、前の年度の表を --export-csv で書き出して直し、courseTableCsv で指定してください（docs/adding-a-year.md）`,
          );
        }
    }
    tables[dept] = { sha256, pages };
    const n = pages.reduce((a, p) => a + p.rows.length, 0);
    console.log(
      `  ${d.label}: 科目の表 ${n}行${d.courseTableJson ? `（AIが書き写した表: ${d.courseTableJson}）` : d.courseTableCsv ? `（CSV: ${d.courseTableCsv}）` : ""}`,
    );
  }
  if (newHashes.length)
    console.log(
      `\n  ※ 書き写しファイルの pdf.sha256 が空です。次の値を記録してください:\n${newHashes.join("\n")}`,
    );

  // 3. Build and check everything before writing anything.
  const { master, problems } = buildCourseMaster(spec, tables);
  if (problems.length)
    throw new Error(
      `科目の表を読み取れない行があります:\n${problems.join("\n")}`,
    );
  validateCourseMaster(master);
  const curricula = {};
  const warnings = [];
  // One per department, or one per コース (`tracks`): <dept>-<track>.json.
  for (const { dept, track, key } of variantsOf(spec)) {
    const { curriculum, warnings: w } = buildCurriculum(spec, dept, master, {
      track,
    });
    curricula[key] = validateCurriculum(curriculum);
    warnings.push(...w);
  }
  if (warnings.length)
    console.log(
      `\n  ※ 確認してください:\n${warnings.map((w) => `  - ${w}`).join("\n")}`,
    );

  // 4. What changed: against the files already there, and the previous year.
  const facultyDir = join(root, "src", "data", spec.faculty.id);
  const outDir = join(facultyDir, String(spec.entryYear));
  const load = async (dir) => {
    if (!existsSync(join(dir, "master.json"))) return null;
    const out = {};
    for (const f of await readdir(dir))
      if (f.endsWith(".json") && f !== "master.json")
        out[f.replace(/\.json$/, "")] = JSON.parse(
          await readFile(join(dir, f), "utf8"),
        );
    return out;
  };
  const current = await load(outDir);
  if (current) {
    const lines = diffYears(current, curricula);
    console.log(
      `\n■ いまのデータ（src/data/${spec.faculty.id}/${spec.entryYear}）との違い: ${lines.length ? "" : "なし"}`,
    );
    for (const l of lines) console.log(`  ${l}`);
  }
  // The previous entry year; for the first year a faculty has (adding an
  // older year, such as 2023 after 2024), the next one.
  const others = existsSync(facultyDir)
    ? (await readdir(facultyDir)).map(Number).filter((y) => y && y !== spec.entryYear)
    : [];
  const earlier = others.filter((y) => y < spec.entryYear);
  if (others.length) {
    const prev = earlier.length ? Math.max(...earlier) : Math.min(...others);
    const lines = diffYears(
      await load(join(facultyDir, String(prev))),
      curricula,
    );
    console.log(`\n■ ${prev}年度入学との違い: ${lines.length ? "" : "なし"}`);
    for (const l of lines) console.log(`  ${l}`);
  }

  const csvDir = option("--export-csv");
  if (csvDir) {
    await mkdir(resolve(csvDir), { recursive: true });
    for (const [dept, c] of Object.entries(curricula))
      await writeFile(
        join(resolve(csvDir), `${dept}.csv`),
        exportCourseTableCsv(master, c),
      );
    console.log(`
CSVを書き出しました: ${resolve(csvDir)}`);
  }

  // 5. Write.
  if (dryRun) console.log("\n--dry-run のため書き込みません。");
  else {
    await mkdir(outDir, { recursive: true });
    const write = async (name, value) =>
      writeFile(join(outDir, name), JSON.stringify(value, null, 2) + "\n");
    await write("master.json", master);
    for (const [dept, c] of Object.entries(curricula))
      await write(`${dept}.json`, c);
    console.log(
      `\n書き込みました: src/data/${spec.faculty.id}/${spec.entryYear}/（科目${master.courses.length}件・${Object.keys(spec.departments).length}学科・判定データ${Object.keys(curricula).length}件）`,
    );
  }
} catch (e) {
  failed = true;
  console.error(`\n取り込みを中止しました: ${e.message}`);
} finally {
  await vite.close();
}
process.exit(failed ? 1 : 0);
