export function protectCsvFormula(value: string) {
  return /^(?:[\t\r\n]|[\t\r\n ]*[=+\-@])/.test(value) ? `'${value}` : value;
}

export function csvCell(value: string) {
  return `"${protectCsvFormula(value).replaceAll('"', '""')}"`;
}

export function createCsv(header: string[], rows: string[][]) {
  return "\uFEFF" + [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
}
