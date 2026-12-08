// Finds handbook PDFs on the university's site that no transcription file
// covers yet, has Claude read them, and decides whether the result can go in
// without a person. Run by .github/workflows/handbook.yml; works locally too.
//
//   npm run auto-handbook -- --list
//       Looks only (no Claude): prints the entry years to read, as JSON.
//   npm run auto-handbook -- information 2025
//       Reads that entry year: writes curricula/information/2025.json and
//       src/data/information/2025/, and .ai-read/auto/information-2025.{json,md}
//       (the decision and the text for the pull request).
//
// How a PDF is matched: the year pages linked from the handbook index
// (daigaku_YYYY.html) list each department's PDF; files named like the
// faculty's known ones (2025info1_re1.pdf → "info") are downloaded and their
// 進級・卒業条件表 title says the entry year and department
// (「…コンピュータ科学科 進級・卒業条件表(2026年度入学生用)」).
//
// Two cases:
// - new: an entry year with no file. Starts from the previous year's file
//   (the 学部枠, Ku-port abbreviations and notes carry over), takes the pages
//   and PDFs found, and Claude reads every department with the previous year
//   as the example (scripts/ai-read-handbook.mjs --draft). The file is marked
//   `aiRead` until a person checks it.
// - revised: a department's PDF changed (a new URL such as …_re2.pdf, or new
//   bytes). Claude reads it and is compared with the file as it is: when the
//   rules are the same only the PDF record changes, and a person's check stays.
//
// The decision (.ai-read/auto/<faculty>-<year>.json `status`):
// - "merge": every check passed. Goes in without a person, also when the
//   rules changed from the previous year's (new) or the file's (revised): the
//   site says the data was read by AI and not yet checked, shows every
//   condition (結果画面「このサイトの判定のしかた」) and asks students to
//   report what differs from the handbook. The merged pull request lists the
//   changes, for whoever checks later.
// - "review": the data builds, but a check failed. A pull request waits for a
//   person.
// - "fail": nothing usable (PDFs missing, pages moved, no API credit…). An
//   issue says why.
//
//   --runs <n>      independent readings per department (default 2)
//   --model <id>    default claude-opus-5-5
//   --index <url>   the handbook index page (default: the university's)
//   --prompt-only   write what Claude would be given (.ai-read/<faculty>-<year>/
//                   <dept>-prompt.txt and page images) and stop: no API call
//   --answers       instead of the API, check answers already written to
//                   .ai-read/<faculty>-<year>/<dept>-1.json, e.g. by Claude Code
//                   reading the prompt and images (no API charge; one reading,
//                   so the two-readings check does not apply)
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";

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
const list = args.includes("--list");
const [facultyArg, yearArg] = positional;
const promptOnly = args.includes("--prompt-only");
const answers = args.includes("--answers");
const runs = answers ? "1" : (option("--runs") ?? "2");
const model =
  option("--model") ?? (answers ? "claude-code" : "claude-opus-5-5");
const index =
  option("--index") ??
  "https://www.kogakuin.ac.jp/student/syllabus_binran/binran.html";
if (!list && !(facultyArg && /^\d{4}$/.test(yearArg ?? ""))) {
  console.error(
    "使い方: npm run auto-handbook -- --list\n        npm run auto-handbook -- <学部> <入学年度>",
  );
  process.exit(2);
}
const today = new Date().toISOString().slice(0, 10);
const pdfDir = join(root, ".pdf-cache", "discover");
const outDir = join(root, ".ai-read", "auto");
const log = (...a) => console.error(...a); // stdout is kept for --list's JSON

const vite = await createServer({
  root,
  configFile: false,
  logLevel: "error",
  appType: "custom",
  server: { middlewareMode: true, hmr: false, ws: false },
  optimizeDeps: { noDiscovery: true, include: [] },
});
const load = (path) => vite.ssrLoadModule(path);
const { parseImportSpec } = await load("/src/curriculum-import/spec.ts");
const { findHandbookPages, handbookTitle } = await load(
  "/src/curriculum-import/selfImport.ts",
);

