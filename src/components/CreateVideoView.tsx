import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  Camera,
  Captions,
  CaptionsOff,
  CheckCircle2,
  Clapperboard,
  FileText,
  Mic,
  ShieldCheck,
  Shirt,
  Smartphone,
  Sparkles,
  Upload,
  Volume2,
  Wand2,
} from "lucide-react";
import {
  AD_SCRIPT_STYLES,
  CAMERA_ANGLES,
  CHARACTER_EXPRESSIONS,
  DEFAULT_VOICE_ID,
  DURATION_OPTIONS,
  EXPORT_PLATFORMS,
  LOGO_POSITIONS,
  PERFORMANCE_STYLES,
  VISUAL_EFFECTS,
  VOICE_AD_STYLES,
  VOICE_EMOTIONS,
  VOICE_PAUSE_STYLES,
} from "@shared/catalogs";
import type {
  AccountSettingsPublic,
  AdScriptStructure,
  AdScriptStyleId,
  AICharacter,
  AIOutfit,
  BackgroundMusicTrack,
  BrandLogo,
  CameraAngleId,
  CharacterExpression,
  ExportPlatformPresetId,
  LogoPositionPreset,
  NavSectionId,
  PerformanceStyle,
  ProductItem,
  ProductRecognitionResult,
  VideoDurationOption,
  VideoProject,
  VideoProviderId,
  VideoScene,
  VideoTemplate,
  VietnameseVoice,
  VisualEffectId,
  VoiceAdDeliveryStyle,
  VoiceEmotion,
  VoicePauseStyle,
  VoiceSyncMode,
} from "@shared/types";
import { api } from "../api";
import { IPhoneVideoPreview } from "./IPhoneVideoPreview";

interface CreateVideoViewProps {
  initialMode: "nhanh" | "day-du";
  preselectedTemplateId?: string;
  preselectedCharacterId?: string;
  preselectedOutfitId?: string;
  preselectedProductId?: string;
  preselectedVoiceId?: string;
  characters: AICharacter[];
  outfits: AIOutfit[];
  products: ProductItem[];
  logos: BrandLogo[];
  templates: VideoTemplate[];
  voices: VietnameseVoice[];
  musicTracks: BackgroundMusicTrack[];
  settings: AccountSettingsPublic | null;
  onRefresh: () => Promise<void>;
  onProjectCreated: (project: VideoProject) => void;
  onNavigate: (section: NavSectionId) => void;
}

