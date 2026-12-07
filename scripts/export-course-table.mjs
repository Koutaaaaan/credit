// Writes an imported year's course tables as CSV (opens in Excel), from the
// data in src/data — no PDF needed, so it works even after the university
// takes an old handbook down.
//
//   npm run export-course-table -- information/2024 <output folder>
//
// The CSV is the starting point for a year whose PDF table cannot be read
// automatically: fix what changed while looking at the new PDF, then point
// `courseTableCsv` at it (docs/adding-a-year.md).
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const root = fileURLToPath(new URL("..", import.meta.url));
const [which, out] = process.argv.slice(2);
if (!which || !out) {
  console.error(
    "使い方: npm run export-course-table -- <学部>/<入学年度> <書き出し先フォルダ>（例: information/2024 csv）",
  );
  process.exit(2);
}
const dir = join(root, "src", "data", which);
if (!existsSync(join(dir, "master.json"))) {
  console.error(`src/data/${which} に取り込み済みのデータがありません`);
  process.exit(1);
}
const vite = await createServer({
  root,
  configFile: false,
  logLevel: "error",
  appType: "custom",
  server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true, include: [] },
});
try {
  const { exportCourseTableCsv } = await vite.ssrLoadModule(
    "/src/curriculum-import/csv.ts",
  );
  const read = async (f) => JSON.parse(await readFile(join(dir, f), "utf8"));
  const master = await read("master.json");
  await mkdir(resolve(out), { recursive: true });
  for (const f of await readdir(dir)) {
    if (!f.endsWith(".json") || f === "master.json") continue;
    const c = await read(f);
    const file = join(resolve(out), f.replace(/\.json$/, ".csv"));
    await writeFile(file, exportCourseTableCsv(master, c));
    console.log(`書き出しました: ${file}`);
  }
} finally {
  await vite.close();
}
