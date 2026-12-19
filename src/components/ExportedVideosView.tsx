import React, { useState } from "react";
import { Download, Film, ShieldCheck } from "lucide-react";
import type { ExportedVideoRecord, NavSectionId } from "@shared/types";
import { IPhoneVideoPreview } from "./IPhoneVideoPreview";

interface ExportedVideosViewProps {
  exports: ExportedVideoRecord[];
  onNavigate: (section: NavSectionId) => void;
}

function formatFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 KB";
  const mb = bytes / (1024 * 1024);
  if (mb >= 1) return `${mb.toFixed(2)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

export const ExportedVideosView: React.FC<ExportedVideosViewProps> = ({
  exports,
  onNavigate,
}) => {
  const [subToggleById, setSubToggleById] = useState<Record<string, boolean>>({});

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl sm:text-2xl font-extrabold text-white">
          Kho Video MP4 Đã Xuất & Xác Thực Bảo Toàn Logo
        </h2>
        <p className="text-xs sm:text-sm text-slate-400 mt-1">
          Xem trước trên khung iPhone chuẩn kích thước tỷ lệ từng nền tảng, bật/tắt phụ đề trực tiếp và tải tệp MP4 đã kiểm định SHA-256 Logo gốc.
        </p>
      </div>

      {exports.length === 0 ? (
        <div className="p-8 sm:p-12 rounded-3xl bg-slate-900 border border-slate-800 text-center space-y-3">
          <Film className="w-10 h-10 text-slate-600 mx-auto" />
          <p className="text-sm text-slate-300 font-semibold">
            Chưa có video MP4 hoàn chỉnh nào được xuất.
          </p>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            Ứng dụng không tạo video giả lập khi chưa kết nối API. Sau khi kết nối khóa API tại Cài đặt tài khoản và hoàn tất tiến trình tạo video, các bản xuất MP4 sẽ xuất hiện tại đây.
          </p>
          <button
            type="button"
            onClick={() => onNavigate("tao-video-moi")}
            className="px-5 py-2.5 rounded-xl bg-amber-500 text-slate-950 font-extrabold text-xs cursor-pointer"
          >
            Tạo video quảng cáo mới
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {exports.map((exp) => {
            const subsOn =
              subToggleById[exp.id] ?? (exp.subtitlesEnabled !== false);
            const activeDownloadUrl =
              !subsOn && exp.cleanPreviewVideoUrl
                ? exp.cleanPreviewVideoUrl
                : exp.videoUrl;

            return (
              <div
                key={exp.id}
                className="rounded-2xl bg-slate-900 border border-slate-800 p-4 flex flex-col justify-between space-y-4"
              >
                <IPhoneVideoPreview
                  compact
                  platformId={exp.platformId}
                  videoUrl={exp.videoUrl}
                  cleanPreviewVideoUrl={exp.cleanPreviewVideoUrl}
                  brandTitle={exp.projectTitle}
                  subtitles={exp.subtitles || []}
                  subtitlesEnabled={subsOn}
                  onToggleSubtitles={
                    exp.cleanPreviewVideoUrl
                      ? (next) =>
                          setSubToggleById((prev) => ({
                            ...prev,
                            [exp.id]: next,
                          }))
                      : undefined
                  }
                  subtitleFontSize={exp.subtitleFontSize || 40}
                />

                <div className="space-y-3 pt-1 border-t border-slate-800">
                  <div>
                    <div className="text-[11px] font-bold text-amber-400">
                      {exp.platformLabel}
                    </div>
                    <h3 className="text-sm font-bold text-white mt-0.5 truncate">
                      {exp.projectTitle}
                    </h3>
                    <div className="text-xs text-slate-400 mt-1">
                      Độ phân giải: {exp.width} × {exp.height} •{" "}
                      {exp.durationSec} giây • {formatFileSize(exp.fileSizeBytes)}
                    </div>
                  </div>

                  {exp.logoIntegrity?.verified && (
                    <div className="p-2.5 rounded-xl bg-emerald-950/30 border border-emerald-500/30 text-[11px] text-emerald-300 flex items-center gap-2">
                      <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                      <span>
                        Đã kiểm định bảo toàn Logo gốc (
                        {exp.logoIntegrity.pixelFidelityScore}%)
                      </span>
                    </div>
                  )}

                  <a
                    href={activeDownloadUrl}
                    download={`${exp.projectId}_${exp.platformId}_${
                      subsOn ? "co-phu-de" : "khong-phu-de"
                    }.mp4`}
                    className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs flex items-center justify-center gap-2 transition"
                  >
                    <Download className="w-4 h-4" />
                    <span>
                      {subsOn
                        ? "Tải MP4 chất lượng cao (Có phụ đề)"
                        : "Tải MP4 chất lượng cao (Không phụ đề)"}
                    </span>
                  </a>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
