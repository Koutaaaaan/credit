// One grade row in the interchange format the reader accepts without a
// Ku-port header (name | code | credits | evaluation | year | status).
// A plain line of text is not a grade: the PDF is refused as not a 成績一覧表.
export const gradeRow = (name: string) => `${name} | | | | | unknown`;

export function pdf(text: string) {
  const stream = `BT /F1 12 Tf 40 700 Td (${text}) Tj ET`;
  const objs = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let s = "%PDF-1.4\n";
  const offsets = [0];
  objs.forEach((o, i) => {
    offsets.push(s.length);
    s += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const x = s.length;
  s += `xref\n0 6\n0000000000 65535 f \n${offsets
    .slice(1)
    .map((o) => String(o).padStart(10, "0") + " 00000 n ")
    .join("\n")}\ntrailer\n<< /Root 1 0 R /Size 6 >>\nstartxref\n${x}\n%%EOF`;
  return s;
}