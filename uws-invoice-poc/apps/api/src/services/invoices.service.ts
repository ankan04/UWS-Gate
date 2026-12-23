import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { applyPurchaseOrder, extractFields, gstinValid, parseVehicle, photoProblem, poCandidates, toKg, UNIT_CODES } from "@uws/domain";
import { z } from "zod";
import { config } from "../config";
import { AppError } from "../errors";
import * as invoices from "../repositories/invoices.repository";
import * as masters from "../repositories/masters.repository";
import { readPhoto } from "./ocr.client";

export async function scanInvoice(photo: Buffer, qrPhoto?: Buffer) {
  const { uprightJpeg, pages, ...ocr } = await readPhoto(photo, qrPhoto);
  const companies = await masters.listCompanies();
  const read = extractFields(ocr, companies);
  const fields = applyPurchaseOrder(read, await masters.findPurchaseOrders(poCandidates(read)));

  const id = randomUUID();
  const scan = { id, photo: `${id}-original`, upright: `${id}.jpg`, ocr, fields };
  await mkdir(config.photoDir, { recursive: true });
  await writeFile(path.join(config.photoDir, scan.photo), photo);
  await writeFile(path.join(config.photoDir, scan.upright), Buffer.from(uprightJpeg, "base64"));
  await invoices.insertScan(scan);
  return { scanId: id, photoUrl: `/api/scans/${id}/photo`, photoSize: { width: ocr.width, height: ocr.height }, fields, companies, pages, retake: photoProblem(ocr) };
}

const today = () => new Date(Date.now() + 5.5 * 3600_000).toISOString().slice(0, 10); // India time
const text = (label: string, max = 200) => z.string().trim().min(1, `${label} is needed`).max(max);
const optional = (s: z.ZodType<string>) => z.union([z.literal("").transform(() => null), s]);

export const confirmSchema = z.object({
  scanId: z.uuid(),
  supplier: text("Supplier"),
  supplierGstin: optional(z.string().trim().toUpperCase().refine(gstinValid, "Supplier GSTIN is not valid")),
  buyerGstin: text("Company"),
  invoiceNo: text("Invoice number", 40).transform((s) => s.toUpperCase()),
  invoiceDate: z.iso.date("Invoice date is needed").refine((d) => d <= today(), "Invoice date is in the future"),
  poNo: optional(z.string().trim().max(20)),
  vehicleNo: text("Vehicle number").transform((s, ctx) => {
    const v = parseVehicle(s);
    if (!v) ctx.addIssue({ code: "custom", message: "Vehicle number should look like KL07AB1234" });
    return v ?? s;
  }),
  ewayBillNo: optional(z.string().trim().regex(/^\d{12}$/, "E-way bill number has 12 digits")),
  material: text("Material"),
  quantity: z.coerce.number("Quantity must be a number").positive("Quantity must be more than 0"),
  unit: z.enum(UNIT_CODES),
});

export async function confirmInvoice(input: z.output<typeof confirmSchema>) {
  const scan = await invoices.findScan(input.scanId);
  if (!scan) throw new AppError(404, "scan_not_found", "That scan was not found. Take the photo again.");
  const companies = await masters.listCompanies();
  if (!companies.some((c) => c.gstin === input.buyerGstin)) throw new AppError(422, "unknown_company", "Choose which company the bill is for");

  const po = input.poNo ? (await masters.findPurchaseOrders([input.poNo]))[0] : undefined;
  const edits = Object.entries(scan.fields)
    .map(([field, f]) => ({ field, read: f.value, saved: String(input[field as keyof typeof input] ?? "") }))
    .filter((e) => e.read !== e.saved);
  try {
    const id = await invoices.insertInvoice({
      ...input, poMatched: po?.companyGstin === input.buyerGstin, quantityKg: toKg(input.quantity, input.unit), edits,
    });
    return await invoices.findInvoice(id);
  } catch (e) {
    const { code, constraint } = e as { code?: string; constraint?: string };
    if (code !== "23505") throw e;
    if (constraint === "invoices_no_duplicates") throw new AppError(409, "duplicate_invoice", `Invoice ${input.invoiceNo} from ${input.supplier} is already saved`);
    throw new AppError(409, "already_confirmed", "This scan is already saved");
  }
}

export async function scanPhotoPath(scanId: string) {
  const scan = await invoices.findScan(scanId);
  if (!scan) throw new AppError(404, "not_found", "Photo not found");
  return path.join(config.photoDir, scan.upright);
}

export const listInvoices = invoices.listInvoices;
export async function getInvoice(id: string) {
  const invoice = await invoices.findInvoice(id);
  if (!invoice) throw new AppError(404, "not_found", "Invoice not found");
  return { ...invoice, photoUrl: `/api/scans/${invoice.scanId}/photo` };
}
