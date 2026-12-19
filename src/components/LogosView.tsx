import React, { useState } from "react";
import {
  CheckCircle2,
  Lock,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
} from "lucide-react";
import { LOGO_POSITIONS } from "@shared/catalogs";
import type {
  BrandLogo,
  ExportPlatformPresetId,
  LogoPositionPreset,
} from "@shared/types";
import { api } from "../api";
import { IPhoneVideoPreview } from "./IPhoneVideoPreview";

interface LogosViewProps {
  logos: BrandLogo[];
  onRefresh: () => Promise<void>;
}

const STRICT_LOGO_RULES = [
  "Không vẽ lại hoặc tái tạo logo bằng AI",
  "Không thiết kế lại hoặc cách điệu biểu tượng",
  "Không thay đổi kiểu chữ hoặc sửa nội dung chữ",
  "Không thay đổi màu sắc gốc và độ trong suốt",
  "Không kéo giãn, bóp méo hoặc cắt mất chi tiết",
  "Ghép trực tiếp từ tệp gốc bằng lớp đồ họa độc lập",
  "Khóa tỷ lệ chiều rộng và chiều cao (chỉ sai số làm tròn điểm ảnh)",
  "Chặn xuất video nếu kiểm định sau dựng phát hiện biến dạng",
];

export const LogosView: React.FC<LogosViewProps> = ({ logos, onRefresh }) => {
  const [name, setName] = useState("");
  const [brandName, setBrandName] = useState("");
  const [defaultPosition, setDefaultPosition] =
    useState<LogoPositionPreset>("tren-phai");
  const [defaultScalePercent, setDefaultScalePercent] = useState(16);
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  const [previewLogoId, setPreviewLogoId] = useState<string>(logos[0]?.id || "");
  const [simPosition, setSimPosition] = useState<LogoPositionPreset>("tren-phai");
  const [simScale, setSimScale] = useState(18);
  const [simPlatformId, setSimPlatformId] =
    useState<ExportPlatformPresetId>("tiktok-9-16");
  const [simSubtitlesOn, setSimSubtitlesOn] = useState(true);

  const activeLogo =
    logos.find((l) => l.id === previewLogoId) || logos[0] || null;

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!logoFile) {
      setErrorMsg("Vui lòng chọn tệp logo gốc từ máy tính (PNG nền trong suốt, SVG, WebP, JPG).");
      return;
    }
    setUploading(true);
    setErrorMsg("");
    try {
      const fd = new FormData();
      fd.append("logo", logoFile);
      fd.append("name", name || logoFile.name);
      fd.append("brandName", brandName || "Thương hiệu");
      fd.append("defaultPosition", defaultPosition);
      fd.append("defaultScalePercent", String(defaultScalePercent));

      const res = await api.uploadLogo(fd);
      setName("");
      setBrandName("");
      setLogoFile(null);
      setPreviewLogoId(res.logo.id);
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Lỗi tải logo gốc.");
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-extrabold mb-2">
          <ShieldCheck className="w-3.5 h-3.5" />
          <span>CHẾ ĐỘ BẢO TOÀN LOGO TUYỆT ĐỐI (ƯU TIÊN CAO NHẤT)</span>
        </div>
        <h2 className="text-2xl font-extrabold text-white">
          Kho lưu trữ & Kiểm định Logo thương hiệu gốc
        </h2>
        <p className="text-sm text-slate-400 mt-1">
          Tệp logo gốc được lưu trữ độc lập, tách rời hoàn toàn khỏi AI tạo video và chỉ được chèn bằng lớp đồ họa riêng biệt sau khi tạo video xong.
        </p>
      </div>

      {/* Bảng 8 cam kết kỹ thuật bắt buộc Mục VI */}
      <div className="p-5 rounded-2xl bg-emerald-950/25 border border-emerald-500/30">
        <div className="text-xs font-extrabold text-emerald-300 uppercase tracking-wider mb-3 flex items-center gap-2">
          <Lock className="w-4 h-4" />
          <span>Quy chuẩn kỹ thuật bảo toàn nguyên bản đang kích hoạt</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
          {STRICT_LOGO_RULES.map((rule) => (
            <div
              key={rule}
              className="flex items-start gap-2 text-xs text-slate-200 bg-slate-900/75 p-2.5 rounded-xl border border-slate-800"
            >
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <span>{rule}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Biểu mẫu tải tệp Logo gốc */}
        <form
          onSubmit={handleUpload}
          className="lg:col-span-7 p-6 rounded-2xl bg-slate-900 border border-slate-800 space-y-4"
        >
          <h3 className="text-base font-bold text-white">
            Tải tệp Logo gốc vào Kho Bảo Toàn
          </h3>

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-xs text-rose-200 flex items-center gap-2">
              <ShieldAlert className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Tên nhận diện logo
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ví dụ: Logo chính thức nền trong suốt"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Tên thương hiệu
              </label>
              <input
                type="text"
                value={brandName}
                onChange={(e) => setBrandName(e.target.value)}
                placeholder="Ví dụ: Phúc An Tea"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Vị trí đặt mặc định trên video
              </label>
              <select
                value={defaultPosition}
                onChange={(e) =>
                  setDefaultPosition(e.target.value as LogoPositionPreset)
                }
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
              >
                {LOGO_POSITIONS.filter((p) => p.id !== "tuy-chinh").map((pos) => (
                  <option key={pos.id} value={pos.id}>
                    {pos.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Kích thước mặc định: {defaultScalePercent}% (Khóa tỷ lệ gốc)
              </label>
              <input
                type="range"
                min={6}
                max={28}
                value={defaultScalePercent}
                onChange={(e) => setDefaultScalePercent(Number(e.target.value))}
                className="w-full accent-emerald-400 mt-2"
              />
            </div>
          </div>

          <label className="p-5 rounded-2xl bg-slate-950 border-2 border-dashed border-emerald-500/40 hover:border-emerald-400 flex flex-col items-center justify-center gap-2 cursor-pointer transition">
            <Upload className="w-6 h-6 text-emerald-400" />
            <span className="text-sm font-bold text-white">
              {logoFile
                ? `Đã chọn tệp gốc: ${logoFile.name}`
                : "Nhấn chọn tệp Logo gốc (Hỗ trợ PNG nền trong suốt, SVG, WebP, JPG)"}
            </span>
            <span className="text-xs text-slate-400">
              Hệ thống tự động ghi nhận mã băm SHA-256, kênh trong suốt và khóa cứng tỷ lệ rộng × cao
            </span>
            <input
              type="file"
              accept=".png,.svg,.webp,.jpg,.jpeg,image/png,image/svg+xml,image/webp,image/jpeg"
              className="hidden"
              onChange={(e) => setLogoFile(e.target.files?.[0] || null)}
            />
          </label>

          <button
            type="submit"
            disabled={uploading}
            className="w-full py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs tracking-wide transition cursor-pointer disabled:opacity-50"
          >
            {uploading
              ? "Đang lưu trữ & tính mã kiểm định SHA-256..."
              : "LƯU TỆP LOGO GỐC VÀO KHO ĐỘC LẬP"}
          </button>
        </form>

        {/* Bàn mô phỏng lớp phủ đồ họa khóa tỷ lệ */}
        <div className="lg:col-span-5 p-6 rounded-2xl bg-slate-900 border border-slate-800 space-y-4">
          <h3 className="text-base font-bold text-white">
            Mô phỏng lớp phủ Logo khóa cứng tỷ lệ
          </h3>

          {activeLogo ? (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                    Chọn logo kiểm tra
                  </label>
                  <select
                    value={activeLogo.id}
                    onChange={(e) => setPreviewLogoId(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white"
                  >
                    {logos.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                    Vị trí lớp phủ
                  </label>
                  <select
                    value={simPosition}
                    onChange={(e) =>
                      setSimPosition(e.target.value as LogoPositionPreset)
                    }
                    className="w-full px-2.5 py-1.5 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white"
                  >
                    {LOGO_POSITIONS.filter((p) => p.id !== "tuy-chinh").map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <div className="flex justify-between text-xs text-slate-300 mb-1">
                  <span>Độ lớn logo: {simScale}% bề ngang khung</span>
                  <span className="text-emerald-400 font-bold">
                    Tỷ lệ khóa: {activeLogo.aspectRatio.toFixed(3)} : 1
                  </span>
                </div>
                <input
                  type="range"
                  min={8}
                  max={30}
                  value={simScale}
                  onChange={(e) => setSimScale(Number(e.target.value))}
                  className="w-full accent-emerald-400"
                />
              </div>

              {/* Khung mô phỏng thực tế trên iPhone chuẩn kích thước tỷ lệ */}
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: "tiktok-9-16", label: "9:16 Dọc" },
                    { id: "facebook-feed-4-5", label: "4:5 Bảng tin" },
                    { id: "facebook-feed-1-1", label: "1:1 Vuông" },
                    { id: "youtube-16-9", label: "16:9 Ngang" },
                  ] as Array<{ id: ExportPlatformPresetId; label: string }>
                ).map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setSimPlatformId(item.id)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                      simPlatformId === item.id
                        ? "bg-emerald-500 text-slate-950"
                        : "bg-slate-950 border border-slate-800 text-slate-300"
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>

              <IPhoneVideoPreview
                compact
                platformId={simPlatformId}
                brandTitle={activeLogo.brandName || activeLogo.name}
                logo={activeLogo}
                logoEnabled={true}
                logoPosition={simPosition}
                logoScalePercent={simScale}
                subtitles={[
                  {
                    id: "sim-sub-1",
                    sceneIndex: 0,
                    startSec: 0,
                    endSec: 5,
                    text: "Xem trước tỷ lệ Logo gốc & phụ đề hiển thị thực tế trên iPhone",
                  },
                ]}
                subtitlesEnabled={simSubtitlesOn}
                onToggleSubtitles={setSimSubtitlesOn}
              />

              <div className="text-[11px] text-slate-300 bg-slate-950 p-3 rounded-xl border border-slate-800 space-y-1">
                <div>
                  <span className="text-slate-400">Kích thước gốc:</span>{" "}
                  <strong>
                    {activeLogo.width} × {activeLogo.height} điểm ảnh
                  </strong>{" "}
                  •{" "}
                  <span className="text-emerald-300 font-semibold">
                    {activeLogo.hasAlpha ? "Có kênh nền trong suốt" : "Ảnh nền đặc"}
                  </span>
                </div>
                <div className="truncate">
                  <span className="text-slate-400">Mã toàn vẹn SHA-256:</span>{" "}
                  <code className="text-amber-300">{activeLogo.sha256Hash}</code>
                </div>
                <div>
                  <span className="text-slate-400">Chữ ký màu gốc:</span>{" "}
                  <code className="text-sky-300">{activeLogo.colorSignature}</code>
                </div>
              </div>
            </>
          ) : (
            <div className="text-xs text-slate-400 py-10 text-center">
              Chưa có logo nào trong kho lưu trữ.
            </div>
          )}
        </div>
      </div>

      {/* Danh sách tệp Logo gốc đã lưu */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {logos.map((lg) => (
          <div
            key={lg.id}
            onClick={() => setPreviewLogoId(lg.id)}
            className={`p-4 rounded-2xl bg-slate-900 border transition cursor-pointer flex items-center justify-between gap-4 ${
              activeLogo?.id === lg.id
                ? "border-emerald-500/60 shadow-lg shadow-emerald-500/10"
                : "border-slate-800 hover:border-slate-700"
            }`}
          >
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="w-20 h-14 rounded-xl bg-slate-950 border border-slate-800 p-2 flex items-center justify-center shrink-0">
                <img
                  src={lg.overlayReadyPngUrl}
                  alt={lg.name}
                  className="max-w-full max-h-full object-contain"
                />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-bold text-white truncate">{lg.name}</div>
                <div className="text-xs text-emerald-400 font-medium">
                  {lg.brandName} • {lg.width}×{lg.height} ({lg.mimeType.includes("svg") ? "SVG gốc" : "PNG gốc"})
                </div>
                <div className="text-[10px] text-slate-500 truncate mt-0.5">
                  SHA-256: {lg.sha256Hash.slice(0, 20)}...
                </div>
              </div>
            </div>

            <button
              type="button"
              title="Xóa logo khỏi kho"
              onClick={async (e) => {
                e.stopPropagation();
                await api.deleteLogo(lg.id);
                await onRefresh();
              }}
              className="p-2 rounded-xl bg-slate-800 hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 shrink-0 cursor-pointer"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
};
