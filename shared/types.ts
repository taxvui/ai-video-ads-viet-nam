export type NavSectionId =
  | "trang-chu"
  | "tao-video-moi"
  | "thu-vien-nhan-vat"
  | "thu-vien-trang-phuc"
  | "quan-ly-san-pham"
  | "quan-ly-logo"
  | "kho-mau-quang-cao"
  | "giong-doc-ai"
  | "lich-su-tao-video"
  | "video-da-xuat"
  | "cai-dat-tai-khoan";

export type CharacterCategory =
  | "nu-nguoi-mau-vn"
  | "nam-nguoi-mau-vn"
  | "nhan-vien-tu-van"
  | "nguoi-dan-chuong-trinh"
  | "nguoi-mau-thoi-trang"
  | "nguoi-anh-huong"
  | "nhan-vat-hoat-hinh"
  | "nguoi-dung-tai-len";

export type CharacterExpression =
  | "tu-tin-rang-ro"
  | "than-thien-gan-gui"
  | "sang-trong-tinh-te"
  | "nang-dong-hao-hung"
  | "chuyen-nghiep-diem-tinh"
  | "diu-dang-truyen-cam";

export type PerformanceStyle =
  | "gioi-thieu-tu-nhien"
  | "tu-van-chuyen-gia"
  | "trinh-dien-thoi-trang"
  | "trai-nghiem-chan-thuc"
  | "dan-dat-nang-luong";

export interface AICharacter {
  id: string;
  name: string;
  category: CharacterCategory;
  gender: "nu" | "nam";
  ageRange: string;
  description: string;
  imageUrl: string;
  localFilePath: string;
  isFavorite: boolean;
  isCustom: boolean;
  defaultExpression: CharacterExpression;
  defaultStyle: PerformanceStyle;
  identityLockPrompt: string;
  createdAt: string;
}

export type OutfitCategory =
  | "vay-nu-thoi-trang"
  | "trang-phuc-cong-so"
  | "dong-phuc-nhan-vien"
  | "trang-phuc-ban-hang"
  | "trang-phuc-truyen-thong"
  | "trang-phuc-the-thao"
  | "trang-phuc-dao-pho"
  | "trang-phuc-du-lich"
  | "trang-phuc-sang-trong"
  | "trang-phuc-theo-yeu-cau";

export interface AIOutfit {
  id: string;
  name: string;
  category: OutfitCategory;
  collectionName: string;
  description: string;
  colorPalette: string;
  imageUrl: string;
  localFilePath: string;
  consistencyPrompt: string;
  isFavorite: boolean;
  isCustom: boolean;
  createdAt: string;
}

export type IndustryGroupId =
  | "do-uong"
  | "my-pham"
  | "thoi-trang"
  | "nha-hang-dich-vu"
  | "tong-hop";

export interface ProductItem {
  id: string;
  name: string;
  brandName: string;
  brandPronunciation: string;
  industryGroup: IndustryGroupId;
  price: string;
  promotion: string;
  benefits: string;
  highlights: string;
  adContent: string;
  contactInfo: string;
  callToAction: string;
  productImageUrl: string;
  productImagePath: string;
  packagingImageUrl: string;
  packagingImagePath: string;
  storeImageUrl: string;
  storeImagePath: string;
  businessSpaceImageUrl: string;
  businessSpaceImagePath: string;
  adReferenceImageUrl: string;
  adReferenceImagePath: string;
  isWearableFashion?: boolean;
  recognizedCategoryVi?: string;
  wearableGarmentPromptEn?: string;
  garmentOnlyImageUrl?: string;
  garmentOnlyImagePath?: string;
  suggestedTemplateId?: string;
  suggestedGender?: "nu" | "nam" | "unisex";
  logoId: string;
  createdAt: string;
  updatedAt: string;
}

