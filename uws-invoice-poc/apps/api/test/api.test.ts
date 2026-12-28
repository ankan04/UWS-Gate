/** Needs an empty throwaway database: TEST_DATABASE_URL=postgres://.../uws_test npm run test:api */
import assert from "node:assert/strict";
import { mkdtemp, readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { scanOf, TestBill } from "../../../packages/domain/test/bill";

// These tests wipe the database, so they refuse one that is not clearly a test database
if (!/test/i.test(new URL(process.env.TEST_DATABASE_URL ?? "postgres://none/none").pathname)) throw new Error('Set TEST_DATABASE_URL to a throwaway database with "test" in its name.');
let bill: TestBill, pages = 1, extra: TestBill[] = [];
const reader = createServer((req, res) => { req.resume().on("end", () => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ ...scanOf(bill), pages, uprightJpeg: "", more: extra.map((b) => ({ ...scanOf(b), uprightJpeg: Buffer.from("page").toString("base64") })) })); }); });
await new Promise<void>((r) => reader.listen(0, r));
Object.assign(process.env, { DATABASE_URL: process.env.TEST_DATABASE_URL, OCR_URL: `http://localhost:${(reader.address() as AddressInfo).port}`, READ_ITEMS: "on", READ_ALL_DETAILS: "on", PHOTO_DIR: await mkdtemp(path.join(tmpdir(), "uws-")) });
const { config } = await import("../src/config");
const { app } = await import("../src/app");
const { migrate, pool } = await import("../src/db");
const server = app.listen(0);
const base = `http://localhost:${(server.address() as AddressInfo).port}/api`;

const COMPANY = "32AADCS5616E1ZQ";
const OLD = "00000000-0000-4000-8000-000000000001";
const count = async (table: string) => (await pool.query(`SELECT count(*)::int AS n FROM ${table}`)).rows[0].n as number;
const post = async (body: object) => { const r = await fetch(`${base}/invoices`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); return { status: r.status, body: await r.json() as any }; };
const get = async (url: string) => (await fetch(base + url)).json() as any;
async function scan(b: TestBill, n = 1) {
  bill = b; pages = n;
  const form = new FormData(); form.append("photo", new Blob(["x"]), "x.jpg");
  const r = await fetch(`${base}/invoices/scan`, { method: "POST", body: form });
  assert.equal(r.status, 200);
  return await r.json() as any;
}
const itemsOf = (s: any) => s.items.rows.map((r: any) => ({ line: r.line, material: r.material.value, hsn: r.hsn.value, quantity: r.quantity.value, unit: r.unit.value }));
let no = 0;
const body = (s: any, items = itemsOf(s), confirmedCount: number | null = null) => ({ scanId: s.scanId, supplier: "Test Supplier", supplierGstin: "", buyerGstin: COMPANY, invoiceNo: `T-${++no}`, invoiceDate: "2026-12-01", poNo: "", vehicleNo: "KL07AB1234", ewayBillNo: "", items, confirmedCount });
/** The header fields are typed in by these tests, so leave those edits out. */
const itemEdits = (v: any) => v.edits.filter((e: any) => e.item || e.field === "itemCount");
const FIVE: TestBill = { items: ["Wood Chips", "Black Pepper", "Shrink Film", "Carton Tape", "Jute Bags"].map((material, i) => ({ material, quantity: `${i + 1} KGS` })), total: "15 KGS" };

before(async () => {
  // A database from before items existed, with one saved bill
  await pool.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public");
  await pool.query(await readFile(new URL("../sql/001_init.sql", import.meta.url), "utf8"));
  await pool.query("INSERT INTO scans (id, photo, upright, ocr, fields) VALUES ($1, 'a', 'b', '{}', '{}')", [OLD]);
  await pool.query(`INSERT INTO invoices (id, scan_id, supplier, buyer_gstin, invoice_no, invoice_date, po_matched, vehicle_no, material, quantity, unit, quantity_kg, edits)
    VALUES ($1, $1, 'Old Supplier', $2, 'OLD-1', '2026-11-01', false, 'KL07AB1234', 'Wood Chips', 9.155, 'MT', 9155, '[]')`, [OLD, COMPANY]);
  await migrate();
});
after(async () => { server.close(); reader.close(); await pool.end(); });
beforeEach(() => pool.query("DELETE FROM invoice_items WHERE invoice_id <> $1", [OLD]).then(() => pool.query("DELETE FROM invoices WHERE id <> $1", [OLD])));

test("the upgrade copies saved bills and POs, and running it again changes nothing", async () => {
  await migrate(); await migrate();
  const old = await get(`/invoices/${OLD}`);
  assert.deepEqual(old.items, [{ line: 1, material: "Wood Chips", hsn: null, quantity: 9.155, unit: "MT", quantityKg: 9155 }]);
  assert.deepEqual([old.totalKg, old.weightPartial], [9155, false]);
  assert.equal(await count("invoice_items"), 1);
  assert.equal(await count("purchase_order_items"), 2);
  assert.equal((await pool.query("SELECT material FROM invoices WHERE id = $1", [OLD])).rows[0].material, "Wood Chips");
});

