import fs from "node:fs";
import path from "node:path";

export const ROOT_DIR = path.resolve(import.meta.dirname, "..");
export const STORAGE_DIR = path.join(ROOT_DIR, "storage");

export const DIRS = {
  db: path.join(STORAGE_DIR, "db"),
  logosOriginals: path.join(STORAGE_DIR, "logos", "originals"),
  logosOverlayReady: path.join(STORAGE_DIR, "logos", "overlay_ready"),
  logosVerification: path.join(STORAGE_DIR, "logos", "verification"),
  uploadsProducts: path.join(STORAGE_DIR, "uploads", "products"),
  uploadsCharacters: path.join(STORAGE_DIR, "uploads", "characters"),
  uploadsOutfits: path.join(STORAGE_DIR, "uploads", "outfits"),
  seedsCharacters: path.join(STORAGE_DIR, "seeds", "characters"),
  seedsOutfits: path.join(STORAGE_DIR, "seeds", "outfits"),
  seedsTemplates: path.join(STORAGE_DIR, "seeds", "templates"),
  seedsProducts: path.join(STORAGE_DIR, "seeds", "products"),
  seedsLogos: path.join(STORAGE_DIR, "seeds", "logos"),
  seedsMusic: path.join(STORAGE_DIR, "seeds", "music"),
  generatedVoices: path.join(STORAGE_DIR, "generated", "voices"),
  generatedScenes: path.join(STORAGE_DIR, "generated", "scenes"),
  generatedCompositedRaw: path.join(STORAGE_DIR, "generated", "composited_no_logo"),
  generatedExports: path.join(STORAGE_DIR, "generated", "exports"),
  temp: path.join(STORAGE_DIR, "temp"),
};

export function ensureStorageDirs(): void {
  for (const dir of Object.values(DIRS)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

export function toStoragePublicUrl(absPath: string): string {
  const rel = path.relative(STORAGE_DIR, absPath).split(path.sep).join("/");
  return `/storage/${rel}`;
}
