import assert from "node:assert/strict";
import { test } from "node:test";
import { extractFields, FieldKey, OcrLine, OcrResult, parseDate, readLabels } from "../src/index";

type Box = [string, number, number];
const ocr = (...reads: Box[][]): OcrResult => ({ rotated: 0, sharpness: 200, width: 963, height: 1280, qr: null,
  passes: [0, 1, 2].map((n) => (reads[n] ?? reads[0]).map(([text, x0, y0]): OcrLine => ({ text, conf: 0.97, x0, y0, x1: x0 + text.length * 9, y1: y0 + 18 }))) });
const read = (...reads: Box[][]) => extractFields(ocr(...reads), []);
const one = (text: string, key: FieldKey) => { const f = read([["Some Supplier", 40, 40], [text, 500, 100]])[key]; return [f.value, f.status]; };

for (const [text, key, want] of [
  ["Invoice No. 1213", "invoiceNo", "1213"],
  ["Invoice No: ELB/SL/WC/1323", "invoiceNo", "ELB/SL/WC/1323"],
  ["InvoiceNo:ELB/SL/WC/1323", "invoiceNo", "ELB/SL/WC/1323"],
  ["Invoice Number - SIMCO/26-27/1136", "invoiceNo", "SIMCO/26-27/1136"],
  ["Tax Invoice No. ABC/26-27/77", "invoiceNo", "ABC/26-27/77"],
  ["Bill No 5521", "invoiceNo", "5521"],
  ["PO No - 4500127189", "poNo", "4500127189"],
  ["P.O. Number: 4500127189", "poNo", "4500127189"],
  ["Buyer's Order No. 4500127189", "poNo", "4500127189"],
  ["Vehicle No: KL 07 AB 1234", "vehicleNo", "KL07AB1234"],
  ["Motor Vehicle No.KL07AB1234", "vehicleNo", "KL07AB1234"],
  ["E-Way Bill No: 592124746471", "ewayBillNo", "592124746471"],
  ["e-Way Bill No. 5921 2474 6471", "ewayBillNo", "592124746471"],
  ["Invoice Date: 18-Dec-26", "invoiceDate", "2026-12-18"],
] as const) test(`one box: ${text}`, () => assert.deepEqual(one(text, key), [want, "ok"]));

test("a date label in the same box, next to the invoice number", () => {
  for (const text of ["Dated 18-Dec-26", "Date: 18.12.2026", "Dated: 18th December 2026", "Dt. 18/12/2026"]) {
    const f = read([["Invoice No. 1213", 500, 100], [text, 700, 100]]);
    assert.deepEqual([f.invoiceNo.value, f.invoiceDate.value, f.invoiceDate.status], ["1213", "2026-12-18", "ok"], text);
  }
});
test("two labels in one box", () => {
  for (const text of ["Invoice No. 1213 Dated 18-Dec-26", "InvoiceNo.1213Dated18-Dec-26"]) {
    const f = read([[text, 400, 100]]);
    assert.deepEqual([f.invoiceNo.value, f.invoiceDate.value], ["1213", "2026-12-18"], text);
  }
  const v = read([["E-Way Bill No: 592124746471 Vehicle No: KL07AB1234", 100, 100]]);
  assert.deepEqual([v.ewayBillNo.value, v.vehicleNo.value], ["592124746471", "KL07AB1234"]);
});

test("a label is never the value", () => {
  for (const text of ["Invoice No. Dated", "Invoice No. Date", "Invoice No: Invoice Date", "Invoice No. Vehicle No", "Invoice No.", "Invoice No :"]) assert.equal(one(text, "invoiceNo")[0], "", text);
  assert.equal(one("Invoice No. Dated 18-Dec-26", "invoiceNo")[0], "");
  assert.equal(one("PO No Dated 18-Dec-26", "poNo")[0], "");
  // Two headings in one box, values in the row below
  const f = read([["Invoice No. Dated", 500, 100]]);
  assert.equal(f.invoiceNo.value, "");
});
test("other dates and numbers are not taken for the invoice's own", () => {
  for (const text of ["Due Date: 18-Dec-26", "Ack Date: 18-Dec-26", "PO Date: 18-Dec-26", "Delivery Note Date: 18-Dec-26", "Order Date 18-Dec-26", "Date of Removal 18-Dec-26"]) assert.equal(read([["Invoice No. 1213", 500, 100], [text, 700, 100]]).invoiceDate.value, "", text);
  for (const text of ["Ack No: 112233445566778", "OC Number: 5521", "Delivery Note No: 5521", "Reference No. 5521", "IRN: 5521abc"]) assert.equal(one(text, "invoiceNo")[0], "", text);
});
test("words after the number need a check", () => {
  const [value, status] = one("Invoice No. 1213 Original Copy", "invoiceNo");
  assert.deepEqual([value, status], ["1213", "check"]);
  assert.equal(one("Invoice No. 1213OriginalCopy", "invoiceNo")[1] === "ok", false);
});
test("a different value under the label elsewhere needs a check", () => {
  const f = read([["Invoice No. 1213", 500, 100], ["Invoice Number", 100, 400], ["9981", 300, 400]]);
  assert.equal(f.invoiceNo.status, "check");
  assert.ok([f.invoiceNo.value, ...f.invoiceNo.alternatives].includes("1213") && f.invoiceNo.alternatives.includes("9981"));
});
test("reads that disagree need a check", () => {
  const f = read([["Invoice No. 1213", 500, 100]], [["Invoice No. 1218", 500, 100]]);
  assert.equal(f.invoiceNo.status, "check"); assert.deepEqual(f.invoiceNo.alternatives, ["1218"]);
});
test("label and value in separate boxes still work", () => {
  const f = read([["Invoice No", 500, 100], ["ELB/SL/WC/1323", 700, 100], ["Dated", 500, 130], ["18-Dec-26", 700, 130]]);
  assert.deepEqual([f.invoiceNo.value, f.invoiceNo.status, f.invoiceDate.value], ["ELB/SL/WC/1323", "ok", "2026-12-18"]);
});
test("readLabels splits a box", () => assert.deepEqual(readLabels("Invoice No. 1213 Dated 18-Dec-26"), [{ key: "invoiceNo", value: "1213" }, { key: "dated", value: "18-Dec-26" }]));

test("dates written in other ways", () => {
  for (const [text, want] of Object.entries({
    "January 25, 2016": "2016-01-25", "25 January 2016": "2016-01-25", "25th Jan 2016": "2016-01-25", "25-Jan-16": "2016-01-25", "2016-01-25": "2016-01-25",
    "Jan 5 2016": "2016-01-05", "1st Sept, 2026": "2026-09-01", "3 May 2026": "2026-05-03", "18-Dec-26": "2026-12-18", "January112016": "2016-01-11", "25January2016": "2016-01-25",
    "05/04/2026": "2026-04-05", "05.04.26": "2026-04-05", "27-0ct-26": "2026-10-27",
  })) assert.equal(parseDate(text), want, text);
});
test("impossible dates and things that are not dates", () => {
  for (const text of ["31/02/2026", "31 February 2026", "February 30, 2026", "2026-02-31", "2026-13-01", "13/13/2026", "0 Jan 2026", "25 Foo 2026", "Marble 12 2026", "4500127189", "1213", "TST/26-27/1136", "12 KGS 2026", "25-Jan-2009"]) assert.equal(parseDate(text), null, text);
});
