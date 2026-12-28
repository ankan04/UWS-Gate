import type { OcrResult } from "@uws/domain";
import { config } from "../config";
import { AppError } from "../errors";

export type ReadResult = OcrResult & { uprightJpeg: string; pages: number; more?: (OcrResult & { uprightJpeg: string })[] };

const FILE_PROBLEMS: Record<string, string> = {
  pdf_locked: "This PDF has a password. Save a copy without the password and upload that.",
  pdf_damaged: "This PDF could not be opened. It may be damaged. Ask for it again, or take a photo of the bill.",
  office_file: "Word and Excel files cannot be read. Save it as a PDF first.",
};

export async function readPhoto(photo: Buffer, qrPhoto?: Buffer): Promise<ReadResult> {
  const form = new FormData();
  form.append("photo", new Blob([new Uint8Array(photo)]), "photo");
  if (qrPhoto) form.append("qr_photo", new Blob([new Uint8Array(qrPhoto)]), "qr");
  let res: Response;
  try {
    res = await fetch(`${config.ocrUrl}/read`, { method: "POST", body: form, signal: AbortSignal.timeout(240_000) });
  } catch {
    throw new AppError(503, "ocr_unavailable", "The reader is not responding. Try again in a minute.");
  }
  if (res.status === 422) {
    const { detail } = (await res.json().catch(() => ({}))) as { detail?: unknown };
    throw new AppError(422, "bad_photo", FILE_PROBLEMS[String(detail)] ?? "That file could not be opened. Use a JPG, PNG or PDF.");
  }
  if (!res.ok) throw new AppError(502, "ocr_failed", "The bill could not be read. Try again.");
  return res.json() as Promise<ReadResult>;
}
