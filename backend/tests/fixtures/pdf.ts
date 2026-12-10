export function pdf(lines: (string | null)[], mapAtToEmoji = false) {
  const toUnicode = mapAtToEmoji ? ` /ToUnicode ${4 + lines.length * 2} 0 R` : '';
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${lines.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] /Count ${lines.length} >>`,
    `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica${toUnicode} >>`,
  ];
  lines.forEach((line, i) => {
    const stream = line === null ? 'q 120 0 0 120 50 500 cm BI /W 2 /H 2 /CS /G /BPC 8 /F /AHx ID 33AAEE66> EI Q'
      : `BT /F1 18 Tf 50 700 Td (${line}) Tj ET`;
    const width = Math.max(612, 50 + (line?.length ?? 0) * 18);
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${width} 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`,
      `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    );
  });
  if (mapAtToEmoji) {
    const map = `/CIDInit /ProcSet findresource begin
12 dict begin
begincmap
1 begincodespacerange
<00> <FF>
endcodespacerange
1 beginbfchar
<40> <D83DDE00>
endbfchar
endcmap
CMapName currentdict /CMap defineresource pop
end
end`;
    objects.push(`<< /Length ${map.length} >>\nstream\n${map}\nendstream`);
  }
  let text = '%PDF-1.4\n';
  const offsets = [0];
  objects.forEach((o, i) => {
    offsets.push(text.length);
    text += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = text.length;
  text +=
    `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` +
    offsets
      .slice(1)
      .map((o) => String(o).padStart(10, '0') + ' 00000 n \n')
      .join('');
  text += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(text);
}
