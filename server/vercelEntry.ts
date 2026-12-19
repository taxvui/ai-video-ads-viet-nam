import type { IncomingMessage, ServerResponse } from "node:http";
import type { Express } from "express";
import { createAppServer } from "./index";
import { redactSecrets } from "./crypto";

export const config = {
  maxDuration: 300,
};

let appPromise: Promise<Express> | null = null;

function getApp(): Promise<Express> {
  if (!appPromise) {
    appPromise = createAppServer().catch((err) => {
      appPromise = null;
      throw err;
    });
  }
  return appPromise;
}

function sendJsonError(res: ServerResponse, statusCode: number, message: string): void {
  if (res.headersSent || res.writableEnded) return;
  const safeMsg = redactSecrets(message || "Lỗi khởi tạo máy chủ Serverless.");
  res.statusCode = statusCode;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(
    JSON.stringify({
      error: safeMsg,
      runtime: "vercel-serverless",
    })
  );
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  let app: Express;
  try {
    app = await getApp();
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    console.error("[Vercel API Init Error]", redactSecrets(rawMsg));
    sendJsonError(res, 500, `Lỗi khởi tạo máy chủ trên Vercel: ${rawMsg}`);
    return;
  }

  try {
    await new Promise<void>((resolve, reject) => {
      res.once("finish", resolve);
      res.once("close", resolve);
      res.once("error", reject);
      app(req as never, res as never, (err?: unknown) => {
        if (err) {
          reject(err);
        } else {
          resolve();
        }
      });
    });
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : String(err);
    console.error("[Vercel API Request Error]", redactSecrets(rawMsg));
    sendJsonError(res, 500, rawMsg);
  }
}
