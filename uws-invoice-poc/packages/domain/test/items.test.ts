import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { applyPurchaseOrderItems, extractFields, extractItems, ItemList, OcrResult, parseQuantity, toKg, totalWeight } from "../src/index";
import { scanOf, TestBill, TestItem } from "./bill";

const fixture = (n: string): OcrResult => JSON.parse(readFileSync(new URL(`./fixtures/${n}.json`, import.meta.url), "utf8"));
const read = (ocr: OcrResult, pages = 1) => extractItems(ocr, extractFields(ocr, []), pages);
const values = (l: ItemList) => l.rows.map((r) => [r.material.value, r.hsn.value, r.quantity.value, r.unit.value]);
const NAMES = "Wood Chips,Black Pepper,Shrink Film,Carton Tape,Jute Bags,Ginger Dry,Turmeric Finger,Steel Drums,Glass Bottles,Nutmeg Shell,Cardamom Green,Clove Stem,Paper Labels,Cinnamon Bark,Celery Seed".split(",");
const many = (n: number): TestItem[] => NAMES.slice(0, n).map((material, i) => ({ material, hsn: String(39210000 + i), quantity: `${10 + i}.00 KGS` }));
const sum = (n: number) => many(n).reduce((s, x) => s + parseFloat(x.quantity!), 0);
const hide = (match: (t: string) => boolean): Parameters<typeof scanOf>[1] => (_, l) => { const y = l.find((x) => match(x.text))!.y0; return l.filter((x) => x.y0 !== y); };

for (const n of [1, 5, 15])
  test(`${n} item(s), confirmed by the printed total`, () => {
    const l = read(scanOf({ items: many(n), total: `${sum(n)}.00 KGS` }));
    assert.deepEqual(values(l), many(n).map((x, i) => [NAMES[i], x.hsn, String(10 + i), "KG"]));
    assert.equal(l.status, "ok", l.note);
    assert.ok(l.rows.every((r) => [r.material, r.hsn, r.quantity, r.unit].every((c) => c.status === "ok" && c.box)));
  });

test("a tilted photo keeps every item on its own row", () => {
  const l = read(scanOf({ items: many(15), total: `${sum(15)}.00 KGS`, tilt: -0.02 }));
  assert.deepEqual(l.rows.map((r) => r.material.value), NAMES);
  assert.equal(l.status, "ok", l.note);
});

for (const centred of [false, true])
  test(`wrapped descriptions join their own row (${centred ? "centred" : "top"} cells)`, () => {
    const items = [{ material: ["LDPE Shrink Film", "300 mm wide", "clear grade"], quantity: "5 KGS" }, { material: "Carton Tape", quantity: "7 KGS" }, { material: ["Jute Bags", "large size"], quantity: "8 KGS" }];
    const l = read(scanOf({ items, total: "20 KGS", centred }));
    assert.deepEqual(l.rows.map((r) => r.material.value), ["LDPE Shrink Film 300 mm wide clear grade", "Carton Tape", "Jute Bags large size"]);
  });

test("mixed units: weights alone never prove the list, amounts or a QR count do", () => {
  const items = [{ material: "Wood Chips", quantity: "2 MT" }, { material: "Black Pepper", quantity: "40 KGS" }, { material: "Carton Tape", quantity: "10 NOS" }];
  assert.equal(read(scanOf({ items, taxable: null })).status, "check");
  assert.equal(read(scanOf({ items, taxable: null, total: "40 KGS" })).status, "check");
  const all = read(scanOf({ items, total: ["2 MT", "40 KGS", "10 NOS"] }));
  assert.deepEqual(all.rows.map((r) => r.unit.value), ["MT", "KG", "NOS"]);
  assert.equal(all.status, "ok", all.note);
  assert.equal(read(scanOf({ items, taxable: null, qr: { ItemCnt: 3 } })).status, "ok");
});

