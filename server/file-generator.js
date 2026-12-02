/**
 * Zero-dependency PDF 1.4 generator for OLC AI.
 * Produces valid multi-page PDF documents with word-wrapped text.
 */
function escapePdfText(str) {
  return String(str || '')
    .replace(/[^\x20-\x7E]/g, (ch) => {
      const map = { 'č': 'c', 'ć': 'c', 'š': 's', 'ž': 'z', 'đ': 'dj', 'Č': 'C', 'Ć': 'C', 'Š': 'S', 'Ž': 'Z', 'Đ': 'Dj', '–': '-', '—': '-', '•': '-', '“': '"', '”': '"', '’': "'" };
      return map[ch] || ' ';
    })
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function wrapLines(text, maxChars = 88) {
  const out = [];
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    if (!rawLine.trim()) {
      out.push('');
      continue;
    }
    const words = rawLine.split(/\s+/);
    let cur = '';
    for (const w of words) {
      if ((cur + ' ' + w).trim().length > maxChars) {
        if (cur) out.push(cur);
        cur = w;
      } else {
        cur = cur ? `${cur} ${w}` : w;
      }
    }
    if (cur) out.push(cur);
  }
  return out;
}

function generatePdfBuffer(title, bodyText) {
  const lines = wrapLines(bodyText, 86);
  const linesPerPage = 44;
  const pages = [];
  for (let i = 0; i < Math.max(1, lines.length); i += linesPerPage) {
    pages.push(lines.slice(i, i + linesPerPage));
  }

  const objects = [];
  const addObj = (body) => {
    objects.push(body);
    return objects.length;
  };

  const catalogId = addObj(''); // 1
  const pagesId = addObj(''); // 2
  const fontRegularId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'); // 3
  const fontBoldId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>'); // 4

  const pageIds = [];
  pages.forEach((pageLines, idx) => {
    const streamCmds = ['BT'];
    let y = 760;
    if (idx === 0 && title) {
      streamCmds.push(`/F2 16 Tf 50 ${y} Td (${escapePdfText(title)}) Tj`);
      y -= 28;
      streamCmds.push(`/F1 11 Tf 0 -28 Td`);
    } else {
      streamCmds.push(`/F1 11 Tf 50 ${y} Td`);
    }
    for (const line of pageLines) {
      streamCmds.push(`(${escapePdfText(line)}) Tj 0 -15 Td`);
    }
    streamCmds.push('ET');
    const streamStr = streamCmds.join('\n');
    const contentId = addObj(`<< /Length ${Buffer.byteLength(streamStr, 'utf8')} >>\nstream\n${streamStr}\nendstream`);
    const pageId = addObj(`<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontRegularId} 0 R /F2 ${fontBoldId} 0 R >> >> /Contents ${contentId} 0 R >>`);
    pageIds.push(pageId);
  });

  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;

  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(Buffer.byteLength(pdf, 'utf8'));
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xrefOffset = Buffer.byteLength(pdf, 'utf8');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, 'utf8');
}

module.exports = {
  generatePdfBuffer
};
