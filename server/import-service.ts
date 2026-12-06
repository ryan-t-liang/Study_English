import { unzipSync, strFromU8 } from "fflate";
import { XMLParser } from "fast-xml-parser";
import { z } from "zod";

export const importRowSchema = z.object({
  sequence: z.number().int().positive().optional(),
  word: z.string().trim().min(1).max(120),
  meaning: z.string().trim().max(1000).default(""),
  wasBold: z.boolean().default(false),
});
export type ImportRow = z.infer<typeof importRowSchema>;
const suspicious: Record<string, string> = {
  geomertry: "geometry",
  deteriotate: "deteriorate",
  catagory: "category",
  faunna: "fauna",
  quanlity: "quality",
};
const xml = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  parseTagValue: false,
  trimValues: false,
  removeNSPrefix: true,
});
const list = <T>(value: T | T[] | undefined): T[] =>
  value == null ? [] : Array.isArray(value) ? value : [value];

export function normalizeWord(value: string) {
  return value.trim().toLowerCase().replace(/[’]/g, "'").replace(/\s+/g, " ");
}
export function validateRow(row: ImportRow) {
  const normalized = normalizeWord(row.word);
  const suggestion = suspicious[normalized];
  const reasons = [
    suggestion ? `疑似拼写错误，建议改为 ${suggestion}` : "",
    !/^[a-zA-Z][a-zA-Z' -]*$/.test(row.word.trim())
      ? "单词包含不常见字符，请人工确认"
      : "",
    !row.meaning ? "缺少中文释义" : "",
  ].filter(Boolean);
  return {
    ...row,
    normalized,
    suggestedWord: suggestion || null,
    validationStatus: reasons.length ? "warning" : "valid",
    validationReason: reasons.join("；") || null,
  };
}
function textOf(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "string" || typeof value === "number")
    return String(value);
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (record.t != null) return textOf(record.t);
    if (record.r != null) return list(record.r).map(textOf).join("");
    if (record["#text"] != null) return String(record["#text"]);
  }
  return "";
}
type SheetRow = {
  sequence?: number;
  word: string;
  meaning: string;
  wasBold: boolean;
};
function parseSheet(
  source: string,
  shared: string[],
  boldStyles: Set<number>,
): SheetRow[] {
  const document = xml.parse(source) as Record<string, any>;
  const rows = list(document.worksheet?.sheetData?.row);
  return rows
    .map((row: any) => {
      const values: Record<string, { value: string; style: number }> = {};
      for (const cell of list<any>(row.c)) {
        const column = String(cell["@_r"] || "").match(/^[A-Z]+/)?.[0] || "";
        const style = Number(cell["@_s"] || 0);
        const raw =
          cell["@_t"] === "s"
            ? shared[Number(textOf(cell.v))] || ""
            : cell["@_t"] === "inlineStr"
              ? textOf(cell.is)
              : textOf(cell.v);
        values[column] = { value: raw.trim(), style };
      }
      return {
        sequence: /^\d+$/.test(values.B?.value || "")
          ? Number(values.B.value)
          : undefined,
        word: values.C?.value || "",
        meaning: values.D?.value || "",
        wasBold: boldStyles.has(values.C?.style || 0),
      };
    })
    .filter(
      (row: SheetRow) =>
        /^[a-zA-Z]/.test(row.word) && !/英文|单词|word/i.test(row.word),
    );
}
export function parseWorkbook(buffer: Buffer): ImportRow[] {
  if (buffer.byteLength > 20 * 1024 * 1024)
    throw new Error("XLSX 文件超过 20 MB 限制");
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(new Uint8Array(buffer));
  } catch {
    throw new Error("文件不是有效的 XLSX 工作簿");
  }
  const entries = Object.values(files);
  if (
    entries.length > 2_000 ||
    entries.reduce((total, value) => total + value.byteLength, 0) >
      60 * 1024 * 1024
  )
    throw new Error("XLSX 解压内容超过安全限制");
  const read = (path: string) => (files[path] ? strFromU8(files[path]) : "");
  const workbook = xml.parse(read("xl/workbook.xml")) as Record<string, any>;
  const relationships = xml.parse(read("xl/_rels/workbook.xml.rels")) as Record<
    string,
    any
  >;
  const targets = new Map(
    list<any>(relationships.Relationships?.Relationship).map((rel) => [
      rel["@_Id"],
      String(rel["@_Target"]),
    ]),
  );
  const sheetPaths = new Map(
    list<any>(workbook.workbook?.sheets?.sheet).map((sheet) => {
      const target = targets.get(sheet["@_id"]) || "";
      return [
        sheet["@_name"],
        target.startsWith("/") ? target.slice(1) : `xl/${target}`,
      ];
    }),
  );
  const sharedDoc = read("xl/sharedStrings.xml")
    ? (xml.parse(read("xl/sharedStrings.xml")) as Record<string, any>)
    : {};
  const shared = list<any>(sharedDoc.sst?.si).map(textOf);
  const styleDoc = read("xl/styles.xml")
    ? (xml.parse(read("xl/styles.xml")) as Record<string, any>)
    : {};
  const boldFonts = new Set(
    list<any>(styleDoc.styleSheet?.fonts?.font)
      .map((font, index) => (font.b != null ? index : -1))
      .filter((index) => index >= 0),
  );
  const boldStyles = new Set(
    list<any>(styleDoc.styleSheet?.cellXfs?.xf)
      .map((style, index) =>
        boldFonts.has(Number(style["@_fontId"] || 0)) ? index : -1,
      )
      .filter((index) => index >= 0),
  );
  const answerPath = sheetPaths.get("答案对照") || [...sheetPaths.values()][0];
  if (!answerPath || !read(answerPath))
    throw new Error("工作簿中没有可读取的答案 Sheet");
  const answer = parseSheet(read(answerPath), shared, boldStyles);
  const reviewPath = sheetPaths.get("默写回顾");
  const review =
    reviewPath && read(reviewPath)
      ? parseSheet(read(reviewPath), shared, boldStyles)
      : [];
  const reviewMap = new Map(
    review.map((row) => [
      `${row.sequence || ""}:${normalizeWord(row.word)}`,
      row,
    ]),
  );
  return answer.map((row, index) => {
    const matching =
      reviewMap.get(`${row.sequence || ""}:${normalizeWord(row.word)}`) ||
      review.find(
        (item) => normalizeWord(item.word) === normalizeWord(row.word),
      );
    return importRowSchema.parse({
      sequence: row.sequence || index + 1,
      word: matching?.word || row.word,
      meaning: row.meaning,
      wasBold: matching?.wasBold || false,
    });
  });
}
function parseCsvLines(text: string) {
  const result: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];
    if (char === '"' && quoted && text[index + 1] === '"') {
      cell += '"';
      index += 1;
    } else if (char === '"') quoted = !quoted;
    else if (char === "," && !quoted) {
      row.push(cell);
      cell = "";
    } else if ((char === "\n" || char === "\r") && !quoted) {
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      row.push(cell);
      if (row.some(Boolean)) result.push(row);
      row = [];
      cell = "";
    } else cell += char;
  }
  row.push(cell);
  if (row.some(Boolean)) result.push(row);
  return result;
}
export function parseCsv(text: string): ImportRow[] {
  const lines = parseCsvLines(text.replace(/^\uFEFF/, ""));
  if (!lines.length) return [];
  const headers = lines[0].map((value) => value.trim());
  const wordIndex = headers.findIndex((key) => /word|英文|单词/i.test(key));
  const meaningIndex = headers.findIndex((key) =>
    /meaning|释义|中文|翻译/i.test(key),
  );
  const hasHeader = wordIndex >= 0;
  const wi = wordIndex >= 0 ? wordIndex : 0;
  const mi = meaningIndex >= 0 ? meaningIndex : 1;
  return lines
    .slice(hasHeader ? 1 : 0)
    .map((line, index) =>
      importRowSchema.parse({
        sequence: index + 1,
        word: String(line[wi] || ""),
        meaning: String(line[mi] || ""),
      }),
    )
    .filter((row) => row.word);
}
export function parsePaste(text: string): ImportRow[] {
  return text
    .split(/\r?\n/)
    .map((line, index) => {
      const [word, ...meaning] = line.split(/[\t,，]/);
      return {
        sequence: index + 1,
        word: word?.trim() || "",
        meaning: meaning.join("，").trim(),
        wasBold: false,
      };
    })
    .filter((row) => row.word)
    .map((row) => importRowSchema.parse(row));
}
