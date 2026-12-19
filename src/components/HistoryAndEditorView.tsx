import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  Captions,
  CaptionsOff,
  CheckCircle2,
  Download,
  Edit3,
  Layers,
  Music,
  RefreshCw,
  Save,
  ShieldCheck,
  Sliders,
  Trash2,
} from "lucide-react";
import {
  CAMERA_ANGLES,
  EXPORT_PLATFORMS,
  LOGO_POSITIONS,
  VISUAL_EFFECTS,
} from "@shared/catalogs";
import type {
  AICharacter,
  BackgroundMusicTrack,
  BrandLogo,
  CameraAngleId,
  ExportPlatformPresetId,
  LogoPositionPreset,
  NavSectionId,
  ProductItem,
  ProjectJobStatus,
  SubtitleItem,
  VideoProject,
  VideoProviderId,
  VideoScene,
  VietnameseVoice,
  VisualEffectId,
  VoiceSyncMode,
} from "@shared/types";
import { api } from "../api";
import { IPhoneVideoPreview } from "./IPhoneVideoPreview";

interface HistoryAndEditorViewProps {
  projects: VideoProject[];
  products?: ProductItem[];
  characters?: AICharacter[];
  logos: BrandLogo[];
  voices: VietnameseVoice[];
  musicTracks: BackgroundMusicTrack[];
  selectedProjectId: string | null;
  onSelectProject: (id: string | null) => void;
  onRefresh: () => Promise<void>;
  onNavigate: (section: NavSectionId) => void;
}

const STATUS_LABELS: Record<ProjectJobStatus, { label: string; badgeClass: string }> = {
  nhap: {
    label: "Bản nháp",
    badgeClass: "bg-slate-800 text-slate-300",
  },
  "trong-hang-doi": {
    label: "Trong hàng đợi xử lý",
    badgeClass: "bg-sky-500/20 text-sky-300 border border-sky-500/30",
  },
  "dang-viet-kich-ban": {
    label: "AI đang viết kịch bản",
    badgeClass: "bg-amber-500/20 text-amber-300 border border-amber-500/30",
  },
  "dang-tao-giong-doc": {
    label: "Đang tạo giọng đọc tiếng Việt",
    badgeClass: "bg-amber-500/20 text-amber-300 border border-amber-500/30",
  },
  "dang-tao-canh-video": {
    label: "Đang kết xuất cảnh video AI",
    badgeClass: "bg-purple-500/20 text-purple-300 border border-purple-500/30",
  },
  "dang-ghep-logo-va-dung-phim": {
    label: "Đang dựng phim & ghép phụ đề",
    badgeClass: "bg-indigo-500/20 text-indigo-300 border border-indigo-500/30",
  },
  "dang-kiem-dinh-logo": {
    label: "Đang kiểm định bảo toàn Logo gốc",
    badgeClass: "bg-emerald-500/20 text-emerald-300 border border-emerald-500/30",
  },
  "hoan-thanh": {
    label: "Hoàn thành • Đã xác thực Logo",
    badgeClass: "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40",
  },
  "tam-dung-chua-ket-noi-api": {
    label: "Chờ kết nối API thực tế",
    badgeClass: "bg-amber-500/20 text-amber-200 border border-amber-500/40",
  },
  loi: {
    label: "Gặp lỗi • Cho phép thử lại",
    badgeClass: "bg-rose-500/20 text-rose-300 border border-rose-500/40",
  },
};