export interface ProductRecognitionResult {
  industryGroup: IndustryGroupId;
  industryLabelVi: string;
  isWearableFashion: boolean;
  detectedCategoryVi: string;
  suggestedNameVi: string;
  visualHighlightsVi: string;
  suggestedBenefitsVi: string;
  wearableGarmentPromptEn: string;
  suggestedTemplateId: string;
  suggestedGender: "nu" | "nam" | "unisex";
  hasHumanFaceOrWatermarkInPhoto: boolean;
  garmentCropBox: {
    ymin: number;
    xmin: number;
    ymax: number;
    xmax: number;
  } | null;
}

export type LogoPositionPreset =
  | "tren-phai"
  | "tren-trai"
  | "duoi-phai"
  | "duoi-trai"
  | "tuy-chinh";

export interface BrandLogo {
  id: string;
  name: string;
  brandName: string;
  originalFilename: string;
  mimeType: string;
  originalUrl: string;
  originalFilePath: string;
  overlayReadyPngPath: string;
  overlayReadyPngUrl: string;
  sha256Hash: string;
  width: number;
  height: number;
  aspectRatio: number;
  hasAlpha: boolean;
  colorSignature: string;
  defaultPosition: LogoPositionPreset;
  defaultScalePercent: number;
  defaultMarginPercent: number;
  createdAt: string;
}

export type VoiceRegion = "mien-bac" | "mien-nam" | "mien-trung";

export interface VietnameseVoice {
  id: string;
  name: string;
  region: VoiceRegion;
  gender: "nu" | "nam";
  toneDescription: string;
  recommendedFor: string;
  isDefault: boolean;
  priorityOrder: number;
  geminiPrebuiltVoice: string;
  geminiVoiceDesignPrompt: string;
  vieneuVoiceId: string;
  sampleGreeting: string;
}

export type VoiceEmotion =
  | "tu-nhien"
  | "hao-hung"
  | "truyen-cam"
  | "sang-trong"
  | "than-thien"
  | "khan-truong";

export type VoicePauseStyle = "ngan" | "tu-nhien" | "nhan-nha";

export type VoiceAdDeliveryStyle =
  | "ban-hang"
  | "ke-chuyen"
  | "gioi-thieu"
  | "bat-xu-huong";

export type TtsProviderId = "vieneu" | "gemini";
export type VideoProviderId = "gemini-omni" | "kling";
export type VoiceSyncMode = "thuyet-minh-tvc" | "thoai-truc-tiep";

export interface VoiceSettings {
  voiceId: string;
  customVieneuVoiceId?: string;
  syncMode?: VoiceSyncMode;
  speed: number;
  pitch: number;
  emotion: VoiceEmotion;
  volume: number;
  pauseStyle: VoicePauseStyle;
  adDeliveryStyle: VoiceAdDeliveryStyle;
  ttsProvider: TtsProviderId;
}

export type AdScriptStyleId =
  | "ban-hang-truc-tiep"
  | "gioi-thieu-san-pham"
  | "danh-gia-san-pham"
  | "ke-chuyen-thuong-hieu"
  | "quang-cao-cam-xuc"
  | "bat-xu-huong-tiktok"
  | "quang-cao-cao-cap"
  | "video-khuyen-mai"
  | "gioi-thieu-cua-hang"
  | "trai-nghiem-khach-hang";

export type CameraAngleId =
  | "toan-canh"
  | "trung-canh"
  | "can-canh"
  | "sieu-can-canh-san-pham"
  | "goc-thap"
  | "goc-cao"
  | "may-quay-bam-chuyen-dong"
  | "may-quay-xoay-180"
  | "may-quay-tien-gan"
  | "may-quay-lui-xa"
  | "goc-quay-cham"
  | "goc-quay-dien-anh";

export type VisualEffectId =
  | "chuyen-dong-cham"
  | "bien-thien-toc-do"
  | "chuyen-canh-muot"
  | "anh-sang-dien-anh"
  | "lam-mo-hau-canh"
  | "hieu-ung-phan-chieu"
  | "rung-may-tu-nhien"
  | "dong-bo-nhip-nhac";

