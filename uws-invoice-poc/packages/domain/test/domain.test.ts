import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { applyPurchaseOrder, extractFields, findGstin, gstinValid, OcrResult, parseDate, parseInvoiceNo, parseQuantity, parseVehicle, toKg } from "../src/index";

const load = (n: string): OcrResult => JSON.parse(readFileSync(new URL(`./fixtures/${n}.json`, import.meta.url), "utf8"));
const companies = [{ gstin: "32AADCS5616E1ZQ", name: "Synthite" }, { gstin: "32AAFCK3763N1Z9", name: "Intergrow" }];
const TRUTH: Record<string, Record<string, string>> = {
  elma: { supplierGstin: "32AAJFE9754A1ZL", buyerGstin: "32AADCS5616E1ZQ", invoiceNo: "ELB/SL/WC/1323", invoiceDate: "2026-12-18", poNo: "4500127189", vehicleNo: "KL40F2506", ewayBillNo: "592124746471", material: "Wood Chips", quantity: "9.155", unit: "MT" },
  simco: { buyerGstin: "32AAFCK3763N1Z9", invoiceNo: "SIMCO/26-27/1136", invoiceDate: "2026-12-16", poNo: "4500036560", vehicleNo: "KA41A6136", ewayBillNo: "152646715500", quantity: "309", unit: "KG" },
};

for (const [name, truth] of Object.entries(TRUTH))
  test(`${name}: "ok" is never wrong, and a flagged field offers the right value`, () => {
    const fields = extractFields(load(name), companies);
    for (const [key, want] of Object.entries(truth)) {
      const f = fields[key as keyof typeof fields];
      if (f.status === "ok") assert.equal(f.value, want, key);
      else assert.ok([f.value, ...f.alternatives].includes(want), `${key}: ${f.value} ${f.alternatives}`);
    }
  });

test("clean bill needs no corrections", () => {
  const f = extractFields(load("elma"), companies);
  for (const k of Object.keys(TRUTH.elma)) assert.equal(f[k as keyof typeof f].status, "ok", k);
});

test("GSTIN repairs must pass the checksum", () => {
  assert.equal(findGstin("GSTIN:32AAFCK3763N129"), "32AAFCK3763N1Z9");
  assert.equal(gstinValid("32AAFCK3763N1Z8"), false);
  assert.equal(findGstin("32AATCK3763N129"), null);
});
test("formats", () => {
  assert.equal(parseVehicle("KA4TA6136"), "KA41A6136");
  assert.equal(parseVehicle("KL 07 AB 1234"), "KL07AB1234");
  assert.equal(parseVehicle("XX07AB1234"), null);
  assert.equal(parseDate("27-0ct-26"), "2026-10-27");
  assert.equal(parseDate("31/02/2026"), null);
  assert.deepEqual(parseQuantity("309.00KGS"), { quantity: "309", unit: "KG" });
  assert.equal(toKg(9.155, "MT"), 9155);
  assert.equal(parseInvoiceNo("5IMC0/26-23/1136")?.suspicious, true);
});
test("a misread PO is matched by its alternative, an unknown PO is flagged", () => {
  const f = extractFields(load("elma"), companies);
  const po = { poNo: "4500127189", companyGstin: "32AADCS5616E1ZQ", supplier: "Elma Biofuels", materials: ["Wood Chips"] };
  const misread = { ...f, poNo: { ...f.poNo, value: "4503127189", alternatives: ["4500127189"] } };
  assert.equal(applyPurchaseOrder(misread, [po]).poNo.value, "4500127189");
  assert.equal(applyPurchaseOrder(f, []).poNo.status, "check");
  assert.equal(applyPurchaseOrder(f, [{ ...po, companyGstin: "32AAFCK3763N1Z9" }]).poNo.status, "check");
});
test("QR values win over OCR", () => {
  const f = extractFields({ ...load("simco"), qr: { DocNo: "SIMCO/26-27/1136", DocDt: "16/12/2026", BuyerGstin: "32AAFCK3763N1Z9" } }, companies);
  assert.deepEqual([f.invoiceNo.value, f.invoiceNo.status, f.invoiceNo.source], ["SIMCO/26-27/1136", "ok", "qr"]);
});