export const HistoryAndEditorView: React.FC<HistoryAndEditorViewProps> = ({
  projects,
  products = [],
  characters = [],
  logos,
  voices,
  musicTracks,
  selectedProjectId,
  onSelectProject,
  onRefresh,
  onNavigate,
}) => {
  const activeProject =
    projects.find((p) => p.id === selectedProjectId) || projects[0] || null;

  const [scenesEdit, setScenesEdit] = useState<VideoScene[]>([]);
  const [subtitlesEdit, setSubtitlesEdit] = useState<SubtitleItem[]>([]);
  const [subtitlesEnabledEdit, setSubtitlesEnabledEdit] = useState(true);
  const [subtitleFontSize, setSubtitleFontSize] = useState(40);
  const [voiceIdEdit, setVoiceIdEdit] = useState("");
  const [videoProviderEdit, setVideoProviderEdit] =
    useState<VideoProviderId>("gemini-omni");
  const [syncModeEdit, setSyncModeEdit] =
    useState<VoiceSyncMode>("thuyet-minh-tvc");
  const [musicIdEdit, setMusicIdEdit] = useState("");
  const [musicVolEdit, setMusicVolEdit] = useState(22);
  const [logoEnabled, setLogoEnabled] = useState(true);
  const [logoIdEdit, setLogoIdEdit] = useState("");
  const [logoPosEdit, setLogoPosEdit] = useState<LogoPositionPreset>("tren-phai");
  const [logoScaleEdit, setLogoScaleEdit] = useState(16);
  const [showContact, setShowContact] = useState(true);
  const [contactText, setContactText] = useState("");
  const [contactFontSize, setContactFontSize] = useState(44);
  const [showCta, setShowCta] = useState(true);
  const [ctaText, setCtaText] = useState("");
  const [exportPlatformTarget, setExportPlatformTarget] =
    useState<ExportPlatformPresetId>("facebook-feed-4-5");

  const [savingEditor, setSavingEditor] = useState(false);
  const [exportingMulti, setExportingMulti] = useState(false);
  const [statusNotice, setStatusNotice] = useState("");

  useEffect(() => {
    if (!activeProject) return;
    setScenesEdit(activeProject.scenes);
    setSubtitlesEdit(activeProject.subtitles);
    setSubtitlesEnabledEdit(activeProject.subtitlesEnabled !== false);
    setSubtitleFontSize(activeProject.subtitleFontSize || 40);
    setVoiceIdEdit(activeProject.voiceSettings.voiceId);
    setVideoProviderEdit(activeProject.videoProvider || "gemini-omni");
    setSyncModeEdit(activeProject.voiceSettings.syncMode || "thuyet-minh-tvc");
    setMusicIdEdit(activeProject.backgroundMusicId);
    setMusicVolEdit(activeProject.backgroundMusicVolume);
    setLogoEnabled(activeProject.logoOverlay.enabled);
    setLogoIdEdit(activeProject.logoOverlay.logoId);
    setLogoPosEdit(activeProject.logoOverlay.position);
    setLogoScaleEdit(activeProject.logoOverlay.scalePercent);
    setShowContact(activeProject.bannerOverlay.showContactBanner);
    setContactText(activeProject.bannerOverlay.contactText);
    setContactFontSize(activeProject.bannerOverlay.contactFontSize || 44);
    setShowCta(activeProject.bannerOverlay.showCtaButton);
    setCtaText(activeProject.bannerOverlay.ctaButtonText);
  }, [activeProject?.id, activeProject?.updatedAt]);

  const handleSaveEdits = async (recomposeNow: boolean) => {
    if (!activeProject) return;
    setSavingEditor(true);
    setStatusNotice("");
    try {
      await api.updateProjectEditor(activeProject.id, {
        scenes: scenesEdit,
        subtitles: subtitlesEdit,
        subtitlesEnabled: subtitlesEnabledEdit,
        subtitleFontSize,
        videoProvider: videoProviderEdit,
        voiceSettings: {
          ...activeProject.voiceSettings,
          voiceId: voiceIdEdit,
          syncMode: syncModeEdit,
        },
        backgroundMusicId: musicIdEdit,
        backgroundMusicVolume: musicVolEdit,
        logoOverlay: {
          ...activeProject.logoOverlay,
          enabled: logoEnabled,
          logoId: logoIdEdit,
          position: logoPosEdit,
          scalePercent: logoScaleEdit,
        },
        bannerOverlay: {
          ...activeProject.bannerOverlay,
          showContactBanner: showContact,
          contactText,
          contactFontSize,
          showCtaButton: showCta,
          ctaButtonText: ctaText,
        },
        recomposeNow,
      });
      await onRefresh();
      setStatusNotice(
        recomposeNow
          ? "Đã lưu và đưa bản dựng hậu kỳ vào hàng đợi kết xuất & kiểm định Logo gốc!"
          : "Đã lưu cấu hình biên tập dự án!"
      );
    } catch (err) {
      setStatusNotice(
        err instanceof Error ? err.message : "Lỗi lưu chỉnh sửa."
      );
    } finally {
      setSavingEditor(false);
    }
  };

  const handleExportAdditionalPlatform = async () => {
    if (!activeProject) return;
    setExportingMulti(true);
    setStatusNotice("");
    try {
      await api.exportProjectPlatform(activeProject.id, exportPlatformTarget);
      await onRefresh();
      setStatusNotice(
        "Đã xuất thêm phiên bản MP4 đa nền tảng mới & kiểm định bảo toàn Logo thành công! Xem tại mục 'Video đã xuất'."
      );
    } catch (err) {
      setStatusNotice(
        err instanceof Error
          ? err.message
          : "Chưa thể xuất nền tảng phụ khi video gốc chưa hoàn tất."
      );
    } finally {
      setExportingMulti(false);
    }
  };

  const handleToggleSubtitlesInstant = async (nextEnabled: boolean) => {
    setSubtitlesEnabledEdit(nextEnabled);
    if (!activeProject) return;
    try {
      await api.updateProjectEditor(activeProject.id, {
        subtitlesEnabled: nextEnabled,
        recomposeNow: false,
      });
      await onRefresh();
    } catch (err) {
      setSubtitlesEnabledEdit(!nextEnabled);
      setStatusNotice(
        `Lỗi lưu cài đặt phụ đề: ${err instanceof Error ? err.message : "Vui lòng thử lại."}`
      );
    }
  };

  const activeLogoObj = logos.find((l) => l.id === logoIdEdit) || null;
  const activeProductObj =
    products.find((p) => p.id === activeProject?.productId) || null;
  const activeCharObj =
    characters.find((c) => c.id === activeProject?.characterId) || null;

  const isJobRunning = Boolean(
    activeProject &&
      [
        "trong-hang-doi",
        "dang-viet-kich-ban",
        "dang-tao-giong-doc",
        "dang-tao-canh-video",
        "dang-ghep-logo-va-dung-phim",
        "dang-kiem-dinh-logo",
      ].includes(activeProject.status)
  );

  const overlayEditsDirty = Boolean(
    activeProject &&
      (showContact !== activeProject.bannerOverlay.showContactBanner ||
        contactText !== activeProject.bannerOverlay.contactText ||
        contactFontSize !== (activeProject.bannerOverlay.contactFontSize || 44) ||
        showCta !== activeProject.bannerOverlay.showCtaButton ||
        ctaText !== activeProject.bannerOverlay.ctaButtonText ||
        logoEnabled !== activeProject.logoOverlay.enabled ||
        logoIdEdit !== activeProject.logoOverlay.logoId ||
        logoPosEdit !== activeProject.logoOverlay.position ||
        logoScaleEdit !== activeProject.logoOverlay.scalePercent)
  );

  const downloadHref =
    activeProject && !subtitlesEnabledEdit && activeProject.cleanPreviewVideoUrl
      ? activeProject.cleanPreviewVideoUrl
      : activeProject?.finalVideoUrl || "";

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl sm:text-2xl font-extrabold text-white">
          Lịch sử tạo video, Hàng đợi tác vụ & Trình biên tập hậu kỳ
        </h2>
        <p className="text-xs sm:text-sm text-slate-400 mt-1">
          Xem trước trên khung iPhone chuẩn kích thước tỷ lệ, bật/tắt phụ đề tức thời, tạo lại từng cảnh riêng biệt và biên tập vị trí Logo gốc.
        </p>
      </div>

      {projects.length === 0 ? (
        <div className="p-12 rounded-3xl bg-slate-900 border border-slate-800 text-center space-y-3">
          <p className="text-sm text-slate-300 font-semibold">
            Chưa có dự án tạo video nào trong lịch sử.
          </p>
          <button
            type="button"
            onClick={() => onNavigate("tao-video-moi")}
            className="px-5 py-2.5 rounded-xl bg-amber-500 text-slate-950 font-extrabold text-xs cursor-pointer"
          >
            Tạo dự án video đầu tiên ngay
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 sm:gap-6">
          {/* Thanh chọn nhanh dự án vuốt ngang trên Mobile & Tablet (< 1280px) */}
          {projects.length > 1 && (
            <div className="xl:hidden flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
              {projects.map((prj) => {
                const isSelected = activeProject?.id === prj.id;
                return (
                  <button
                    key={prj.id}
                    type="button"
                    onClick={() => onSelectProject(prj.id)}
                    className={`px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap border transition shrink-0 cursor-pointer ${
                      isSelected
                        ? "bg-amber-500 text-slate-950 border-amber-400 shadow"
                        : "bg-slate-900 text-slate-300 border-slate-800"
                    }`}
                  >
                    {prj.title} ({prj.progressPercent}%)
                  </button>
                );
              })}
            </div>
          )}

          {/* Cột danh sách lịch sử dự án (Đầy đủ trên Desktop, gọn dưới cùng trên Mobile nếu cần quản lý xóa) */}
          <div className="order-2 xl:order-1 xl:col-span-4 space-y-3">
            {projects.map((prj) => {
              const st = STATUS_LABELS[prj.status] || STATUS_LABELS.nhap;
              const isSelected = activeProject?.id === prj.id;
              return (
                <div
                  key={prj.id}
                  onClick={() => onSelectProject(prj.id)}
                  className={`p-4 rounded-2xl border transition cursor-pointer space-y-2.5 ${
                    isSelected
                      ? "bg-slate-900 border-amber-500/60 shadow-lg shadow-amber-500/10"
                      : "bg-slate-900/70 border-slate-800 hover:border-slate-700"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="text-sm font-bold text-white truncate">
                        {prj.title}
                      </h3>
                      <div className="text-[11px] text-slate-400 mt-0.5">
                        {prj.durationSec} giây • {prj.scenes.length} cảnh • Chế độ{" "}
                        {prj.creationMode === "nhanh" ? "Tạo nhanh" : "12 bước"}
                      </div>
                    </div>
                    <button
                      type="button"
                      title="Xóa dự án"
                      onClick={async (e) => {
                        e.stopPropagation();
                        if (!window.confirm(`Bạn chắc chắn muốn xóa dự án "${prj.title}"?`)) {
                          return;
                        }
                        try {
                          await api.deleteProject(prj.id);
                          if (selectedProjectId === prj.id) {
                            onSelectProject(null);
                          }
                          await onRefresh();
                        } catch (err) {
                          setStatusNotice(
                            `Lỗi xóa dự án: ${err instanceof Error ? err.message : "Không thể xóa."}`
                          );
                        }
                      }}
                      className="p-1.5 rounded-lg text-slate-500 hover:text-rose-400 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <span
                      className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${st.badgeClass}`}
                    >
                      {st.label}
                    </span>
                    <span className="text-xs font-extrabold text-amber-300">
                      {prj.progressPercent}%
                    </span>
                  </div>

                  <div className="w-full h-1.5 rounded-full bg-slate-800 overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-amber-400 to-emerald-400 transition-all duration-300"
                      style={{ width: `${prj.progressPercent}%` }}
                    />
                  </div>

                  <div className="text-[11px] text-slate-400 truncate">
                    {prj.currentStepMessage}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Cột chi tiết tiến trình & Trình biên tập video hậu kỳ (Mục XIII) */}
          {activeProject && (
            <div className="order-1 xl:order-2 xl:col-span-8 space-y-5">
              {/* Khung trạng thái & thông báo lỗi rõ ràng */}
              <div className="p-4 sm:p-5 rounded-2xl bg-slate-900 border border-slate-800 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h3 className="text-base sm:text-lg font-extrabold text-white">
                      {activeProject.title}
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      Trạng thái hiện tại: {activeProject.currentStepMessage}
                      {activeProject.retryCount > 0
                        ? ` • Số lần tự động thử lại: ${activeProject.retryCount}`
                        : ""}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      value={videoProviderEdit}
                      onChange={async (e) => {
                        const prevProv = videoProviderEdit;
                        const nextProv = e.target.value as VideoProviderId;
                        setVideoProviderEdit(nextProv);
                        try {
                          await api.updateProjectEditor(activeProject.id, {
                            videoProvider: nextProv,
                            recomposeNow: false,
                          });
                          await onRefresh();
                        } catch (err) {
                          setVideoProviderEdit(prevProv);
                          setStatusNotice(
                            `Lỗi đổi mô hình AI: ${err instanceof Error ? err.message : "Vui lòng thử lại."}`
                          );
                        }
                      }}
                      title="Chọn mô hình AI tạo cảnh video cho dự án này"
                      className="w-full sm:w-auto max-w-full px-3 py-2 rounded-xl bg-slate-950 border border-amber-500/45 text-xs text-amber-200 font-bold cursor-pointer"
                    >
                      <option value="gemini-omni">
                        Mô hình: Google Gemini Omni 1.2
                      </option>
                      <option value="kling">
                        Mô hình: Kling AI Video (Singapore)
                      </option>
                    </select>

                    <button
                      type="button"
                      disabled={isJobRunning}
                      onClick={async () => {
                        try {
                          await api.retryProject(activeProject.id, {
                            videoProvider: videoProviderEdit,
                          });
                          setStatusNotice("Đã đưa dự án vào hàng đợi xử lý!");
                          await onRefresh();
                        } catch (err) {
                          setStatusNotice(
                            `Lỗi chạy tác vụ: ${err instanceof Error ? err.message : "Vui lòng thử lại."}`
                          );
                        }
                      }}
                      className="flex-1 sm:flex-initial justify-center px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 disabled:cursor-not-allowed text-slate-950 font-extrabold text-xs flex items-center gap-1.5 cursor-pointer"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>
                        {activeProject.status === "hoan-thanh"
                          ? "Chạy tạo lại toàn bộ"
                          : "Thử lại / Chạy tác vụ"}
                      </span>
                    </button>

                    {downloadHref && (
                      <a
                        href={downloadHref}
                        download={`${activeProject.id}_${
                          subtitlesEnabledEdit ? "co-phu-de" : "khong-phu-de"
                        }.mp4`}
                        className="flex-1 sm:flex-initial justify-center px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs flex items-center gap-1.5"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>
                          {subtitlesEnabledEdit
                            ? "Tải MP4 (Có phụ đề)"
                            : "Tải MP4 (Không phụ đề)"}
                        </span>
                      </a>
                    )}
                  </div>
                </div>

                {activeProject.errorMessage && (
                  <div className="p-4 rounded-xl bg-amber-500/12 border border-amber-500/40 text-xs text-amber-100 space-y-2">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                      <span className="leading-relaxed">{activeProject.errorMessage}</span>
                    </div>
                    {activeProject.status === "tam-dung-chua-ket-noi-api" && (
                      <button
                        type="button"
                        onClick={() => onNavigate("cai-dat-tai-khoan")}
                        className="px-3.5 py-1.5 rounded-lg bg-amber-400 text-slate-950 font-bold text-xs cursor-pointer"
                      >
                        Đến Cài đặt tài khoản để lưu khóa API máy chủ
                      </button>
                    )}
                  </div>
                )}

                {statusNotice && (
                  <div
                    className={`p-3 rounded-xl border text-xs ${
                      /^(Lỗi|Chưa thể|Không thể)/i.test(statusNotice)
                        ? "bg-rose-500/15 border-rose-500/40 text-rose-200"
                        : "bg-emerald-500/15 border-emerald-500/35 text-emerald-200"
                    }`}
                  >
                    {statusNotice}
                  </div>
                )}

                {/* Chứng nhận kiểm định bảo toàn Logo gốc sau dựng (Mục VI #8 & #9) */}
                {activeProject.logoIntegrityReport && (
                  <div
                    className={`p-3.5 rounded-xl border text-xs flex items-start gap-2.5 ${
                      activeProject.logoIntegrityReport.verified
                        ? "bg-emerald-950/30 border-emerald-500/40 text-emerald-200"
                        : "bg-rose-950/30 border-rose-500/40 text-rose-200"
                    }`}
                  >
                    <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                    <div>
                      <div className="font-bold">
                        Chứng nhận Kiểm định Bảo toàn Logo gốc sau khi dựng video:
                      </div>
                      <p className="mt-0.5">{activeProject.logoIntegrityReport.message}</p>
                    </div>
                  </div>
                )}

                {/* Khung xem trước Video chuẩn iPhone Mockup đúng kích thước tỷ lệ thực tế */}
                <div className="grid grid-cols-1 md:grid-cols-12 gap-5 items-start pt-1">
                  <div className="md:col-span-6 flex flex-col items-center">
                    <IPhoneVideoPreview
                      platformId={activeProject.platformId}
                      videoUrl={activeProject.finalVideoUrl}
                      cleanPreviewVideoUrl={activeProject.cleanPreviewVideoUrl}
                      posterImageUrl={activeProductObj?.productImageUrl}
                      secondaryImageUrl={activeCharObj?.imageUrl}
                      brandTitle={
                        activeProductObj?.brandName || activeProject.title
                      }
                      subtitles={subtitlesEdit}
                      subtitlesEnabled={subtitlesEnabledEdit}
                      onToggleSubtitles={handleToggleSubtitlesInstant}
                      subtitleFontSize={subtitleFontSize}
                      logo={activeLogoObj}
                      logoEnabled={logoEnabled}
                      logoPosition={logoPosEdit}
                      logoScalePercent={logoScaleEdit}
                      showLiveOverlayPreview={overlayEditsDirty}
                      showContactBanner={showContact}
                      contactText={contactText}
                      contactFontSize={contactFontSize}
                      showCtaButton={showCta}
                      ctaText={ctaText}
                      isRendering={isJobRunning}
                      progressPercent={activeProject.progressPercent}
                      statusMessage={activeProject.currentStepMessage}
                    />
                  </div>

                  {/* Xuất video đa nền tảng (Mục XII) & Công cụ nhanh */}
                  <div className="md:col-span-6 space-y-4">
                    <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-3">
                      <div className="text-xs font-extrabold text-amber-400 flex items-center gap-1.5">
                        <Layers className="w-4 h-4" />
                        <span>XUẤT VIDEO ĐA NỀN TẢNG (KHÔNG BÓP MÉO HÌNH)</span>
                      </div>
                      <select
                        value={exportPlatformTarget}
                        onChange={(e) =>
                          setExportPlatformTarget(
                            e.target.value as ExportPlatformPresetId
                          )
                        }
                        className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white"
                      >
                        {EXPORT_PLATFORMS.map((pl) => (
                          <option key={pl.id} value={pl.id}>
                            {pl.platformName} – {pl.formatLabel} ({pl.width}×{pl.height})
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={
                          exportingMulti || activeProject.status !== "hoan-thanh"
                        }
                        onClick={handleExportAdditionalPlatform}
                        className="w-full py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-extrabold text-xs cursor-pointer disabled:opacity-40"
                      >
                        {exportingMulti
                          ? "Đang chuyển bố cục & kiểm định Logo gốc..."
                          : "Xuất thêm bản MP4 cho nền tảng này"}
                      </button>
                    </div>

                    {/* Đổi giọng đọc & Nhạc nền */}
                    <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-3">
                      <div className="text-xs font-extrabold text-amber-400 flex items-center gap-1.5">
                        <Music className="w-4 h-4" />
                        <span>THAY GIỌNG ĐỌC & NHẠC NỀN</span>
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          Giọng đọc tiếng Việt
                        </label>
                        <select
                          value={voiceIdEdit}
                          onChange={(e) => setVoiceIdEdit(e.target.value)}
                          className="w-full px-3 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white"
                        >
                          {voices.map((v) => (
                            <option key={v.id} value={v.id}>
                              {v.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="block text-[11px] text-slate-400 mb-1">
                          Chế độ đồng bộ khẩu hình & giọng nói
                        </label>
                        <select
                          value={syncModeEdit}
                          onChange={(e) =>
                            setSyncModeEdit(e.target.value as VoiceSyncMode)
                          }
                          className="w-full px-3 py-1.5 rounded-xl bg-slate-900 border border-emerald-500/40 text-xs text-emerald-300 font-semibold"
                        >
                          <option value="thuyet-minh-tvc">
                            Thuyết minh chuẩn TVC (Khớp từng cảnh – Không mấp máy môi lệch tiếng)
                          </option>
                          <option value="thoai-truc-tiep">
                            Nhân vật nói trực tiếp khớp khẩu hình AI
                          </option>
                        </select>
                        <p className="text-[10px] text-slate-400 mt-1">
                          Sau khi lưu cấu hình, nhấn &ldquo;Chạy tạo lại toàn bộ&rdquo; để AI dựng lại chuyển động môi & khóa nhân vật đúng ảnh gốc đã tải lên.
                        </p>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[11px] text-slate-400 mb-1">
                            Nhạc nền quảng cáo
                          </label>
                          <select
                            value={musicIdEdit}
                            onChange={(e) => setMusicIdEdit(e.target.value)}
                            className="w-full px-2.5 py-1.5 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white"
                          >
                            <option value="">Không dùng nhạc nền</option>
                            {musicTracks.map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.name}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] text-slate-400 mb-1">
                            Âm lượng nhạc: {musicVolEdit}%
                          </label>
                          <input
                            type="range"
                            min={0}
                            max={60}
                            value={musicVolEdit}
                            onChange={(e) => setMusicVolEdit(Number(e.target.value))}
                            className="w-full accent-amber-400 mt-2"
                          />
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* Biên tập Vị trí/Kích thước Logo gốc + Thông tin liên hệ & Nút CTA */}
              <div className="p-5 rounded-2xl bg-slate-900 border border-slate-800 space-y-4">
                <div className="text-xs font-extrabold text-emerald-400 flex items-center gap-1.5">
                  <Sliders className="w-4 h-4" />
                  <span>
                    BIÊN TẬP VỊ TRÍ LOGO GỐC (KHÓA TỶ LỆ), THÔNG TIN LIÊN HỆ & NÚT KÊU GỌI
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div>
                    <label className="flex items-center gap-2 text-xs font-semibold text-slate-200 mb-1.5">
                      <input
                        type="checkbox"
                        checked={logoEnabled}
                        onChange={(e) => setLogoEnabled(e.target.checked)}
                        className="accent-emerald-400"
                      />
                      <span>Bật lớp phủ Logo gốc</span>
                    </label>
                    <select
                      value={logoIdEdit}
                      onChange={(e) => setLogoIdEdit(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white"
                    >
                      <option value="">-- Chọn logo gốc --</option>
                      {logos.map((l) => (
                        <option key={l.id} value={l.id}>
                          {l.name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                      Vị trí đặt Logo
                    </label>
                    <select
                      value={logoPosEdit}
                      onChange={(e) =>
                        setLogoPosEdit(e.target.value as LogoPositionPreset)
                      }
                      className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white"
                    >
                      {LOGO_POSITIONS.filter((p) => p.id !== "tuy-chinh").map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-300 mb-1.5">
                      Kích thước Logo: {logoScaleEdit}% (Khóa cứng tỷ lệ)
                    </label>
                    <input
                      type="range"
                      min={6}
                      max={28}
                      value={logoScaleEdit}
                      onChange={(e) => setLogoScaleEdit(Number(e.target.value))}
                      className="w-full accent-emerald-400 mt-2"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-2 border-t border-slate-800">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="flex items-center gap-2 text-xs font-semibold text-slate-200">
                        <input
                          type="checkbox"
                          checked={showContact}
                          onChange={(e) => setShowContact(e.target.checked)}
                          className="accent-amber-400"
                        />
                        <span>Hiển thị thanh Thông tin liên hệ</span>
                      </label>

                      <div
                        className={`flex items-center gap-2 text-[11px] text-amber-300 font-bold ${
                          showContact ? "" : "opacity-40"
                        }`}
                      >
                        <span>Cỡ chữ: {contactFontSize}</span>
                        <input
                          type="range"
                          min={30}
                          max={60}
                          step={2}
                          disabled={!showContact}
                          value={contactFontSize}
                          onChange={(e) =>
                            setContactFontSize(Number(e.target.value))
                          }
                          className="w-20 accent-amber-400"
                        />
                      </div>
                    </div>
                    <input
                      type="text"
                      value={contactText}
                      onChange={(e) => setContactText(e.target.value)}
                      placeholder="Số điện thoại, địa chỉ cửa hàng..."
                      className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white"
                    />
                  </div>

                  <div>
                    <label className="flex items-center gap-2 text-xs font-semibold text-slate-200 mb-1">
                      <input
                        type="checkbox"
                        checked={showCta}
                        onChange={(e) => setShowCta(e.target.checked)}
                        className="accent-amber-400"
                      />
                      <span>Hiển thị Nút kêu gọi hành động</span>
                    </label>
                    <input
                      type="text"
                      value={ctaText}
                      onChange={(e) => setCtaText(e.target.value)}
                      placeholder="Ví dụ: Đặt mua ngay hôm nay!"
                      className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white"
                    />
                  </div>
                </div>
              </div>

              {/* Cắt ghép từng cảnh, sửa kịch bản, phụ đề & Tạo lại từng cảnh riêng biệt */}
              <div className="p-4 sm:p-5 rounded-2xl bg-slate-900 border border-slate-800 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div className="text-xs font-extrabold text-amber-400 flex items-center gap-1.5">
                    <Edit3 className="w-4 h-4 shrink-0" />
                    <span>
                      CẮT GHÉP TỪNG CẢNH, BẬT/TẮT PHỤ ĐỀ & TẠO LẠI TỪNG CẢNH RIÊNG BIỆT
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() =>
                        handleToggleSubtitlesInstant(!subtitlesEnabledEdit)
                      }
                      className={`px-3 py-1.5 rounded-xl text-xs font-extrabold flex items-center gap-1.5 border transition cursor-pointer ${
                        subtitlesEnabledEdit
                          ? "bg-amber-500/20 border-amber-400/50 text-amber-200"
                          : "bg-slate-950 border-slate-700 text-slate-400"
                      }`}
                    >
                      {subtitlesEnabledEdit ? (
                        <Captions className="w-4 h-4 text-amber-400" />
                      ) : (
                        <CaptionsOff className="w-4 h-4 text-slate-400" />
                      )}
                      <span>
                        {subtitlesEnabledEdit
                          ? "Phụ đề video: ĐANG BẬT"
                          : "Phụ đề video: ĐANG TẮT"}
                      </span>
                    </button>

                    <div
                      className={`flex items-center gap-2 text-xs text-slate-300 ${
                        subtitlesEnabledEdit ? "" : "opacity-45"
                      }`}
                    >
                      <span>Cỡ chữ: {subtitleFontSize}</span>
                      <input
                        type="range"
                        min={26}
                        max={56}
                        disabled={!subtitlesEnabledEdit}
                        value={subtitleFontSize}
                        onChange={(e) =>
                          setSubtitleFontSize(Number(e.target.value))
                        }
                        className="w-24 accent-amber-400"
                      />
                    </div>
                  </div>
                </div>

                <div className="space-y-3">
                  {scenesEdit.map((sc, idx) => (
                    <div
                      key={sc.id}
                      className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold text-white">
                            {sc.title} ({sc.durationSec} giây)
                          </span>
                          <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-slate-800 text-amber-300">
                            {sc.status === "hoan-thanh"
                              ? "Đã tạo xong"
                              : sc.status === "dang-tao"
                              ? "Đang tạo..."
                              : sc.status === "loi"
                              ? "Gặp lỗi"
                              : "Chờ xử lý"}
                          </span>
                        </div>

                        <button
                          type="button"
                          disabled={isJobRunning}
                          onClick={async () => {
                            try {
                              await api.regenerateScene(activeProject.id, sc.id, {
                                narrationText: sc.narrationText,
                                visualDescriptionVi: sc.visualDescriptionVi,
                                cameraAngle: sc.cameraAngle,
                                visualEffect: sc.visualEffect,
                              });
                              setStatusNotice(`Đã xếp hàng tạo lại riêng ${sc.title}!`);
                              await onRefresh();
                            } catch (err) {
                              setStatusNotice(
                                `Lỗi tạo lại phân cảnh: ${err instanceof Error ? err.message : "Vui lòng thử lại."}`
                              );
                            }
                          }}
                          className="px-3 py-1.5 rounded-lg bg-purple-500/20 hover:bg-purple-500 disabled:opacity-50 disabled:cursor-not-allowed text-purple-200 hover:text-white font-bold text-[11px] flex items-center gap-1 transition cursor-pointer"
                        >
                          <RefreshCw className="w-3 h-3" />
                          <span>Tạo lại riêng cảnh này</span>
                        </button>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <div>
                          <label className="block text-[11px] text-slate-400 mb-1">
                            Lời thoại kịch bản cảnh {idx + 1}
                          </label>
                          <input
                            type="text"
                            value={sc.narrationText}
                            onChange={(e) => {
                              const next = [...scenesEdit];
                              next[idx] = { ...sc, narrationText: e.target.value };
                              setScenesEdit(next);
                            }}
                            className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
                          />
                        </div>

                        <div>
                          <label className="block text-[11px] text-slate-400 mb-1">
                            Phụ đề hiển thị trên màn hình
                          </label>
                          <input
                            type="text"
                            value={subtitlesEdit[idx]?.text ?? sc.subtitleText}
                            onChange={(e) => {
                              const val = e.target.value;
                              const nextScenes = [...scenesEdit];
                              nextScenes[idx] = { ...sc, subtitleText: val };
                              setScenesEdit(nextScenes);

                              const nextSubs = [...subtitlesEdit];
                              if (nextSubs[idx]) {
                                nextSubs[idx] = { ...nextSubs[idx], text: val };
                                setSubtitlesEdit(nextSubs);
                              }
                            }}
                            className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        <div>
                          <label className="block text-[10px] text-slate-400">
                            Cắt điểm đầu (giây)
                          </label>
                          <input
                            type="number"
                            min={0}
                            max={Math.max(0, sc.durationSec - 1)}
                            step={0.5}
                            value={sc.trimStartSec}
                            onChange={(e) => {
                              const next = [...scenesEdit];
                              next[idx] = {
                                ...sc,
                                trimStartSec: Number(e.target.value),
                              };
                              setScenesEdit(next);
                            }}
                            className="w-full px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
                          />
                        </div>

                        <div>
                          <label className="block text-[10px] text-slate-400">
                            Cắt điểm cuối (giây)
                          </label>
                          <input
                            type="number"
                            min={1}
                            max={sc.durationSec}
                            step={0.5}
                            value={sc.trimEndSec}
                            onChange={(e) => {
                              const next = [...scenesEdit];
                              next[idx] = {
                                ...sc,
                                trimEndSec: Number(e.target.value),
                              };
                              setScenesEdit(next);
                            }}
                            className="w-full px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
                          />
                        </div>

                        <div>
                          <label className="block text-[10px] text-slate-400">
                            Góc quay
                          </label>
                          <select
                            value={sc.cameraAngle}
                            onChange={(e) => {
                              const next = [...scenesEdit];
                              next[idx] = {
                                ...sc,
                                cameraAngle: e.target.value as CameraAngleId,
                              };
                              setScenesEdit(next);
                            }}
                            className="w-full px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
                          >
                            {CAMERA_ANGLES.map((ca) => (
                              <option key={ca.id} value={ca.id}>
                                {ca.label}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label className="block text-[10px] text-slate-400">
                            Hiệu ứng
                          </label>
                          <select
                            value={sc.visualEffect}
                            onChange={(e) => {
                              const next = [...scenesEdit];
                              next[idx] = {
                                ...sc,
                                visualEffect: e.target.value as VisualEffectId,
                              };
                              setScenesEdit(next);
                            }}
                            className="w-full px-2 py-1 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
                          >
                            {VISUAL_EFFECTS.map((ef) => (
                              <option key={ef.id} value={ef.id}>
                                {ef.label}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="flex flex-col sm:flex-row sm:justify-end gap-2.5 pt-2">
                  <button
                    type="button"
                    disabled={savingEditor}
                    onClick={() => handleSaveEdits(false)}
                    className="w-full sm:w-auto justify-center px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer"
                  >
                    <Save className="w-3.5 h-3.5" />
                    <span>Lưu bản chỉnh sửa</span>
                  </button>

                  <button
                    type="button"
                    disabled={savingEditor}
                    onClick={() => handleSaveEdits(true)}
                    className="w-full sm:w-auto justify-center px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs flex items-center gap-1.5 cursor-pointer"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Kết xuất lại MP4 & Kiểm định Logo gốc</span>
                  </button>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
