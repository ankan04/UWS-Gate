import { Router } from "express";
import multer from "multer";
import { z } from "zod";
import { config } from "../config";
import { AppError } from "../errors";
import * as service from "../services/invoices.service";

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: config.maxPhotoMb * 1024 * 1024, files: 2 } });
const id = z.uuid();
const page = z.coerce.number().int().min(1).max(100).default(1);
export const router = Router();

router.post("/invoices/scan", upload.fields([{ name: "photo", maxCount: 1 }, { name: "qrPhoto", maxCount: 1 }]), async (req, res) => {
  const files = req.files as Record<string, Express.Multer.File[]> | undefined;
  const photo = files?.photo?.[0];
  if (!photo) throw new AppError(400, "photo_missing", "Take a photo of the bill first");
  res.json(await service.scanInvoice(photo.buffer, files?.qrPhoto?.[0]?.buffer));
});

router.post("/invoices", async (req, res) => {
  res.status(201).json(await service.confirmInvoice(service.confirmSchema.parse(req.body)));
});
router.get("/invoices", async (_req, res) => { res.json(await service.listInvoices()); });
router.get("/invoices/:id", async (req, res) => { res.json(await service.getInvoice(id.parse(req.params.id))); });
router.get("/scans/:id/photo", async (req, res) => {
  res.sendFile(await service.scanPhotoPath(id.parse(req.params.id), page.parse(req.query.page)));
});
