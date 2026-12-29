/** Real photos taken at the gate: tilted, folded and cut off. Bank and contact lines are left out of the fixtures. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { extractInvoice, FieldKey, findGstin, Invoice, OcrLine, OcrResult, tidyPage } from "../src/index";

const COMPANIES = [{ gstin: "32AADCS5616E1ZQ", name: "Synthite" }, { gstin: "32AAFCK3763N1Z9", name: "Intergrow" }, { gstin: "32AAKCS0062P1Z6", name: "Symega" }];
const photo = (name: string): OcrResult => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), "utf8"));
const KEYS: FieldKey[] = ["supplier", "supplierGstin", "buyerGstin", "invoiceNo", "invoiceDate", "poNo", "vehicleNo", "ewayBillNo"];
const BILLS: Record<string, string[]> = {
  navkar: ["p d Navkar Bio-Chem ?", "29AAECP8133C1ZH", "32AAKCS0062P1Z6", "DOM1018632", "2026-12-23", "4500056063", "", "152654592007"],
  vkl: ["KL SEASONING PVT LTD. ?", "27AAGCA8622D1ZU", "32AAKCS0062P1Z6", "7127017841", "2026-12-24 ?", "4500055786 ?", "", ""],
  letzchem: ["LETZCHEM HEALTHCARE PRIVATE LIMITED 2026-2027", "32AAGCL3059H1ZN", "32AADCS5616E1ZQ", "LH1312/26-27", "2026-12-28", "4500131295", "KL59B4099", "512129715779"],
  "synthite-1": ["SYNTHITE INDUSTRIES PRIVATE LIMITED", "37AADCS5616E1ZG", "32AAKCS0062P1Z6", "5204603674", "2026-12-26", "4500055746", "", "172657760131 ?"],
  "synthite-2": ["SYNTHITE INDUSTRIES PRIVATE LIMI ?", "37AADCS5616E1ZG", "32AAKCS0062P1Z6", "5204603675", "2026-12-26", "4500055823", "", "102657760945 ?"],
};
for (const [name, want] of Object.entries(BILLS)) test(`photo ${name}: every main field, and a check (?) where it is not certain`, () => {
  const { fields } = extractInvoice([photo(name)], COMPANIES);
  assert.deepEqual(KEYS.map((k) => fields[k].value + (fields[k].status === "check" ? " ?" : "")), want);
});
const detail = (r: Invoice, label: string) => r.details.filter((d) => d.label === label);
test("details are not taken from the row above or from another column", () => {
  const b = extractInvoice([photo("letzchem")], COMPANIES);
  assert.deepEqual(detail(b, "Delivery note"), []); assert.doesNotMatch(detail(b, "State").map((d) => d.value).join(), /Dec/);
  for (const n of ["synthite-1", "synthite-2"]) assert.match(detail(extractInvoice([photo(n)], COMPANIES), "Payment terms")[0].value, /^60\s?DAYS/);
});
test("a buyer who is not in the company list is never taken for the supplier", () => {
  for (const n of ["navkar", "vkl", "synthite-1", "synthite-2"]) {
    const { fields } = extractInvoice([photo(n)], COMPANIES.slice(0, 2));
    assert.equal(fields.supplierGstin.value, BILLS[n][1], n); assert.equal(fields.buyerGstin.value, "", n);
  }
});
test("two reads making the same mistake do not outvote a third that shows other digits", () => {
  // Really 9040001234 (number changed here). The third read has it right, but misread the label
  const phone = detail(extractInvoice([photo("simco-level")], COMPANIES), "Phone").find((d) => d.value === "9060001234");
  assert.equal(phone?.status, "check");
});

const line = (text: string): OcrLine => ({ text, conf: 0.95, x0: 100, y0: 100, x1: 100 + text.length * 8, y1: 120 });
const boxes = (text: string) => tidyPage({ rotated: 0, sharpness: 200, width: 1280, height: 960, qr: null, passes: [[line(text)]] }).passes[0].map((l) => l.text);
test("two things in one box are taken apart, and nothing else is", () => {
  assert.deepEqual(boxes("Invoice no:5204603674Date:26.12.2026"), ["Invoice no:5204603674", "Date:26.12.2026"]);
  assert.deepEqual(boxes("PRIVATE LIMITED 2026-2027Invoice No."), ["PRIVATE LIMITED 2026-2027", "Invoice No."]);
  assert.deepEqual(boxes("e-Way Bill No.Dated"), ["e-Way Bill No.", "Dated"]);
  assert.deepEqual(boxes("51212971577928-Dec-26"), ["512129715779", "28-Dec-26"]);
  assert.deepEqual(boxes("Ph:080-22157444E-Mail:a@b.comWeb:www.b.com"), ["Ph:080-22157444", "E-Mail:a@b.com", "Web:www.b.com"]);
  for (const t of ["Quote Date: 01/12/2026", "Invoice No: 12 Quote Date: 01/12/2026", "Transporter GSTIN: 29AATFK6974E1ZK", "Tax Invoice No. 55", "Description of Goods"]) assert.deepEqual(boxes(t), [t]);
});
test("GSTIN with I for 1 is repaired only when the check digit agrees", () => {
  assert.equal(findGstin("GSTIN:37AADCS5616EIZG"), "37AADCS5616E1ZG"); assert.equal(findGstin("37AADCS5616EIZH"), null);
});
