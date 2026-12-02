import assert from "node:assert/strict";
import test from "node:test";
import { createCsv, csvCell } from "../src/lib/csv.ts";

test("CSV uses BOM, CRLF and escapes commas, quotes and newlines", () => {
  const csv = createCsv(["备注"], [["逗号,双引号\"和\n换行"]]);
  assert.ok(csv.startsWith("\uFEFF"));
  assert.ok(csv.includes("\r\n"));
  assert.ok(csv.includes('"逗号,双引号""和\n换行"'));
});

test("CSV protects Excel formula injection", () => {
  for (const value of ["=1+1", "+cmd", "-2+3", "@SUM(A1)", "  =1+1", " \t=cmd", "\tformula", "\rformula", "\nformula", " \n=cmd"]) {
    assert.ok(csvCell(value).includes("'"), value);
  }
  assert.equal(csvCell("普通文本"), '"普通文本"');
  assert.equal(csvCell("3600"), '"3600"', "numeric work-duration fields retain their exact value");
});
