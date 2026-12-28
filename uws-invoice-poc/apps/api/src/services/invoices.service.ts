import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { applyPurchaseOrder, applyPurchaseOrderItems, Detail, extractInvoice, extractItems, gstinValid, ITEM_KEYS, ItemList, keepMain, parseVehicle, photoProblem, poCandidates, toKg, totalWeight, UNIT_CODES } from "@uws/domain";
import { z } from "zod";
import { config } from "../config";
import { AppError } from "../errors";
import type { Edit, SavedDetail } from "../repositories/invoices.repository";
import * as invoices from "../repositories/invoices.repository";
import * as masters from "../repositories/masters.repository";
import { readPhoto } from "./ocr.client";

const pageFile = (scanId: string, page: number) => (page > 1 ? `${scanId}-${page}.jpg` : `${scanId}.jpg`);

export async function scanInvoice(photo: Buffer, qrPhoto?: Buffer) {
  const { uprightJpeg, pages, more: rest = [], ...first } = await readPhoto(photo, qrPhoto);
  const more = rest.map(({ uprightJpeg: _, ...page }) => page);
  const ocr = { ...first, more };
  const companies = await masters.listCompanies();
  const all = extractInvoice([first, ...more], companies);
  const { fields: read, details, otherText } = config.readAllDetails ? all : keepMain(all);
  const orders = await masters.findPurchaseOrders(poCandidates(read));
  const fields = applyPurchaseOrder(read, orders);
  const items = config.readItems ? readItems() : null;
  function readItems() {
    const found = extractItems(first, read, pages);
    const po = fields.poNo.status === "ok" ? orders.find((p) => p.poNo === fields.poNo.value) : undefined;
    return po ? applyPurchaseOrderItems(found, po) : found;
  }

  const id = randomUUID();
  const scan = { id, photo: `${id}-original`, upright: `${id}.jpg`, ocr, fields, items, pages, details, otherText };
  await mkdir(config.photoDir, { recursive: true });
  await writeFile(path.join(config.photoDir, scan.photo), photo);
  for (const [i, jpeg] of [uprightJpeg, ...rest.map((r) => r.uprightJpeg)].entries()) await writeFile(path.join(config.photoDir, pageFile(id, i + 1)), Buffer.from(jpeg, "base64"));
  await invoices.insertScan(scan);
  return { scanId: id, photoUrl: `/api/scans/${id}/photo`, pageSizes: [first, ...more].map(({ width, height }) => ({ width, height })), fields, items, details, otherText, companies, pages, retake: photoProblem(ocr) };
}

const today = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10); // India time
const text = (label: string, max = 200) => z.string().trim().min(1, `${label} is needed`).max(max);
const optional = (s: z.ZodType<string>) => z.union([z.literal("").transform(() => null), s]);

const itemSchema = z.object({
  /** The row this came from on the scan, or null if the guard added it. */
  line: z.number().int().positive().nullable(),
  material: text("Material", 500),
  hsn: optional(z.string().trim().regex(/^\d{4,8}$/, "HSN has 4 to 8 digits")),
  quantity: z.string().trim().min(1, "Quantity is needed").regex(/^\d{1,9}(\.\d{1,3})?$/, "Quantity must be a number with up to 3 decimals")
    .transform(Number).refine((n) => n > 0, "Quantity must be more than 0"),
  unit: z.enum(UNIT_CODES, "Choose a unit"),
});

export const confirmSchema = z.object({
  scanId: z.uuid(),
  supplier: text("Supplier"),
  supplierGstin: optional(z.string().trim().toUpperCase().refine(gstinValid, "Supplier GSTIN is not valid")),
  buyerGstin: optional(z.string().trim().max(15)),
  invoiceNo: text("Invoice number", 40).transform((s) => s.toUpperCase()),
  invoiceDate: z.iso.date("Invoice date is needed").refine((d) => d <= today(), "Invoice date is in the future"),
  poNo: optional(z.string().trim().max(20)),
  vehicleNo: optional(z.string().trim().max(20).transform((s, ctx) => {
    const v = parseVehicle(s);
    if (!v) ctx.addIssue({ code: "custom", message: "Vehicle number should look like KL07AB1234" });
    return v ?? s;
  })),
  ewayBillNo: optional(z.string().trim().regex(/^\d{12}$/, "E-way bill number has 12 digits")),
  items: z.array(itemSchema).max(200, "A bill can have up to 200 items")
    .refine((rows) => { const lines = rows.flatMap((r) => r.line ?? []); return new Set(lines).size === lines.length; }, "The same item was sent twice").default([]),
  /** How many items the guard said the bill has. Needed when the list is uncertain or rows were added or removed. */
  confirmedCount: z.number().int().nullable().default(null),
  /** `index` is the place in the scan's details. `checked` means the guard agreed with it. A blank value removes it. */
  details: z.array(z.object({ index: z.number().int().nonnegative(), value: z.string().trim().max(1000), checked: z.boolean() })).max(500).default([]),
});
type Confirmed = z.output<typeof confirmSchema>;
const HEADER = ["supplier", "supplierGstin", "buyerGstin", "invoiceNo", "invoiceDate", "poNo", "vehicleNo", "ewayBillNo"] as const;