export type SceneTransitionId =
  | "cat-truc-tiep"
  | "hoa-mo-muot"
  | "truot-nang-dong"
  | "phong-anh-sang"
  | "chuyen-theo-nhip";

export interface VideoTemplate {
  id: string;
  name: string;
  group: IndustryGroupId;
  groupLabel: string;
  subCategory: string;
  previewImageUrl: string;
  description: string;
  sampleScript: {
    hook: string;
    intro: string;
    benefits: string;
    differentiator: string;
    cta: string;
  };
  characterMovement: string;
  cameraAngles: CameraAngleId[];
  visualEffects: VisualEffectId[];
  transition: SceneTransitionId;
  suggestedVoiceId: string;
  suggestedScriptStyle: AdScriptStyleId;
  suggestedDurationSec: VideoDurationOption;
  suggestedPlatform: ExportPlatformPresetId;
}

export type VideoDurationOption = 5 | 10 | 15 | 30 | 60;

export type ExportPlatformPresetId =
  | "tiktok-9-16"
  | "facebook-reels-9-16"
  | "facebook-feed-4-5"
  | "facebook-feed-1-1"
  | "instagram-reels-9-16"
  | "youtube-16-9"
  | "youtube-shorts-9-16";

export interface ExportPlatformSpec {
  id: ExportPlatformPresetId;
  platformName: string;
  formatLabel: string;
  aspectRatioLabel: "9:16" | "4:5" | "1:1" | "16:9";
  aiGenerationRatio: "9:16" | "16:9";
  width: number;
  height: number;
  largeReadableSubtitles: boolean;
  description: string;
}

export interface AdScriptStructure {
  style: AdScriptStyleId;
  hook: string;
  intro: string;
  benefits: string;
  differentiator: string;
  cta: string;
  fullNarration: string;
  normalizedTtsText: string;
}

export type SceneRenderStatus = "cho-xu-ly" | "dang-tao" | "hoan-thanh" | "loi";

export interface VideoScene {
  id: string;
  index: number;
  title: string;
  durationSec: number;
  narrationText: string;
  subtitleText: string;
  visualDescriptionVi: string;
  aiVideoPrompt: string;
  cameraAngle: CameraAngleId;
  visualEffect: VisualEffectId;
  transition: SceneTransitionId;
  characterMovement: string;
  status: SceneRenderStatus;
  videoClipUrl: string;
  videoClipPath: string;
  voiceClipUrl?: string;
  voiceClipPath?: string;
  trimStartSec: number;
  trimEndSec: number;
  retryCount: number;
  errorMessage: string;
  interactionId: string;
}

export interface SubtitleItem {
  id: string;
  sceneIndex: number;
  startSec: number;
  endSec: number;
  text: string;
}

export interface LogoOverlayConfig {
  logoId: string;
  enabled: boolean;
  position: LogoPositionPreset;
  customXPercent: number;
  customYPercent: number;
  scalePercent: number;
  marginPercent: number;
}

export interface OverlayBannerConfig {
  showContactBanner: boolean;
  contactText: string;
  contactFontSize?: number;
  showCtaButton: boolean;
  ctaButtonText: string;
  ctaColorHex: string;
}

export interface LogoIntegrityReport {
  verified: boolean;
  checkedAt: string;
  originalSha256: string;
  usedFileSha256: string;
  hashMatched: boolean;
  originalWidth: number;
  originalHeight: number;
  renderedWidth: number;
  renderedHeight: number;
  originalAspectRatio: number;
  renderedAspectRatio: number;
  aspectRatioDeviationPercent: number;
  withinFrameBounds: boolean;
  pixelFidelityScore: number;
  alphaPreserved: boolean;
  blockedExport: boolean;
  message: string;
  /** Số khung hình đại diện đã lấy mẫu xuyên suốt video */
  sampledFrameCount?: number;
  /** Điểm trung thực trung bình qua các khung lấy mẫu */
  avgFidelityScore?: number;
  /** Điểm thấp nhất của vùng trong suốt (nền phải giữ nguyên, không bị phủ hộp/viền) */
  minTransparentScore?: number;
  /** Độ lệch màu trung bình lớn nhất trên một kênh R/G/B (thang 0–255) ở vùng logo đục */
  maxColorShift?: number;
  /** Hệ số tương quan hình dạng (độ sáng) thấp nhất giữa logo kỳ vọng và logo trên video */
  minShapeCorrelation?: number;
  /** Độ lệch vị trí lớn nhất phát hiện được (pixel) */
  maxPositionOffsetPx?: number;
}

