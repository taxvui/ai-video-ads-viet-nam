import React, { useEffect, useRef, useState } from "react";
import {
  CheckCircle2,
  Clapperboard,
  Eye,
  EyeOff,
  KeyRound,
  Save,
  ShieldCheck,
  Trash2,
  Wifi,
  XCircle,
} from "lucide-react";
import { EXPORT_PLATFORMS, VIETNAMESE_VOICES } from "@shared/catalogs";
import type {
  AccountSettingsPublic,
  ExportPlatformPresetId,
  TtsProviderId,
  VideoProviderId,
} from "@shared/types";
import { api } from "../api";

interface SettingsViewProps {
  settings: AccountSettingsPublic | null;
  onRefresh: () => Promise<void>;
}

type SecretKeyId = "vieneu" | "kling" | "gemini";

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  onRefresh,
}) => {
  const [businessName, setBusinessName] = useState("");
  const [defaultBrandName, setDefaultBrandName] = useState("");
  const [defaultHotline, setDefaultHotline] = useState("");
  const [defaultAddress, setDefaultAddress] = useState("");
  const [defaultWebsite, setDefaultWebsite] = useState("");
  const [defaultVoiceId, setDefaultVoiceId] = useState("nu-mien-bac-tre-trung");
  const [defaultPlatformId, setDefaultPlatformId] =
    useState<ExportPlatformPresetId>("tiktok-9-16");
  const [defaultVideoProvider, setDefaultVideoProvider] =
    useState<VideoProviderId>("gemini-omni");
  const [defaultTtsProvider, setDefaultTtsProvider] =
    useState<TtsProviderId>("vieneu");
  const [maxQueueConcurrency, setMaxQueueConcurrency] = useState(2);
  const [autoRetryLimit, setAutoRetryLimit] = useState(2);

  // Khóa API bảo mật lưu phía máy chủ
  const [geminiApiKey, setGeminiApiKey] = useState("");
  const [vieneuApiKey, setVieneuApiKey] = useState("");
  const [klingApiKey, setKlingApiKey] = useState("");

  const [showKey, setShowKey] = useState<Record<SecretKeyId, boolean>>({
    vieneu: false,
    kling: false,
    gemini: false,
  });

  const [saving, setSaving] = useState(false);
  const [savingSingleKey, setSavingSingleKey] = useState<SecretKeyId | null>(
    null
  );
  const [switchingVideoEngine, setSwitchingVideoEngine] = useState(false);
  const [testingProvider, setTestingProvider] = useState<SecretKeyId | null>(
    null
  );
  const [message, setMessage] = useState("");
  const [errorMsg, setErrorMsg] = useState("");
  const [rowNotice, setRowNotice] = useState<
    Partial<Record<SecretKeyId, { ok: boolean; text: string }>>
  >({});

  // Chỉ đồng bộ dữ liệu ban đầu một lần để tiến trình làm mới ngầm (2.5s) không ghi đè thao tác đang chỉnh của người dùng
  const hydratedRef = useRef(false);

  const syncFromSettings = (s: AccountSettingsPublic) => {
    setBusinessName(s.businessName);
    setDefaultBrandName(s.defaultBrandName);
    setDefaultHotline(s.defaultHotline);
    setDefaultAddress(s.defaultAddress);
    setDefaultWebsite(s.defaultWebsite);
    setDefaultVoiceId(s.defaultVoiceId);
    setDefaultPlatformId(s.defaultPlatformId);
    setDefaultVideoProvider(s.defaultVideoProvider);
    setDefaultTtsProvider(s.defaultTtsProvider);
    setMaxQueueConcurrency(s.maxQueueConcurrency);
    setAutoRetryLimit(s.autoRetryLimit);
  };

  useEffect(() => {
    if (!settings) return;
    if (!hydratedRef.current) {
      hydratedRef.current = true;
      syncFromSettings(settings);
    }
  }, [settings]);

  const geminiProv = settings?.providers.find((p) => p.id === "gemini");
  const vieneuProv = settings?.providers.find((p) => p.id === "vieneu");
  const klingProv = settings?.providers.find((p) => p.id === "kling");

  // Lưu trực tiếp từng khóa API ngay tại dòng nhập liệu (1 chạm, không cần cuộn xuống cuối trang)
  const handleSaveSingleKey = async (target: SecretKeyId, clearKey = false) => {
    const rawValue =
      target === "gemini"
        ? geminiApiKey
        : target === "vieneu"
        ? vieneuApiKey
        : klingApiKey;

    if (!clearKey && !rawValue.trim()) {
      setRowNotice((prev) => ({
        ...prev,
        [target]: {
          ok: false,
          text: "Vui lòng dán khóa API mới vào ô nhập trước khi nhấn Lưu khóa.",
        },
      }));
      return;
    }

    setSavingSingleKey(target);
    setMessage("");
    setErrorMsg("");
    try {
      const payload: Record<string, unknown> =
        target === "gemini"
          ? { geminiApiKey: clearKey ? "__CLEAR__" : rawValue.trim() }
          : target === "vieneu"
          ? { vieneuApiKey: clearKey ? "__CLEAR__" : rawValue.trim() }
          : { klingApiKey: clearKey ? "__CLEAR__" : rawValue.trim() };

      const res = await api.saveSettings(payload);
      if (target === "gemini") setGeminiApiKey("");
      if (target === "vieneu") setVieneuApiKey("");
      if (target === "kling") setKlingApiKey("");

      setDefaultVideoProvider(res.settings.defaultVideoProvider);
      await onRefresh();

      const label =
        target === "gemini"
          ? "Google Gemini AI"
          : target === "vieneu"
          ? "VieNeu TTS"
          : "Kling AI Video";

      const successText = clearKey
        ? `Đã xóa khóa API ${label} khỏi máy chủ.`
        : `Đã lưu khóa API ${label} an toàn trên máy chủ!`;

      setRowNotice((prev) => ({
        ...prev,
        [target]: { ok: true, text: successText },
      }));
      setMessage(successText);
    } catch (err) {
      const errText =
        err instanceof Error ? err.message : "Không thể lưu khóa API.";
      setRowNotice((prev) => ({
        ...prev,
        [target]: { ok: false, text: errText },
      }));
      setErrorMsg(errText);
    } finally {
      setSavingSingleKey(null);
    }
  };

  // Chọn nhanh mô hình Tạo Video mặc định (Google Gemini Omni 1.2 Flash hoặc Kling AI Video) lưu ngay tức thì!
  const handleSelectDefaultVideoProvider = async (nextProv: VideoProviderId) => {
    setDefaultVideoProvider(nextProv);
    setSwitchingVideoEngine(true);
    setMessage("");
    setErrorMsg("");
    try {
      const payload: Record<string, unknown> = {
        defaultVideoProvider: nextProv,
      };
      // Nếu người dùng đang gõ dở khóa API trên màn hình mà bấm chọn mô hình mặc định, lưu luôn khóa đó cho tiện!
      if (geminiApiKey.trim()) payload.geminiApiKey = geminiApiKey.trim();
      if (vieneuApiKey.trim()) payload.vieneuApiKey = vieneuApiKey.trim();
      if (klingApiKey.trim()) payload.klingApiKey = klingApiKey.trim();

      const res = await api.saveSettings(payload);
      if (geminiApiKey.trim()) setGeminiApiKey("");
      if (vieneuApiKey.trim()) setVieneuApiKey("");
      if (klingApiKey.trim()) setKlingApiKey("");
      syncFromSettings(res.settings);
      await onRefresh();
      setMessage(
        nextProv === "kling"
          ? "Đã đặt Kling AI Video (api-singapore.klingai.com) làm mô hình tạo video mặc định cho toàn hệ thống!"
          : "Đã đặt Google Gemini Omni 1.2 Flash làm mô hình tạo video mặc định cho toàn hệ thống!"
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : "Không thể chuyển mô hình tạo video mặc định."
      );
    } finally {
      setSwitchingVideoEngine(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setMessage("");
    setErrorMsg("");
    try {
      const res = await api.saveSettings({
        businessName,
        defaultBrandName,
        defaultHotline,
        defaultAddress,
        defaultWebsite,
        defaultVoiceId,
        defaultPlatformId,
        defaultVideoProvider,
        defaultTtsProvider,
        maxQueueConcurrency,
        autoRetryLimit,
        geminiApiKey: geminiApiKey.trim(),
        vieneuApiKey: vieneuApiKey.trim(),
        klingApiKey: klingApiKey.trim(),
      });
      setGeminiApiKey("");
      setVieneuApiKey("");
      setKlingApiKey("");
      setRowNotice({});
      syncFromSettings(res.settings);
      await onRefresh();
      setMessage(
        "Đã lưu toàn bộ cấu hình tài khoản & bảo mật khóa API an toàn trên máy chủ!"
      );
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Không thể lưu cài đặt.");
    } finally {
      setSaving(false);
    }
  };

  const handleTestGemini = async () => {
    setTestingProvider("gemini");
    setMessage("");
    setErrorMsg("");
    try {
      const hadFresh = Boolean(geminiApiKey.trim());
      const res = await api.testGeminiKey(geminiApiKey.trim() || undefined);
      if (hadFresh) setGeminiApiKey("");
      await onRefresh();
      setRowNotice((prev) => ({
        ...prev,
        gemini: { ok: true, text: res.message },
      }));
      setMessage(res.message);
    } catch (err) {
      const errText =
        err instanceof Error ? err.message : "Kiểm tra kết nối Gemini thất bại.";
      setRowNotice((prev) => ({
        ...prev,
        gemini: { ok: false, text: errText },
      }));
      setErrorMsg(errText);
    } finally {
      setTestingProvider(null);
    }
  };

  const handleTestVieneu = async () => {
    setTestingProvider("vieneu");
    setMessage("");
    setErrorMsg("");
    try {
      const hadFresh = Boolean(vieneuApiKey.trim());
      const res = await api.testVieneuKey(vieneuApiKey.trim() || undefined);
      if (hadFresh) setVieneuApiKey("");
      await onRefresh();
      setRowNotice((prev) => ({
        ...prev,
        vieneu: { ok: true, text: res.message },
      }));
      setMessage(res.message);
    } catch (err) {
      const errText =
        err instanceof Error ? err.message : "Kiểm tra kết nối VieNeu thất bại.";
      setRowNotice((prev) => ({
        ...prev,
        vieneu: { ok: false, text: errText },
      }));
      setErrorMsg(errText);
    } finally {
      setTestingProvider(null);
    }
  };

  const handleTestKling = async () => {
    setTestingProvider("kling");
    setMessage("");
    setErrorMsg("");
    try {
      const hadFresh = Boolean(klingApiKey.trim());
      const res = await api.testKlingKey(klingApiKey.trim() || undefined);
      if (hadFresh) setKlingApiKey("");
      await onRefresh();
      setRowNotice((prev) => ({
        ...prev,
        kling: { ok: true, text: res.message },
      }));
      setMessage(res.message);
    } catch (err) {
      const errText =
        err instanceof Error
          ? err.message
          : "Kiểm tra kết nối Kling AI thất bại.";
      setRowNotice((prev) => ({
        ...prev,
        kling: { ok: false, text: errText },
      }));
      setErrorMsg(errText);
    } finally {
      setTestingProvider(null);
    }
  };

  return (
    <form onSubmit={handleSave} className="space-y-6">
      <div>
        <h2 className="text-xl sm:text-2xl font-extrabold text-white">
          Cài đặt tài khoản, Khóa API & Mô hình Tạo Video Mặc Định
        </h2>
        <p className="text-xs sm:text-sm text-slate-400 mt-1">
          Dán khóa API và nhấn <strong>Lưu khóa</strong> ngay bên cạnh từng ô (hoặc nhấn <strong>Kiểm tra kết nối</strong> để vừa xác thực vừa tự động lưu). Tùy chọn tự do giữa <strong>Google Gemini Omni</strong> và <strong>Kling AI Video</strong>.
        </p>
      </div>

      {message && (
        <div className="p-4 rounded-2xl bg-emerald-500/15 border border-emerald-500/35 text-xs text-emerald-200 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{message}</span>
        </div>
      )}

      {errorMsg && (
        <div className="p-4 rounded-2xl bg-rose-500/15 border border-rose-500/35 text-xs text-rose-200 flex items-center gap-2">
          <XCircle className="w-4 h-4 text-rose-400 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* ===================================================================
          CHỌN MÔ HÌNH TẠO VIDEO AI MẶC ĐỊNH (GEMINI OMNI HOẶC KLING AI) - 1 CHẠM LƯU NGAY
         =================================================================== */}
      <div className="p-5 sm:p-6 rounded-2xl bg-slate-900 border border-amber-500/35 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-extrabold text-amber-300">
            <Clapperboard className="w-4 h-4" />
            <span>CHỌN MÔ HÌNH AI TẠO VIDEO MẶC ĐỊNH</span>
          </div>
          <span className="text-[11px] text-slate-400">
            Nhấn chọn 1 trong 2 mô hình bên dưới để đặt làm mặc định khi tạo video mới
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Lựa chọn 1: Google Gemini Omni 1.2 Flash */}
          <button
            type="button"
            disabled={switchingVideoEngine}
            onClick={() => handleSelectDefaultVideoProvider("gemini-omni")}
            className={`text-left p-4 rounded-2xl border transition cursor-pointer space-y-2 ${
              defaultVideoProvider === "gemini-omni"
                ? "bg-amber-500/12 border-amber-400 shadow-lg shadow-amber-500/10"
                : "bg-slate-950 border-slate-800 hover:border-slate-700"
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-extrabold text-white">
                Google Gemini Omni 1.2 Flash
              </span>
              {defaultVideoProvider === "gemini-omni" ? (
                <span className="px-2.5 py-0.5 rounded-full bg-amber-400 text-slate-950 text-[11px] font-extrabold shrink-0">
                  Đang là mặc định
                </span>
              ) : (
                <span className="px-2.5 py-0.5 rounded-full bg-slate-800 text-slate-300 text-[11px] font-bold shrink-0">
                  Nhấn để chọn mặc định
                </span>
              )}
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              Hỗ trợ truyền đồng thời tới 6 ảnh tham chiếu (Nhân vật + Trang phục + Sản phẩm) giữ đồng nhất gương mặt và trang phục thời trang rất cao.
            </p>
            <div className="text-[11px] font-semibold">
              {geminiProv?.configured ? (
                <span className="text-emerald-300">
                  ● Đã lưu khóa Gemini ({geminiProv.maskedKey})
                </span>
              ) : (
                <span className="text-rose-300">
                  ○ Chưa lưu khóa API Gemini bên dưới
                </span>
              )}
            </div>
          </button>

          {/* Lựa chọn 2: Kling AI Video (Singapore) */}
          <button
            type="button"
            disabled={switchingVideoEngine}
            onClick={() => handleSelectDefaultVideoProvider("kling")}
            className={`text-left p-4 rounded-2xl border transition cursor-pointer space-y-2 ${
              defaultVideoProvider === "kling"
                ? "bg-amber-500/12 border-amber-400 shadow-lg shadow-amber-500/10"
                : "bg-slate-950 border-slate-800 hover:border-slate-700"
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-extrabold text-white">
                Kling AI Video (Singapore)
              </span>
              {defaultVideoProvider === "kling" ? (
                <span className="px-2.5 py-0.5 rounded-full bg-amber-400 text-slate-950 text-[11px] font-extrabold shrink-0">
                  Đang là mặc định
                </span>
              ) : (
                <span className="px-2.5 py-0.5 rounded-full bg-slate-800 text-slate-300 text-[11px] font-bold shrink-0">
                  Nhấn để chọn mặc định
                </span>
              )}
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              Kết xuất video chuyển động từ ảnh tham chiếu qua máy chủ quốc tế <code>api-singapore.klingai.com</code> chỉ với 1 Khóa API dùng chung.
            </p>
            <div className="text-[11px] font-semibold">
              {klingProv?.configured ? (
                <span className="text-emerald-300">
                  ● Đã lưu khóa Kling AI ({klingProv.maskedKey})
                </span>
              ) : (
                <span className="text-rose-300">
                  ○ Chưa lưu khóa API Kling AI bên dưới
                </span>
              )}
            </div>
          </button>
        </div>
      </div>

      {/* ===================================================================
          KHU VỰC DÁN & LƯU TRỰC TIẾP KHÓA API BẢO MẬT TẠI MÁY CHỦ
         =================================================================== */}
      <div className="p-5 sm:p-6 rounded-2xl bg-slate-900 border border-slate-800 space-y-5">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-extrabold text-amber-300">
            <KeyRound className="w-4 h-4" />
            <span>QUẢN LÝ KHÓA API MÁY CHỦ (NHẤN &ldquo;LƯU KHÓA&rdquo; ĐỂ LƯU NGAY)</span>
          </div>
          <span className="text-[11px] text-emerald-400 flex items-center gap-1 font-semibold">
            <ShieldCheck className="w-3.5 h-3.5" />
            Bảo mật máy chủ
          </span>
        </div>

        <div className="space-y-5">
          {/* 1. VieNeu TTS Tiếng Việt */}
          <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-bold text-white">
                1. Khóa API VieNeu TTS Tiếng Việt (https://www.vieneu.io)
              </label>
              {vieneuProv?.configured ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/35 text-[11px] font-bold text-emerald-300">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Đang lưu: {vieneuProv.maskedKey}
                </span>
              ) : (
                <span className="px-2.5 py-0.5 rounded-full bg-slate-900 border border-slate-800 text-[11px] text-slate-400">
                  Chưa lưu khóa
                </span>
              )}
            </div>

            <div className="flex flex-col lg:flex-row gap-2">
              <div className="relative flex-1">
                <input
                  type={showKey.vieneu ? "text" : "password"}
                  autoComplete="off"
                  value={vieneuApiKey}
                  onChange={(e) => setVieneuApiKey(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleSaveSingleKey("vieneu");
                    }
                  }}
                  placeholder={
                    vieneuProv?.configured
                      ? `Đã lưu khóa (${vieneuProv.maskedKey}) — Dán khóa vn_sk_... mới nếu muốn thay đổi`
                      : "Dán khóa API VieNeu (vn_sk_... hoặc vn_test_...) vào đây..."
                  }
                  className={`w-full pl-3.5 pr-10 py-2.5 rounded-xl bg-slate-900 border text-sm text-white ${
                    vieneuProv?.configured
                      ? "border-emerald-500/40"
                      : "border-slate-700"
                  }`}
                />
                <button
                  type="button"
                  onClick={() =>
                    setShowKey((s) => ({ ...s, vieneu: !s.vieneu }))
                  }
                  title={showKey.vieneu ? "Ẩn khóa" : "Hiện khóa vừa dán"}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-white cursor-pointer"
                >
                  {showKey.vieneu ? (
                    <EyeOff className="w-4 h-4" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                </button>
              </div>

              <div className="flex flex-wrap sm:flex-nowrap gap-2">
                <button
                  type="button"
                  disabled={
                    savingSingleKey === "vieneu" || !vieneuApiKey.trim()
                  }
                  onClick={() => handleSaveSingleKey("vieneu")}
                  className="flex-1 sm:flex-initial px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 font-extrabold text-xs flex items-center justify-center gap-1.5 transition cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>
                    {savingSingleKey === "vieneu" ? "Đang lưu..." : "Lưu khóa"}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={testingProvider === "vieneu"}
                  onClick={handleTestVieneu}
                  className="flex-1 sm:flex-initial px-3.5 py-2.5 rounded-xl bg-sky-500/20 hover:bg-sky-500 text-sky-300 hover:text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 transition cursor-pointer"
                >
                  <Wifi className="w-3.5 h-3.5" />
                  <span>
                    {testingProvider === "vieneu"
                      ? "Đang kiểm tra..."
                      : "Kiểm tra & Lưu"}
                  </span>
                </button>

                {vieneuProv?.configured && (
                  <button
                    type="button"
                    title="Xóa khóa VieNeu đã lưu"
                    onClick={() => handleSaveSingleKey("vieneu", true)}
                    className="px-2.5 py-2.5 rounded-xl bg-slate-900 hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 border border-slate-800 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>

            {rowNotice.vieneu && (
              <div
                className={`text-xs font-semibold flex items-center gap-1.5 ${
                  rowNotice.vieneu.ok ? "text-emerald-300" : "text-rose-300"
                }`}
              >
                {rowNotice.vieneu.ok ? (
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <XCircle className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>{rowNotice.vieneu.text}</span>
              </div>
            )}
          </div>

          {/* 2. Kling AI Video dùng chung */}
          <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-bold text-white">
                2. Khóa API Kling AI Dùng Chung (https://api-singapore.klingai.com – Chỉ 1 Khóa API, không cần Access/Secret Key)
              </label>
              {klingProv?.configured ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/35 text-[11px] font-bold text-emerald-300">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Đang lưu: {klingProv.maskedKey}
                </span>
              ) : (
                <span className="px-2.5 py-0.5 rounded-full bg-slate-900 border border-slate-800 text-[11px] text-slate-400">
                  Chưa lưu khóa
                </span>
              )}
            </div>

            <div className="flex flex-col lg:flex-row gap-2">
              <div className="relative flex-1">
                <input
                  type={showKey.kling ? "text" : "password"}
                  autoComplete="off"
                  value={klingApiKey}
                  onChange={(e) => setKlingApiKey(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleSaveSingleKey("kling");
                    }
                  }}
                  placeholder={
                    klingProv?.configured
                      ? `Đã lưu khóa (${klingProv.maskedKey}) — Dán khóa Kling mới nếu muốn thay đổi`
                      : "Dán trực tiếp API Key Kling AI vào đây rồi nhấn Lưu khóa..."
                  }
                  className={`w-full pl-3.5 pr-10 py-2.5 rounded-xl bg-slate-900 border text-sm text-white ${
                    klingProv?.configured
                      ? "border-emerald-500/40"
                      : "border-slate-700"
                  }`}
                />
                <button
                  type="button"
                  onClick={() => setShowKey((s) => ({ ...s, kling: !s.kling }))}
                  title={showKey.kling ? "Ẩn khóa" : "Hiện khóa vừa dán"}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-white cursor-pointer"
                >
                  {showKey.kling ? (
                    <EyeOff className="w-4 h-4" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                </button>
              </div>

              <div className="flex flex-wrap sm:flex-nowrap gap-2">
                <button
                  type="button"
                  disabled={savingSingleKey === "kling" || !klingApiKey.trim()}
                  onClick={() => handleSaveSingleKey("kling")}
                  className="flex-1 sm:flex-initial px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 font-extrabold text-xs flex items-center justify-center gap-1.5 transition cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>
                    {savingSingleKey === "kling" ? "Đang lưu..." : "Lưu khóa"}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={testingProvider === "kling"}
                  onClick={handleTestKling}
                  className="flex-1 sm:flex-initial px-3.5 py-2.5 rounded-xl bg-sky-500/20 hover:bg-sky-500 text-sky-300 hover:text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 transition cursor-pointer"
                >
                  <Wifi className="w-3.5 h-3.5" />
                  <span>
                    {testingProvider === "kling"
                      ? "Đang kiểm tra..."
                      : "Kiểm tra & Lưu"}
                  </span>
                </button>

                {klingProv?.configured && (
                  <button
                    type="button"
                    title="Xóa khóa Kling AI đã lưu"
                    onClick={() => handleSaveSingleKey("kling", true)}
                    className="px-2.5 py-2.5 rounded-xl bg-slate-900 hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 border border-slate-800 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>

            {rowNotice.kling && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                <div
                  className={`text-xs font-semibold flex items-center gap-1.5 ${
                    rowNotice.kling.ok ? "text-emerald-300" : "text-rose-300"
                  }`}
                >
                  {rowNotice.kling.ok ? (
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <XCircle className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>{rowNotice.kling.text}</span>
                </div>

                {rowNotice.kling.ok &&
                  klingProv?.configured &&
                  defaultVideoProvider !== "kling" && (
                  <button
                    type="button"
                    onClick={() => handleSelectDefaultVideoProvider("kling")}
                    className="px-3 py-1 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-[11px] cursor-pointer"
                  >
                    Đặt Kling AI làm mặc định tạo video
                  </button>
                )}
              </div>
            )}
          </div>

          {/* 3. Google Gemini AI */}
          <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-bold text-white">
                3. Khóa API Google Gemini AI (Biên kịch Gemini 4 • Tạo Video Omni 1.2 Flash • Giọng đọc 3.8 TTS)
              </label>
              {geminiProv?.configured ? (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/35 text-[11px] font-bold text-emerald-300">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Đang lưu: {geminiProv.maskedKey}
                </span>
              ) : (
                <span className="px-2.5 py-0.5 rounded-full bg-slate-900 border border-slate-800 text-[11px] text-slate-400">
                  Chưa lưu khóa
                </span>
              )}
            </div>

            <div className="flex flex-col lg:flex-row gap-2">
              <div className="relative flex-1">
                <input
                  type={showKey.gemini ? "text" : "password"}
                  autoComplete="off"
                  value={geminiApiKey}
                  onChange={(e) => setGeminiApiKey(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleSaveSingleKey("gemini");
                    }
                  }}
                  placeholder={
                    geminiProv?.configured
                      ? `Đã lưu khóa (${geminiProv.maskedKey}) — Dán khóa Gemini mới nếu muốn thay đổi`
                      : "Dán khóa GEMINI_API_KEY của bạn vào đây rồi nhấn Lưu khóa..."
                  }
                  className={`w-full pl-3.5 pr-10 py-2.5 rounded-xl bg-slate-900 border text-sm text-white ${
                    geminiProv?.configured
                      ? "border-emerald-500/40"
                      : "border-slate-700"
                  }`}
                />
                <button
                  type="button"
                  onClick={() =>
                    setShowKey((s) => ({ ...s, gemini: !s.gemini }))
                  }
                  title={showKey.gemini ? "Ẩn khóa" : "Hiện khóa vừa dán"}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-slate-400 hover:text-white cursor-pointer"
                >
                  {showKey.gemini ? (
                    <EyeOff className="w-4 h-4" />
                  ) : (
                    <Eye className="w-4 h-4" />
                  )}
                </button>
              </div>

              <div className="flex flex-wrap sm:flex-nowrap gap-2">
                <button
                  type="button"
                  disabled={
                    savingSingleKey === "gemini" || !geminiApiKey.trim()
                  }
                  onClick={() => handleSaveSingleKey("gemini")}
                  className="flex-1 sm:flex-initial px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-slate-950 font-extrabold text-xs flex items-center justify-center gap-1.5 transition cursor-pointer"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>
                    {savingSingleKey === "gemini" ? "Đang lưu..." : "Lưu khóa"}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={testingProvider === "gemini"}
                  onClick={handleTestGemini}
                  className="flex-1 sm:flex-initial px-3.5 py-2.5 rounded-xl bg-sky-500/20 hover:bg-sky-500 text-sky-300 hover:text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 transition cursor-pointer"
                >
                  <Wifi className="w-3.5 h-3.5" />
                  <span>
                    {testingProvider === "gemini"
                      ? "Đang kiểm tra..."
                      : "Kiểm tra & Lưu"}
                  </span>
                </button>

                {geminiProv?.configured && (
                  <button
                    type="button"
                    title="Xóa khóa Gemini đã lưu"
                    onClick={() => handleSaveSingleKey("gemini", true)}
                    className="px-2.5 py-2.5 rounded-xl bg-slate-900 hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 border border-slate-800 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            </div>

            {rowNotice.gemini && (
              <div
                className={`text-xs font-semibold flex items-center gap-1.5 ${
                  rowNotice.gemini.ok ? "text-emerald-300" : "text-rose-300"
                }`}
              >
                {rowNotice.gemini.ok ? (
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <XCircle className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>{rowNotice.gemini.text}</span>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Thông tin thương hiệu mặc định & Cấu hình hàng đợi xử lý */}
      <div className="p-5 sm:p-6 rounded-2xl bg-slate-900 border border-slate-800 space-y-4">
        <h3 className="text-base font-bold text-white">
          Thông tin cửa hàng / doanh nghiệp & Mặc định hệ thống
        </h3>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">
              Tên đơn vị kinh doanh
            </label>
            <input
              type="text"
              value={businessName}
              onChange={(e) => setBusinessName(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">
              Thương hiệu mặc định
            </label>
            <input
              type="text"
              value={defaultBrandName}
              onChange={(e) => setDefaultBrandName(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">
              Số điện thoại liên hệ mặc định
            </label>
            <input
              type="text"
              value={defaultHotline}
              onChange={(e) => setDefaultHotline(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">
              Địa chỉ cửa hàng
            </label>
            <input
              type="text"
              value={defaultAddress}
              onChange={(e) => setDefaultAddress(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">
              Giọng đọc tiếng Việt mặc định (Ưu tiên Nữ miền Bắc)
            </label>
            <select
              value={defaultVoiceId}
              onChange={(e) => setDefaultVoiceId(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white"
            >
              {VIETNAMESE_VOICES.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">
              Nguồn Giọng đọc AI mặc định
            </label>
            <select
              value={defaultTtsProvider}
              onChange={(e) =>
                setDefaultTtsProvider(e.target.value as TtsProviderId)
              }
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white"
            >
              <option value="vieneu">VieNeu TTS v4 Tiếng Việt (vieneu.io)</option>
              <option value="gemini">Google Gemini 3.8 TTS Tiếng Việt</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">
              Nhà cung cấp Tạo Video mặc định
            </label>
            <select
              value={defaultVideoProvider}
              onChange={(e) =>
                setDefaultVideoProvider(e.target.value as VideoProviderId)
              }
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white"
            >
              <option value="gemini-omni">Google Gemini Omni 1.2 Flash</option>
              <option value="kling">
                Kling AI Video (api-singapore.klingai.com)
              </option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">
              Nền tảng xuất video mặc định
            </label>
            <select
              value={defaultPlatformId}
              onChange={(e) =>
                setDefaultPlatformId(e.target.value as ExportPlatformPresetId)
              }
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white"
            >
              {EXPORT_PLATFORMS.map((pl) => (
                <option key={pl.id} value={pl.id}>
                  {pl.platformName} – {pl.formatLabel}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Xử lý đồng thời
              </label>
              <input
                type="number"
                min={1}
                max={4}
                value={maxQueueConcurrency}
                onChange={(e) => setMaxQueueConcurrency(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Số lần thử lại
              </label>
              <input
                type="number"
                min={0}
                max={4}
                value={autoRetryLimit}
                onChange={(e) => setAutoRetryLimit(Number(e.target.value))}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
              />
            </div>
          </div>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center justify-end gap-3">
        {message && (
          <div className="text-xs font-bold text-emerald-300 flex items-center gap-1.5">
            <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <span>{message}</span>
          </div>
        )}
        <button
          type="submit"
          disabled={saving}
          className="w-full sm:w-auto justify-center px-6 py-3 rounded-2xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-sm flex items-center gap-2 cursor-pointer disabled:opacity-50"
        >
          <Save className="w-4 h-4" />
          <span>{saving ? "Đang lưu cài đặt..." : "LƯU TOÀN BỘ CÀI ĐẶT"}</span>
        </button>
      </div>
    </form>
  );
};
