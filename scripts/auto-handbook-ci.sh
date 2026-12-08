#!/usr/bin/env bash
# Run by .github/workflows/handbook.yml after `auto-handbook.mjs --list`. For
# each entry year to read: Claude reads it on a branch, the tests and the build
# run, and a pull request is opened. It is merged at once when the decision is
# "merge" (every check passed); otherwise it waits for a person. When nothing
# usable came out, an issue says why.
#
# A year is not read again while its pull request exists (open or closed) or
# its issue is open, so a failure is not paid for every month: close the issue
# (or delete the branch) to try again.
#
# Notifying a person: every pull request and issue is assigned to the
# repository's owner (GitHub sends them a notification and an e-mail) and
# labelled 「人の確認待ち」. A year merged without a person also gets an issue
# that stays open until someone has compared it with the handbook.
set -uo pipefail
targets="$1"
pick() { node -e 'const t=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));console.log(eval(process.argv[2]))' "$targets" "$1"; }
count=$(pick "t.length")
[ "$count" -gt 0 ] || { echo "読むものはありません。"; exit 0; }
if [ -z "${ANTHROPIC_API_KEY:-}" ]; then
  echo "::error::ANTHROPIC_API_KEY（リポジトリの Secrets）がありません。"
  exit 1
fi
git config user.name "github-actions[bot]"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
owner="${GITHUB_REPOSITORY_OWNER:-}"
label="人の確認待ち"
gh label create "$label" --color FBCA04   --description "AIが読み取った便覧のデータ。人が便覧と見比べたら閉じる" --force >/dev/null 2>&1 || true
# Assigned to the owner when possible (an organization cannot be assigned).
assign() { [ -n "$owner" ] && echo "--assignee=$owner"; }

issue() { # title, body file
  local n
  n=$(gh issue list --state open --search "\"$1\" in:title" --json number --jq '.[0].number // empty')
  if [ -n "$n" ]; then gh issue comment "$n" --body-file "$2"
  else
    gh issue create --title "$1" --body-file "$2" --label "$label" $(assign) ||
      gh issue create --title "$1" --body-file "$2"
  fi
}

merged=0
for i in $(seq 0 $((count - 1))); do
  faculty=$(pick "t[$i].faculty")
  year=$(pick "t[$i].entryYear")
  branch="auto/handbook-$faculty-$year"
  title="学生便覧の自動読み取り：$(pick "t[$i].label")"
  echo "::group::$faculty $year"
  if [ -n "$(gh pr list --state all --head "$branch" --json number --jq '.[0].number // empty')" ] ||
    git ls-remote --exit-code --heads origin "$branch" >/dev/null; then
    echo "プルリクエスト（$branch）があるので読みません。"
    echo "::endgroup::"; continue
  fi
  if [ -n "$(gh issue list --state open --search "\"$title\" in:title" --json number --jq '.[0].number // empty')" ]; then
    echo "開いているイシューがあるので読みません（閉じるともう一度試します）。"
    echo "::endgroup::"; continue
  fi
  git fetch -q origin main # a year merged a moment ago is the next one's previous year
  git checkout -q -B "$branch" origin/main
  node scripts/auto-handbook.mjs "$faculty" "$year"
  result=".ai-read/auto/$faculty-$year.json"
  body=".ai-read/auto/$faculty-$year.md"
  if [ ! -f "$result" ]; then
    mkdir -p .ai-read/auto
    printf '読み取りが途中で止まりました。Actions の記録（%s）を見てください。\n' \
      "$GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID" >"$body"
    status=fail
  else
    status=$(node -p "require('./$result').status")
  fi
  if [ "$status" = fail ]; then
    issue "$title" "$body"
    git reset -q --hard origin/main; git clean -qfd curricula src/data
    echo "::endgroup::"; continue
  fi
  if ! { npm test && npm run build; } >test.log 2>&1; then
    status=review
    { echo; echo "**⚠ テストかビルドが通りませんでした**（このままではマージできません）："
      echo '```'; tail -n 40 test.log; echo '```'; } >>"$body"
  fi
  git add curricula src/data
  git commit -q -m "学生便覧を自動で読み取り：$faculty $year年度入学" \
    -m "scripts/auto-handbook.mjs（.github/workflows/handbook.yml）による。判定：$status"
  git push -q origin "$branch"
  if url=$(gh pr create --base main --head "$branch" --title "$title" --body-file "$body" --label "$label" $(assign)) ||
    url=$(gh pr create --base main --head "$branch" --title "$title" --body-file "$body"); then
    echo "$url"
    if [ "$status" = merge ] && gh pr merge "$url" --squash --delete-branch; then
      merged=1
      # Merged without a person: an issue stays open until one checks it.
      { echo "自動で反映しました：$url"; echo; cat "$body"; } >check.md
      issue "人の確認：$(pick "t[$i].label")" check.md
    fi
  else
    { echo; echo "プルリクエストを作れませんでした（Settings → Actions → General の「Allow GitHub Actions to create and approve pull requests」が必要です）。"
      echo "読み取った結果はブランチ \`$branch\` にあります：$GITHUB_SERVER_URL/$GITHUB_REPOSITORY/compare/main...$branch"; } >>"$body"
    issue "$title" "$body"
  fi
  git checkout -q --detach origin/main
  echo "::endgroup::"
done
# A merge made with the workflow's token does not start other workflows.
if [ "$merged" = 1 ]; then gh workflow run pages.yml --ref main; fi
