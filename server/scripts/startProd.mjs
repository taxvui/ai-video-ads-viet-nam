import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

const ROOT_DIR = path.resolve(import.meta.dirname, "..", "..");
const ENV_PATH = path.join(ROOT_DIR, ".env");

// Nạp tệp .env cục bộ nếu tồn tại (không ghi đè biến môi trường đã đặt từ hệ điều hành / Docker)
if (fs.existsSync(ENV_PATH)) {
  const raw = fs.readFileSync(ENV_PATH, "utf8");
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx <= 0) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    if (!key || process.env[key] !== undefined) continue;
    let val = trimmed.slice(eqIdx + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    process.env[key] = val;
  }
}

process.env.NODE_ENV = process.env.NODE_ENV || "production";

const serverEntry = path.join(ROOT_DIR, "server", "index.ts");
const tsxBin = path.join(
  ROOT_DIR,
  "node_modules",
  "tsx",
  "dist",
  "cli.mjs"
);

const child = spawn(process.execPath, [tsxBin, serverEntry], {
  stdio: "inherit",
  env: process.env,
});

for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => {
    if (!child.killed) {
      child.kill(sig);
    }
  });
}

child.on("exit", (code, signal) => {
  if (signal) {
    process.exit(0);
  }
  process.exit(code ?? 0);
});
