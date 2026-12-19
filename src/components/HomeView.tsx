import React from "react";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clapperboard,
  Mic,
  Play,
  ShieldCheck,
  Sparkles,
  Users,
} from "lucide-react";
import { APP_NAME, APP_SLOGAN } from "@shared/catalogs";
import type {
  AccountSettingsPublic,
  NavSectionId,
  VideoProject,
  VideoTemplate,
} from "@shared/types";

interface HomeViewProps {
  settings: AccountSettingsPublic | null;
  templates: VideoTemplate[];
  projects: VideoProject[];
  characterCount: number;
  outfitCount: number;
  logoCount: number;
  onQuickCreate: () => void;
  onFullCreate: () => void;
  onUseTemplate: (templateId: string) => void;
  onNavigate: (section: NavSectionId) => void;
  onOpenProject: (projectId: string) => void;
}

const TARGET_AUDIENCES = [
  "Chủ cửa hàng",
  "Doanh nghiệp vừa và nhỏ",
  "Nhà bán hàng trực tuyến",
  "Kinh doanh mỹ phẩm",
  "Nhà hàng, cà phê, trà sữa",
  "Người sáng tạo nội dung",
  "Đơn vị quảng cáo & tiếp thị",
];

export const HomeView: React.FC<HomeViewProps> = ({
  settings,
  templates,
  projects,
  characterCount,
  outfitCount,
  logoCount,
  onQuickCreate,
  onFullCreate,
  onUseTemplate,
  onNavigate,
  onOpenProject,
}) => {
  const anyVideoConnected = Boolean(
    settings?.providers.some(
      (p) => (p.id === "gemini" || p.id === "kling") && p.configured
    )
  );

  return (
    <div className="space-y-5 sm:space-y-7">
      {/* Banner chính */}
      <section className="relative overflow-hidden rounded-2xl sm:rounded-3xl border border-amber-500/25 bg-gradient-to-br from-slate-900 via-slate-900 to-amber-950/40 p-5 sm:p-7 lg:p-9 shadow-2xl">
        <div className="max-w-3xl space-y-3.5 sm:space-y-4">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-500/15 border border-amber-400/30 text-amber-300 text-[11px] sm:text-xs font-bold">
            <Sparkles className="w-3.5 h-3.5 shrink-0" />
            <span>Nền tảng Video Quảng Cáo AI chuyên biệt cho thị trường Việt Nam</span>
          </div>

          <h2 className="text-2xl sm:text-3xl lg:text-4xl font-extrabold text-white tracking-tight">
            {APP_NAME}
          </h2>
          <p className="text-base sm:text-lg text-amber-200/95 font-medium">
            {APP_SLOGAN}
          </p>
          <p className="text-sm text-slate-300 leading-relaxed">
            Chỉ cần tải ảnh sản phẩm, chọn nhân vật Việt Nam, chọn mẫu quảng cáo và nhập vài dòng mô tả.
            Hệ thống AI tự động biên kịch tiếng Việt, thu âm giọng đọc <strong className="text-white">Nữ miền Bắc</strong> tự nhiên,
            thiết lập góc quay điện ảnh và ghép <strong className="text-emerald-300">Logo gốc (đúng tệp tải lên, không vẽ lại bằng AI)</strong> lên video MP4 hoàn chỉnh.
          </p>

          <div className="flex flex-wrap gap-2 pt-1">
            {TARGET_AUDIENCES.map((aud) => (
              <span
                key={aud}
                className="px-2.5 py-1 rounded-lg bg-slate-800/90 border border-slate-700/70 text-xs text-slate-200"
              >
                {aud}
              </span>
            ))}
          </div>

          <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-3 pt-2 sm:pt-3">
            <button
              type="button"
              onClick={onQuickCreate}
              className="w-full sm:w-auto justify-center px-6 py-3.5 rounded-2xl bg-gradient-to-r from-amber-400 via-amber-500 to-orange-500 hover:from-amber-300 hover:to-orange-400 text-slate-950 font-extrabold text-sm shadow-xl shadow-amber-500/25 flex items-center gap-2.5 transition cursor-pointer"
            >
              <Sparkles className="w-4 h-4 shrink-0" />
              <span>TẠO VIDEO QUẢNG CÁO NGAY</span>
            </button>

            <button
              type="button"
              onClick={onFullCreate}
              className="w-full sm:w-auto justify-center px-5 py-3.5 rounded-2xl bg-slate-800 hover:bg-slate-700 text-white font-semibold text-sm border border-slate-700 flex items-center gap-2 transition cursor-pointer"
            >
              <Clapperboard className="w-4 h-4 text-amber-400 shrink-0" />
              <span>Quy trình chuyên sâu 12 bước</span>
            </button>
          </div>
        </div>
      </section>

      {/* Thông báo trạng thái kết nối API minh bạch theo đúng Mục XV */}
      {!anyVideoConnected ? (
        <section className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
            <div>
              <h3 className="text-sm font-bold text-amber-200">
                Trạng thái API Tạo Video & Giọng Đọc AI: Chưa kết nối khóa API
              </h3>
              <p className="text-xs text-amber-100/85 mt-0.5 leading-relaxed">
                Ứng dụng hoạt động thực tế, không giả lập video hoàn thành khi chưa có API. Bạn đã có thể quản lý sản phẩm,
                kiểm định logo gốc, chọn nhân vật và soạn kịch bản ngay; khi cần kết xuất video AI thực tế, hãy nhập khóa API bảo mật tại máy chủ.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate("cai-dat-tai-khoan")}
            className="shrink-0 px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs transition cursor-pointer"
          >
            Kết nối API ngay
          </button>
        </section>
      ) : (
        <section className="rounded-2xl border border-emerald-500/35 bg-emerald-500/10 p-4 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
            <p className="text-xs sm:text-sm text-emerald-200 font-medium">
              Máy chủ đã kết nối sẵn sàng với hệ thống AI tạo video tham chiếu & giọng đọc tiếng Việt tự nhiên.
            </p>
          </div>
          <span className="text-xs font-bold text-emerald-300 px-3 py-1 rounded-full bg-emerald-500/20">
            Hoạt động trực tuyến
          </span>
        </section>
      )}

      {/* 4 Trụ cột tiêu chuẩn chất lượng */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3.5 sm:gap-4">
        <div
          onClick={() => onNavigate("quan-ly-logo")}
          className="p-5 rounded-2xl bg-slate-900/90 border border-slate-800 hover:border-emerald-500/40 transition cursor-pointer"
        >
          <div className="w-10 h-10 rounded-xl bg-emerald-500/15 text-emerald-400 flex items-center justify-center mb-3">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div className="text-xs font-bold text-emerald-400 uppercase tracking-wider">
            Ưu tiên tuyệt đối ({logoCount} logo đã lưu)
          </div>
          <h3 className="text-base font-bold text-white mt-1">Bảo toàn Logo gốc & kiểm định nhiều khung hình</h3>
          <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
            Không vẽ lại bằng AI. Ghép trực tiếp từ tệp gốc bằng lớp đồ họa riêng, khóa tỷ lệ và kiểm định mã băm SHA-256 sau khi dựng.
          </p>
        </div>

        <div
          onClick={() => onNavigate("giong-doc-ai")}
          className="p-5 rounded-2xl bg-slate-900/90 border border-slate-800 hover:border-amber-500/40 transition cursor-pointer"
        >
          <div className="w-10 h-10 rounded-xl bg-amber-500/15 text-amber-400 flex items-center justify-center mb-3">
            <Mic className="w-5 h-5" />
          </div>
          <div className="text-xs font-bold text-amber-400 uppercase tracking-wider">
            10 Giọng đọc 3 miền
          </div>
          <h3 className="text-base font-bold text-white mt-1">Mặc định Nữ miền Bắc</h3>
          <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
            Phát âm chuẩn giá tiền, phần trăm, đơn vị đo lường và tên thương hiệu. Nghe thử trực tiếp trước khi xuất video.
          </p>
        </div>

        <div
          onClick={() => onNavigate("thu-vien-nhan-vat")}
          className="p-5 rounded-2xl bg-slate-900/90 border border-slate-800 hover:border-sky-500/40 transition cursor-pointer"
        >
          <div className="w-10 h-10 rounded-xl bg-sky-500/15 text-sky-400 flex items-center justify-center mb-3">
            <Users className="w-5 h-5" />
          </div>
          <div className="text-xs font-bold text-sky-400 uppercase tracking-wider">
            {characterCount} Nhân vật • {outfitCount} Trang phục
          </div>
          <h3 className="text-base font-bold text-white mt-1">Giữ đồng nhất khuôn mặt</h3>
          <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
            Khóa nhận diện gương mặt nhân vật, trang phục và bao bì sản phẩm xuyên suốt mọi phân cảnh quảng cáo.
          </p>
        </div>

        <div
          onClick={() => onNavigate("kho-mau-quang-cao")}
          className="p-5 rounded-2xl bg-slate-900/90 border border-slate-800 hover:border-purple-500/40 transition cursor-pointer"
        >
          <div className="w-10 h-10 rounded-xl bg-purple-500/15 text-purple-400 flex items-center justify-center mb-3">
            <Play className="w-5 h-5" />
          </div>
          <div className="text-xs font-bold text-purple-400 uppercase tracking-wider">
            {templates.length} Mẫu quảng cáo sẵn sàng
          </div>
          <h3 className="text-base font-bold text-white mt-1">Xuất đa nền tảng Việt Nam</h3>
          <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
            Chuẩn hóa khung hình cho TikTok (9:16), Facebook (9:16, 4:5, 1:1), Instagram và YouTube (16:9) không méo hình.
          </p>
        </div>
      </section>

      {/* Kho mẫu quảng cáo nổi bật */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-lg font-bold text-white">Mẫu quảng cáo nổi bật theo ngành hàng</h3>
            <p className="text-xs text-slate-400">
              Chọn một mẫu có sẵn kịch bản, góc quay và gợi ý giọng đọc tiếng Việt để bắt đầu ngay
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate("kho-mau-quang-cao")}
            className="text-xs font-bold text-amber-400 hover:text-amber-300 flex items-center gap-1 cursor-pointer"
          >
            <span>Xem tất cả {templates.length} mẫu</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {templates.slice(0, 6).map((tpl) => (
            <div
              key={tpl.id}
              className="group rounded-2xl bg-slate-900 border border-slate-800 overflow-hidden hover:border-amber-500/40 transition flex flex-col"
            >
              <div className="aspect-[16/10] bg-slate-800 relative overflow-hidden">
                <img
                  src={tpl.previewImageUrl}
                  alt={tpl.name}
                  className="w-full h-full object-cover group-hover:scale-105 transition duration-300"
                />
              </div>
              <div className="p-4 flex-1 flex flex-col justify-between space-y-3">
                <div>
                  <div className="flex items-center justify-between text-[11px] text-amber-300 font-semibold">
                    <span>{tpl.groupLabel} • {tpl.subCategory}</span>
                    <span>{tpl.suggestedDurationSec} giây</span>
                  </div>
                  <h4 className="text-sm font-bold text-white mt-1">{tpl.name}</h4>
                  <p className="text-xs text-slate-400 mt-1 line-clamp-2">{tpl.description}</p>
                </div>
                <button
                  type="button"
                  onClick={() => onUseTemplate(tpl.id)}
                  className="w-full py-2 rounded-xl bg-slate-800 hover:bg-amber-500 hover:text-slate-950 text-slate-200 font-bold text-xs transition cursor-pointer"
                >
                  Sử dụng mẫu quảng cáo này
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Dự án tạo video gần đây */}
      {projects.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-lg font-bold text-white">Dự án tạo video gần đây</h3>
            <button
              type="button"
              onClick={() => onNavigate("lich-su-tao-video")}
              className="text-xs font-bold text-amber-400 hover:text-amber-300 cursor-pointer"
            >
              Quản lý toàn bộ lịch sử
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {projects.slice(0, 4).map((prj) => (
              <div
                key={prj.id}
                onClick={() => onOpenProject(prj.id)}
                className="p-4 rounded-2xl bg-slate-900 border border-slate-800 hover:border-slate-700 flex items-center justify-between gap-4 cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="text-sm font-bold text-white truncate">{prj.title}</div>
                  <div className="text-xs text-slate-400 mt-0.5 truncate">
                    {prj.currentStepMessage}
                  </div>
                </div>
                <span className="shrink-0 px-2.5 py-1 rounded-full text-[11px] font-bold bg-slate-800 text-amber-300">
                  {prj.progressPercent}%
                </span>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
};
