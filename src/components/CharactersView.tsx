import React, { useState } from "react";
import { Heart, Lock, Plus, Trash2, Upload, UserCheck } from "lucide-react";
import {
  CHARACTER_CATEGORIES,
  CHARACTER_EXPRESSIONS,
  PERFORMANCE_STYLES,
} from "@shared/catalogs";
import type {
  AICharacter,
  CharacterCategory,
  CharacterExpression,
  PerformanceStyle,
} from "@shared/types";
import { api } from "../api";

interface CharactersViewProps {
  characters: AICharacter[];
  onRefresh: () => Promise<void>;
  onSelectForVideo: (characterId: string) => void;
}

export const CharactersView: React.FC<CharactersViewProps> = ({
  characters,
  onRefresh,
  onSelectForVideo,
}) => {
  const [selectedCategory, setSelectedCategory] = useState<string>("tat-ca");
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [showUploadForm, setShowUploadForm] = useState(false);

  const [name, setName] = useState("");
  const [category, setCategory] = useState<CharacterCategory>("nguoi-dung-tai-len");
  const [gender, setGender] = useState<"nu" | "nam">("nu");
  const [ageRange, setAgeRange] = useState("22–28 tuổi");
  const [description, setDescription] = useState("");
  const [defaultExpression, setDefaultExpression] =
    useState<CharacterExpression>("tu-tin-rang-ro");
  const [defaultStyle, setDefaultStyle] =
    useState<PerformanceStyle>("gioi-thieu-tu-nhien");
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  const filtered = characters.filter((c) => {
    if (onlyFavorites && !c.isFavorite) return false;
    if (selectedCategory !== "tat-ca" && c.category !== selectedCategory) return false;
    return true;
  });

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!imageFile) {
      setErrorMsg("Vui lòng chọn ảnh chân dung tham chiếu của nhân vật.");
      return;
    }
    setSubmitting(true);
    setErrorMsg("");
    try {
      const fd = new FormData();
      fd.append("image", imageFile);
      fd.append("name", name || "Nhân vật thương hiệu");
      fd.append("category", category);
      fd.append("gender", gender);
      fd.append("ageRange", ageRange);
      fd.append("description", description);
      fd.append("defaultExpression", defaultExpression);
      fd.append("defaultStyle", defaultStyle);
      fd.append("isFavorite", "true");

      await api.createCharacter(fd);
      setName("");
      setDescription("");
      setImageFile(null);
      setShowUploadForm(false);
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Lỗi tải nhân vật lên.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-extrabold text-white">Thư viện nhân vật AI Việt Nam</h2>
          <p className="text-sm text-slate-400 mt-1">
            Tham chiếu thần thái, đường nét gương mặt, kiểu tóc và màu da từ ảnh tải lên để giữ đồng nhất nhân vật quảng cáo giữa mọi cảnh quay.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowUploadForm(!showUploadForm)}
          className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs flex items-center gap-2 self-start cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Tải ảnh nhân vật tham chiếu mới</span>
        </button>
      </div>

      {/* Cam kết tham chiếu thần thái, nét mặt, kiểu tóc, màu da (Không coi là người của công chúng) */}
      <div className="p-3.5 rounded-2xl bg-sky-500/10 border border-sky-500/25 flex items-center gap-3 text-xs text-sky-200">
        <Lock className="w-4 h-4 text-sky-400 shrink-0" />
        <span>
          <strong>Chế độ tham chiếu đặc trưng ngoại hình an toàn:</strong> Khi tải ảnh nhân vật lên, AI tự động trích xuất <strong>thần thái, đường nét gương mặt, kiểu tóc và màu da</strong> để tái hiện nhân vật thương mại đồng nhất xuyên suốt các cảnh — không coi là nhân vật của công chúng hay người nổi tiếng.
        </span>
      </div>

      {/* Biểu mẫu tải nhân vật mới */}
      {showUploadForm && (
        <form
          onSubmit={handleUpload}
          className="p-6 rounded-2xl bg-slate-900 border border-amber-500/30 space-y-4"
        >
          <h3 className="text-base font-bold text-white">
            Thêm nhân vật AI từ ảnh chân dung tham chiếu
          </h3>

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-xs text-rose-200">
              {errorMsg}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Tên nhân vật *
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ví dụ: Mai Phương – Đại sứ thương hiệu"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Nhóm nhân vật
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as CharacterCategory)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
              >
                {CHARACTER_CATEGORIES.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Giới tính & Độ tuổi
              </label>
              <div className="flex gap-2">
                <select
                  value={gender}
                  onChange={(e) => setGender(e.target.value as "nu" | "nam")}
                  className="w-28 px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
                >
                  <option value="nu">Nữ</option>
                  <option value="nam">Nam</option>
                </select>
                <input
                  type="text"
                  value={ageRange}
                  onChange={(e) => setAgeRange(e.target.value)}
                  className="flex-1 px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Biểu cảm mặc định
              </label>
              <select
                value={defaultExpression}
                onChange={(e) =>
                  setDefaultExpression(e.target.value as CharacterExpression)
                }
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
              >
                {CHARACTER_EXPRESSIONS.map((ex) => (
                  <option key={ex.id} value={ex.id}>
                    {ex.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Phong cách trình diễn
              </label>
              <select
                value={defaultStyle}
                onChange={(e) => setDefaultStyle(e.target.value as PerformanceStyle)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
              >
                {PERFORMANCE_STYLES.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Tệp ảnh tham chiếu rõ mặt (PNG, JPG, WebP) *
              </label>
              <label className="flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-slate-950 border border-dashed border-amber-500/50 text-xs text-amber-300 cursor-pointer hover:bg-slate-800">
                <Upload className="w-4 h-4" />
                <span className="truncate">
                  {imageFile ? imageFile.name : "Chọn ảnh chân dung từ máy tính"}
                </span>
                <input
                  type="file"
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => setImageFile(e.target.files?.[0] || null)}
                />
              </label>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-slate-300 mb-1">
              Ghi chú đặc điểm ngoại hình cần giữ ổn định
            </label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Ví dụ: Tóc ngang vai đen mượt, gương mặt trái xoan, nụ cười tươi thân thiện..."
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
            />
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowUploadForm(false)}
              className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 text-xs font-semibold cursor-pointer"
            >
              Đóng
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold cursor-pointer disabled:opacity-50"
            >
              {submitting
                ? "AI đang phân tích thần thái, kiểu tóc, màu da..."
                : "Lưu vào thư viện nhân vật"}
            </button>
          </div>
        </form>
      )}

      {/* Bộ lọc nhóm nhân vật */}
      <div className="flex sm:flex-wrap items-center gap-2 overflow-x-auto no-scrollbar pb-1">
        <button
          type="button"
          onClick={() => setSelectedCategory("tat-ca")}
          className={`px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition cursor-pointer ${
            selectedCategory === "tat-ca"
              ? "bg-amber-500 text-slate-950 font-bold"
              : "bg-slate-900 text-slate-300 border border-slate-800 hover:bg-slate-800"
          }`}
        >
          Tất cả ({characters.length})
        </button>

        <button
          type="button"
          onClick={() => setOnlyFavorites(!onlyFavorites)}
          className={`px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 flex items-center gap-1.5 transition cursor-pointer ${
            onlyFavorites
              ? "bg-rose-500/20 text-rose-300 border border-rose-500/40"
              : "bg-slate-900 text-slate-300 border border-slate-800 hover:bg-slate-800"
          }`}
        >
          <Heart className="w-3.5 h-3.5 fill-current" />
          <span>Nhân vật yêu thích</span>
        </button>

        {CHARACTER_CATEGORIES.map((cat) => (
          <button
            key={cat.id}
            type="button"
            onClick={() => setSelectedCategory(cat.id)}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 transition cursor-pointer ${
              selectedCategory === cat.id
                ? "bg-amber-500 text-slate-950 font-bold"
                : "bg-slate-900 text-slate-300 border border-slate-800 hover:bg-slate-800"
            }`}
          >
            {cat.label}
          </button>
        ))}
      </div>

      {/* Lưới hiển thị nhân vật */}
      <div className="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-4">
        {filtered.map((char) => {
          const catLabel =
            CHARACTER_CATEGORIES.find((c) => c.id === char.category)?.label ||
            char.category;
          const exprLabel =
            CHARACTER_EXPRESSIONS.find((e) => e.id === char.defaultExpression)?.label ||
            "";
          return (
            <div
              key={char.id}
              className="rounded-2xl bg-slate-900 border border-slate-800 overflow-hidden flex flex-col hover:border-amber-500/40 transition"
            >
              <div className="aspect-[4/5] bg-slate-950 relative">
                <img
                  src={char.imageUrl}
                  alt={char.name}
                  className="w-full h-full object-cover"
                />
                <button
                  type="button"
                  title="Lưu nhân vật yêu thích"
                  onClick={async () => {
                    await api.toggleCharacterFavorite(char.id);
                    await onRefresh();
                  }}
                  className={`absolute top-3 right-3 w-8 h-8 rounded-full flex items-center justify-center backdrop-blur-md transition cursor-pointer ${
                    char.isFavorite
                      ? "bg-rose-500 text-white"
                      : "bg-slate-950/70 text-slate-300 hover:text-white"
                  }`}
                >
                  <Heart className={`w-4 h-4 ${char.isFavorite ? "fill-current" : ""}`} />
                </button>
                {char.isCustom && (
                  <span className="absolute top-3 left-3 px-2.5 py-0.5 rounded-full bg-amber-500 text-slate-950 text-[11px] font-extrabold">
                    Ảnh tải lên
                  </span>
                )}
              </div>

              <div className="p-4 flex-1 flex flex-col justify-between space-y-3">
                <div>
                  <div className="text-[11px] font-semibold text-amber-400">
                    {catLabel} • {char.ageRange}
                  </div>
                  <h3 className="text-sm font-bold text-white mt-0.5">{char.name}</h3>
                  <p className="text-xs text-slate-400 mt-1 line-clamp-2">
                    {char.description}
                  </p>
                  <div className="mt-2 text-[11px] text-slate-300 bg-slate-950/80 px-2.5 py-1 rounded-lg">
                    Biểu cảm: {exprLabel}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onSelectForVideo(char.id)}
                    className="flex-1 py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500 text-amber-300 hover:text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 transition cursor-pointer"
                  >
                    <UserCheck className="w-3.5 h-3.5" />
                    <span>Chọn tạo video</span>
                  </button>
                  {char.isCustom && (
                    <button
                      type="button"
                      title="Xóa nhân vật tải lên"
                      onClick={async () => {
                        await api.deleteCharacter(char.id);
                        await onRefresh();
                      }}
                      className="p-2 rounded-xl bg-slate-800 hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