test("a missed row is never ok, wherever it is", () => {
  const b: TestBill = { items: many(5), total: `${sum(5)}.00 KGS` };
  for (const name of [NAMES[0], NAMES[2], NAMES[4]]) {
    const l = read(scanOf(b, hide((t) => t === name)));
    assert.equal(l.rows.length, 4); assert.equal(l.status, "check"); assert.match(l.note!, /total/i);
    const noTotal = read(scanOf({ ...b, total: undefined, taxable: null }, hide((t) => t === name)));
    assert.equal(noTotal.status, "check");
    const qr = read(scanOf({ ...b, total: undefined, taxable: null, qr: { ItemCnt: 5 } }, hide((t) => t === name)));
    assert.equal(qr.status, "check"); assert.match(qr.note!, /QR/);
  }
});
test("a gap in the serial numbers fails the list even when the total matches", () => {
  const items = many(4).map((x, i) => ({ ...x, serial: String(i < 2 ? i + 1 : i + 2) }));
  const l = read(scanOf({ items, total: `${sum(4)}.00 KGS` }));
  assert.equal(l.status, "check"); assert.match(l.note!, /number 3/);
});
test("serial numbers alone never prove the list is complete", () => assert.equal(read(scanOf({ items: many(4), taxable: null })).status, "check"));
test("a printed total for a unit with no items means something was missed", () => {
  assert.equal(read(scanOf({ items: many(2), total: ["21 KGS", "10 NOS"] })).status, "check");
});

test("a QR count proves the rows, not their values", () => {
  const l = read(scanOf({ items: many(3), qr: { ItemCnt: 3 } }, (n, ls) => ls.map((x) => (n === 1 && x.text === "11.00 KGS" ? { ...x, text: "17.00 KGS" } : x))));
  assert.equal(l.status, "ok");
  assert.equal(l.rows[1].quantity.status, "check");
  assert.deepEqual(l.rows[1].quantity.alternatives, ["17"]);
});
test("a lost decimal point is a different quantity", () => {
  const l = read(scanOf({ items: [{ material: "Wood Chips", quantity: "9.155MT" }], qr: { ItemCnt: 1 } }, (n, ls) => ls.map((x) => (n === 0 && x.text === "9.155MT" ? { ...x, text: "9155MT" } : x))));
  assert.equal(l.rows[0].quantity.status, "check");
});
test("a quantity nobody could read stays as a row", () => {
  const l = read(scanOf({ items: many(3), total: "33 KGS" }, (_, ls) => ls.filter((x) => x.text !== "11.00 KGS")));
  assert.equal(l.rows.length, 3); assert.equal(l.rows[1].quantity.status, "missing"); assert.equal(l.status, "check");
});

test("count and weight: the weight is the quantity, the count stays in the description", () => {
  const cell = read(scanOf({ items: [{ material: "Shrink Film", quantity: "309 KGS (26 ROLL)" }], total: "309 KGS" }));
  assert.deepEqual(values(cell)[0], ["Shrink Film (26 ROLL)", "39219099", "309", "KG"]);
  const columns = read(scanOf({ items: [{ material: "Shrink Film", quantity: "26 ROLL", extra: "309 KGS" }] }));
  assert.deepEqual(values(columns)[0], ["Shrink Film (26 ROLL)", "39219099", "309", "KG"]);
});
test("unit from its own column or from the header", () => {
  const items = [{ material: "Wood Chips", quantity: "12.5", unit: "MT" }, { material: "Steel Drums", quantity: "4", unit: "Nos" }];
  assert.deepEqual(values(read(scanOf({ items, unitColumn: true }))).map((v) => v.slice(2)), [["12.5", "MT"], ["4", "NOS"]]);
  assert.deepEqual(values(read(scanOf({ items: [{ material: "Wood Chips", quantity: "12.5" }], quantityHeader: "Quantity (MT)" })))[0].slice(2), ["12.5", "MT"]);
  assert.equal(read(scanOf({ items: [{ material: "Wood Chips", quantity: "12.5" }] })).rows[0].unit.status, "missing");
});
test("unread pages always need a check", () => {
  const l = read(scanOf({ items: many(2), total: "21 KGS" }), 3);
  assert.equal(l.status, "check"); assert.match(l.note!, /Only page 1 of 3 was read\. Add the other items by hand\./);
});
test("no table found: the single-field read is offered, never ok", () => {
  const ocr = scanOf({ items: many(3) }, (_, ls) => ls.filter((x) => x.text !== "Quantity"));
  const l = read(ocr);
  assert.equal(l.status, "check"); assert.match(l.note!, /table/);
});
test("a table seen in only one read is not trusted", () => {
  const l = read(scanOf({ items: many(1), total: "10 KGS" }, (n, ls) => (n ? ls.filter((x) => x.text !== "Quantity") : ls)));
  assert.equal(l.rows[0].quantity.status, "check");
});

