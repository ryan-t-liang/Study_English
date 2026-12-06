import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import test from "node:test";
import {
  parseCsv,
  parsePaste,
  parseWorkbook,
  validateRow,
} from "../server/import-service.js";

test("paste import keeps repeated occurrences and meanings", () => {
  const rows = parsePaste("plain\t平原\nplain\t简单的\nquality,质量");
  assert.equal(rows.length, 3);
  assert.equal(rows[0].word, "plain");
  assert.equal(rows[1].meaning, "简单的");
});

test("CSV parser handles headers, commas and escaped quotes", () => {
  const rows = parseCsv(
    'Word,中文释义\r\nplain,"平原, 平常的"\r\nquote,"含""引号"',
  );
  assert.deepEqual(
    rows.map((row) => row.word),
    ["plain", "quote"],
  );
  assert.equal(rows[0].meaning, "平原, 平常的");
  assert.equal(rows[1].meaning, '含"引号');
});

test("quality validation suggests but never overwrites original word", () => {
  const result = validateRow({
    word: "geomertry",
    meaning: "几何学",
    wasBold: false,
  });
  assert.equal(result.word, "geomertry");
  assert.equal(result.suggestedWord, "geometry");
  assert.equal(result.validationStatus, "warning");
});

const realWorkbook =
  "/Users/ryan/Documents/ChatGPT/学习/English单词默写回顾.xlsx";
test(
  "existing two-sheet workbook imports 623 unique words and 56 bold markers",
  { skip: !existsSync(realWorkbook) },
  () => {
    const rows = parseWorkbook(readFileSync(realWorkbook));
    assert.equal(rows.length, 623);
    assert.equal(new Set(rows.map((row) => row.word.toLowerCase())).size, 623);
    assert.equal(rows.filter((row) => row.wasBold).length, 56);
  },
);