export type ProjectJobStatus =
  | "nhap"
  | "trong-hang-doi"
  | "dang-viet-kich-ban"
  | "dang-tao-giong-doc"
  | "dang-tao-canh-video"
  | "dang-ghep-logo-va-dung-phim"
  | "dang-kiem-dinh-logo"
  | "hoan-thanh"
  | "tam-dung-chua-ket-noi-api"
  | "loi";

export interface BackgroundMusicTrack {
  id: string;
  name: string;
  mood: string;
  tempoBpm: number;
  audioUrl: string;
  localFilePath: string;
}

export interface ExportedVideoRecord {
  id: string;
  projectId: string;
  projectTitle: string;
  platformId: ExportPlatformPresetId;
  platformLabel: string;
  width: number;
  height: number;
  durationSec: number;
  fileSizeBytes: number;
  videoUrl: string;
  cleanPreviewVideoUrl?: string;
  localFilePath: string;
  subtitlesEnabled?: boolean;
  subtitles?: SubtitleItem[];
  subtitleFontSize?: number;
  logoIntegrity: LogoIntegrityReport;
  createdAt: string;
}

export interface VideoProject {
  id: string;
  title: string;
  creationMode: "nhanh" | "day-du";
  characterId: string;
  characterExpression: CharacterExpression;
  performanceStyle: PerformanceStyle;
  outfitId: string;
  productId: string;
  templateId: string;
  scriptStyle: AdScriptStyleId;
  userBrief: string;
  script: AdScriptStructure;
  voiceSettings: VoiceSettings;
  voiceAudioUrl: string;
  voiceAudioPath: string;
  backgroundMusicId: string;
  backgroundMusicVolume: number;
  durationSec: VideoDurationOption;
  platformId: ExportPlatformPresetId;
  videoProvider: VideoProviderId;
  scenes: VideoScene[];
  subtitles: SubtitleItem[];
  subtitlesEnabled?: boolean;
  subtitleFontSize: number;
  logoOverlay: LogoOverlayConfig;
  bannerOverlay: OverlayBannerConfig;
  status: ProjectJobStatus;
  progressPercent: number;
  currentStepMessage: string;
  errorMessage: string;
  retryCount: number;
  rawCompositedWithoutLogoPath: string;
  cleanPreviewVideoUrl?: string;
  cleanPreviewVideoPath?: string;
  finalVideoUrl: string;
  finalVideoPath: string;
  logoIntegrityReport: LogoIntegrityReport | null;
  createdAt: string;
  updatedAt: string;
  /** Số lần hệ thống đã tự động chạy tiếp sau khi máy chủ khởi động lại */
  autoResumeCount?: number;
  /** Thời điểm tác vụ bị gián đoạn gần nhất */
  interruptedAt?: string;
}

export interface ProviderStatusInfo {
  id: string;
  name: string;
  roleLabel: string;
  configured: boolean;
  maskedKey: string;
  models: string[];
  statusLabel: string;
  note: string;
}

export interface AccountSettingsPublic {
  businessName: string;
  defaultBrandName: string;
  defaultHotline: string;
  defaultAddress: string;
  defaultWebsite: string;
  defaultVoiceId: string;
  defaultPlatformId: ExportPlatformPresetId;
  defaultVideoProvider: VideoProviderId;
  defaultTtsProvider: TtsProviderId;
  maxQueueConcurrency: number;
  autoRetryLimit: number;
  providers: ProviderStatusInfo[];
}