test("elma: one item, confirmed by its total", () => {
  const l = read(fixture("elma"));
  assert.deepEqual(values(l), [["Wood Chips", "44011010", "9.155", "MT"]]);
  assert.equal(l.status, "ok", l.note);
});
test("simco: 309 kg with the roll count kept", () => {
  const l = read(fixture("simco"));
  assert.equal(l.rows.length, 1);
  assert.deepEqual(values(l)[0].slice(1), ["39219099", "309", "KG"]);
  assert.match(l.rows[0].material.value, /26 ?RO/i); assert.equal(l.rows[0].material.status, "check");
  // Its amount is run together with the tax rate, so the money cannot be checked
  assert.equal(l.status, "check");
});

const PO = { poNo: "1", companyGstin: "", supplier: "S", materials: ["LDPE Shrink Film 300 mm x 50 micron", "LDPE Shrink Film 400 mm x 50 micron", "Wood Chips"] };
test("a PO with several materials settles the right one", () => {
  const go = (material: string, po = PO) => applyPurchaseOrderItems(read(scanOf({ items: [{ material, quantity: "5 KGS" }], total: "5 KGS" })), po).rows[0].material;
  assert.deepEqual([go("W00d Chips").value, go("W00d Chips").status], ["Wood Chips", "ok"]);
  assert.equal(go("LDPE Shrink Film 400 mm x 50 micron").value, PO.materials[1]);
  assert.equal(go("LDPE Shrink Film 4 mm x 50 micron").status, "check");
  // Same words but another size is another material, even if the PO lists only one
  assert.equal(go("LDPE Shrink Film 400 mm x 50 micron", { ...PO, materials: [PO.materials[0]] }).status, "check");
  assert.equal(go("Black Pepper").status, "check");
  assert.ok(go("Black Pepper").alternatives.includes("Wood Chips"));
});
test("simco with its PO keeps the roll count", () => {
  const m = applyPurchaseOrderItems(read(fixture("simco")), { ...PO, materials: [PO.materials[0]] }).rows[0].material;
  assert.match([m.value, ...m.alternatives].join(" | "), /LDPE Shrink Film 300 mm x 50 micron \(26 ROLL\)/);
});

test("units counted in pieces have no weight", () => {
  assert.deepEqual(parseQuantity("10 NOS"), { quantity: "10", unit: "NOS" });
  for (const u of ["NOS", "PCS", "ROLL", "BAG", "BOX"]) assert.equal(toKg(10, u), null);
  assert.deepEqual(totalWeight([{ quantityKg: 5 }, { quantityKg: null }]), { kg: 5, partial: true });
  assert.deepEqual(totalWeight([{ quantityKg: null }]), { kg: null, partial: true });
  assert.deepEqual(totalWeight([{ quantityKg: 0.1 }, { quantityKg: 0.2 }]), { kg: 0.3, partial: false });
});

