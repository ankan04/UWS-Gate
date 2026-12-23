import express, { type ErrorRequestHandler } from "express";
import multer from "multer";
import { ZodError } from "zod";
import { config } from "./config";
import { migrate } from "./db";
import { AppError } from "./errors";
import { router } from "./routes/invoices.routes";

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "100kb" }));
app.get("/health", (_req, res) => { res.json({ ok: true }); });
app.use("/api", router);

const onError: ErrorRequestHandler = (err, _req, res, _next) => {
  const send = (status: number, code: string, message: string, fields?: Record<string, string>) => { res.status(status).json({ code, message, fields }); };
  if (err instanceof AppError) return send(err.status, err.code, err.message);
  if (err instanceof ZodError) {
    const fields = Object.fromEntries(err.issues.map((i) => [String(i.path[0] ?? ""), i.message]));
    return send(400, "invalid", "Some details need fixing", fields);
  }
  if (err instanceof multer.MulterError) return send(400, "upload_failed", err.code === "LIMIT_FILE_SIZE" ? `File is larger than ${config.maxPhotoMb} MB` : "Upload failed");
  if (err?.type === "entity.parse.failed") return send(400, "invalid", "Request was not valid JSON");
  console.error(err);
  send(500, "server_error", "Something went wrong. Try again.");
};
app.use(onError);

await migrate();
app.listen(config.port, () => console.log(`API on http://localhost:${config.port}`));
