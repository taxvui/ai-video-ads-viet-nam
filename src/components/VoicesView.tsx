import React, { useEffect, useState } from "react";
import { AlertCircle, Check, Mic, Volume2 } from "lucide-react";
import {
  DEFAULT_VOICE_ID,
  VOICE_AD_STYLES,
  VOICE_EMOTIONS,
  VOICE_PAUSE_STYLES,
} from "@shared/catalogs";
import type {
  NavSectionId,
  TtsProviderId,
  VietnameseVoice,
  VoiceAdDeliveryStyle,
  VoiceEmotion,
  VoicePauseStyle,
} from "@shared/types";
import { api } from "../api";

interface VoicesViewProps {
  voices: VietnameseVoice[];
  onSelectVoiceForVideo: (voiceId: string) => void;
  onNavigate: (section: NavSectionId) => void;
}

export const VoicesView: React.FC<VoicesViewProps> = ({
  voices,
  onSelectVoiceForVideo,
  onNavigate,
}) => {
  const [selectedVoiceId, setSelectedVoiceId] = useState<string>(DEFAULT_VOICE_ID);
  const [regionFilter, setRegionFilter] = useState<string>("tat-ca");

  const [sampleText, setSampleText] = useState(
    "Ưu đãi mở bán đặc biệt từ Sen Việt! Tinh chất dưỡng ẩm lọ 50ml giảm ngay 25%, nay chỉ còn 199k, miễn phí giao hàng hôm nay!"
  );
  const [brandName, setBrandName] = useState("Sen Việt");
  const [brandPronunciation, setBrandPronunciation] = useState("Sen Việt");
  const [normalizedPreview, setNormalizedPreview] = useState("");

  const [speed, setSpeed] = useState(1.0);
  const [pitch, setPitch] = useState(0);
  const [emotion, setEmotion] = useState<VoiceEmotion>("tu-nhien");
  const [volume, setVolume] = useState(100);
  const [pauseStyle, setPauseStyle] = useState<VoicePauseStyle>("tu-nhien");
  const [adDeliveryStyle, setAdDeliveryStyle] =
    useState<VoiceAdDeliveryStyle>("ban-hang");
  const [ttsProvider, setTtsProvider] = useState<TtsProviderId>("vieneu");
  const [customVieneuVoiceId, setCustomVieneuVoiceId] = useState("");
  const [remoteVieneuVoices, setRemoteVieneuVoices] = useState<
    Array<{ id: string; name: string; description: string; region: string; kind: string }>
  >([]);

  const [synthesizing, setSynthesizing] = useState(false);
  const [audioUrl, setAudioUrl] = useState("");
  const [providerUsed, setProviderUsed] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  const activeVoice =
    voices.find((v) => v.id === selectedVoiceId) || voices[0];

  useEffect(() => {
    let cancelled = false;
    api
      .getVieneuVoices()
      .then((res) => {
        if (!cancelled) setRemoteVieneuVoices(res.voices || []);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    api
      .normalizeVietnameseText({
        text: sampleText,
        brandName,
        brandPronunciation,
        pauseStyle,
      })
      .then((res) => {
        if (!cancelled) setNormalizedPreview(res.normalizedText);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [sampleText, brandName, brandPronunciation, pauseStyle]);

  const handlePreviewAudio = async () => {
    setSynthesizing(true);
    setErrorMsg("");
    try {
      const res = await api.previewVoice({
        voiceId: selectedVoiceId,
        customVieneuVoiceId: customVieneuVoiceId || undefined,
        text: sampleText,
        brandName,
        brandPronunciation,
        speed,
        pitch,
        emotion,
        volume,
        pauseStyle,
        adDeliveryStyle,
        ttsProvider,
      });
      setAudioUrl(res.audioUrl);
      setProviderUsed(res.providerUsed);
      setNormalizedPreview(res.normalizedText);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : "Không thể tạo bản nghe thử giọng đọc."
      );
    } finally {
      setSynthesizing(false);
    }
  };

  const filteredVoices = voices.filter(
    (v) => regionFilter === "tat-ca" || v.region === regionFilter
  );

  return (
    <div className="space-y-6">
      <div>
        <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-300 text-xs font-extrabold mb-2">
          <Mic className="w-3.5 h-3.5" />
          <span>ƯU TIÊN MẶC ĐỊNH: GIỌNG NỮ MIỀN BẮC TỰ NHIÊN</span>
        </div>
        <h2 className="text-2xl font-extrabold text-white">
          Hệ thống Giọng đọc AI Tiếng Việt 3 Miền
        </h2>
        <p className="text-sm text-slate-400 mt-1">
          Tự động chuẩn hóa cách đọc giá tiền, phần trăm, đơn vị đo lường và phiên âm tên thương hiệu chuẩn tiếng Việt, không nuốt chữ.
        </p>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Cột trái: Danh sách 10 giọng đọc */}
        <div className="xl:col-span-7 space-y-4">
          <div className="flex flex-wrap gap-2">
            {[
              { id: "tat-ca", label: "Tất cả 10 giọng đọc" },
              { id: "mien-bac", label: "Giọng Miền Bắc (Ưu tiên)" },
              { id: "mien-nam", label: "Giọng Miền Nam" },
              { id: "mien-trung", label: "Giọng Miền Trung" },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setRegionFilter(tab.id)}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-bold cursor-pointer ${
                  regionFilter === tab.id
                    ? "bg-amber-500 text-slate-950"
                    : "bg-slate-900 text-slate-300 border border-slate-800"
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {filteredVoices.map((v) => {
              const isSelected = v.id === selectedVoiceId;
              return (
                <div
                  key={v.id}
                  onClick={() => {
                    setSelectedVoiceId(v.id);
                    setAudioUrl("");
                  }}
                  className={`p-4 rounded-2xl border transition cursor-pointer flex flex-col justify-between gap-3 ${
                    isSelected
                      ? "bg-amber-500/12 border-amber-500/60 shadow-lg shadow-amber-500/10"
                      : "bg-slate-900 border-slate-800 hover:border-slate-700"
                  }`}
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-amber-400">
                        #{v.priorityOrder} •{" "}
                        {v.region === "mien-bac"
                          ? "Miền Bắc"
                          : v.region === "mien-nam"
                          ? "Miền Nam"
                          : "Miền Trung"}
                      </span>
                      {v.isDefault && (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-[10px] font-extrabold">
                          Mặc định
                        </span>
                      )}
                    </div>
                    <h3 className="text-sm font-bold text-white mt-1">{v.name}</h3>
                    <p className="text-xs text-slate-400 mt-1">{v.toneDescription}</p>
                    <div className="text-[11px] text-slate-300 mt-2">
                      <strong>Phù hợp:</strong> {v.recommendedFor}
                    </div>
                    <div className="text-[10px] text-sky-400 mt-1 font-mono">
                      Mã giọng VieNeu v4: {v.vieneuVoiceId}
                    </div>
                  </div>

                  <div className="flex items-center justify-between pt-1">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setSelectedVoiceId(v.id);
                        setSampleText(v.sampleGreeting);
                      }}
                      className="text-xs font-semibold text-amber-300 hover:text-amber-200 cursor-pointer"
                    >
                      Nạp câu chào mẫu
                    </button>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onSelectVoiceForVideo(v.id);
                      }}
                      className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-amber-500 text-slate-200 hover:text-slate-950 text-xs font-bold flex items-center gap-1 cursor-pointer"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>Dùng cho video</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Cột phải: Phòng thu tinh chỉnh & Nghe thử giọng đọc */}
        <div className="xl:col-span-5 p-6 rounded-2xl bg-slate-900 border border-slate-800 space-y-4 h-fit">
          <div>
            <div className="text-xs font-bold text-amber-400">
              PHÒNG THU NGHE THỬ TRỰC TIẾP
            </div>
            <h3 className="text-base font-extrabold text-white mt-0.5">
              {activeVoice?.name}
            </h3>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">
              Nội dung văn bản nghe thử (Thử nghiệm giá tiền, %, ml, kg...)
            </label>
            <textarea
              rows={3}
              value={sampleText}
              onChange={(e) => setSampleText(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                Tên thương hiệu trong bài
              </label>
              <input
                type="text"
                value={brandName}
                onChange={(e) => setBrandName(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white"
              />
            </div>
            <div>
              <label className="block text-[11px] font-semibold text-slate-400 mb-1">
                Cách phát âm chuẩn
              </label>
              <input
                type="text"
                value={brandPronunciation}
                onChange={(e) => setBrandPronunciation(e.target.value)}
                className="w-full px-2.5 py-1.5 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white"
              />
            </div>
          </div>

          {/* Hiển thị bản chuẩn hóa phát âm số tiền & đơn vị */}
          <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 text-xs">
            <div className="text-[11px] font-bold text-emerald-400 mb-1">
              Bản chuẩn hóa phát âm tiếng Việt (Không đọc sai số tiền & đơn vị):
            </div>
            <p className="text-slate-300 leading-relaxed">{normalizedPreview}</p>
          </div>

          {/* 6 Tham số điều chỉnh giọng đọc (Mục VII) */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div>
              <label className="block text-xs font-semibold text-slate-300">
                Tốc độ đọc: {speed.toFixed(2)}x
              </label>
              <input
                type="range"
                min={0.75}
                max={1.35}
                step={0.05}
                value={speed}
                onChange={(e) => setSpeed(Number(e.target.value))}
                className="w-full accent-amber-400 mt-1"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300">
                Cao độ: {pitch > 0 ? `+${pitch}` : pitch}
              </label>
              <input
                type="range"
                min={-4}
                max={4}
                step={1}
                value={pitch}
                onChange={(e) => setPitch(Number(e.target.value))}
                className="w-full accent-amber-400 mt-1"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300">
                Âm lượng: {volume}%
              </label>
              <input
                type="range"
                min={50}
                max={150}
                step={5}
                value={volume}
                onChange={(e) => setVolume(Number(e.target.value))}
                className="w-full accent-amber-400 mt-1"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Khoảng nghỉ
              </label>
              <select
                value={pauseStyle}
                onChange={(e) => setPauseStyle(e.target.value as VoicePauseStyle)}
                className="w-full px-2.5 py-1.5 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white"
              >
                {VOICE_PAUSE_STYLES.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Cảm xúc thể hiện
              </label>
              <select
                value={emotion}
                onChange={(e) => setEmotion(e.target.value as VoiceEmotion)}
                className="w-full px-2.5 py-1.5 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white"
              >
                {VOICE_EMOTIONS.map((em) => (
                  <option key={em.id} value={em.id}>
                    {em.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Phong cách quảng cáo
              </label>
              <select
                value={adDeliveryStyle}
                onChange={(e) =>
                  setAdDeliveryStyle(e.target.value as VoiceAdDeliveryStyle)
                }
                className="w-full px-2.5 py-1.5 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white"
              >
                {VOICE_AD_STYLES.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Nguồn tổng hợp giọng nói AI
              </label>
              <select
                value={ttsProvider}
                onChange={(e) => setTtsProvider(e.target.value as TtsProviderId)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white"
              >
                <option value="vieneu">
                  VieNeu TTS v4 – Giọng Việt Tự Nhiên (https://www.vieneu.io)
                </option>
                <option value="gemini">
                  Google Gemini 3.8 TTS Tiếng Việt
                </option>
              </select>
            </div>

            {ttsProvider === "vieneu" && remoteVieneuVoices.length > 0 && (
              <div>
                <label className="block text-xs font-semibold text-slate-300 mb-1">
                  Kho giọng mở rộng trực tiếp từ VieNeu ({remoteVieneuVoices.length} giọng v4 & giọng nhân bản)
                </label>
                <select
                  value={customVieneuVoiceId}
                  onChange={(e) => setCustomVieneuVoiceId(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-xs text-white"
                >
                  <option value="">
                    Theo giọng chuẩn đang chọn ({activeVoice?.vieneuVoiceId})
                  </option>
                  {remoteVieneuVoices.map((rv) => (
                    <option key={rv.id} value={rv.id}>
                      {rv.kind === "cloned" ? "[Giọng nhân bản] " : ""}
                      {rv.name} ({rv.id}) — {rv.description.slice(0, 55)}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {errorMsg && (
            <div className="p-3 rounded-xl bg-amber-500/15 border border-amber-500/35 text-xs text-amber-200 space-y-2">
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
              <button
                type="button"
                onClick={() => onNavigate("cai-dat-tai-khoan")}
                className="px-3 py-1.5 rounded-lg bg-amber-400 text-slate-950 font-bold text-xs cursor-pointer"
              >
                Mở Cài đặt tài khoản để kết nối API
              </button>
            </div>
          )}

          <button
            type="button"
            disabled={synthesizing}
            onClick={handlePreviewAudio}
            className="w-full py-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs flex items-center justify-center gap-2 transition cursor-pointer disabled:opacity-50"
          >
            <Volume2 className="w-4 h-4" />
            <span>
              {synthesizing
                ? "Đang tổng hợp giọng đọc tiếng Việt qua API..."
                : "NGHE THỬ GIỌNG ĐỌC TRƯỚC KHI XUẤT VIDEO"}
            </span>
          </button>

          {audioUrl && (
            <div className="p-3 rounded-xl bg-emerald-950/30 border border-emerald-500/30 space-y-2">
              <div className="text-[11px] font-bold text-emerald-300">
                Đã tạo thành công qua: {providerUsed}
              </div>
              <audio controls autoPlay src={audioUrl} className="w-full h-9" />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
