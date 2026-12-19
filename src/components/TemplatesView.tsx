import React, { useState } from "react";
import { Camera, Clapperboard, Clock, Eye, Mic, Sparkles, X } from "lucide-react";
import {
  CAMERA_ANGLES,
  INDUSTRY_GROUPS,
  SCENE_TRANSITIONS,
  VIETNAMESE_VOICES,
  VISUAL_EFFECTS,
} from "@shared/catalogs";
import type { VideoTemplate } from "@shared/types";

interface TemplatesViewProps {
  templates: VideoTemplate[];
  onUseTemplate: (templateId: string) => void;
}

export const TemplatesView: React.FC<TemplatesViewProps> = ({
  templates,
  onUseTemplate,
}) => {
  const [selectedGroup, setSelectedGroup] = useState<string>("tat-ca");
  const [inspecting, setInspecting] = useState<VideoTemplate | null>(null);

  const filtered = templates.filter(
    (t) => selectedGroup === "tat-ca" || t.group === selectedGroup
  );

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-extrabold text-white">
          Kho mẫu video quảng cáo Việt Nam ({templates.length} mẫu chuyên sâu)
        </h2>
        <p className="text-sm text-slate-400 mt-1">
          Mỗi mẫu quảng cáo tích hợp sẵn kịch bản mẫu tiếng Việt, chuyển động nhân vật, góc quay, hiệu ứng, chuyển cảnh và gợi ý giọng đọc.
        </p>
      </div>

      {/* Bộ lọc 5 nhóm ngành hàng */}
      <div className="flex sm:flex-wrap items-center gap-2 overflow-x-auto no-scrollbar pb-1">
        <button
          type="button"
          onClick={() => setSelectedGroup("tat-ca")}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 transition cursor-pointer ${
            selectedGroup === "tat-ca"
              ? "bg-amber-500 text-slate-950"
              : "bg-slate-900 text-slate-300 border border-slate-800 hover:bg-slate-800"
          }`}
        >
          Tất cả ({templates.length} mẫu)
        </button>
        {INDUSTRY_GROUPS.map((grp) => {
          const count = templates.filter((t) => t.group === grp.id).length;
          return (
            <button
              key={grp.id}
              type="button"
              onClick={() => setSelectedGroup(grp.id)}
              className={`px-3.5 py-2 rounded-xl text-xs font-bold whitespace-nowrap shrink-0 transition cursor-pointer ${
                selectedGroup === grp.id
                  ? "bg-amber-500 text-slate-950"
                  : "bg-slate-900 text-slate-300 border border-slate-800 hover:bg-slate-800"
              }`}
            >
              {grp.label} ({count})
            </button>
          );
        })}
      </div>

      {/* Danh sách mẫu */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
        {filtered.map((tpl) => {
          const voiceName =
            VIETNAMESE_VOICES.find((v) => v.id === tpl.suggestedVoiceId)?.name ||
            "Nữ miền Bắc";
          return (
            <div
              key={tpl.id}
              className="rounded-2xl bg-slate-900 border border-slate-800 overflow-hidden flex flex-col hover:border-amber-500/40 transition"
            >
              <div className="aspect-[16/10] bg-slate-950 relative">
                <img
                  src={tpl.previewImageUrl}
                  alt={tpl.name}
                  className="w-full h-full object-cover"
                />
              </div>

              <div className="p-4 flex-1 flex flex-col justify-between space-y-3">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] font-bold text-amber-400">
                    <span>
                      {tpl.groupLabel} • {tpl.subCategory}
                    </span>
                    <span className="flex items-center gap-1 text-slate-300">
                      <Clock className="w-3 h-3" />
                      {tpl.suggestedDurationSec} giây
                    </span>
                  </div>
                  <h3 className="text-base font-bold text-white">{tpl.name}</h3>
                  <p className="text-xs text-slate-400 line-clamp-2">
                    {tpl.description}
                  </p>

                  <div className="pt-1 text-[11px] text-slate-300 space-y-1">
                    <div className="flex items-center gap-1.5 truncate">
                      <Mic className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                      <span className="truncate">Giọng gợi ý: {voiceName}</span>
                    </div>
                    <div className="flex items-center gap-1.5 truncate">
                      <Camera className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                      <span className="truncate">
                        {tpl.cameraAngles
                          .map(
                            (id) =>
                              CAMERA_ANGLES.find((c) => c.id === id)?.label || id
                          )
                          .join(" • ")}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => onUseTemplate(tpl.id)}
                    className="flex-1 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Clapperboard className="w-3.5 h-3.5" />
                    <span>Áp dụng mẫu này</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setInspecting(tpl)}
                    className="px-3 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold text-xs flex items-center gap-1 cursor-pointer"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>Chi tiết</span>
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Hộp thoại xem chi tiết đầy đủ cấu trúc mẫu quảng cáo */}
      {inspecting && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-700 rounded-3xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-4">
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="text-xs font-bold text-amber-400">
                  {inspecting.groupLabel} • {inspecting.subCategory} • Thời lượng gợi ý{" "}
                  {inspecting.suggestedDurationSec} giây
                </div>
                <h3 className="text-xl font-extrabold text-white mt-0.5">
                  {inspecting.name}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setInspecting(null)}
                className="p-2 rounded-xl bg-slate-800 text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <img
              src={inspecting.previewImageUrl}
              alt={inspecting.name}
              className="w-full h-52 object-cover rounded-2xl border border-slate-800"
            />

            <div className="p-4 rounded-2xl bg-slate-950 border border-slate-800 space-y-2 text-xs">
              <div className="font-bold text-amber-300 flex items-center gap-1.5">
                <Sparkles className="w-4 h-4" />
                <span>Kịch bản quảng cáo mẫu tiếng Việt:</span>
              </div>
              <p className="text-slate-200">
                <strong>Mở đầu thu hút:</strong> {inspecting.sampleScript.hook}
              </p>
              <p className="text-slate-200">
                <strong>Giới thiệu:</strong> {inspecting.sampleScript.intro}
              </p>
              <p className="text-slate-200">
                <strong>Lợi ích:</strong> {inspecting.sampleScript.benefits}
              </p>
              <p className="text-slate-200">
                <strong>Điểm khác biệt:</strong> {inspecting.sampleScript.differentiator}
              </p>
              <p className="text-emerald-300">
                <strong>Kêu gọi hành động:</strong> {inspecting.sampleScript.cta}
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                <div className="text-slate-400 font-semibold">Chuyển động nhân vật</div>
                <div className="text-slate-200 mt-1">{inspecting.characterMovement}</div>
              </div>
              <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                <div className="text-slate-400 font-semibold">Gợi ý giọng đọc</div>
                <div className="text-amber-300 font-bold mt-1">
                  {VIETNAMESE_VOICES.find((v) => v.id === inspecting.suggestedVoiceId)
                    ?.name || "Nữ miền Bắc"}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                <div className="text-slate-400 font-semibold">Hệ thống góc quay</div>
                <div className="text-slate-200 mt-1">
                  {inspecting.cameraAngles
                    .map((id) => CAMERA_ANGLES.find((c) => c.id === id)?.label || id)
                    .join(", ")}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-950 border border-slate-800">
                <div className="text-slate-400 font-semibold">Hiệu ứng & Chuyển cảnh</div>
                <div className="text-slate-200 mt-1">
                  {inspecting.visualEffects
                    .map((id) => VISUAL_EFFECTS.find((e) => e.id === id)?.label || id)
                    .join(", ")}{" "}
                  •{" "}
                  {SCENE_TRANSITIONS.find((tr) => tr.id === inspecting.transition)
                    ?.label || ""}
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setInspecting(null)}
                className="px-4 py-2.5 rounded-xl bg-slate-800 text-slate-300 text-xs font-semibold cursor-pointer"
              >
                Đóng
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = inspecting.id;
                  setInspecting(null);
                  onUseTemplate(id);
                }}
                className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold cursor-pointer"
              >
                Tạo video ngay với mẫu này
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