test("saves and returns every item, and writes nothing to the old columns", async () => {
  const s = await scan(FIVE);
  assert.equal(s.items.status, "ok", s.items.note);
  const saved = await post(body(s));
  assert.equal(saved.status, 201, JSON.stringify(saved.body));
  const v = await get(`/invoices/${saved.body.id}`);
  assert.deepEqual(v.items.map((i: any) => [i.line, i.material, i.quantity, i.unit, i.quantityKg]), FIVE.items.map((x, i) => [i + 1, x.material, i + 1, "KG", i + 1]));
  assert.deepEqual([v.totalKg, v.weightPartial, itemEdits(v)], [15, false, []]);
  assert.equal((await get("/invoices")).find((x: any) => x.id === v.id).items.length, 5);
  const { rows: [old] } = await pool.query("SELECT material, quantity, unit, quantity_kg FROM invoices WHERE id = $1", [v.id]);
  assert.deepEqual(Object.values(old), [null, null, null, null]);
});

test("one invalid item means nothing is saved, and the error names the item", async () => {
  const s = await scan(FIVE);
  for (const [bad, field] of [[{ quantity: "0" }, "quantity"], [{ quantity: "" }, "quantity"], [{ quantity: "1.23456" }, "quantity"], [{ unit: "" }, "unit"], [{ unit: "LTR" }, "unit"], [{ material: " " }, "material"], [{ hsn: "12" }, "hsn"]] as const) {
    const items = itemsOf(s); items[3] = { ...items[3], ...bad };
    const r = await post(body(s, items));
    assert.equal(r.status, 400); assert.ok(r.body.fields[`items.3.${field}`], JSON.stringify(r.body));
  }
  assert.equal((await post(body(s, []))).status, 400);
  assert.deepEqual([await count("invoices"), await count("invoice_items")], [1, 1]);
});

test("a database failure on one item rolls the whole bill back", async () => {
  const s = await scan(FIVE);
  await pool.query("ALTER TABLE invoice_items ADD CONSTRAINT boom CHECK (material <> 'Jute Bags')");
  try { assert.equal((await post(body(s))).status, 500); } finally { await pool.query("ALTER TABLE invoice_items DROP CONSTRAINT boom"); }
  assert.deepEqual([await count("invoices"), await count("invoice_items")], [1, 1]);
  assert.equal((await post(body(s))).status, 201);
});

test("an uncertain list needs the right count confirmed", async () => {
  const s = await scan({ ...FIVE, total: undefined, taxable: null });
  assert.equal(s.items.status, "check");
  for (const n of [null, 4]) { const r = await post(body(s, undefined, n)); assert.equal(r.status, 422); assert.equal(r.body.code, "count_not_confirmed"); }
  const r = await post(body(s, undefined, 5));
  assert.equal(r.status, 201);
  assert.deepEqual(itemEdits(r.body), [{ field: "itemCount", read: "5", saved: "5" }]);
});

test("rows added, removed or changed are recorded, and need the count confirmed even on a good list", async () => {
  const s = await scan(FIVE), read = itemsOf(s);
  const items = [read[0], { ...read[1], quantity: "20" }, read[2], read[3], { line: null, material: "Nutmeg", hsn: "", quantity: "2", unit: "BAG" }];
  assert.equal((await post(body(s, items))).status, 422);
  const r = await post(body(s, items, 5));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual(itemEdits(r.body), [
    { field: "quantity", item: 2, read: "2", saved: "20" },
    { field: "item", item: 5, read: "Jute Bags, 5 KG", saved: "" },
    { field: "item", item: 5, read: "", saved: "Nutmeg, 2 BAG" },
    { field: "itemCount", read: "5", saved: "5" },
  ]);
  assert.equal((await post({ ...body(s, [read[0], read[0]], 2) })).status, 400);
});

test("counted items have no kg, and the total says so", async () => {
  const s = await scan({ items: [{ material: "Wood Chips", quantity: "40 KGS" }, { material: "Carton Tape", quantity: "10 NOS" }], total: ["40 KGS", "10 NOS"] });
  const r = await post(body(s));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual([r.body.items[1].quantityKg, r.body.totalKg, r.body.weightPartial], [null, 40, true]);
});

test("unread pages are reported and need a confirmed count", async () => {
  const s = await scan(FIVE, 3);
  assert.match(s.items.note, /Only page 1 of 3 was read/);
  assert.equal((await post(body(s))).status, 422);
});

