import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  BatteryCharging,
  Captions,
  CaptionsOff,
  Eye,
  Heart,
  Maximize2,
  MessageCircle,
  Pause,
  Play,
  RotateCcw,
  Share2,
  Signal,
  Smartphone,
  Volume2,
  VolumeX,
  Wifi,
} from "lucide-react";
import { EXPORT_PLATFORMS } from "@shared/catalogs";
import type {
  BrandLogo,
  ExportPlatformPresetId,
  LogoPositionPreset,
  SubtitleItem,
} from "@shared/types";

export interface IPhoneVideoPreviewProps {
  platformId: ExportPlatformPresetId;
  videoUrl?: string;
  cleanPreviewVideoUrl?: string;
  posterImageUrl?: string;
  secondaryImageUrl?: string;
  brandTitle?: string;
  subtitles?: SubtitleItem[];
  subtitlesEnabled: boolean;
  onToggleSubtitles?: (nextEnabled: boolean) => void;
  subtitleFontSize?: number;
  logo?: BrandLogo | null;
  logoEnabled?: boolean;
  logoPosition?: LogoPositionPreset;
  logoScalePercent?: number;
  showLiveOverlayPreview?: boolean;
  showContactBanner?: boolean;
  contactText?: string;
  contactFontSize?: number;
  showCtaButton?: boolean;
  ctaText?: string;
  isRendering?: boolean;
  progressPercent?: number;
  statusMessage?: string;
  compact?: boolean;
}

function formatClockSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return "00:00";
  const total = Math.floor(sec);
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export const IPhoneVideoPreview: React.FC<IPhoneVideoPreviewProps> = ({
  platformId,
  videoUrl,
  cleanPreviewVideoUrl,
  posterImageUrl,
  secondaryImageUrl,
  brandTitle,
  subtitles = [],
  subtitlesEnabled,
  onToggleSubtitles,
  subtitleFontSize = 40,
  logo,
  logoEnabled = false,
  logoPosition = "tren-phai",
  logoScalePercent = 16,
  showLiveOverlayPreview = false,
  showContactBanner = false,
  contactText = "",
  contactFontSize = 44,
  showCtaButton = false,
  ctaText = "",
  isRendering = false,
  progressPercent = 0,
  statusMessage = "",
  compact = false,
}) => {
  const spec = useMemo(
    () =>
      EXPORT_PLATFORMS.find((p) => p.id === platformId) || EXPORT_PLATFORMS[0],
    [platformId]
  );

  const isLandscape = spec.aspectRatioLabel === "16:9";
  const isFeedFormat =
    spec.aspectRatioLabel === "4:5" || spec.aspectRatioLabel === "1:1";

  // Nếu có bản video sạch chưa đốt cứng phụ đề (cleanPreviewVideoUrl), ưu tiên phát bản đó
  // và hiển thị lớp phụ đề động đồng bộ thời gian thực -> Bật/Tắt phụ đề phản hồi tức thì 0ms!
  const hasCleanStream = Boolean(cleanPreviewVideoUrl);
  const activeVideoSrc = cleanPreviewVideoUrl || videoUrl || "";
  const hasPlayableVideo = Boolean(activeVideoSrc);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [stageWidth, setStageWidth] = useState(280);
  const [showSafeZone, setShowSafeZone] = useState(false);
  const [simSceneIdx, setSimSceneIdx] = useState(0);

  // Theo dõi chiều rộng thực tế của khung màn hình iPhone để co giãn cỡ chữ phụ đề chuẩn tỷ lệ 1:1 với độ phân giải gốc
  useEffect(() => {
    const el = stageRef.current;
    if (!el || typeof ResizeObserver === "undefined") return;
    const obs = new ResizeObserver((entries) => {
      for (const entry of entries) {
        if (entry.contentRect.width > 0) {
          setStageWidth(entry.contentRect.width);
        }
      }
    });
    obs.observe(el);
    return () => obs.disconnect();
  }, [platformId, compact]);

  useEffect(() => {
    setIsPlaying(false);
    setCurrentTime(0);
    setSimSceneIdx(0);
  }, [activeVideoSrc]);

  const nonEmptySubs = useMemo(
    () => subtitles.filter((s) => s.text && s.text.trim().length > 0),
    [subtitles]
  );

  const currentTimedSubtitle = useMemo(() => {
    if (!subtitlesEnabled || nonEmptySubs.length === 0) return null;
    if (!hasPlayableVideo) {
      return nonEmptySubs[Math.min(simSceneIdx, nonEmptySubs.length - 1)] || nonEmptySubs[0];
    }
    const matched = nonEmptySubs.find(
      (s) =>
        currentTime >= Math.max(0, s.startSec - 0.05) &&
        currentTime <= Math.max(s.startSec + 0.4, s.endSec)
    );
    if (matched) return matched;
    if (!isPlaying && currentTime < 0.15) return nonEmptySubs[0];
    return null;
  }, [
    subtitlesEnabled,
    nonEmptySubs,
    hasPlayableVideo,
    simSceneIdx,
    currentTime,
    isPlaying,
  ]);

  // Chỉ vẽ lớp phụ đề trực tiếp trên khung iPhone khi:
  // (1) Chưa có video (chế độ mô phỏng trực quan), HOẶC
  // (2) Đang phát luồng sạch không đốt cứng phụ đề (hasCleanStream), HOẶC
  // (3) Người dùng bật chế độ xem thử lớp chỉnh sửa mới (showLiveOverlayPreview)
  const shouldRenderDynamicSubtitleOverlay =
    subtitlesEnabled &&
    Boolean(currentTimedSubtitle?.text) &&
    (!hasPlayableVideo || hasCleanStream || showLiveOverlayPreview);

  const hasBottomBanner =
    (showContactBanner && Boolean(contactText.trim())) ||
    (showCtaButton && Boolean(ctaText.trim()));

  // Tỷ lệ quy đổi chuẩn xác từ khung xuất thực tế (VD: 1080x1920) sang màn hình iPhone mockup
  const scaleFactor = stageWidth / Math.max(1, spec.width);
  const scaledSubtitleFontPx = Math.max(
    10,
    Math.min(22, Math.round(subtitleFontSize * scaleFactor))
  );
  const scaledCtaFontPx = Math.max(
    10,
    Math.round((isLandscape ? 32 : 36) * scaleFactor)
  );
  const effectiveContactBasePx =
    contactFontSize || (isLandscape ? 38 : 44);
  const scaledContactFontPx = Math.max(
    10,
    Math.min(22, Math.round(effectiveContactBasePx * scaleFactor))
  );

  // Tính khoảng cách đáy chính xác cho phụ đề để không chạm vào thanh Liên hệ & nút CTA cỡ lớn
  const subtitleBottomCss = useMemo(() => {
    const activeContact = showContactBanner && Boolean(contactText.trim());
    const activeCta = showCtaButton && Boolean(ctaText.trim());
    if (!activeContact && !activeCta) {
      return isLandscape ? "9%" : "7%";
    }
    const isShortSquareOrWide = spec.height <= 1150;
    const isFourFive = spec.aspectRatioLabel === "4:5";
    if (activeContact && activeCta) {
      if (isShortSquareOrWide) return "26%";
      if (isFourFive) return "21%";
      return "16.5%";
    }
    if (isShortSquareOrWide) return "17%";
    if (isFourFive) return "14%";
    return "11.5%";
  }, [
    showContactBanner,
    contactText,
    showCtaButton,
    ctaText,
    isLandscape,
    spec.height,
    spec.aspectRatioLabel,
  ]);

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      v.play().catch(() => {});
    } else {
      v.pause();
    }
  };

  const toggleMute = () => {
    const v = videoRef.current;
    if (!v) return;
    v.muted = !v.muted;
    setIsMuted(v.muted);
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = videoRef.current;
    const nextTime = Number(e.target.value);
    setCurrentTime(nextTime);
    if (v) {
      v.currentTime = nextTime;
    }
  };

  const handleFullscreen = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.requestFullscreen) {
      v.requestFullscreen().catch(() => {});
    }
  };

  const showSimulatedOverlays = !hasPlayableVideo || showLiveOverlayPreview;

  // Vùng hiển thị video chuẩn xác 100% đúng kích thước tỷ lệ của nền tảng đang chọn (9:16, 4:5, 1:1, 16:9)
  const renderExactAspectVideoStage = () => (
    <div
      ref={stageRef}
      style={{ aspectRatio: `${spec.width} / ${spec.height}` }}
      className="relative w-full bg-black overflow-hidden select-none group"
    >
      {hasPlayableVideo ? (
        <video
          ref={videoRef}
          key={activeVideoSrc}
          src={activeVideoSrc}
          playsInline
          preload="metadata"
          onClick={togglePlay}
          onPlay={() => setIsPlaying(true)}
          onPause={() => setIsPlaying(false)}
          onEnded={() => setIsPlaying(false)}
          onLoadedMetadata={(e) => {
            setDuration(e.currentTarget.duration || 0);
          }}
          onTimeUpdate={(e) => {
            setCurrentTime(e.currentTarget.currentTime || 0);
          }}
          className="w-full h-full object-contain bg-black cursor-pointer"
        />
      ) : (
        /* Sân khấu xem trước trực quan đúng tỷ lệ trước khi kết xuất */
        <div className="absolute inset-0 bg-gradient-to-b from-slate-800 via-slate-900 to-slate-950 flex items-center justify-center overflow-hidden">
          {posterImageUrl && (
            <>
              <img
                src={posterImageUrl}
                alt="Nền xem trước"
                className="absolute inset-0 w-full h-full object-cover scale-110 blur-xl opacity-40"
              />
              <img
                src={posterImageUrl}
                alt="Hình ảnh sản phẩm"
                className="relative z-10 max-w-[82%] max-h-[68%] object-contain rounded-xl shadow-2xl"
              />
            </>
          )}
          {secondaryImageUrl && (
            <div className="absolute bottom-[18%] left-[5%] z-10 w-[24%] aspect-[3/4] rounded-xl overflow-hidden border border-amber-400/50 shadow-lg bg-slate-900/90">
              <img
                src={secondaryImageUrl}
                alt="Nhân vật tham chiếu"
                className="w-full h-full object-cover"
              />
            </div>
          )}
          {!posterImageUrl && (
            <div className="px-4 text-center space-y-1.5 z-10">
              <Smartphone className="w-7 h-7 text-amber-400/80 mx-auto" />
              <div className="text-[11px] font-bold text-slate-200">
                Khung chuẩn {spec.aspectRatioLabel} ({spec.width}×{spec.height})
              </div>
              <div className="text-[10px] text-slate-400">
                Xem trước chính xác bố cục hiển thị thực tế trên iPhone
              </div>
            </div>
          )}
        </div>
      )}

      {/* Lớp phủ Logo thương hiệu gốc (chỉ vẽ chồng khi đang mô phỏng trước dựng hoặc xem thử vị trí mới) */}
      {showSimulatedOverlays && logoEnabled && logo && (
        <img
          src={logo.overlayReadyPngUrl}
          alt={logo.name}
          style={{
            width: `${logoScalePercent}%`,
            height: "auto",
          }}
          className={`absolute z-20 pointer-events-none transition-all duration-150 drop-shadow-md ${
            logoPosition === "tren-trai"
              ? "top-[4%] left-[4%]"
              : logoPosition === "tren-phai"
              ? "top-[4%] right-[4%]"
              : logoPosition === "duoi-trai"
              ? "bottom-[14%] left-[4%]"
              : "bottom-[14%] right-[4%]"
          }`}
        />
      )}

      {/* Lớp phủ Phụ đề tiếng Việt đồng bộ thời gian thực — bật/tắt tức thì 0ms */}
      {shouldRenderDynamicSubtitleOverlay && currentTimedSubtitle && (
        <div
          style={{
            bottom: subtitleBottomCss,
          }}
          className="absolute inset-x-[4.5%] z-20 flex justify-center pointer-events-none transition-opacity duration-150"
        >
          <div
            style={{
              fontSize: `${scaledSubtitleFontPx}px`,
              lineHeight: 1.32,
            }}
            className="px-2.5 py-1.5 rounded-xl bg-slate-950/85 border border-white/20 text-white font-bold text-center shadow-lg backdrop-blur-[2px] max-w-full break-words"
          >
            {currentTimedSubtitle.text}
          </div>
        </div>
      )}

      {/* Lớp phủ Nút kêu gọi hành động (CTA) & Thanh Thông tin liên hệ cỡ chữ lớn, đậm, rõ nét */}
      {showSimulatedOverlays && (showCtaButton || showContactBanner) && (
        <div className="absolute inset-x-[3.5%] bottom-[2.8%] z-20 flex flex-col items-center gap-1.5 pointer-events-none">
          {showCtaButton && ctaText.trim() && (
            <div
              style={{ fontSize: `${scaledCtaFontPx}px`, lineHeight: 1.2 }}
              className="px-3.5 py-1.5 rounded-full bg-amber-500 border-[1.5px] border-white text-slate-950 font-extrabold shadow-lg truncate max-w-[92%]"
            >
              {ctaText.trim()}
            </div>
          )}
          {showContactBanner && contactText.trim() && (
            <div
              style={{ fontSize: `${scaledContactFontPx}px`, lineHeight: 1.28 }}
              className="w-full px-3 py-1.5 rounded-xl bg-slate-950/95 border-[1.5px] border-amber-400/85 text-yellow-200 font-extrabold text-center shadow-lg tracking-wide break-words line-clamp-2"
            >
              {contactText.trim()}
            </div>
          )}
        </div>
      )}

      {/* Khung đối chiếu vùng an toàn giao diện ứng dụng mạng xã hội (TikTok / Reels / Shorts) */}
      {showSafeZone && (
        <div className="absolute inset-0 z-30 pointer-events-none">
          {spec.aspectRatioLabel === "9:16" ? (
            <>
              <div className="absolute top-[3%] inset-x-[4%] h-[6%] rounded-lg border border-dashed border-sky-400/60 bg-sky-500/10 flex items-center justify-center text-[9px] font-bold text-sky-200">
                Thanh tìm kiếm ứng dụng
              </div>
              <div className="absolute right-[2.5%] bottom-[16%] w-[14%] h-[36%] rounded-xl border border-dashed border-amber-400/70 bg-amber-500/15 flex flex-col items-center justify-around py-2 text-[8px] font-bold text-amber-200">
                <Heart className="w-3.5 h-3.5" />
                <MessageCircle className="w-3.5 h-3.5" />
                <Share2 className="w-3.5 h-3.5" />
              </div>
              <div className="absolute left-[3%] right-[19%] bottom-[2.5%] h-[12%] rounded-lg border border-dashed border-rose-400/60 bg-rose-500/15 flex items-center px-2 text-[9px] font-semibold text-rose-200">
                Vùng mô tả bài đăng TikTok / Reels
              </div>
            </>
          ) : (
            <div className="absolute inset-[5%] rounded-xl border border-dashed border-emerald-400/60 flex items-start justify-end p-1.5">
              <span className="px-1.5 py-0.5 rounded bg-slate-950/80 text-[9px] font-bold text-emerald-300">
                Biên an toàn 90%
              </span>
            </div>
          )}
        </div>
      )}

      {/* Trạng thái đang kết xuất video thời gian thực */}
      {isRendering && (
        <div className="absolute inset-0 z-30 bg-slate-950/75 backdrop-blur-[2px] flex flex-col items-center justify-center p-4 text-center space-y-2.5">
          <div className="w-9 h-9 border-3 border-amber-400 border-t-transparent rounded-full animate-spin" />
          <div className="text-xs font-extrabold text-amber-300">
            Đang dựng video ({progressPercent}%)
          </div>
          {statusMessage && (
            <p className="text-[10px] text-slate-300 leading-snug line-clamp-3">
              {statusMessage}
            </p>
          )}
        </div>
      )}

      {/* Nút Phát ở chính giữa màn hình iPhone khi video đang tạm dừng */}
      {hasPlayableVideo && !isPlaying && !isRendering && (
        <button
          type="button"
          onClick={togglePlay}
          aria-label="Phát video"
          className="absolute inset-0 z-20 flex items-center justify-center bg-black/20 hover:bg-black/30 transition cursor-pointer"
        >
          <span className="w-12 h-12 rounded-full bg-amber-400/95 text-slate-950 flex items-center justify-center shadow-xl shadow-black/50 hover:scale-105 transition">
            <Play className="w-5 h-5 fill-slate-950 ml-0.5" />
          </span>
        </button>
      )}
    </div>
  );

  return (
    <div className="w-full flex flex-col items-center space-y-3">
      {/* Thanh thông số kích thước tỷ lệ & nút Bật/Tắt phụ đề tức thời */}
      <div className="w-full flex flex-wrap items-center justify-between gap-2 px-1">
        <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-slate-950 border border-slate-800 text-[11px] font-bold text-slate-200">
          <Smartphone className="w-3.5 h-3.5 text-amber-400 shrink-0" />
          <span>
            iPhone • {spec.aspectRatioLabel} ({spec.width}×{spec.height})
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => onToggleSubtitles?.(!subtitlesEnabled)}
            disabled={!onToggleSubtitles}
            title="Bật hoặc tắt hiển thị phụ đề tiếng Việt"
            className={`px-2.5 py-1 rounded-full text-[11px] font-extrabold flex items-center gap-1.5 border transition ${
              onToggleSubtitles ? "cursor-pointer" : "cursor-default"
            } ${
              subtitlesEnabled
                ? "bg-amber-500/20 border-amber-400/50 text-amber-200 hover:bg-amber-500/30"
                : "bg-slate-900 border-slate-700 text-slate-400 hover:text-slate-200"
            }`}
          >
            {subtitlesEnabled ? (
              <Captions className="w-3.5 h-3.5 text-amber-400" />
            ) : (
              <CaptionsOff className="w-3.5 h-3.5 text-slate-400" />
            )}
            <span>{subtitlesEnabled ? "Phụ đề: BẬT" : "Phụ đề: TẮT"}</span>
          </button>

          {!compact && (
            <button
              type="button"
              onClick={() => setShowSafeZone((v) => !v)}
              title="Bật khung đối chiếu vùng an toàn giao diện TikTok / Reels / Bảng tin"
              className={`px-2.5 py-1 rounded-full text-[11px] font-bold flex items-center gap-1 border transition cursor-pointer ${
                showSafeZone
                  ? "bg-sky-500/20 border-sky-400/50 text-sky-200"
                  : "bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200"
              }`}
            >
              <Eye className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Vùng an toàn</span>
            </button>
          )}
        </div>
      </div>

      {/* =====================================================================
          KHUNG PHẦN CỨNG IPHONE 16 PRO TITANIUM ĐÚNG KÍCH THƯỚC TỶ LỆ
         ===================================================================== */}
      {isLandscape ? (
        /* Chế độ iPhone xoay ngang cho video YouTube 16:9 (1920 x 1080) */
        <div
          className={`relative w-full ${
            compact ? "max-w-[380px]" : "max-w-[520px]"
          } mx-auto`}
        >
          {/* Nút vật lý cạnh trên khi xoay ngang */}
          <div className="absolute -top-[3px] left-14 w-9 h-[3px] rounded-t bg-slate-600" />
          <div className="absolute -top-[3px] left-26 w-9 h-[3px] rounded-t bg-slate-600" />
          <div className="absolute -bottom-[3px] left-20 w-12 h-[3px] rounded-b bg-slate-600" />

          {/* Vỏ Titanium nguyên khối */}
          <div className="p-[9px] sm:p-[11px] rounded-[2rem] sm:rounded-[2.4rem] bg-gradient-to-b from-slate-600 via-slate-800 to-slate-700 shadow-2xl shadow-black/70 border border-slate-500/40">
            <div className="rounded-[1.55rem] sm:rounded-[1.9rem] bg-black p-1.5 sm:p-2 flex items-center gap-1.5 sm:gap-2 border border-slate-900 overflow-hidden">
              {/* Viền trái chứa cụm Dynamic Island xoay dọc */}
              <div className="w-3.5 sm:w-4 shrink-0 flex items-center justify-center">
                <div className="w-2 h-11 sm:h-14 rounded-full bg-slate-900 border border-slate-800 flex flex-col items-center justify-end pb-1.5">
                  <div className="w-1.5 h-1.5 rounded-full bg-indigo-950 ring-1 ring-slate-700" />
                </div>
              </div>

              {/* Màn hình hiển thị chuẩn 16:9 (1920 x 1080) */}
              <div className="flex-1 min-w-0 rounded-xl overflow-hidden relative ring-1 ring-white/10">
                {renderExactAspectVideoStage()}
              </div>

              {/* Viền phải cân đối */}
              <div className="w-2 sm:w-2.5 shrink-0 flex items-center justify-center">
                <div className="w-1 h-10 rounded-full bg-white/25" />
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* Chế độ iPhone cầm dọc cho 9:16 (TikTok/Reels/Shorts), 4:5 và 1:1 (Facebook/IG Feed) */
        <div
          className={`relative w-full ${
            compact
              ? "max-w-[244px] sm:max-w-[262px]"
              : "max-w-[288px] sm:max-w-[316px]"
          } mx-auto`}
        >
          {/* Cụm phím vật lý cạnh trái (Nút Tác vụ + Tăng/Giảm âm lượng) */}
          <div className="absolute -left-[3px] top-20 w-[3px] h-6 rounded-l bg-slate-500" />
          <div className="absolute -left-[3px] top-30 w-[3px] h-10 rounded-l bg-slate-500" />
          <div className="absolute -left-[3px] top-43 w-[3px] h-10 rounded-l bg-slate-500" />
          {/* Phím Nguồn cạnh phải */}
          <div className="absolute -right-[3px] top-34 w-[3px] h-14 rounded-r bg-slate-500" />

          {/* Khung viền Titanium đa lớp */}
          <div className="p-[9px] sm:p-[11px] rounded-[2.65rem] sm:rounded-[2.95rem] bg-gradient-to-br from-slate-500 via-slate-800 to-slate-600 shadow-2xl shadow-black/80 border border-slate-400/35">
            <div className="rounded-[2.15rem] sm:rounded-[2.4rem] bg-black overflow-hidden border border-slate-900 flex flex-col">
              {/* Thanh trạng thái iOS & Cụm Dynamic Island tách riêng phía trên để KHÔNG che mất góc Logo video */}
              <div className="h-7 px-4 bg-black flex items-center justify-between text-[10px] font-bold text-white/90 select-none shrink-0">
                <span className="tracking-tight w-10">9:41</span>
                <div className="w-[76px] h-[18px] rounded-full bg-slate-950 border border-slate-800/90 flex items-center justify-end pr-2 shadow-inner">
                  <span className="w-2 h-2 rounded-full bg-indigo-950 ring-1 ring-slate-700/80" />
                </div>
                <div className="w-10 flex items-center justify-end gap-1 text-white/85">
                  <Signal className="w-2.5 h-2.5" />
                  <Wifi className="w-2.5 h-2.5" />
                  <BatteryCharging className="w-3 h-3" />
                </div>
              </div>

              {/* Nếu là định dạng Bảng tin 4:5 hoặc 1:1: hiển thị đầu bài đăng mạng xã hội tiếng Việt để mô phỏng đúng ngữ cảnh thực tế trên iPhone */}
              {isFeedFormat && (
                <div className="px-3 py-2 bg-slate-950 border-y border-slate-900 flex items-center justify-between text-[10px] shrink-0">
                  <div className="flex items-center gap-2 min-w-0">
                    <div className="w-5 h-5 rounded-full bg-gradient-to-br from-amber-400 to-orange-500 text-slate-950 font-extrabold flex items-center justify-center text-[9px] shrink-0">
                      VN
                    </div>
                    <div className="min-w-0">
                      <div className="font-bold text-white truncate">
                        {brandTitle || "Thương hiệu Việt"}
                      </div>
                      <div className="text-[8px] text-slate-400">
                        Được tài trợ • Bảng tin {spec.aspectRatioLabel}
                      </div>
                    </div>
                  </div>
                  <span className="px-1.5 py-0.5 rounded bg-slate-900 text-amber-300 font-bold text-[8px]">
                    {spec.width}×{spec.height}
                  </span>
                </div>
              )}

              {/* KHUNG HIỂN THỊ VIDEO CHUẨN XÁC 100% ĐÚNG TỶ LỆ (9:16, 4:5, 1:1) */}
              {renderExactAspectVideoStage()}

              {/* Thanh tương tác dưới bài đăng Bảng tin cho tỷ lệ 4:5 và 1:1 */}
              {isFeedFormat && (
                <div className="px-3 py-2 bg-slate-950 border-t border-slate-900 space-y-1.5 shrink-0">
                  {showCtaButton && ctaText.trim() && (
                    <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-800">
                      <span className="text-[9px] text-slate-300 truncate">
                        {brandTitle || "Ưu đãi chính hãng"}
                      </span>
                      <span className="px-2 py-0.5 rounded bg-amber-500 text-slate-950 font-extrabold text-[9px] shrink-0">
                        {ctaText.trim()}
                      </span>
                    </div>
                  )}
                  <div className="flex items-center justify-around text-[9px] font-semibold text-slate-400 pt-0.5">
                    <span className="flex items-center gap-1">
                      <Heart className="w-3 h-3" /> Thích
                    </span>
                    <span className="flex items-center gap-1">
                      <MessageCircle className="w-3 h-3" /> Bình luận
                    </span>
                    <span className="flex items-center gap-1">
                      <Share2 className="w-3 h-3" /> Chia sẻ
                    </span>
                  </div>
                </div>
              )}

              {/* Thanh điều hướng Home Indicator chuẩn iPhone */}
              <div className="h-5 bg-black flex items-center justify-center shrink-0">
                <div className="w-24 h-1 rounded-full bg-white/40" />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Thanh điều khiển phát video hoặc chuyển cảnh xem trước phụ đề */}
      {hasPlayableVideo ? (
        <div
          className={`w-full ${
            isLandscape ? "max-w-[520px]" : "max-w-[320px]"
          } px-3 py-2 rounded-2xl bg-slate-950 border border-slate-800 space-y-1.5`}
        >
          <input
            type="range"
            min={0}
            max={Math.max(0.1, duration)}
            step={0.05}
            value={Math.min(currentTime, Math.max(0.1, duration))}
            onChange={handleSeek}
            aria-label="Thanh tiến trình video"
            className="w-full h-1.5 accent-amber-400 cursor-pointer"
          />
          <div className="flex items-center justify-between text-[11px] text-slate-300">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={togglePlay}
                className="p-1.5 rounded-lg bg-amber-500/20 hover:bg-amber-500 text-amber-300 hover:text-slate-950 transition cursor-pointer"
                title={isPlaying ? "Tạm dừng" : "Phát video"}
              >
                {isPlaying ? (
                  <Pause className="w-3.5 h-3.5" />
                ) : (
                  <Play className="w-3.5 h-3.5" />
                )}
              </button>
              <button
                type="button"
                onClick={() => {
                  const v = videoRef.current;
                  if (v) {
                    v.currentTime = 0;
                    v.play().catch(() => {});
                  }
                }}
                className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 transition cursor-pointer"
                title="Phát lại từ đầu"
              >
                <RotateCcw className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={toggleMute}
                className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 transition cursor-pointer"
                title={isMuted ? "Bật âm thanh" : "Tắt âm thanh"}
              >
                {isMuted ? (
                  <VolumeX className="w-3.5 h-3.5 text-rose-400" />
                ) : (
                  <Volume2 className="w-3.5 h-3.5 text-emerald-400" />
                )}
              </button>
              <span className="font-mono text-[10px] text-slate-400">
                {formatClockSec(currentTime)} / {formatClockSec(duration)}
              </span>
            </div>

            <button
              type="button"
              onClick={handleFullscreen}
              className="p-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-slate-300 transition cursor-pointer"
              title="Xem toàn màn hình"
            >
              <Maximize2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      ) : nonEmptySubs.length > 1 ? (
        <div className="flex flex-wrap items-center justify-center gap-1.5">
          {nonEmptySubs.map((sub, idx) => (
            <button
              key={sub.id || idx}
              type="button"
              onClick={() => setSimSceneIdx(idx)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition cursor-pointer ${
                simSceneIdx === idx
                  ? "bg-amber-500 text-slate-950"
                  : "bg-slate-950 border border-slate-800 text-slate-400 hover:text-white"
              }`}
            >
              Xem Cảnh {idx + 1}
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );
};