const describe = (i: { material: string; quantity: string | number; unit: string }) => [i.material, `${i.quantity} ${i.unit}`.trim()].filter(Boolean).join(", ");

/** What the guard changed, compared with what was read. */
function itemEdits(items: Confirmed["items"], read: ItemList): { edits: Edit[]; rowsChanged: boolean } {
  const edits: Edit[] = [], kept = new Map(items.map((i) => [i.line, i]));
  for (const row of read.rows) {
    const now = kept.get(row.line);
    if (!now) { edits.push({ field: "item", item: row.line, read: describe({ material: row.material.value, quantity: row.quantity.value, unit: row.unit.value }), saved: "" }); continue; }
    for (const k of ITEM_KEYS) { const saved = String(now[k] ?? ""); if (saved !== row[k].value) edits.push({ field: k, item: row.line, read: row[k].value, saved }); }
  }
  items.forEach((i, n) => { if (!read.rows.some((r) => r.line === i.line)) edits.push({ field: "item", item: n + 1, read: "", saved: describe(i) }); });
  return { edits, rowsChanged: edits.some((e) => e.field === "item") };
}

/** Labels come from the scan. Only the value and whether it was checked come from the guard. */
function settleDetails(input: Confirmed["details"], read: Detail[]): { details: SavedDetail[]; edits: Edit[] } {
  const sent = new Map(input.map((d) => [d.index, d])), details: SavedDetail[] = [], edits: Edit[] = [];
  read.forEach((d, i) => {
    const now = sent.get(i), value = now ? now.value : d.value, changed = value !== d.value;
    if (changed) edits.push({ field: "detail", label: d.label, read: d.value, saved: value });
    if (value) details.push({ label: d.label, group: d.group, value, status: changed || now?.checked || d.status === "ok" ? "ok" : "check" });
  });
  return { details, edits };
}

export async function confirmInvoice(input: Confirmed) {
  const scan = await invoices.findScan(input.scanId);
  if (!scan) throw new AppError(404, "scan_not_found", "That scan was not found. Take the photo again.");
  const companies = await masters.listCompanies();
  if (input.buyerGstin && !companies.some((c) => c.gstin === input.buyerGstin)) throw new AppError(422, "unknown_company", "Choose which company the bill is for");

  const po = input.poNo ? (await masters.findPurchaseOrders([input.poNo]))[0] : undefined;
  if (scan.items && !input.items.length) throw new AppError(400, "invalid", "Add at least one item");
  // No list means items were not read, so any that are sent count as typed in
  const read: ItemList = scan.items ?? { rows: [], status: input.items.length ? "check" : "ok" };
  const { details, edits: detailEdits } = settleDetails(input.details, scan.details ?? []);
  const { edits: changed, rowsChanged } = itemEdits(input.items, read);
  const mustConfirm = read.status !== "ok" || rowsChanged;
  if (mustConfirm && input.confirmedCount !== input.items.length)
    throw new AppError(422, "count_not_confirmed", `Check that the bill has ${input.items.length} item${input.items.length === 1 ? "" : "s"}, then confirm the count`);
  const edits: Edit[] = [
    ...HEADER.map((field) => ({ field, read: scan.fields[field]?.value ?? "", saved: String(input[field] ?? "") })).filter((e) => e.read !== e.saved),
    ...detailEdits,
    ...changed,
    ...(mustConfirm ? [{ field: "itemCount", read: String(read.rows.length), saved: String(input.items.length) }] : []),
  ];
  try {
    const id = await invoices.insertInvoice({
      ...input, poMatched: !!po && po.companyGstin === input.buyerGstin, edits, details, otherText: scan.otherText ?? [],
      items: input.items.map((i) => ({ ...i, quantityKg: toKg(i.quantity, i.unit) })),
    });
    return withWeight((await invoices.findInvoice(id))!);
  } catch (e) {
    const { code, constraint } = e as { code?: string; constraint?: string };
    if (code !== "23505") throw e;
    if (constraint === "invoices_no_duplicates") throw new AppError(409, "duplicate_invoice", `Invoice ${input.invoiceNo} from ${input.supplier} is already saved`);
    throw new AppError(409, "already_confirmed", "This scan is already saved");
  }
}

export async function scanPhotoPath(scanId: string, page = 1) {
  const scan = await invoices.findScan(scanId);
  if (!scan) throw new AppError(404, "not_found", "Photo not found");
  if (page > 1 && page > 1 + ((scan.ocr as { more?: unknown[] }).more?.length ?? 0)) throw new AppError(404, "not_found", "That page was not found");
  return path.join(config.photoDir, page > 1 ? pageFile(scanId, page) : scan.upright);
}

function withWeight<T extends invoices.SavedInvoice>(v: T) {
  const { kg, partial } = totalWeight(v.items);
  return { ...v, totalKg: kg, weightPartial: partial };
}
export const listInvoices = async () => (await invoices.listInvoices()).map(withWeight);
export async function getInvoice(id: string) {
  const invoice = await invoices.findInvoice(id);
  if (!invoice) throw new AppError(404, "not_found", "Invoice not found");
  return { ...withWeight(invoice), photoUrl: `/api/scans/${invoice.scanId}/photo` };
}