const KG3: TestItem[] = [{ material: "Wood Chips", quantity: "10 KGS" }, { material: "Black Pepper", quantity: "20 KGS" }, { material: "Dry Ginger", quantity: "30 KGS" }];
const ROLL: TestItem = { material: "Shrink Film", quantity: "26 ROLL" };
test("a missed ROLL item is caught although the kg total matches", () => {
  for (const at of [0, 1, 3]) {
    const bill: TestBill = { items: KG3.toSpliced(at, 0, ROLL), total: "60 KGS", serials: false };
    assert.equal(read(scanOf(bill)).status, "ok");
    const l = read(scanOf(bill, hide((t) => t === "Shrink Film")));
    assert.equal(l.rows.length, 3); assert.equal(l.status, "check"); assert.match(l.note!, /amounts/);
    // The same with no total before tax to compare with
    assert.equal(read(scanOf({ ...bill, taxable: null }, hide((t) => t === "Shrink Film"))).status, "check");
  }
});
test("a matching weight total alone is not enough, a wrong one still fails", () => {
  assert.equal(read(scanOf({ items: KG3, total: "60 KGS", taxable: null })).status, "check");
  const l = read(scanOf({ items: KG3, total: "90 KGS" }));
  assert.equal(l.status, "check"); assert.match(l.note!, /total does not match/);
});
test("amounts may differ from the total by 1 rupee, not more", () => {
  const items = KG3.map((x) => ({ ...x, amount: 1000 }));
  assert.equal(read(scanOf({ items, taxable: 3000.9 })).status, "ok");
  assert.equal(read(scanOf({ items, taxable: 3001.5 })).status, "check");
});
test("an amount nobody could read means the money proves nothing", () => {
  const l = read(scanOf({ items: KG3 }, (_, ls) => ls.filter((x) => x.text !== "1,137.50")));
  assert.equal(l.rows.length, 3); assert.equal(l.status, "check");
});
test("the grand total is never used", () => {
  const grand = (_: number, ls: ReturnType<typeof scanOf>["passes"][number]) => ls.map((x) => (x.text === "Total before tax" ? { ...x, text: "Grand Total" } : x));
  assert.equal(read(scanOf({ items: KG3 }, grand)).status, "check");
});
test("freight and discount make the total unclear", () => {
  for (const charge of ["Freight Charges", "Less Discount", "Packing Charges"]) {
    assert.equal(read(scanOf({ items: KG3, charge })).status, "check", charge);
    assert.equal(read(scanOf({ items: KG3, charge, qr: { ItemCnt: 3 } })).status, "ok", charge);
  }
});
test("text that belongs to no row is reported", () => {
  // Only the price of a fourth item survived
  const l = read(scanOf({ items: KG3, qr: { ItemCnt: 3 } }, (_, ls) => { const y = ls.find((x) => x.text === "Dry Ginger")!.y0 + 28; return [...ls.map((x) => (x.y0 >= y ? { ...x, y0: x.y0 + 40, y1: x.y1 + 40 } : x)), { text: "450.00", conf: 0.9, x0: 720, x1: 780, y0: y, y1: y + 18 }]; }));
  assert.equal(l.status, "check"); assert.match(l.note!, /not part of any item/);
});