// Every transcription file, by faculty.
async function specs() {
  const out = {};
  for (const faculty of await readdir(join(root, "curricula"))) {
    const dir = join(root, "curricula", faculty);
    for (const f of await readdir(dir)) {
      if (!/^\d{4}\.json$/.test(f)) continue;
      const s = parseImportSpec(
        JSON.parse(await readFile(join(dir, f), "utf8")),
      );
      (out[s.faculty.id] ??= []).push(s);
    }
  }
  for (const list of Object.values(out))
    list.sort((a, b) => a.entryYear - b.entryYear);
  return out;
}

const get = async (url) => {
  const res = await fetch(url, { headers: { "user-agent": "credit-check" } });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res;
};

// The handbook's PDFs of this faculty: which entry year and department each is.
async function discover(faculty, known) {
  const prefixes = new Set(
    known.flatMap((s) =>
      Object.values(s.departments).map(
        (d) =>
          basename(new URL(d.pdf.url).pathname).match(/^\d{4}([a-z]+)/)?.[1],
      ),
    ),
  );
  const labels = Object.fromEntries(
    known.flatMap((s) =>
      Object.entries(s.departments).map(([id, d]) => [d.label, id]),
    ),
  );
  const firstYear = known[0].entryYear;
  const indexHtml = await (await get(index)).text();
  const yearPages = [
    ...new Set(
      [...indexHtml.matchAll(/href="([^"#]*daigaku_(\d{4})\.html)/g)]
        .filter((m) => Number(m[2]) >= firstYear)
        .map((m) => new URL(m[1], index).href),
    ),
  ];
  await mkdir(pdfDir, { recursive: true });
  const found = [];
  const seen = new Set();
  for (const page of yearPages) {
    const html = await (await get(page)).text();
    for (const m of html.matchAll(/href="([^"]+\.pdf)"/g)) {
      const url = new URL(m[1], page).href;
      const name = basename(new URL(url).pathname);
      const prefix = name.match(/^\d{4}([a-z]+)\d/)?.[1];
      if (!prefix || !prefixes.has(prefix) || seen.has(url)) continue;
      seen.add(url);
      const file = join(pdfDir, name);
      if (!existsSync(file))
        await writeFile(
          file,
          Buffer.from(await (await get(url)).arrayBuffer()),
        );
      const data = await readFile(file);
      const sha256 = createHash("sha256").update(data).digest("hex");
      const task = getDocument({
        data: new Uint8Array(data),
        verbosity: 0,
        cMapUrl: `${assets}cmaps/`,
        cMapPacked: true,
        standardFontDataUrl: `${assets}standard_fonts/`,
      });
      const pdf = await task.promise;
      const pages = [];
      for (let n = 1; n <= pdf.numPages; n++)
        pages.push({
          page: n,
          items: (await (await pdf.getPage(n)).getTextContent()).items,
        });
      await task.destroy();
      const { tablePages, rulePage, rulePages } = findHandbookPages(pages);
      if (!rulePage) continue; // 各学科共通 and other booklets
      const title = handbookTitle(
        pages[rulePage - 1].items.map((i) => i.str).join(""),
        Object.keys(labels),
      );
      if (!title.entryYear || !title.department) continue;
      found.push({
        faculty,
        entryYear: title.entryYear,
        department: labels[title.department],
        url,
        sha256,
        handbookPage: page,
        courseTablePages: tablePages,
        rulePage,
        rulePages,
      });
    }
  }
  return found;
}

// What there is to do: entry years with no file, and files whose PDFs changed.
function targets(faculty, known, found) {
  const out = [];
  const years = [...new Set(found.map((f) => f.entryYear))].sort();
  const departments = Object.keys(known.at(-1).departments).sort();
  for (const year of years) {
    if (year < known[0].entryYear) continue;
    // When a year page and a later one both list a department, the page of the
    // entry year itself wins.
    const byDept = {};
    for (const f of found.filter((x) => x.entryYear === year)) {
      const prev = byDept[f.department];
      if (!prev || f.handbookPage.includes(`daigaku_${year}.`))
        byDept[f.department] = f;
    }
    const spec = known.find((s) => s.entryYear === year);
    if (spec) {
      const changed = Object.entries(spec.departments)
        .filter(([k, d]) => {
          const f = byDept[k];
          return f && (f.url !== d.pdf.url || f.sha256 !== d.pdf.sha256);
        })
        .map(([k]) => k);
      if (changed.length)
        out.push({
          faculty,
          entryYear: year,
          kind: "revised",
          changed,
          byDept,
        });
      continue;
    }
    const have = Object.keys(byDept).sort();
    if (have.join() !== departments.join()) {
      log(
        `  ${year}年度：学科がそろっていません（見つかった学科：${have.join("、") || "なし"}）。あとで掲載されるのを待ちます。`,
      );
      continue;
    }
    out.push({ faculty, entryYear: year, kind: "new", byDept });
  }
  return out;
}

const run = (script, scriptArgs) => {
  const r = spawnSync(
    process.execPath,
    [join(root, "scripts", script), ...scriptArgs],
    {
      cwd: root,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  return { ok: r.status === 0, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
};

// Reads one entry year (new or revised) and writes the decision.
async function read(target, known) {
  const { faculty, entryYear, byDept } = target;
  const specPath = join(root, "curricula", faculty, `${entryYear}.json`);
  const label = `${known[0].faculty.label} ${entryYear}年度入学`;
  const notes = [];
  const decide = async (status, reason, details = []) => {
    const result = {
      faculty,
      entryYear,
      label,
      kind: target.kind,
      status,
      reason,
    };
    await mkdir(outDir, { recursive: true });
    await writeFile(
      join(outDir, `${faculty}-${entryYear}.json`),
      JSON.stringify(result, null, 2) + "\n",
    );
    const head = {
      merge: "✅ 自動で反映します",
      review: "⚠ 人の確認が必要です",
      fail: "❌ 読み取れませんでした",
    }[status];
    const md = [
      `## ${label}：学生便覧の自動読み取り`,
      "",
      `**${head}**：${reason}`,
      "",
      ...details,
      "",
      ...(status === "fail"
        ? []
        : [
            "### 人が確認すること",
            "- [ ] 上の違い（特に注記の読み方）が便覧どおりか見比べた。違えば `curricula/` の書き写しファイルを直して取り込み直す（`docs/adding-a-year.md`）",
            "- [ ] 便覧どおりなら、書き写しファイルの `aiRead` を消して取り込み直す（サイトの「AIが読み取った・人の確認前」の表示が消える）",
            "",
          ]),
      "---",
      "`.github/workflows/handbook.yml`（`scripts/auto-handbook.mjs`）が自動で作りました。",
    ].join("\n");
    await writeFile(join(outDir, `${faculty}-${entryYear}.md`), md + "\n");
    console.log(JSON.stringify(result));
    return result;
  };

  // The faculty's pages are the most common ones; a department whose PDF has
  // them elsewhere gets its own (spec.ts `pages`).
  const pageKey = (p) => `${p.courseTablePages.join()}|${p.rulePage}`;
  const counts = {};
  for (const f of Object.values(byDept))
    counts[pageKey(f)] = (counts[pageKey(f)] ?? 0) + 1;
  const common = Object.values(byDept).find(
    (f) => counts[pageKey(f)] === Math.max(...Object.values(counts)),
  );
  const ownPages = (k, base) =>
    pageKey(byDept[k]) === pageKey(base)
      ? undefined
      : { courseTable: byDept[k].courseTablePages, rule: byDept[k].rulePage };

  // A コース with its own 進級・卒業条件表 page (機械システム工学科 総合コース):
  // the department's other titled rule pages, in order.
  const trackPages = (k, tracks) => {
    if (!tracks) return { tracks };
    const extra = byDept[k].rulePages.filter((p) => p !== byDept[k].rulePage);
    const own = tracks.filter((t) => t.rulePage);
    if (extra.length !== own.length)
      return {
        tracks,
        problem: `${byDept[k].label ?? k}：コースの進級・卒業条件表が${own.length}ページあるはずが、${extra.length}ページ見つかりました`,
      };
    let i = 0;
    return {
      tracks: tracks.map((t) =>
        t.rulePage ? { ...t, rulePage: extra[i++] } : t,
      ),
    };
  };

  // The file Claude's readings go into.
  let draft;
  const isNew = target.kind === "new";
  if (isNew) {
    const template = known.filter((s) => s.entryYear < entryYear).at(-1);
    if (!template)
      return decide("fail", "前の年度の書き写しファイルがありません。");
    const { $comment, ...rest } = template;
    draft = {
      $comment: `${entryYear}年度入学・${template.faculty.label}。条件表はAI（${model}）が便覧PDFから読み取り、自動の確かめを通ったもの（${today}）。人が便覧と見比べたら aiRead を消す。手順は docs/adding-a-year.md。`,
      ...rest,
      entryYear,
      handbookPage: common.handbookPage,
      courseTablePages: common.courseTablePages,
      rulePage: common.rulePage,
      courseTableCheckedAt: today,
      publicationYearNote: `便覧PDFをAIが自動で読み取ったもの（${today}）。人による確認はまだ。`,
      aiRead: { model, readAt: today },
      departments: Object.fromEntries(
        Object.entries(template.departments).map(([k, d]) => [
          k,
          {
            ...d,
            pdf: { url: byDept[k].url, sha256: byDept[k].sha256 },
            checkedAt: today,
            courseTableCsv: undefined,
            courseTableJson: undefined,
            pages: ownPages(k, common),
            tracks: trackPages(k, d.tracks).tracks,
          },
        ]),
      ),
    };
  } else {
    const spec = known.find((s) => s.entryYear === entryYear);
    draft = structuredClone(spec);
    for (const k of target.changed) {
      draft.departments[k].pdf = {
        url: byDept[k].url,
        sha256: byDept[k].sha256,
      };
      // A revised PDF may have moved its tables, and is read again.
      draft.departments[k].pages = ownPages(k, spec);
      draft.departments[k].tracks = trackPages(
        k,
        draft.departments[k].tracks,
      ).tracks;
      delete draft.departments[k].courseTableJson;
    }
  }
  const pageProblems = Object.entries(draft.departments).flatMap(([k, d]) =>
    byDept[k] ? (trackPages(k, d.tracks).problem ?? []) : [],
  );
  const original = existsSync(specPath) ? await readFile(specPath) : null;
  await writeFile(specPath, JSON.stringify(draft, null, 2) + "\n");
  const departments = isNew ? Object.keys(draft.departments) : target.changed;
  // Course tables Claude copies (ai-read-table.mjs) are new files next to
  // the transcription file.
  const tableFiles = departments.map((k) =>
    join(root, "curricula", faculty, `${entryYear}-${k}-table.json`),
  );
  const restore = async () => {
    if (original) await writeFile(specPath, original);
    else await rm(specPath, { force: true });
    for (const f of tableFiles) await rm(f, { force: true });
  };
  if (pageProblems.length) {
    await restore();
    return decide("fail", pageProblems.join("／"));
  }

  // The course tables: read by the program, or (when it cannot) copied by
  // Claude and checked. Copying writes the transcription file's
  // `courseTableJson`, so the draft is read back afterwards.
  const readDir = join(root, ".ai-read", `${faculty}-${entryYear}`);
  let usage = { input: 0, output: 0 };
  const copied = [];
  for (const k of departments) {
    log(`■ ${label} ${draft.departments[k].label} の科目の表`);
    await rm(join(readDir, `${k}-table-result.json`), { force: true });
    const r = run("ai-read-table.mjs", [
      specPath,
      k,
      "--pdf",
      pdfDir,
      "--runs",
      runs,
      "--model",
      model,
      ...(promptOnly ? ["--prompt-only"] : []),
      ...(answers ? ["--reuse"] : []),
    ]);
    log(r.out);
    const file = join(readDir, `${k}-table-result.json`);
    const t = existsSync(file)
      ? JSON.parse(await readFile(file, "utf8"))
      : undefined;
    if (t?.tokens) {
      usage.input += t.tokens.input;
      usage.output += t.tokens.output;
    }
    if (promptOnly) continue;
    if (!t?.ok) {
      await restore();
      const why =
        t?.problems?.join("／") ??
        r.out.match(/中止しました: (.+)/)?.[1] ??
        "原因不明";
      return decide(
        "fail",
        `${draft.departments[k].label}の科目の表を読めませんでした：${why}`,
      );
    }
    if (t.needed) copied.push({ k, ...t });
  }
  draft = JSON.parse(await readFile(specPath, "utf8"));

  // Claude reads each department's 進級・卒業条件表.
  const results = {};
  for (const k of departments) {
    log(`■ ${label} ${draft.departments[k].label} を読みます`);
    await rm(join(readDir, `${k}-result.json`), { force: true });
    const r = run("ai-read-handbook.mjs", [
      specPath,
      k,
      "--pdf",
      pdfDir,
      "--runs",
      runs,
      "--model",
      model,
      ...(isNew ? ["--draft"] : []),
      ...(promptOnly ? ["--prompt-only"] : []),
      ...(answers ? ["--reuse"] : []),
    ]);
    log(r.out);
    if (promptOnly) continue;
    const file = join(readDir, `${k}-result.json`);
    if (!existsSync(file)) {
      await restore();
      const why = r.out.match(/中止しました: (.+)/)?.[1] ?? "原因不明";
      return decide(
        "fail",
        `${draft.departments[k].label}を読めませんでした：${why}`,
      );
    }
    results[k] = JSON.parse(await readFile(file, "utf8"));
    if (results[k].tokens) {
      usage.input += results[k].tokens.input;
      usage.output += results[k].tokens.output;
    }
  }
  if (promptOnly) {
    await restore();
    log(`指示文とページ画像を書き出しました: ${readDir}`);
    return { status: "prompt-only" };
  }

  // Put the readings in. A revised PDF whose rules read the same keeps the
  // checked file and only records the new PDF.
  const changes = (k) =>
    (isNew
      ? results[k].previousYearChanges
      : results[k].transcriptionChanges) ?? [];
  for (const k of departments) {
    if (!isNew && results[k].ok && changes(k).length === 0) continue;
    const answer = JSON.parse(
      await readFile(join(readDir, `${k}-1.json`), "utf8"),
    );
    draft.departments[k] = answer;
    if (!isNew) draft.aiRead = { model, readAt: today };
  }
  await writeFile(specPath, JSON.stringify(draft, null, 2) + "\n");

  // The decision and the text a person reads.
  const failedChecks = departments.filter((k) => !results[k].ok);
  const changed = departments.filter((k) => changes(k).length > 0);
  const compared = isNew ? "前の年度" : "今のデータ";
  const rows = departments.map((k) => {
    const r = results[k];
    const pdf = draft.departments[k].pdf.url;
    return `| ${r.label} | ${r.ok ? "✅ 通った" : `❌ ${r.problems.length}件`} | ${changes(k).length ? `${changes(k).length}件` : "なし"} | [PDF](${pdf}) |`;
  });
  const details = [
    `| 学科 | 確かめ | ${compared}との違い | 便覧 |`,
    "|---|---|---|---|",
    ...rows,
    "",
  ];
  if (copied.length)
    details.push(
      "### 科目の表をAIが書き写した学科",
      "プログラムで表を読めなかったため、AIが表を2回書き写し、一致することと、全部の行が判定データにできることを確かめました。確認のときは、表の科目・単位数も便覧と見比べてください。",
      ...copied.map(
        (t) =>
          `- ${t.label}：${t.rows}行（\`curricula/${faculty}/${entryYear}-${t.k}-table.json\`）。読めなかった理由：${t.why ?? "不明"}`,
      ),
      "",
    );
  for (const k of departments) {
    const r = results[k];
    if (r.problems.length)
      details.push(
        `### ${r.label}：止まった確かめ`,
        ...r.problems.map((p) => `- ${p}`),
        "",
      );
    if (changes(k).length)
      details.push(
        `### ${r.label}：${compared}との違い`,
        ...changes(k).map((p) => `- ${p}`),
        "",
      );
  }
  details.push(
    "<details><summary>AIのメモ（条件表の注記など、この形では表せないとしたもの）</summary>",
    "",
  );
  for (const k of departments)
    details.push(
      `**${results[k].label}**`,
      ...results[k].unresolved.map((u) => `- ${u}`),
      "",
    );
  details.push("</details>", "");
  const imported = run("import-curriculum.mjs", [specPath, "--pdf", pdfDir]);
  log(imported.out);
  if (!imported.ok) {
    await restore();
    return decide("fail", "読み取った条件から判定データを作れませんでした。", [
      ...details,
      "```",
      imported.out.trim().split("\n").slice(-30).join("\n"),
      "```",
    ]);
  }

  // import-curriculum's 「■ 2024年度入学との違い」 and what follows.
  const importDiff = imported.out.match(/■ \d{4}年度入学との違い[\s\S]*/)?.[0];
  if (importDiff)
    details.push(
      "<details><summary>判定データの変化（科目の表など）</summary>",
      "",
      "```",
      importDiff.trim().split("\n").slice(0, 200).join("\n"),
      "```",
      "</details>",
      "",
    );
  details.push(
    `使ったトークン：入力 ${usage.input}・出力 ${usage.output}（${model}、各学科${runs}回）`,
  );
  notes.push(...details);

  if (failedChecks.length)
    return decide(
      "review",
      `${failedChecks.map((k) => results[k].label).join("・")}で確かめが通りませんでした。便覧と見比べて、直してからマージしてください。`,
      notes,
    );
  if (changed.length)
    return decide(
      "merge",
      `全学科で確かめが通ったので反映します。${changed.map((k) => results[k].label).join("・")}の条件が${compared}と違います（下の一覧）。サイトには「AIが読み取った・人の確認前」と表示されます。時間があるときに、違いが便覧どおりか（特に注記）を確かめてください。`,
      notes,
    );
  return decide(
    "merge",
    isNew
      ? `全学科で確かめが通り、条件は前の年度と同じでした。サイトには「AIが読み取った・人の確認前」と表示されます。`
      : `改訂されたPDFを読み直しましたが、条件は変わっていませんでした。PDFの記録だけを新しくします。`,
    notes,
  );
}

let code = 0;
try {
  const all = await specs();
  if (list) {
    const out = [];
    for (const [faculty, known] of Object.entries(all)) {
      log(`■ ${known[0].faculty.label}：便覧を探します`);
      const found = await discover(faculty, known);
      for (const t of targets(faculty, known, found)) {
        log(
          `  ${t.entryYear}年度：${t.kind === "new" ? "新しい年度" : `改訂（${t.changed.join("、")}）`}`,
        );
        out.push({
          faculty,
          entryYear: t.entryYear,
          kind: t.kind,
          label: `${known[0].faculty.label} ${t.entryYear}年度入学`,
        });
      }
    }
    if (!out.length) log("  新しい便覧・改訂はありません。");
    console.log(JSON.stringify(out));
  } else {
    const known = all[facultyArg];
    if (!known) throw new Error(`${facultyArg} の書き写しファイルがありません`);
    const found = await discover(facultyArg, known);
    const target = targets(facultyArg, known, found).find(
      (t) => t.entryYear === Number(yearArg),
    );
    if (!target) {
      log(`${yearArg}年度：読むもの（新しい年度・改訂）はありません。`);
    } else {
      const r = await read(target, known);
      if (r.status === "fail") code = 1;
    }
  }
} catch (e) {
  console.error(`\n中止しました: ${e.message}`);
  code = 1;
} finally {
  await vite.close();
}
process.exit(code);
