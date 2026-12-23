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

test("mixed units need a total for each unit", () => {
  const items = [{ material: "Wood Chips", quantity: "2 MT" }, { material: "Black Pepper", quantity: "40 KGS" }, { material: "Carton Tape", quantity: "10 NOS" }];
  assert.equal(read(scanOf({ items })).status, "check");
  assert.equal(read(scanOf({ items, total: "40 KGS" })).status, "check");
  const all = read(scanOf({ items, total: ["2 MT", "40 KGS", "10 NOS"] }));
  assert.deepEqual(all.rows.map((r) => r.unit.value), ["MT", "KG", "NOS"]);
  assert.equal(all.status, "ok", all.note);
  assert.equal(read(scanOf({ items, qr: { ItemCnt: 3 } })).status, "ok");
});

test("a missed row is never ok, wherever it is", () => {
  const b: TestBill = { items: many(5), total: `${sum(5)}.00 KGS` };
  for (const name of [NAMES[0], NAMES[2], NAMES[4]]) {
    const l = read(scanOf(b, hide((t) => t === name)));
    assert.equal(l.rows.length, 4); assert.equal(l.status, "check"); assert.match(l.note!, /total/i);
    const noTotal = read(scanOf({ ...b, total: undefined }, hide((t) => t === name)));
    assert.equal(noTotal.status, "check");
    const qr = read(scanOf({ ...b, total: undefined, qr: { ItemCnt: 5 } }, hide((t) => t === name)));
    assert.equal(qr.status, "check"); assert.match(qr.note!, /QR/);
  }
});
test("a gap in the serial numbers fails the list even when the total matches", () => {
  const items = many(4).map((x, i) => ({ ...x, serial: String(i < 2 ? i + 1 : i + 2) }));
  const l = read(scanOf({ items, total: `${sum(4)}.00 KGS` }));
  assert.equal(l.status, "check"); assert.match(l.note!, /number 3/);
});
test("serial numbers alone never prove the list is complete", () => assert.equal(read(scanOf({ items: many(4) })).status, "check"));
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
  assert.equal(l.status, "ok", l.note);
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

test("300 damaged bills: nothing wrong or incomplete is ever ok", () => {
  let seed = 7;
  const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
  const UNITS = [["KGS", "KG"], ["MT", "MT"], ["NOS", "NOS"]];
  let ok = 0;
  for (let run = 0; run < 300; run++) {
    const n = 1 + rnd(8), mixed = rnd(3) === 0;
    const items = Array.from({ length: n }, (_, i) => { const u = UNITS[mixed ? rnd(3) : 0]; return { material: rnd(3) ? NAMES[i] : [NAMES[i], "second line"], hsn: String(39210000 + i), quantity: `${1 + rnd(90)}.5 ${u[0]}`, unit: u[1] }; });
    const totals = rnd(4) ? UNITS.flatMap(([print, code]) => { const of = items.filter((x) => x.unit === code); return of.length ? [`${of.reduce((s, x) => s + parseFloat(x.quantity), 0)} ${print}`] : []; }) : [];
    const bill = { items: items.map(({ unit, ...x }) => x), total: totals, serials: !!rnd(2), centred: !!rnd(2), tilt: (rnd(5) - 2) / 100, qr: rnd(3) ? null : { ItemCnt: n } };
    // Some boxes are lost from every read, some from one, and some digits change in one
    const lost = new Set(Array.from({ length: rnd(4) }, () => rnd(60)));
    const ocr = scanOf(bill, (_, ls) => { const once = rnd(60), odd = rnd(60); return ls.filter((_, i) => !lost.has(i) && i !== once).map((l, i) => (i === odd ? { ...l, text: l.text.replace(/\d/, "7") } : l)); });
    const l = read(ocr);
    if (l.status === "ok") {
      ok++;
      assert.equal(l.rows.length, n, `run ${run}: ${JSON.stringify(values(l))}`);
      l.rows.forEach((r, i) => {
        const want = { material: [items[i].material].flat().join(" "), hsn: items[i].hsn, quantity: String(parseFloat(items[i].quantity)), unit: items[i].unit };
        for (const k of ["hsn", "quantity", "unit"] as const) if (r[k].status === "ok") assert.equal(r[k].value, want[k], `run ${run} row ${i + 1} ${k}`);
        if (r.material.status === "ok" && !lost.size) assert.equal(r.material.value, want.material, `run ${run} row ${i + 1}`);
      });
    }
  }
  assert.ok(ok > 60, `only ${ok} lists were ok, so this test proves little`);
});
