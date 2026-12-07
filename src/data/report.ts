// 「違うと思ったら知らせる」: a Google Form the site's maintainer owns. The
// link fills in which data and which condition; the student writes the rest.
// Grades are never put in the link.
//
// To set it up: make the form (questions: 対象, 条件, 内容), open
// 「事前入力した URL を取得」, fill the first two with any text, copy the
// link, and put its address and the two entry ids here. Empty `form` hides
// the buttons.
export const reportForm = {
  // https://docs.google.com/forms/d/e/<id>/viewform
  form: "https://docs.google.com/forms/d/e/1FAIpQLScBHAcGuSCThMhyqhAJXUPigrgHryK_zDSlk1ycvbMC4lC6bg/viewform",
  // entry.<number> of the questions 対象 (年度・学科) and 条件.
  target: "entry.104458093",
  condition: "entry.618256284",
};

export function reportUrl(target: string, condition = "") {
  if (!reportForm.form) return undefined;
  const u = new URL(reportForm.form);
  u.searchParams.set("usp", "pp_url");
  if (reportForm.target) u.searchParams.set(reportForm.target, target);
  if (reportForm.condition && condition)
    u.searchParams.set(reportForm.condition, condition);
  return u.href;
}