export const CreateVideoView: React.FC<CreateVideoViewProps> = ({
  initialMode,
  preselectedTemplateId,
  preselectedCharacterId,
  preselectedOutfitId,
  preselectedProductId,
  preselectedVoiceId,
  characters,
  outfits,
  products,
  logos,
  templates,
  voices,
  musicTracks,
  settings,
  onRefresh,
  onProjectCreated,
  onNavigate,
}) => {
  const [mode, setMode] = useState<"nhanh" | "day-du">(initialMode);

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  // --- TRẠNG THÁI CHẾ ĐỘ TẠO NHANH (6 BƯỚC MỤC XIV) ---
  const [quickUseExistingProduct, setQuickUseExistingProduct] = useState(
    Boolean(preselectedProductId)
  );
  const [quickProductId, setQuickProductId] = useState(
    preselectedProductId || products[0]?.id || ""
  );
  const [quickProductFile, setQuickProductFile] = useState<File | null>(null);
  const [quickProductName, setQuickProductName] = useState("");
  const [quickBrandName, setQuickBrandName] = useState(
    settings?.defaultBrandName || ""
  );
  const [quickPrice, setQuickPrice] = useState("");
  const [quickLogoFile, setQuickLogoFile] = useState<File | null>(null);
  const [quickLogoId, setQuickLogoId] = useState(logos[0]?.id || "");
  const [quickTemplateId, setQuickTemplateId] = useState(
    preselectedTemplateId || templates[0]?.id || ""
  );
  const [quickVoiceId, setQuickVoiceId] = useState(
    preselectedVoiceId || DEFAULT_VOICE_ID
  );
  const [quickSyncMode, setQuickSyncMode] =
    useState<VoiceSyncMode>("thuyet-minh-tvc");
  const [quickShortContent, setQuickShortContent] = useState("");
  const [quickSubtitlesEnabled, setQuickSubtitlesEnabled] = useState(true);
  const [quickDuration, setQuickDuration] = useState<VideoDurationOption>(15);
  const [quickPlatform, setQuickPlatform] =
    useState<ExportPlatformPresetId>("tiktok-9-16");
  const [quickVideoProvider, setQuickVideoProvider] =
    useState<VideoProviderId>(settings?.defaultVideoProvider || "gemini-omni");
  const [quickSubmitting, setQuickSubmitting] = useState(false);
  const [quickFilePreviewUrl, setQuickFilePreviewUrl] = useState("");
  const [quickRecognizing, setQuickRecognizing] = useState(false);
  const [quickRecognition, setQuickRecognition] =
    useState<ProductRecognitionResult | null>(null);

  // --- TRẠNG THÁI CHẾ ĐỘ CHUYÊN SÂU 12 BƯỚC (MỤC XI) ---
  const [characterId, setCharacterId] = useState(
    preselectedCharacterId || characters[0]?.id || ""
  );
  const [expression, setExpression] =
    useState<CharacterExpression>("tu-tin-rang-ro");
  const [performanceStyle, setPerformanceStyle] =
    useState<PerformanceStyle>("gioi-thieu-tu-nhien");
  const [outfitId, setOutfitId] = useState(
    preselectedOutfitId || outfits[0]?.id || ""
  );
  const [productId, setProductId] = useState(
    preselectedProductId || products[0]?.id || ""
  );
  const [logoId, setLogoId] = useState(logos[0]?.id || "");
  const [logoPosition, setLogoPosition] =
    useState<LogoPositionPreset>("tren-phai");
  const [logoScalePercent, setLogoScalePercent] = useState(16);
  const [templateId, setTemplateId] = useState(
    preselectedTemplateId || templates[0]?.id || ""
  );
  const [scriptStyle, setScriptStyle] =
    useState<AdScriptStyleId>("ban-hang-truc-tiep");
  const [userBrief, setUserBrief] = useState("");
  const [voiceId, setVoiceId] = useState(preselectedVoiceId || DEFAULT_VOICE_ID);
  const [voiceSpeed, setVoiceSpeed] = useState(1.0);
  const [voicePitch, setVoicePitch] = useState(0);
  const [voiceEmotion, setVoiceEmotion] = useState<VoiceEmotion>("tu-nhien");
  const [voiceVolume, setVoiceVolume] = useState(100);
  const [voicePause, setVoicePause] = useState<VoicePauseStyle>("tu-nhien");
  const [voiceAdStyle, setVoiceAdStyle] =
    useState<VoiceAdDeliveryStyle>("ban-hang");
  const [voiceSyncMode, setVoiceSyncMode] =
    useState<VoiceSyncMode>("thuyet-minh-tvc");
  const [durationSec, setDurationSec] = useState<VideoDurationOption>(15);
  const [platformId, setPlatformId] =
    useState<ExportPlatformPresetId>("tiktok-9-16");
  const [backgroundMusicId, setBackgroundMusicId] = useState(
    musicTracks[0]?.id || "bgm-tre-trung"
  );
  const [videoProvider, setVideoProvider] = useState<VideoProviderId>(
    settings?.defaultVideoProvider || "gemini-omni"
  );

  const [scriptDraft, setScriptDraft] = useState<AdScriptStructure | null>(null);
  const [scenesDraft, setScenesDraft] = useState<VideoScene[]>([]);
  const [subtitlesEnabled, setSubtitlesEnabled] = useState(true);
  const [showMobileIphonePreview, setShowMobileIphonePreview] = useState(false);
  const [loadingScript, setLoadingScript] = useState(false);
  const [previewingVoice, setPreviewingVoice] = useState(false);
  const [voicePreviewUrl, setVoicePreviewUrl] = useState("");
  const [submittingFull, setSubmittingFull] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  useEffect(() => {
    if (preselectedTemplateId) {
      setTemplateId(preselectedTemplateId);
      setQuickTemplateId(preselectedTemplateId);
      const tpl = templates.find((t) => t.id === preselectedTemplateId);
      if (tpl) {
        setVoiceId(tpl.suggestedVoiceId || DEFAULT_VOICE_ID);
        setQuickVoiceId(tpl.suggestedVoiceId || DEFAULT_VOICE_ID);
        setScriptStyle(tpl.suggestedScriptStyle);
        setDurationSec(tpl.suggestedDurationSec);
        setPlatformId(tpl.suggestedPlatform);
      }
    }
  }, [preselectedTemplateId, templates]);

  useEffect(() => {
    if (preselectedCharacterId) setCharacterId(preselectedCharacterId);
  }, [preselectedCharacterId]);

  useEffect(() => {
    if (preselectedOutfitId) setOutfitId(preselectedOutfitId);
  }, [preselectedOutfitId]);

  useEffect(() => {
    if (preselectedProductId) {
      setProductId(preselectedProductId);
      setQuickProductId(preselectedProductId);
      setQuickUseExistingProduct(true);
      const p = products.find((x) => x.id === preselectedProductId);
      if (p?.logoId) {
        setLogoId(p.logoId);
        setQuickLogoId(p.logoId);
      }
    }
  }, [preselectedProductId, products]);

  const isProductFashion = (p: ProductItem | null | undefined) =>
    Boolean(p && (p.isWearableFashion || p.industryGroup === "thoi-trang"));

  useEffect(() => {
    if (quickUseExistingProduct && quickProductId) {
      const p = products.find((x) => x.id === quickProductId);
      if (p) {
        if (p.logoId !== undefined) {
          setQuickLogoId(p.logoId);
        }
        const curTpl = templates.find((t) => t.id === quickTemplateId);
        if (isProductFashion(p) && curTpl?.group !== "thoi-trang") {
          const fashionTpl =
            templates.find((t) => t.id === p.suggestedTemplateId) ||
            templates.find((t) => t.group === "thoi-trang");
          if (fashionTpl) setQuickTemplateId(fashionTpl.id);
        } else if (
          !isProductFashion(p) &&
          p.industryGroup !== "tong-hop" &&
          curTpl?.group !== p.industryGroup
        ) {
          const matchedTpl = templates.find((t) => t.group === p.industryGroup);
          if (matchedTpl) setQuickTemplateId(matchedTpl.id);
        }
      }
    }
  }, [quickUseExistingProduct, quickProductId, products, templates]);

  useEffect(() => {
    if (productId) {
      const p = products.find((x) => x.id === productId);
      if (p) {
        if (p.logoId !== undefined) {
          setLogoId(p.logoId);
        }
        const curTpl = templates.find((t) => t.id === templateId);
        if (isProductFashion(p)) {
          setPerformanceStyle("trinh-dien-thoi-trang");
          if (curTpl?.group !== "thoi-trang") {
            const fashionTpl =
              templates.find((t) => t.id === p.suggestedTemplateId) ||
              templates.find((t) => t.group === "thoi-trang");
            if (fashionTpl) setTemplateId(fashionTpl.id);
          }
        } else if (
          p.industryGroup !== "tong-hop" &&
          curTpl?.group !== p.industryGroup
        ) {
          const matchedTpl = templates.find((t) => t.group === p.industryGroup);
          if (matchedTpl) setTemplateId(matchedTpl.id);
        }
      }
    }
  }, [productId, products, templates]);

  const handleQuickProductFileSelected = async (file: File | null) => {
    setQuickProductFile(file);
    if (!file) {
      setQuickRecognition(null);
      return;
    }
    setQuickRecognizing(true);
    try {
      const res = await api.recognizeProductImage(file, quickProductName);
      const rec = res.recognition;
      setQuickRecognition(rec);
      setQuickProductName((prev) => (prev.trim() ? prev : rec.suggestedNameVi));
      setQuickShortContent((prev) =>
        prev.trim() ? prev : rec.visualHighlightsVi
      );
      if (rec.suggestedTemplateId) {
        setQuickTemplateId(rec.suggestedTemplateId);
      }
    } catch {
      // Dự phòng nhận dạng phía máy chủ khi nhấn Tạo video
    } finally {
      setQuickRecognizing(false);
    }
  };

  useEffect(() => {
    if (!quickProductFile) {
      setQuickFilePreviewUrl("");
      return;
    }
    const objUrl = URL.createObjectURL(quickProductFile);
    setQuickFilePreviewUrl(objUrl);
    return () => URL.revokeObjectURL(objUrl);
  }, [quickProductFile]);

  useEffect(() => {
    if (preselectedVoiceId) {
      setVoiceId(preselectedVoiceId);
      setQuickVoiceId(preselectedVoiceId);
    }
  }, [preselectedVoiceId]);

  const selectedFullProduct =
    products.find((p) => p.id === productId) || null;
  const isFullFashionProduct = isProductFashion(selectedFullProduct);
  const selectedQuickExistingProduct =
    products.find((p) => p.id === quickProductId) || null;

  // Tự động tạo bản chia cảnh chuẩn xác khi người dùng đổi sản phẩm / mẫu / thời lượng ở chế độ 12 bước
  useEffect(() => {
    if (!productId) return;
    api
      .draftScriptFromFacts({
        productId,
        templateId,
        characterId,
        outfitId: isFullFashionProduct ? "" : outfitId,
        scriptStyle,
        durationSec,
        userBrief,
        characterExpression: expression,
        performanceStyle,
        syncMode: voiceSyncMode,
      })
      .then((res) => {
        setScriptDraft(res.script);
        setScenesDraft(res.scenes);
      })
      .catch(() => {});
  }, [
    productId,
    templateId,
    characterId,
    outfitId,
    isFullFashionProduct,
    scriptStyle,
    durationSec,
    expression,
    performanceStyle,
    voiceSyncMode,
  ]);

  const handleQuickSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg("");
    if (!quickUseExistingProduct && !quickProductFile) {
      setErrorMsg("Vui lòng tải ảnh sản phẩm lên (Bước 1) hoặc chuyển sang chọn sản phẩm đã lưu.");
      return;
    }
    setQuickSubmitting(true);
    try {
      const fd = new FormData();
      if (quickUseExistingProduct) {
        fd.append("productId", quickProductId);
      } else if (quickProductFile) {
        fd.append("productImage", quickProductFile);
        fd.append("productName", quickProductName || "Sản phẩm quảng cáo");
        fd.append("brandName", quickBrandName);
        fd.append("price", quickPrice);
      }

      if (quickLogoFile) {
        fd.append("logoFile", quickLogoFile);
      } else if (quickLogoId) {
        fd.append("logoId", quickLogoId);
      }

      fd.append("templateId", quickTemplateId);
      fd.append("voiceId", quickVoiceId);
      fd.append("syncMode", quickSyncMode);
      fd.append("shortContent", quickShortContent);
      fd.append("subtitlesEnabled", String(quickSubtitlesEnabled));
      fd.append("durationSec", String(quickDuration));
      fd.append("platformId", quickPlatform);
      fd.append("videoProvider", quickVideoProvider);

      const res = await api.createQuickProject(fd);
      await onRefresh();
      onProjectCreated(res.project);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Không thể khởi chạy tạo video nhanh."
      );
    } finally {
      setQuickSubmitting(false);
    }
  };

  const handleGenerateAiScript = async () => {
    setLoadingScript(true);
    setErrorMsg("");
    try {
      const res = await api.generateScriptWithAI({
        productId,
        templateId,
        characterId,
        outfitId: isFullFashionProduct ? "" : outfitId,
        scriptStyle,
        durationSec,
        userBrief,
        characterExpression: expression,
        performanceStyle,
        syncMode: voiceSyncMode,
      });
      setScriptDraft(res.script);
      setScenesDraft(res.scenes);
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "Không thể gọi AI viết kịch bản tự động."
      );
    } finally {
      setLoadingScript(false);
    }
  };

  const handlePreviewVoiceInWizard = async () => {
    setPreviewingVoice(true);
    setErrorMsg("");
    try {
      const prod = products.find((p) => p.id === productId);
      const textToRead =
        scenesDraft.map((s) => s.narrationText).join(" ").trim() ||
        "Xin chào quý khách! Khám phá ngay sản phẩm chất lượng cao với ưu đãi hấp dẫn hôm nay!";
      const res = await api.previewVoice({
        voiceId,
        text: textToRead,
        brandName: prod?.brandName,
        brandPronunciation: prod?.brandPronunciation,
        speed: voiceSpeed,
        pitch: voicePitch,
        emotion: voiceEmotion,
        volume: voiceVolume,
        pauseStyle: voicePause,
        adDeliveryStyle: voiceAdStyle,
      });
      setVoicePreviewUrl(res.audioUrl);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Lỗi nghe thử giọng đọc."
      );
    } finally {
      setPreviewingVoice(false);
    }
  };

  const handleFullSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmittingFull(true);
    setErrorMsg("");
    try {
      const prod = products.find((p) => p.id === productId);
      const res = await api.createFullProject({
        title: prod ? `Video Quảng Cáo: ${prod.name}` : "Dự án Video Quảng Cáo AI",
        creationMode: "day-du",
        characterId,
        characterExpression: expression,
        performanceStyle: isFullFashionProduct
          ? "trinh-dien-thoi-trang"
          : performanceStyle,
        outfitId: isFullFashionProduct ? "" : outfitId,
        productId,
        logoId,
        logoPosition,
        logoScalePercent,
        templateId,
        scriptStyle,
        userBrief,
        script: scriptDraft,
        scenes: scenesDraft,
        subtitlesEnabled,
        useAiAutoScript: false,
        voiceSettings: {
          voiceId,
          speed: voiceSpeed,
          pitch: voicePitch,
          emotion: voiceEmotion,
          volume: voiceVolume,
          pauseStyle: voicePause,
          adDeliveryStyle: voiceAdStyle,
          ttsProvider: settings?.defaultTtsProvider || "gemini",
          syncMode: voiceSyncMode,
        },
        backgroundMusicId,
        durationSec,
        platformId,
        videoProvider,
      });
      await onRefresh();
      onProjectCreated(res.project);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Không thể khởi tạo dự án video."
      );
    } finally {
      setSubmittingFull(false);
    }
  };

  const geminiConnected = Boolean(
    settings?.providers.find((p) => p.id === "gemini")?.configured
  );
  const klingConnected = Boolean(
    settings?.providers.find((p) => p.id === "kling")?.configured
  );

  // Đồng bộ mô hình tạo video mặc định từ Cài đặt tài khoản (và tự ưu tiên Kling nếu chỉ có khóa Kling được kết nối)
  useEffect(() => {
    if (!settings) return;
    let preferred: VideoProviderId = settings.defaultVideoProvider || "gemini-omni";
    if (preferred === "gemini-omni" && !geminiConnected && klingConnected) {
      preferred = "kling";
    }
    setVideoProvider(preferred);
    setQuickVideoProvider(preferred);
  }, [settings?.defaultVideoProvider, geminiConnected, klingConnected]);

  // Dữ liệu truyền trực tiếp vào khung xem trước iPhone đúng kích thước tỷ lệ
  const activePreviewPlatform = mode === "nhanh" ? quickPlatform : platformId;
  const activePreviewProd =
    mode === "nhanh"
      ? quickUseExistingProduct
        ? products.find((p) => p.id === quickProductId) || null
        : null
      : products.find((p) => p.id === productId) || null;
  const activePreviewPoster =
    mode === "nhanh"
      ? quickUseExistingProduct
        ? activePreviewProd?.productImageUrl || ""
        : quickFilePreviewUrl
      : activePreviewProd?.productImageUrl || "";
  const activePreviewChar =
    mode === "nhanh"
      ? characters.find((c) => c.isFavorite) || characters[0] || null
      : characters.find((c) => c.id === characterId) || null;
  const activePreviewLogo =
    logos.find((l) => l.id === (mode === "nhanh" ? quickLogoId : logoId)) || null;
  const activePreviewSubsOn =
    mode === "nhanh" ? quickSubtitlesEnabled : subtitlesEnabled;
  const activePreviewSubItems =
    mode === "nhanh"
      ? [
          {
            id: "q-sub-1",
            sceneIndex: 0,
            startSec: 0,
            endSec: 5,
            text:
              quickShortContent.trim() ||
              activePreviewProd?.adContent ||
              activePreviewProd?.benefits ||
              "Phụ đề tiếng Việt tự động căn khớp từng cảnh quảng cáo",
          },
        ]
      : scenesDraft.map((s, idx) => ({
          id: `d-sub-${idx}`,
          sceneIndex: idx,
          startSec: idx * 5,
          endSec: (idx + 1) * 5,
          text: s.subtitleText || s.narrationText,
        }));

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Thanh tiêu đề & chuyển đổi 2 chế độ: Tạo Nhanh (6 bước) & Chuyên Sâu (12 bước) */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3.5">
        <div>
          <h2 className="text-xl sm:text-2xl font-extrabold text-white">
            Xưởng Tạo Video Quảng Cáo AI Tiếng Việt
          </h2>
          <p className="text-xs sm:text-sm text-slate-400 mt-1">
            Chọn chế độ Tạo Nhanh hoặc Quy trình 12 bước kết hợp xem trước trực tiếp trên khung iPhone chuẩn tỷ lệ.
          </p>
        </div>

        <div className="w-full sm:w-auto grid grid-cols-2 sm:inline-flex p-1.5 rounded-2xl bg-slate-900 border border-slate-800 self-start">
          <button
            type="button"
            onClick={() => setMode("nhanh")}
            className={`px-3 sm:px-4 py-2 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 sm:gap-2 transition cursor-pointer ${
              mode === "nhanh"
                ? "bg-gradient-to-r from-amber-400 to-orange-500 text-slate-950 shadow"
                : "text-slate-300 hover:text-white"
            }`}
          >
            <Sparkles className="w-3.5 h-3.5 shrink-0" />
            <span>Tạo Nhanh (6 bước)</span>
          </button>
          <button
            type="button"
            onClick={() => setMode("day-du")}
            className={`px-3 sm:px-4 py-2 rounded-xl text-xs font-extrabold flex items-center justify-center gap-1.5 sm:gap-2 transition cursor-pointer ${
              mode === "day-du"
                ? "bg-amber-500 text-slate-950 shadow"
                : "text-slate-300 hover:text-white"
            }`}
          >
            <Clapperboard className="w-3.5 h-3.5 shrink-0" />
            <span>Đầy đủ (12 bước)</span>
          </button>
        </div>
      </div>

      {/* Nút mở nhanh khung xem trước iPhone trên Mobile & Tablet (< 1280px) */}
      <div className="xl:hidden">
        <button
          type="button"
          onClick={() => setShowMobileIphonePreview((v) => !v)}
          className="w-full py-2.5 px-4 rounded-2xl bg-slate-900 border border-amber-500/35 text-xs font-extrabold text-amber-300 flex items-center justify-between cursor-pointer"
        >
          <span className="flex items-center gap-2">
            <Smartphone className="w-4 h-4 text-amber-400" />
            <span>
              {showMobileIphonePreview
                ? "Ẩn khung xem trước iPhone chuẩn tỷ lệ"
                : "Mở khung xem trước iPhone chuẩn tỷ lệ & bật/tắt phụ đề"}
            </span>
          </span>
          <span className="px-2 py-0.5 rounded-full bg-amber-500/20 text-[11px]">
            {activePreviewSubsOn ? "Phụ đề: BẬT" : "Phụ đề: TẮT"}
          </span>
        </button>

        {showMobileIphonePreview && (
          <div className="mt-3 p-4 rounded-2xl bg-slate-900 border border-slate-800">
            <IPhoneVideoPreview
              platformId={activePreviewPlatform}
              posterImageUrl={activePreviewPoster}
              secondaryImageUrl={activePreviewChar?.imageUrl}
              brandTitle={
                quickBrandName ||
                activePreviewProd?.brandName ||
                settings?.defaultBrandName
              }
              subtitles={activePreviewSubItems}
              subtitlesEnabled={activePreviewSubsOn}
              onToggleSubtitles={(next) =>
                mode === "nhanh"
                  ? setQuickSubtitlesEnabled(next)
                  : setSubtitlesEnabled(next)
              }
              logo={activePreviewLogo}
              logoEnabled={Boolean(activePreviewLogo)}
              logoPosition={
                mode === "nhanh"
                  ? activePreviewLogo?.defaultPosition || "tren-phai"
                  : logoPosition
              }
              logoScalePercent={
                mode === "nhanh"
                  ? activePreviewLogo?.defaultScalePercent || 16
                  : logoScalePercent
              }
              showContactBanner={Boolean(
                activePreviewProd?.contactInfo || settings?.defaultHotline
              )}
              contactText={
                activePreviewProd?.contactInfo ||
                (settings?.defaultHotline
                  ? `Liên hệ: ${settings.defaultHotline}`
                  : "")
              }
              showCtaButton={true}
              ctaText={activePreviewProd?.callToAction || "Đặt hàng ngay"}
            />
          </div>
        )}
      </div>

      {((mode === "nhanh" ? quickVideoProvider : videoProvider) === "kling"
        ? !klingConnected
        : !geminiConnected) && (
        <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/35 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-amber-100">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <span>
              <strong>Lưu ý kết nối thực tế:</strong> Mô hình tạo video đang chọn (
              <strong>
                {(mode === "nhanh" ? quickVideoProvider : videoProvider) ===
                "kling"
                  ? "Kling AI Video"
                  : "Google Gemini Omni 1.2 Flash"}
              </strong>
              ) hiện chưa lưu khóa API trên máy chủ. Hãy nhấn &ldquo;Nhập khóa API&rdquo; để lưu khóa hoặc đổi sang mô hình đã kết nối.
            </span>
          </div>
          <button
            type="button"
            onClick={() => onNavigate("cai-dat-tai-khoan")}
            className="shrink-0 px-3.5 py-1.5 rounded-xl bg-amber-400 text-slate-950 font-bold text-xs cursor-pointer"
          >
            Nhập khóa API
          </button>
        </div>
      )}

      {errorMsg && (
        <div className="p-4 rounded-2xl bg-rose-500/15 border border-rose-500/35 text-xs text-rose-200">
          {errorMsg}
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <div className="xl:col-span-8 min-w-0">
          {/* =====================================================================
              CHẾ ĐỘ 1: TÍNH NĂNG TẠO VIDEO NHANH (6 BƯỚC - MỤC XIV)
             ===================================================================== */}
          {mode === "nhanh" ? (
            <form
              onSubmit={handleQuickSubmit}
              className="p-4 sm:p-6 lg:p-7 rounded-3xl bg-slate-900 border border-amber-500/30 shadow-xl space-y-5 sm:space-y-6"
            >
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-800 pb-4">
                <div>
                  <span className="text-xs font-extrabold text-amber-400 uppercase tracking-wider">
                    Chế độ rút gọn thông minh
                  </span>
                  <h3 className="text-lg sm:text-xl font-extrabold text-white mt-0.5">
                    TẠO VIDEO QUẢNG CÁO NGAY
                  </h3>
                </div>
                <span className="self-start sm:self-auto px-3 py-1 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-bold">
                  AI tự động chọn nhân vật, góc quay & dựng phim
                </span>
              </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Bước 1: Ảnh sản phẩm */}
            <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold text-amber-400">
                  1. Ảnh sản phẩm quảng cáo *
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setQuickUseExistingProduct(!quickUseExistingProduct)
                  }
                  className="text-[11px] font-semibold text-sky-400 hover:underline cursor-pointer"
                >
                  {quickUseExistingProduct
                    ? "Chuyển sang tải ảnh mới từ máy"
                    : `Hoặc chọn sản phẩm có sẵn (${products.length})`}
                </button>
              </div>

              {quickUseExistingProduct ? (
                <div className="space-y-2">
                  <select
                    value={quickProductId}
                    onChange={(e) => setQuickProductId(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white"
                  >
                    {products.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} {p.price ? `(${p.price})` : ""}{" "}
                        {isProductFashion(p) ? "• [Thời trang]" : ""}
                      </option>
                    ))}
                  </select>
                  {isProductFashion(selectedQuickExistingProduct) && (
                    <div className="p-2.5 rounded-xl bg-emerald-950/35 border border-emerald-500/40 text-[11px] text-emerald-200 flex items-center gap-2 font-semibold">
                      <Shirt className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <span>
                        Sản phẩm Thời trang: Người mẫu AI sẽ mặc trực tiếp trang phục này trên người!
                      </span>
                    </div>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  <label className="p-4 rounded-xl bg-slate-900 border border-dashed border-amber-500/50 flex items-center justify-center gap-2 text-xs text-amber-300 font-bold cursor-pointer hover:bg-slate-800">
                    <Upload className="w-4 h-4" />
                    <span className="truncate">
                      {quickProductFile
                        ? `Đã chọn: ${quickProductFile.name}`
                        : "Tải ảnh sản phẩm lên (AI tự động nhận dạng sản phẩm)"}
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) =>
                        handleQuickProductFileSelected(
                          e.target.files?.[0] || null
                        )
                      }
                    />
                  </label>
                  {quickRecognizing && (
                    <div className="px-3 py-2 rounded-xl bg-amber-500/15 border border-amber-400/35 text-[11px] text-amber-200 font-bold flex items-center gap-2 animate-pulse">
                      <Sparkles className="w-3.5 h-3.5 shrink-0" />
                      <span>AI đang nhận dạng ảnh sản phẩm đầu vào...</span>
                    </div>
                  )}
                  {quickRecognition && !quickRecognizing && (
                    <div
                      className={`px-3 py-2 rounded-xl border text-[11px] font-semibold flex items-start gap-2 ${
                        quickRecognition.isWearableFashion
                          ? "bg-emerald-950/35 border-emerald-500/45 text-emerald-200"
                          : "bg-sky-950/35 border-sky-500/40 text-sky-200"
                      }`}
                    >
                      {quickRecognition.isWearableFashion ? (
                        <Shirt className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                      ) : (
                        <Sparkles className="w-3.5 h-3.5 text-sky-400 shrink-0 mt-0.5" />
                      )}
                      <span>
                        {quickRecognition.isWearableFashion
                          ? `AI nhận dạng: ${quickRecognition.detectedCategoryVi} (Thời trang) • Người mẫu sẽ mặc trực tiếp trang phục này!`
                          : `AI nhận dạng: ${quickRecognition.industryLabelVi} (${quickRecognition.detectedCategoryVi}) • Đã tự động khớp mẫu quảng cáo.`}
                      </span>
                    </div>
                  )}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                    <input
                      type="text"
                      value={quickProductName}
                      onChange={(e) => setQuickProductName(e.target.value)}
                      placeholder="Tên sản phẩm"
                      className="col-span-1 px-2.5 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white"
                    />
                    <input
                      type="text"
                      value={quickBrandName}
                      onChange={(e) => setQuickBrandName(e.target.value)}
                      placeholder="Thương hiệu"
                      className="col-span-1 px-2.5 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white"
                    />
                    <input
                      type="text"
                      value={quickPrice}
                      onChange={(e) => setQuickPrice(e.target.value)}
                      placeholder="Giá (VD: 199k)"
                      className="col-span-1 px-2.5 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Bước 2: Tải Logo nếu có (dùng đúng tệp gốc, không đưa vào AI) */}
            <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold text-emerald-400 flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4" />
                  <span>2. Logo thương hiệu gốc (Nếu có – ghép đúng tệp gốc, không vẽ lại)</span>
                </span>
              </div>

              <select
                value={quickLogoId}
                onChange={(e) => {
                  setQuickLogoId(e.target.value);
                  setQuickLogoFile(null);
                }}
                className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white"
              >
                <option value="">-- Không chèn logo hoặc tải tệp logo mới bên dưới --</option>
                {logos.map((lg) => (
                  <option key={lg.id} value={lg.id}>
                    Kho logo gốc: {lg.name} ({lg.width}×{lg.height})
                  </option>
                ))}
              </select>

              <label className="p-2.5 rounded-xl bg-slate-900 border border-dashed border-emerald-500/40 flex items-center justify-center gap-2 text-xs text-emerald-300 font-semibold cursor-pointer hover:bg-slate-800">
                <Upload className="w-4 h-4" />
                <span className="truncate">
                  {quickLogoFile
                    ? `Tệp logo gốc mới: ${quickLogoFile.name}`
                    : "Hoặc tải tệp Logo gốc PNG/SVG mới từ máy tính"}
                </span>
                <input
                  type="file"
                  accept=".png,.svg,.webp,.jpg,.jpeg"
                  className="hidden"
                  onChange={(e) => setQuickLogoFile(e.target.files?.[0] || null)}
                />
              </label>
            </div>

            {/* Bước 3: Chọn mẫu quảng cáo */}
            <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-2">
              <label className="block text-xs font-extrabold text-amber-400">
                3. Chọn mẫu quảng cáo ({templates.length} mẫu ngành hàng)
              </label>
              <select
                value={quickTemplateId}
                onChange={(e) => setQuickTemplateId(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white"
              >
                {templates.map((tpl) => (
                  <option key={tpl.id} value={tpl.id}>
                    [{tpl.groupLabel}] {tpl.name} ({tpl.suggestedDurationSec}s)
                  </option>
                ))}
              </select>
            </div>

            {/* Bước 4: Chọn giọng đọc (Mặc định Nữ miền Bắc) */}
            <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-2.5">
              <label className="block text-xs font-extrabold text-amber-400">
                4. Chọn giọng đọc tiếng Việt & chế độ khẩu hình
              </label>
              <select
                value={quickVoiceId}
                onChange={(e) => setQuickVoiceId(e.target.value)}
                className="w-full px-3 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white"
              >
                {voices.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} {v.isDefault ? "(Mặc định ưu tiên)" : ""}
                  </option>
                ))}
              </select>
              <select
                value={quickSyncMode}
                onChange={(e) =>
                  setQuickSyncMode(e.target.value as VoiceSyncMode)
                }
                className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs text-emerald-300 font-semibold"
              >
                <option value="thuyet-minh-tvc">
                  Khẩu hình: Thuyết minh chuẩn TVC (Khớp từng cảnh – Không mấp máy môi lệch tiếng)
                </option>
                <option value="thoai-truc-tiep">
                  Khẩu hình: Nhân vật nói trực tiếp khớp môi AI (Đồng bộ tiếng nói & khẩu hình)
                </option>
              </select>
            </div>
          </div>

          {/* Bước 5: Nội dung ngắn + Nền tảng & Thời lượng */}
          <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-4">
            <div>
              <label className="block text-xs font-extrabold text-amber-400 mb-1.5">
                5. Nhập nội dung mô tả ngắn / điểm nổi bật / khuyến mãi
              </label>
              <textarea
                rows={2}
                value={quickShortContent}
                onChange={(e) => setQuickShortContent(e.target.value)}
                placeholder="Ví dụ: Trà đào cam sả ủ tươi mát lạnh, giảm 20% khung giờ vàng chiều nay, giao tận nơi nhanh chóng..."
                className="w-full px-3.5 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-sm text-white"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div>
                <label className="block text-xs font-semibold text-amber-300 mb-1">
                  Mô hình AI tạo video
                </label>
                <select
                  value={quickVideoProvider}
                  onChange={(e) =>
                    setQuickVideoProvider(e.target.value as VideoProviderId)
                  }
                  className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-amber-500/45 text-xs text-white font-semibold"
                >
                  <option value="gemini-omni">
                    Google Gemini Omni 1.2{" "}
                    {geminiConnected ? "• Đã kết nối" : "• Chưa có khóa"}
                  </option>
                  <option value="kling">
                    Kling AI Video (Singapore){" "}
                    {klingConnected ? "• Đã kết nối" : "• Chưa có khóa"}
                  </option>
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Nền tảng & Tỷ lệ xuất video
                </label>
                <select
                  value={quickPlatform}
                  onChange={(e) =>
                    setQuickPlatform(e.target.value as ExportPlatformPresetId)
                  }
                  className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white"
                >
                  {EXPORT_PLATFORMS.map((pl) => (
                    <option key={pl.id} value={pl.id}>
                      {pl.platformName} – {pl.formatLabel} ({pl.width}×{pl.height})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Thời lượng video
                </label>
                <select
                  value={quickDuration}
                  onChange={(e) =>
                    setQuickDuration(Number(e.target.value) as VideoDurationOption)
                  }
                  className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white"
                >
                  {DURATION_OPTIONS.map((d) => (
                    <option key={d.value} value={d.value}>
                      {d.label} ({d.sceneCountHint})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Phụ đề tiếng Việt trên video
                </label>
                <button
                  type="button"
                  onClick={() => setQuickSubtitlesEnabled((v) => !v)}
                  className={`w-full px-3 py-2 rounded-xl border text-xs font-extrabold flex items-center justify-center gap-2 transition cursor-pointer ${
                    quickSubtitlesEnabled
                      ? "bg-amber-500/20 border-amber-400/50 text-amber-200"
                      : "bg-slate-900 border-slate-700 text-slate-400"
                  }`}
                >
                  {quickSubtitlesEnabled ? (
                    <Captions className="w-4 h-4 text-amber-400" />
                  ) : (
                    <CaptionsOff className="w-4 h-4 text-slate-400" />
                  )}
                  <span>
                    {quickSubtitlesEnabled
                      ? "Đang BẬT phụ đề"
                      : "Đang TẮT phụ đề"}
                  </span>
                </button>
              </div>
            </div>
          </div>

          {/* Bước 6: Nút chính */}
          <button
            type="submit"
            disabled={quickSubmitting}
            className="w-full py-4 rounded-2xl bg-gradient-to-r from-amber-400 via-amber-500 to-orange-500 hover:from-amber-300 hover:to-orange-400 text-slate-950 font-extrabold text-base tracking-wide shadow-xl shadow-amber-500/25 flex items-center justify-center gap-2.5 transition cursor-pointer disabled:opacity-50"
          >
            <Sparkles className="w-5 h-5" />
            <span>
              {quickSubmitting
                ? "Đang khởi tạo dự án & đưa vào hàng đợi AI..."
                : "6. TẠO VIDEO QUẢNG CÁO NGAY"}
            </span>
          </button>
        </form>
      ) : (
        /* =====================================================================
           CHẾ ĐỘ 2: QUY TRÌNH TẠO VIDEO TỰ ĐỘNG 12 BƯỚC ĐẦY ĐỦ (MỤC XI)
           ===================================================================== */
        <form onSubmit={handleFullSubmit} className="space-y-6">
          {/* Bước 1 - 4: Nhân vật, Trang phục, Sản phẩm, Logo gốc */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <div className="p-5 rounded-2xl bg-slate-900 border border-slate-800 space-y-3">
              <div className="text-xs font-extrabold text-amber-400">
                BƯỚC 1: CHỌN NHÂN VẬT AI & BIỂU CẢM
              </div>
              <select
                value={characterId}
                onChange={(e) => setCharacterId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
              >
                {characters.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.ageRange})
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-emerald-300/90">
                Ảnh chân dung gốc được truyền trực tiếp làm khóa tham chiếu nhân vật + khóa khung hình nối cảnh, giữ đúng nét mặt, kiểu tóc & màu da xuyên suốt.
              </p>
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={expression}
                  onChange={(e) =>
                    setExpression(e.target.value as CharacterExpression)
                  }
                  className="px-2.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white"
                >
                  {CHARACTER_EXPRESSIONS.map((ex) => (
                    <option key={ex.id} value={ex.id}>
                      Biểu cảm: {ex.label}
                    </option>
                  ))}
                </select>
                <select
                  value={performanceStyle}
                  onChange={(e) =>
                    setPerformanceStyle(e.target.value as PerformanceStyle)
                  }
                  className="px-2.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white"
                >
                  {PERFORMANCE_STYLES.map((st) => (
                    <option key={st.id} value={st.id}>
                      {st.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div
              className={`p-5 rounded-2xl bg-slate-900 border space-y-3 ${
                isFullFashionProduct
                  ? "border-emerald-500/45"
                  : "border-slate-800"
              }`}
            >
              <div className="text-xs font-extrabold text-amber-400 flex items-center justify-between gap-2">
                <span>BƯỚC 2: CHỌN TRANG PHỤC ĐỒNG NHẤT</span>
                {isFullFashionProduct && (
                  <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-[10px] font-extrabold">
                    Tự động mặc sản phẩm
                  </span>
                )}
              </div>

              {isFullFashionProduct && selectedFullProduct ? (
                <div className="p-3 rounded-xl bg-emerald-950/30 border border-emerald-500/35 flex items-center gap-3">
                  <img
                    src={selectedFullProduct.productImageUrl}
                    alt={selectedFullProduct.name}
                    className="w-12 h-14 rounded-lg object-cover border border-emerald-400/40 shrink-0 bg-slate-950"
                  />
                  <div className="min-w-0">
                    <div className="text-xs font-extrabold text-emerald-200 flex items-center gap-1.5">
                      <Shirt className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <span className="truncate">
                        Người mẫu mặc trực tiếp: {selectedFullProduct.name}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-300 mt-1 leading-snug">
                      Sản phẩm thuộc lĩnh vực Thời trang nên hệ thống tự động khóa người mẫu mặc đúng trang phục này (đã tắt tạp dề & trang phục rời khác).
                    </p>
                  </div>
                </div>
              ) : (
                <>
                  <select
                    value={outfitId}
                    onChange={(e) => setOutfitId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
                  >
                    {outfits.map((o) => (
                      <option key={o.id} value={o.id}>
                        [{o.collectionName}] {o.name} – {o.colorPalette}
                      </option>
                    ))}
                  </select>
                  <p className="text-[11px] text-slate-400">
                    Trang phục được khóa tham chiếu xuyên suốt các cảnh, không tự ý đổi màu hay kiểu áo giữa chừng.
                  </p>
                </>
              )}
            </div>

            <div className="p-5 rounded-2xl bg-slate-900 border border-slate-800 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold text-amber-400">
                  BƯỚC 3: CHỌN SẢN PHẨM QUẢNG CÁO
                </span>
                <button
                  type="button"
                  onClick={() => onNavigate("quan-ly-san-pham")}
                  className="text-[11px] font-bold text-sky-400 hover:underline cursor-pointer"
                >
                  + Tải sản phẩm mới
                </button>
              </div>
              <select
                value={productId}
                onChange={(e) => setProductId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
              >
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} {p.brandName ? `– ${p.brandName}` : ""}{" "}
                    {p.price ? `(${p.price})` : ""}
                  </option>
                ))}
              </select>
            </div>

            <div className="p-5 rounded-2xl bg-slate-900 border border-emerald-500/30 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-extrabold text-emerald-400 flex items-center gap-1.5">
                  <ShieldCheck className="w-4 h-4" />
                  <span>BƯỚC 4: CHỌN LOGO THƯƠNG HIỆU GỐC (LỚP PHỦ ĐỘC LẬP)</span>
                </span>
                <button
                  type="button"
                  onClick={() => onNavigate("quan-ly-logo")}
                  className="text-[11px] font-bold text-emerald-300 hover:underline cursor-pointer"
                >
                  + Tải logo gốc
                </button>
              </div>
              <select
                value={logoId}
                onChange={(e) => setLogoId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
              >
                <option value="">-- Không chèn logo --</option>
                {logos.map((lg) => (
                  <option key={lg.id} value={lg.id}>
                    {lg.name} ({lg.width}×{lg.height} • Khóa tỷ lệ)
                  </option>
                ))}
              </select>
              {logoId && (
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={logoPosition}
                    onChange={(e) =>
                      setLogoPosition(e.target.value as LogoPositionPreset)
                    }
                    className="px-2.5 py-1.5 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white"
                  >
                    {LOGO_POSITIONS.filter((p) => p.id !== "tuy-chinh").map((pos) => (
                      <option key={pos.id} value={pos.id}>
                        {pos.label}
                      </option>
                    ))}
                  </select>
                  <div className="flex items-center gap-2 px-2">
                    <span className="text-[11px] text-slate-300 whitespace-nowrap">
                      Cỡ: {logoScalePercent}%
                    </span>
                    <input
                      type="range"
                      min={6}
                      max={28}
                      value={logoScalePercent}
                      onChange={(e) => setLogoScalePercent(Number(e.target.value))}
                      className="w-full accent-emerald-400"
                    />
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Bước 5, 7, 8: Mẫu quảng cáo, Giọng đọc tiếng Việt, Thời lượng & Nền tảng */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <div className="p-5 rounded-2xl bg-slate-900 border border-slate-800 space-y-3">
              <div className="text-xs font-extrabold text-amber-400">
                BƯỚC 5: MẪU QUẢNG CÁO & PHONG CÁCH
              </div>
              <select
                value={templateId}
                onChange={(e) => setTemplateId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white"
              >
                {templates.map((tpl) => (
                  <option key={tpl.id} value={tpl.id}>
                    [{tpl.groupLabel}] {tpl.name}
                  </option>
                ))}
              </select>
              <select
                value={scriptStyle}
                onChange={(e) => setScriptStyle(e.target.value as AdScriptStyleId)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white"
              >
                {AD_SCRIPT_STYLES.map((st) => (
                  <option key={st.id} value={st.id}>
                    Phong cách: {st.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="p-5 rounded-2xl bg-slate-900 border border-slate-800 space-y-3">
              <div className="text-xs font-extrabold text-amber-400 flex items-center gap-1.5">
                <Mic className="w-3.5 h-3.5" />
                <span>BƯỚC 7: GIỌNG ĐỌC TIẾNG VIỆT (MẶC ĐỊNH NỮ MIỀN BẮC)</span>
              </div>
              <select
                value={voiceId}
                onChange={(e) => setVoiceId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white"
              >
                {voices.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name} {v.isDefault ? "(Mặc định)" : ""}
                  </option>
                ))}
              </select>
              <select
                value={voiceSyncMode}
                onChange={(e) =>
                  setVoiceSyncMode(e.target.value as VoiceSyncMode)
                }
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-emerald-500/40 text-[11px] text-emerald-300 font-semibold"
              >
                <option value="thuyet-minh-tvc">
                  Chế độ TVC: Thuyết minh khớp từng cảnh (Nhân vật mỉm cười/diễn xuất, không lệch môi)
                </option>
                <option value="thoai-truc-tiep">
                  Chế độ Thoại trực tiếp: Nhân vật nói khớp khẩu hình AI trên hình
                </option>
              </select>
              <div className="grid grid-cols-3 gap-2">
                <select
                  value={voiceEmotion}
                  onChange={(e) => setVoiceEmotion(e.target.value as VoiceEmotion)}
                  className="px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-[11px] text-white"
                >
                  {VOICE_EMOTIONS.map((em) => (
                    <option key={em.id} value={em.id}>
                      {em.label}
                    </option>
                  ))}
                </select>
                <select
                  value={voicePause}
                  onChange={(e) => setVoicePause(e.target.value as VoicePauseStyle)}
                  className="px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-[11px] text-white"
                >
                  {VOICE_PAUSE_STYLES.map((ps) => (
                    <option key={ps.id} value={ps.id}>
                      {ps.label}
                    </option>
                  ))}
                </select>
                <select
                  value={voiceAdStyle}
                  onChange={(e) =>
                    setVoiceAdStyle(e.target.value as VoiceAdDeliveryStyle)
                  }
                  className="px-2 py-1.5 rounded-lg bg-slate-950 border border-slate-700 text-[11px] text-white"
                >
                  {VOICE_AD_STYLES.map((as) => (
                    <option key={as.id} value={as.id}>
                      {as.label}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-3 gap-2 text-[11px] text-slate-300">
                <label>
                  Tốc độ {voiceSpeed}x
                  <input
                    type="range"
                    min={0.8}
                    max={1.3}
                    step={0.05}
                    value={voiceSpeed}
                    onChange={(e) => setVoiceSpeed(Number(e.target.value))}
                    className="w-full accent-amber-400"
                  />
                </label>
                <label>
                  Cao độ {voicePitch}
                  <input
                    type="range"
                    min={-3}
                    max={3}
                    step={1}
                    value={voicePitch}
                    onChange={(e) => setVoicePitch(Number(e.target.value))}
                    className="w-full accent-amber-400"
                  />
                </label>
                <label>
                  Âm lượng {voiceVolume}%
                  <input
                    type="range"
                    min={60}
                    max={140}
                    step={10}
                    value={voiceVolume}
                    onChange={(e) => setVoiceVolume(Number(e.target.value))}
                    className="w-full accent-amber-400"
                  />
                </label>
              </div>
            </div>

            <div className="p-5 rounded-2xl bg-slate-900 border border-slate-800 space-y-3">
              <div className="text-xs font-extrabold text-amber-400">
                BƯỚC 8: THỜI LƯỢNG, NỀN TẢNG & NHẠC NỀN
              </div>
              <select
                value={durationSec}
                onChange={(e) =>
                  setDurationSec(Number(e.target.value) as VideoDurationOption)
                }
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white"
              >
                {DURATION_OPTIONS.map((d) => (
                  <option key={d.value} value={d.value}>
                    Thời lượng: {d.label} ({d.sceneCountHint})
                  </option>
                ))}
              </select>
              <select
                value={platformId}
                onChange={(e) =>
                  setPlatformId(e.target.value as ExportPlatformPresetId)
                }
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white"
              >
                {EXPORT_PLATFORMS.map((pl) => (
                  <option key={pl.id} value={pl.id}>
                    {pl.platformName} – {pl.formatLabel} ({pl.width}×{pl.height})
                  </option>
                ))}
              </select>
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={backgroundMusicId}
                  onChange={(e) => setBackgroundMusicId(e.target.value)}
                  className="px-2.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white"
                >
                  {musicTracks.map((m) => (
                    <option key={m.id} value={m.id}>
                      Nhạc: {m.name}
                    </option>
                  ))}
                </select>
                <select
                  value={videoProvider}
                  onChange={(e) =>
                    setVideoProvider(e.target.value as VideoProviderId)
                  }
                  className="px-2.5 py-2 rounded-xl bg-slate-950 border border-amber-500/45 text-xs text-white font-semibold"
                >
                  <option value="gemini-omni">
                    Gemini Omni 1.2 {geminiConnected ? "(Đã kết nối)" : "(Chưa có khóa)"}
                  </option>
                  <option value="kling">
                    Kling AI Video {klingConnected ? "(Đã kết nối)" : "(Chưa có khóa)"}
                  </option>
                </select>
              </div>
            </div>
          </div>

          {/* Bước 6 & 9: AI Viết kịch bản quảng cáo tiếng Việt & Bảng phân cảnh */}
          <div className="p-6 rounded-2xl bg-slate-900 border border-slate-800 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <div className="text-xs font-extrabold text-amber-400 flex items-center gap-1.5">
                  <FileText className="w-4 h-4" />
                  <span>BƯỚC 6 & BƯỚC 9: KỊCH BẢN QUẢNG CÁO TIẾNG VIỆT & PHÂN CẢNH GÓC QUAY</span>
                </div>
                <p className="text-xs text-slate-400 mt-0.5">
                  Chỉ sử dụng thông tin thật từ sản phẩm (không tự bịa chứng nhận, giải thưởng hay giá bán).
                </p>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setSubtitlesEnabled((v) => !v)}
                  className={`px-3 py-2 rounded-xl font-extrabold text-xs flex items-center gap-1.5 border transition cursor-pointer ${
                    subtitlesEnabled
                      ? "bg-amber-500/20 border-amber-400/50 text-amber-200"
                      : "bg-slate-950 border-slate-700 text-slate-400"
                  }`}
                >
                  {subtitlesEnabled ? (
                    <Captions className="w-3.5 h-3.5 text-amber-400" />
                  ) : (
                    <CaptionsOff className="w-3.5 h-3.5 text-slate-400" />
                  )}
                  <span>
                    {subtitlesEnabled ? "Phụ đề: BẬT" : "Phụ đề: TẮT"}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={previewingVoice}
                  onClick={handlePreviewVoiceInWizard}
                  className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-amber-300 font-bold text-xs flex items-center gap-1.5 cursor-pointer"
                >
                  <Volume2 className="w-3.5 h-3.5" />
                  <span>
                    {previewingVoice ? "Đang tạo giọng..." : "Nghe thử giọng đọc"}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={loadingScript}
                  onClick={handleGenerateAiScript}
                  className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs flex items-center gap-1.5 cursor-pointer"
                >
                  <Wand2 className="w-3.5 h-3.5" />
                  <span>
                    {loadingScript
                      ? "AI đang phân tích ảnh & viết..."
                      : "Yêu cầu AI viết kịch bản mới"}
                  </span>
                </button>
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Yêu cầu bổ sung cho kịch bản (Nếu có)
              </label>
              <input
                type="text"
                value={userBrief}
                onChange={(e) => setUserBrief(e.target.value)}
                placeholder="Ví dụ: Nhấn mạnh ưu đãi mua 2 tặng 1 dịp cuối tuần cho dân văn phòng..."
                className="w-full px-3.5 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
              />
            </div>

            {voicePreviewUrl && (
              <div className="p-3 rounded-xl bg-emerald-950/30 border border-emerald-500/30 flex items-center gap-3">
                <span className="text-xs font-bold text-emerald-300 shrink-0">
                  Bản nghe thử kịch bản:
                </span>
                <audio controls autoPlay src={voicePreviewUrl} className="w-full h-8" />
              </div>
            )}

            {/* Danh sách phân cảnh chi tiết */}
            <div className="space-y-3">
              {scenesDraft.map((sc, idx) => (
                <div
                  key={sc.id}
                  className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-3"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-extrabold text-amber-300">
                      {sc.title} • Thời lượng {sc.durationSec} giây
                    </span>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[11px] text-slate-400 flex items-center gap-1">
                        <Camera className="w-3.5 h-3.5 text-sky-400" />
                        Góc quay:
                      </span>
                      <select
                        value={sc.cameraAngle}
                        onChange={(e) => {
                          const next = [...scenesDraft];
                          next[idx] = {
                            ...sc,
                            cameraAngle: e.target.value as CameraAngleId,
                          };
                          setScenesDraft(next);
                        }}
                        className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
                      >
                        {CAMERA_ANGLES.map((ca) => (
                          <option key={ca.id} value={ca.id}>
                            {ca.label}
                          </option>
                        ))}
                      </select>

                      <select
                        value={sc.visualEffect}
                        onChange={(e) => {
                          const next = [...scenesDraft];
                          next[idx] = {
                            ...sc,
                            visualEffect: e.target.value as VisualEffectId,
                          };
                          setScenesDraft(next);
                        }}
                        className="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
                      >
                        {VISUAL_EFFECTS.map((ef) => (
                          <option key={ef.id} value={ef.id}>
                            {ef.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                        Lời đọc & Phụ đề tiếng Việt
                      </label>
                      <textarea
                        rows={2}
                        value={sc.narrationText}
                        onChange={(e) => {
                          const val = e.target.value;
                          const next = [...scenesDraft];
                          next[idx] = {
                            ...sc,
                            narrationText: val,
                            subtitleText: val,
                          };
                          setScenesDraft(next);
                        }}
                        className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                        Mô tả hành động & bối cảnh quay
                      </label>
                      <textarea
                        rows={2}
                        value={sc.visualDescriptionVi}
                        onChange={(e) => {
                          const next = [...scenesDraft];
                          next[idx] = {
                            ...sc,
                            visualDescriptionVi: e.target.value,
                          };
                          setScenesDraft(next);
                        }}
                        className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-700 text-xs text-white"
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Bước 10 - 12: Khởi chạy hàng đợi AI tạo video, ghép Logo gốc & kiểm định MP4 */}
          <div className="p-5 rounded-2xl bg-emerald-950/20 border border-emerald-500/30 flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="flex items-start gap-3 text-xs text-slate-200">
              <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
              <div>
                <div className="font-bold text-white">
                  Bước 10 – 12: Tự động gửi tham chiếu AI, ghép âm thanh, phụ đề & chèn Logo gốc độc lập
                </div>
                <p className="text-slate-400 mt-0.5">
                  Sau khi dựng xong, hệ thống tự động đối chiếu mã SHA-256 và tỷ lệ Logo gốc trước khi cho phép xuất tệp MP4.
                </p>
              </div>
            </div>

            <button
              type="submit"
              disabled={submittingFull}
              className="w-full sm:w-auto shrink-0 px-7 py-3.5 rounded-2xl bg-gradient-to-r from-amber-400 via-amber-500 to-orange-500 hover:from-amber-300 hover:to-orange-400 text-slate-950 font-extrabold text-sm shadow-xl shadow-amber-500/25 cursor-pointer disabled:opacity-50"
            >
              {submittingFull
                ? "Đang đưa vào hàng đợi..."
                : "BẮT ĐẦU TẠO VIDEO MP4"}
            </button>
          </div>
        </form>
      )}
        </div>

        {/* Cột phải trên màn hình lớn: Khung xem trước trực tiếp iPhone đúng kích thước tỷ lệ */}
        <div className="hidden xl:block xl:col-span-4 sticky top-6">
          <div className="p-5 rounded-3xl bg-slate-900 border border-slate-800 space-y-3 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2.5">
              <div>
                <div className="text-xs font-extrabold text-amber-400 uppercase tracking-wider">
                  Mô phỏng hiển thị thực tế
                </div>
                <h4 className="text-sm font-bold text-white mt-0.5">
                  Khung xem trước iPhone chuẩn tỷ lệ
                </h4>
              </div>
            </div>

            <IPhoneVideoPreview
              platformId={activePreviewPlatform}
              posterImageUrl={activePreviewPoster}
              secondaryImageUrl={activePreviewChar?.imageUrl}
              brandTitle={
                quickBrandName ||
                activePreviewProd?.brandName ||
                settings?.defaultBrandName
              }
              subtitles={activePreviewSubItems}
              subtitlesEnabled={activePreviewSubsOn}
              onToggleSubtitles={(next) =>
                mode === "nhanh"
                  ? setQuickSubtitlesEnabled(next)
                  : setSubtitlesEnabled(next)
              }
              logo={activePreviewLogo}
              logoEnabled={Boolean(activePreviewLogo)}
              logoPosition={
                mode === "nhanh"
                  ? activePreviewLogo?.defaultPosition || "tren-phai"
                  : logoPosition
              }
              logoScalePercent={
                mode === "nhanh"
                  ? activePreviewLogo?.defaultScalePercent || 16
                  : logoScalePercent
              }
              showContactBanner={Boolean(
                activePreviewProd?.contactInfo || settings?.defaultHotline
              )}
              contactText={
                activePreviewProd?.contactInfo ||
                (settings?.defaultHotline
                  ? `Liên hệ: ${settings.defaultHotline}`
                  : "")
              }
              showCtaButton={true}
              ctaText={activePreviewProd?.callToAction || "Đặt hàng ngay"}
            />
          </div>
        </div>
      </div>
    </div>
  );
};