test("a PO can list several materials", async () => {
  await pool.query("INSERT INTO purchase_orders (po_no, company_gstin, supplier) VALUES ('4511111111', $1, 'Test Supplier') ON CONFLICT DO NOTHING", [COMPANY]);
  await pool.query("INSERT INTO purchase_order_items (po_no, line_no, material) VALUES ('4511111111', 1, 'Wood Chips'), ('4511111111', 2, 'Black Pepper') ON CONFLICT DO NOTHING");
  const { findPurchaseOrders } = await import("../src/repositories/masters.repository");
  assert.deepEqual((await findPurchaseOrders(["4511111111"]))[0].materials, ["Wood Chips", "Black Pepper"]);
});

/** The normal setting: items are not read. */
async function plainScan(b: TestBill, more: TestBill[] = []) {
  config.readItems = false; extra = more;
  try { return await scan(b, 1 + more.length); } finally { config.readItems = true; extra = []; }
}
const plainBody = (s: any, details: object[] = []) => { const { items: _i, confirmedCount: _c, ...rest } = body(s, []); return { ...rest, details }; };

test("without items: a bill saves with no items, and everything else is kept", async () => {
  const s = await plainScan(FIVE);
  assert.equal(s.items, null);
  const at = s.details.findIndex((d: any) => d.label === "Total before tax");
  assert.ok(at >= 0); assert.equal(s.details[at].status, "check");
  const a = await post(plainBody(s));
  assert.equal(a.status, 201, JSON.stringify(a.body));
  const v = await get(`/invoices/${a.body.id}`);
  assert.deepEqual([v.items, v.totalKg, itemEdits(v)], [[], null, []]);
  // Nobody confirmed it, and the saved bill says so
  assert.equal(v.details.find((d: any) => d.label === "Total before tax").status, "check");
});
test("details: checked, changed and cleared values", async () => {
  const s = await plainScan(FIVE), at = s.details.findIndex((d: any) => d.label === "Total before tax"), read = s.details[at].value;
  const save = async (d: object) => { const t = await plainScan(FIVE); const r = await post(plainBody(t, [{ index: at, ...d }])); assert.equal(r.status, 201, JSON.stringify(r.body)); return [r.body.details.find((x: any) => x.label === "Total before tax"), r.body.edits.filter((e: any) => e.field === "detail")]; };
  const edit = (saved: string) => [{ field: "detail", label: "Total before tax", read, saved }];
  assert.deepEqual(await save({ value: read, checked: true }), [{ label: "Total before tax", group: "money", value: read, status: "ok" }, []]);
  assert.deepEqual(await save({ value: "99.00", checked: false }), [{ label: "Total before tax", group: "money", value: "99.00", status: "ok" }, edit("99.00")]);
  assert.deepEqual(await save({ value: "", checked: false }), [undefined, edit("")]);
  assert.equal((await post(plainBody(s, [{ index: -1, value: "x", checked: true }]))).status, 400);
});
test("vehicle and company may be left out, but wrong ones are still refused", async () => {
  const s = await plainScan(FIVE), send = (x: object) => post({ ...plainBody(s), ...x });
  assert.equal((await send({ vehicleNo: "HELLO" })).status, 400);
  assert.equal((await send({ buyerGstin: "27AAAAA0000A1Z5" })).status, 422);
  for (const k of ["supplier", "invoiceNo", "invoiceDate"]) assert.equal((await send({ [k]: "" })).status, 400, k);
  const r = await send({ vehicleNo: "", buyerGstin: "" });
  assert.equal(r.status, 201, JSON.stringify(r.body));
  assert.deepEqual([r.body.vehicleNo, r.body.company, r.body.poMatched], [null, null, false]);
  assert.ok((await get("/invoices")).some((x: any) => x.id === r.body.id));
});
test("each page has its own picture", async () => {
  const s = await plainScan(FIVE, [FIVE]);
  assert.equal(s.pageSizes.length, 2);
  assert.equal(await (await fetch(`${base}/scans/${s.scanId}/photo?page=2`)).text(), "page");
  assert.equal((await fetch(`${base}/scans/${s.scanId}/photo?page=3`)).status, 404);
  assert.equal((await fetch(`${base}/scans/${s.scanId}/photo?page=x`)).status, 400);
  const r = await post(plainBody(s)); assert.equal(r.body.pageCount, 2);
});
test("the normal setting keeps only invoice details, contacts and tax numbers", async () => {
  config.readAllDetails = false;
  try {
    const s = await plainScan(FIVE);
    assert.deepEqual([s.details.filter((d: any) => !["invoice", "contact"].includes(d.group)), s.otherText], [[], []]);
    const r = await post(plainBody(s));
    assert.equal(r.status, 201, JSON.stringify(r.body));
    assert.deepEqual([r.body.details.some((d: any) => d.group === "money"), r.body.otherText], [false, []]);
  } finally { config.readAllDetails = true; }
});
