import React, { useMemo, useState } from "react";
import { Check, FolderHeart, Heart, Plus, Trash2, Upload } from "lucide-react";
import { OUTFIT_CATEGORIES } from "@shared/catalogs";
import type { AIOutfit, OutfitCategory } from "@shared/types";
import { api } from "../api";

interface OutfitsViewProps {
  outfits: AIOutfit[];
  onRefresh: () => Promise<void>;
  onSelectForVideo: (outfitId: string) => void;
}

export const OutfitsView: React.FC<OutfitsViewProps> = ({
  outfits,
  onRefresh,
  onSelectForVideo,
}) => {
  const [selectedCategory, setSelectedCategory] = useState<string>("tat-ca");
  const [selectedCollection, setSelectedCollection] = useState<string>("tat-ca");
  const [showUpload, setShowUpload] = useState(false);

  const [name, setName] = useState("");
  const [category, setCategory] = useState<OutfitCategory>("trang-phuc-theo-yeu-cau");
  const [collectionName, setCollectionName] = useState("Bộ sưu tập thương hiệu");
  const [colorPalette, setColorPalette] = useState("");
  const [description, setDescription] = useState("");
  const [imageFile, setImageFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  const collections = useMemo(() => {
    return Array.from(new Set(outfits.map((o) => o.collectionName).filter(Boolean)));
  }, [outfits]);

  const filtered = outfits.filter((o) => {
    if (selectedCategory !== "tat-ca" && o.category !== selectedCategory) return false;
    if (selectedCollection !== "tat-ca" && o.collectionName !== selectedCollection)
      return false;
    return true;
  });

  const handleUpload = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!imageFile) {
      setErrorMsg("Vui lòng chọn ảnh trang phục tham chiếu.");
      return;
    }
    setSubmitting(true);
    setErrorMsg("");
    try {
      const fd = new FormData();
      fd.append("image", imageFile);
      fd.append("name", name || "Trang phục thương hiệu");
      fd.append("category", category);
      fd.append("collectionName", collectionName || "Bộ sưu tập của tôi");
      fd.append("colorPalette", colorPalette || "Theo ảnh gốc");
      fd.append("description", description);

      await api.createOutfit(fd);
      setName("");
      setColorPalette("");
      setDescription("");
      setImageFile(null);
      setShowUpload(false);
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Lỗi lưu trang phục.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-extrabold text-white">Thư viện trang phục & Bộ sưu tập</h2>
          <p className="text-sm text-slate-400 mt-1">
            Tải trang phục tham chiếu, lưu theo bộ sưu tập riêng và giữ trang phục đồng nhất xuyên suốt toàn bộ video.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setShowUpload(!showUpload)}
          className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs flex items-center gap-2 self-start cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Tải trang phục & lưu bộ sưu tập</span>
        </button>
      </div>

      {showUpload && (
        <form
          onSubmit={handleUpload}
          className="p-6 rounded-2xl bg-slate-900 border border-amber-500/30 space-y-4"
        >
          <h3 className="text-base font-bold text-white">
            Tải trang phục tham chiếu vào bộ sưu tập
          </h3>

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-xs text-rose-200">
              {errorMsg}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Tên trang phục *
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ví dụ: Đồng phục quầy trà sữa xanh bơ"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Nhóm trang phục
              </label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as OutfitCategory)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
              >
                {OUTFIT_CATEGORIES.map((cat) => (
                  <option key={cat.id} value={cat.id}>
                    {cat.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Tên bộ sưu tập lưu trữ
              </label>
              <input
                type="text"
                list="outfit-collections-datalist"
                value={collectionName}
                onChange={(e) => setCollectionName(e.target.value)}
                placeholder="Nhập hoặc chọn bộ sưu tập"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
              />
              <datalist id="outfit-collections-datalist">
                {collections.map((col) => (
                  <option key={col} value={col} />
                ))}
              </datalist>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Tông màu chủ đạo
              </label>
              <input
                type="text"
                value={colorPalette}
                onChange={(e) => setColorPalette(e.target.value)}
                placeholder="Ví dụ: Xanh bơ phối kem trắng"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Mô tả chất liệu & kiểu dáng
              </label>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Ví dụ: Áo thun cổ bẻ phối tạp dề ngắn năng động..."
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Ảnh trang phục tham chiếu *
              </label>
              <label className="flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-slate-950 border border-dashed border-amber-500/50 text-xs text-amber-300 cursor-pointer hover:bg-slate-800">
                <Upload className="w-4 h-4" />
                <span className="truncate">
                  {imageFile ? imageFile.name : "Chọn tệp ảnh trang phục"}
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

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowUpload(false)}
              className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 text-xs font-semibold cursor-pointer"
            >
              Đóng
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold cursor-pointer"
            >
              {submitting ? "Đang lưu..." : "Lưu vào bộ sưu tập"}
            </button>
          </div>
        </form>
      )}

      {/* Lọc theo bộ sưu tập */}
      <div className="flex sm:flex-wrap items-center gap-2 overflow-x-auto no-scrollbar pb-1">
        <span className="text-xs font-bold text-slate-400 flex items-center gap-1.5 mr-1 whitespace-nowrap shrink-0">
          <FolderHeart className="w-4 h-4 text-sky-400" />
          Bộ sưu tập:
        </span>
        <button
          type="button"
          onClick={() => setSelectedCollection("tat-ca")}
          className={`px-3 py-1 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
            selectedCollection === "tat-ca"
              ? "bg-sky-500 text-slate-950 font-bold"
              : "bg-slate-900 text-slate-300 border border-slate-800"
          }`}
        >
          Tất cả bộ sưu tập
        </button>
        {collections.map((col) => (
          <button
            key={col}
            type="button"
            onClick={() => setSelectedCollection(col)}
            className={`px-3 py-1 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
              selectedCollection === col
                ? "bg-sky-500 text-slate-950 font-bold"
                : "bg-slate-900 text-slate-300 border border-slate-800"
            }`}
          >
            {col}
          </button>
        ))}
      </div>

      {/* Lọc theo 10 nhóm trang phục */}
      <div className="flex sm:flex-wrap items-center gap-2 overflow-x-auto no-scrollbar pb-1">
        <button
          type="button"
          onClick={() => setSelectedCategory("tat-ca")}
          className={`px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
            selectedCategory === "tat-ca"
              ? "bg-amber-500 text-slate-950 font-bold"
              : "bg-slate-900 text-slate-300 border border-slate-800"
          }`}
        >
          Tất cả nhóm ({outfits.length})
        </button>
        {OUTFIT_CATEGORIES.map((cat) => (
          <button
            key={cat.id}
            type="button"
            onClick={() => setSelectedCategory(cat.id)}
            className={`px-3 py-1.5 rounded-xl text-xs font-semibold whitespace-nowrap shrink-0 cursor-pointer ${
              selectedCategory === cat.id
                ? "bg-amber-500 text-slate-950 font-bold"
                : "bg-slate-900 text-slate-300 border border-slate-800"
            }`}
          >
            {cat.label}
          </button>
        ))}
      </div>

      {/* Danh sách trang phục */}
      <div className="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3 sm:gap-4">
        {filtered.map((item) => {
          const catLabel =
            OUTFIT_CATEGORIES.find((c) => c.id === item.category)?.label ||
            item.category;
          return (
            <div
              key={item.id}
              className="rounded-2xl bg-slate-900 border border-slate-800 overflow-hidden flex flex-col hover:border-amber-500/40 transition"
            >
              <div className="aspect-[4/5] bg-slate-950 relative">
                <img
                  src={item.imageUrl}
                  alt={item.name}
                  className="w-full h-full object-cover"
                />
                <button
                  type="button"
                  onClick={async () => {
                    await api.toggleOutfitFavorite(item.id);
                    await onRefresh();
                  }}
                  className={`absolute top-3 right-3 w-8 h-8 rounded-full flex items-center justify-center cursor-pointer ${
                    item.isFavorite
                      ? "bg-rose-500 text-white"
                      : "bg-slate-950/70 text-slate-300"
                  }`}
                >
                  <Heart className={`w-4 h-4 ${item.isFavorite ? "fill-current" : ""}`} />
                </button>
              </div>

              <div className="p-4 flex-1 flex flex-col justify-between space-y-3">
                <div>
                  <div className="text-[11px] font-semibold text-sky-400">
                    {item.collectionName} • {catLabel}
                  </div>
                  <h3 className="text-sm font-bold text-white mt-0.5">{item.name}</h3>
                  <p className="text-xs text-slate-400 mt-1 line-clamp-2">
                    {item.description}
                  </p>
                  <div className="mt-2 text-[11px] text-slate-300 bg-slate-950/80 px-2.5 py-1 rounded-lg">
                    Gam màu: {item.colorPalette}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onSelectForVideo(item.id)}
                    className="flex-1 py-2 rounded-xl bg-amber-500/15 hover:bg-amber-500 text-amber-300 hover:text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 transition cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>Chọn trang phục</span>
                  </button>
                  {item.isCustom && (
                    <button
                      type="button"
                      onClick={async () => {
                        await api.deleteOutfit(item.id);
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
