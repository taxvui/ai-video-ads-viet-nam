import fs from "node:fs";
import {
  backupDatabase,
  checkDatabaseIntegrity,
  closeDatabase,
} from "../db";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(2)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function main(): void {
  let exitCode = 0;
  try {
    console.log("Đang tạo bản sao lưu cơ sở dữ liệu SQLite...");
    const backupPath = backupDatabase("manual");
    const backupSizeBytes = fs.existsSync(backupPath)
      ? fs.statSync(backupPath).size
      : 0;

    console.log("Đang kiểm tra tính toàn vẹn cơ sở dữ liệu...");
    const integrity = checkDatabaseIntegrity();

    console.log("\n========================================================");
    console.log("  KẾT QUẢ SAO LƯU CƠ SỞ DỮ LIỆU - AI VIDEO ADS VIỆT NAM");
    console.log("========================================================");
    console.log(`Tệp sao lưu      : ${backupPath}`);
    console.log(`Kích thước backup: ${formatBytes(backupSizeBytes)}`);
    console.log(`Kích thước DB gốc: ${formatBytes(integrity.dbSizeBytes)}`);
    console.log(`Chế độ journal   : ${integrity.journalMode}`);
    console.log(
      `Toàn vẹn (check) : ${integrity.ok ? "HỢP LỆ (OK)" : "LỖI"} - ${integrity.result}`
    );
    console.log("========================================================\n");

    if (!integrity.ok) {
      console.error("CẢNH BÁO: Kiểm tra toàn vẹn cơ sở dữ liệu thất bại!");
      exitCode = 1;
    }
  } catch (err) {
    console.error(
      "Lỗi khi sao lưu cơ sở dữ liệu:",
      err instanceof Error ? err.message : err
    );
    exitCode = 1;
  } finally {
    closeDatabase();
  }

  process.exit(exitCode);
}

main();