/** Random bills with random damage. Returns what went wrong, so the numbers can be reported. */
function damage(runs: number, seed: number, harm = true) {
  // mulberry32
  const rnd = (n: number) => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), seed | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * n); };
  const UNITS = [["KGS", "KG"], ["MT", "MT"], ["NOS", "NOS"], ["ROLL", "ROLL"]];
  const different = new Set<string>();
  const out = { different: 0, ok: 0, wrongOk: [] as string[], correct: 0, correctButCheck: 0, provable: 0, provableButCheck: 0 };
  for (let run = 0; run < runs; run++) {
    const n = 1 + rnd(8), mixed = rnd(4) > 0;
    const items = Array.from({ length: n }, (_, i) => { const u = UNITS[mixed ? rnd(4) : 0]; return { material: rnd(3) ? NAMES[i] : [NAMES[i], "second line"], hsn: String(39210000 + i), quantity: `${1 + rnd(90)}.5 ${u[0]}`, unit: u[1], amount: (1 + rnd(40)) * 250 }; });
    // Often only the weight has a total, which hides a missed ROLL or NOS row
    const totals = rnd(4) ? UNITS.slice(0, rnd(2) ? 2 : 4).flatMap(([print, code]) => { const of = items.filter((x) => x.unit === code); return of.length ? [`${of.reduce((s, x) => s + parseFloat(x.quantity), 0)} ${print}`] : []; }) : [];
    const bill: TestBill = { items: items.map(({ unit, ...x }) => x), total: totals, serials: !!rnd(2), centred: !!rnd(2), tilt: (rnd(5) - 2) / 100, qr: rnd(4) ? null : { ItemCnt: n }, taxable: rnd(5) ? undefined : null };
    const whole = harm && !rnd(3) ? NAMES[rnd(n)] : null; // a whole row lost from every read
    const lost = new Set(harm ? Array.from({ length: rnd(4) }, () => rnd(70)) : []); // boxes lost from every read
    const ocr = scanOf(bill, (_, ls) => {
      const once = harm ? rnd(70) : -1, odd = harm ? rnd(70) : -1, y = whole && ls.find((l) => l.text === whole)!.y0, mid = whole && bill.centred && Array.isArray(items[NAMES.indexOf(whole)].material) ? 12 : 0;
      return ls.filter((l, i) => !lost.has(i) && i !== once && !(y && Math.abs(l.y0 - y - mid) < 20)).map((l, i) => (i === odd ? { ...l, text: l.text.replace(/\d/, "7") } : l));
    });
    different.add(JSON.stringify(ocr.passes));
    const l = read(ocr);
    const right = (r: ItemList["rows"][number], i: number) => r.quantity.value === String(parseFloat(items[i].quantity)) && r.unit.value === items[i].unit && r.hsn.value === items[i].hsn;
    const correct = l.rows.length === n && l.rows.every(right), provable = bill.taxable !== null || !!bill.qr;
    if (correct) { out.correct++; if (l.status === "check") out.correctButCheck++; if (provable) { out.provable++; if (l.status === "check") out.provableButCheck++; } }
    if (l.status !== "ok") continue;
    out.ok++;
    if (l.rows.length !== n) out.wrongOk.push(`run ${run}: ${l.rows.length} of ${n} rows`);
    else l.rows.forEach((r, i) => {
      const want = { material: [items[i].material].flat().join(" "), hsn: items[i].hsn, quantity: String(parseFloat(items[i].quantity)), unit: items[i].unit };
      for (const k of ["hsn", "quantity", "unit"] as const) if (r[k].status === "ok" && r[k].value !== want[k]) out.wrongOk.push(`run ${run} row ${i + 1} ${k}`);
      if (!lost.size && r.material.status === "ok" && r.material.value !== want.material) out.wrongOk.push(`run ${run} row ${i + 1} material`);
    });
  }
  out.different = different.size;
  return out;
}
const RUNS = Number(process.env.DAMAGE_RUNS ?? 400), SEED = Number(process.env.DAMAGE_SEED ?? 7);
test("damaged bills with mixed units: nothing wrong or incomplete is ever ok", (t) => {
  const { wrongOk, ...n } = damage(RUNS, SEED);
  t.diagnostic(`DAMAGED ${RUNS} bills: wrongly ok ${wrongOk.length}, ${JSON.stringify(n)}`);
  assert.deepEqual(wrongOk, []);
  assert.ok(n.ok > RUNS / 10, `only ${n.ok} lists were ok, so this test proves little`);
});
test("undamaged bills that can be proven are ok", (t) => {
  const { wrongOk, ...n } = damage(RUNS, SEED + 1, false);
  t.diagnostic(`CLEAN ${RUNS} bills: wrongly ok ${wrongOk.length}, ${JSON.stringify(n)}`);
  assert.deepEqual(wrongOk, []);
  assert.ok(n.provableButCheck <= n.provable * 0.02, `${n.provableButCheck} of ${n.provable} good lists were flagged`);
});
