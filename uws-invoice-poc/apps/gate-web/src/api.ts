import type { Company, FieldKey, Fields } from "@uws/domain";

export interface ScanResponse {
  scanId: string; photoUrl: string; photoSize: { width: number; height: number };
  fields: Fields; companies: Company[]; pages: number; retake: string | null;
}
export interface Invoice {
  id: string; supplier: string; supplierGstin: string | null; company: string; invoiceNo: string; invoiceDate: string; poNo: string | null;
  poMatched: boolean; vehicleNo: string; ewayBillNo: string | null; material: string; quantity: number; unit: string; quantityKg: number;
  edits: { field: FieldKey; read: string; saved: string }[]; createdAt: string; photoUrl?: string;
}
export class ApiError extends Error {
  constructor(message: string, public fields: Partial<Record<FieldKey, string>> = {}) { super(message); }
}

async function call<T>(url: string, init?: RequestInit): Promise<T> {
  let res: Response;
  try { res = await fetch(`/api${url}`, init); } catch { throw new ApiError("No connection. Check the network and try again."); }
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(body?.message ?? "Something went wrong. Try again.", body?.fields);
  return body as T;
}

export const scan = (photo: File, qr: File | null, signal?: AbortSignal) => {
  const form = new FormData();
  form.append("photo", photo);
  if (qr) form.append("qrPhoto", qr);
  return call<ScanResponse>("/invoices/scan", { method: "POST", body: form, signal });
};
export const save = (body: object) =>
  call<Invoice>("/invoices", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
export const list = () => call<Invoice[]>("/invoices");
export const get = (id: string) => call<Invoice>(`/invoices/${id}`);
