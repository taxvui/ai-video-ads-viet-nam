import React, { useState } from "react";
import {
  Clapperboard,
  Edit3,
  PackageCheck,
  Plus,
  Shirt,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { INDUSTRY_GROUPS } from "@shared/catalogs";
import type {
  BrandLogo,
  IndustryGroupId,
  ProductItem,
  ProductRecognitionResult,
} from "@shared/types";
import { api } from "../api";

interface ProductsViewProps {
  products: ProductItem[];
  logos: BrandLogo[];
  onRefresh: () => Promise<void>;
  onCreateVideoForProduct: (productId: string) => void;
}

export const ProductsView: React.FC<ProductsViewProps> = ({
  products,
  logos,
  onRefresh,
  onCreateVideoForProduct,
}) => {
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);

  const [name, setName] = useState("");
  const [brandName, setBrandName] = useState("");
  const [brandPronunciation, setBrandPronunciation] = useState("");
  const [industryGroup, setIndustryGroup] = useState<IndustryGroupId>("do-uong");
  const [price, setPrice] = useState("");
  const [promotion, setPromotion] = useState("");
  const [benefits, setBenefits] = useState("");
  const [highlights, setHighlights] = useState("");
  const [adContent, setAdContent] = useState("");
  const [contactInfo, setContactInfo] = useState("");
  const [callToAction, setCallToAction] = useState("Đặt mua ngay hôm nay!");
  const [logoId, setLogoId] = useState("");

  const [productImage, setProductImage] = useState<File | null>(null);
  const [packagingImage, setPackagingImage] = useState<File | null>(null);
  const [storeImage, setStoreImage] = useState<File | null>(null);
  const [businessSpaceImage, setBusinessSpaceImage] = useState<File | null>(null);
  const [adReferenceImage, setAdReferenceImage] = useState<File | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [recognizing, setRecognizing] = useState(false);
  const [recognition, setRecognition] =
    useState<ProductRecognitionResult | null>(null);
  const [manualIndustryTouched, setManualIndustryTouched] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  const resetForm = () => {
    setEditingId(null);
    setName("");
    setBrandName("");
    setBrandPronunciation("");
    setIndustryGroup("do-uong");
    setPrice("");
    setPromotion("");
    setBenefits("");
    setHighlights("");
    setAdContent("");
    setContactInfo("");
    setCallToAction("Đặt mua ngay hôm nay!");
    setLogoId(logos[0]?.id || "");
    setProductImage(null);
    setPackagingImage(null);
    setStoreImage(null);
    setBusinessSpaceImage(null);
    setAdReferenceImage(null);
    setRecognition(null);
    setManualIndustryTouched(false);
    setErrorMsg("");
  };

  const openEdit = (p: ProductItem) => {
    setEditingId(p.id);
    setName(p.name);
    setBrandName(p.brandName);
    setBrandPronunciation(p.brandPronunciation);
    setIndustryGroup(p.industryGroup);
    setPrice(p.price);
    setPromotion(p.promotion);
    setBenefits(p.benefits);
    setHighlights(p.highlights);
    setAdContent(p.adContent);
    setContactInfo(p.contactInfo);
    setCallToAction(p.callToAction);
    setLogoId(p.logoId);
    setProductImage(null);
    setPackagingImage(null);
    setStoreImage(null);
    setBusinessSpaceImage(null);
    setAdReferenceImage(null);
    setRecognition(null);
    setManualIndustryTouched(true);
    setShowForm(true);
  };

  const handleMainProductFileSelected = async (file: File | null) => {
    setProductImage(file);
    if (!file) {
      setRecognition(null);
      return;
    }
    setRecognizing(true);
    try {
      const res = await api.recognizeProductImage(file, name);
      const rec = res.recognition;
      setRecognition(rec);
      if (!manualIndustryTouched || rec.isWearableFashion) {
        setIndustryGroup(rec.industryGroup);
      }
      setName((prev) => (prev.trim() ? prev : rec.suggestedNameVi));
      setHighlights((prev) => (prev.trim() ? prev : rec.visualHighlightsVi));
      setBenefits((prev) => (prev.trim() ? prev : rec.suggestedBenefitsVi));
    } catch {
      // Bỏ qua nếu chưa có kết nối, máy chủ sẽ tự nhận dạng dự phòng khi lưu
    } finally {
      setRecognizing(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingId && !productImage) {
      setErrorMsg("Vui lòng tải lên Ảnh sản phẩm chính.");
      return;
    }
    setSubmitting(true);
    setErrorMsg("");
    try {
      const fd = new FormData();
      fd.append("name", name);
      fd.append("brandName", brandName);
      fd.append("brandPronunciation", brandPronunciation);
      fd.append("industryGroup", industryGroup);
      fd.append("price", price);
      fd.append("promotion", promotion);
      fd.append("benefits", benefits);
      fd.append("highlights", highlights);
      fd.append("adContent", adContent);
      fd.append("contactInfo", contactInfo);
      fd.append("callToAction", callToAction);
      fd.append("logoId", logoId);
      fd.append("autoDetectIndustry", String(!manualIndustryTouched));

      if (productImage) fd.append("productImage", productImage);
      if (packagingImage) fd.append("packagingImage", packagingImage);
      if (storeImage) fd.append("storeImage", storeImage);
      if (businessSpaceImage) fd.append("businessSpaceImage", businessSpaceImage);
      if (adReferenceImage) fd.append("adReferenceImage", adReferenceImage);

      if (editingId) {
        await api.updateProduct(editingId, fd);
      } else {
        await api.createProduct(fd);
      }

      resetForm();
      setShowForm(false);
      await onRefresh();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Lỗi lưu sản phẩm.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-2xl font-extrabold text-white">
            Quản lý sản phẩm & Nhận diện thương hiệu
          </h2>
          <p className="text-sm text-slate-400 mt-1">
            AI sử dụng đúng hình ảnh sản phẩm và bao bì được tải lên, không tự ý thay đổi màu sắc, nhãn hiệu hay tự bịa đặt công dụng.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            resetForm();
            setShowForm(!showForm);
          }}
          className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs flex items-center gap-2 self-start cursor-pointer"
        >
          <Plus className="w-4 h-4" />
          <span>Thêm sản phẩm mới</span>
        </button>
      </div>

      {showForm && (
        <form
          onSubmit={handleSubmit}
          className="p-6 rounded-2xl bg-slate-900 border border-amber-500/30 space-y-5"
        >
          <h3 className="text-base font-bold text-white">
            {editingId ? "Cập nhật thông tin sản phẩm" : "Thêm hồ sơ sản phẩm quảng cáo mới"}
          </h3>

          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/30 text-xs text-rose-200">
              {errorMsg}
            </div>
          )}

          {/* 9 trường thông tin sản phẩm (Mục V) */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Tên sản phẩm *
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ví dụ: Tinh Chất Dưỡng Sáng Hoa Sen 50ml"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Thương hiệu
              </label>
              <input
                type="text"
                value={brandName}
                onChange={(e) => setBrandName(e.target.value)}
                placeholder="Ví dụ: Mỹ Phẩm Sen Việt"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Phiên âm đọc tên thương hiệu (Tránh đọc sai)
              </label>
              <input
                type="text"
                value={brandPronunciation}
                onChange={(e) => setBrandPronunciation(e.target.value)}
                placeholder="Ví dụ: Sen Việt (hoặc phiên âm tiếng Việt nếu tên ngoại)"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Nhóm ngành hàng (Tự động nhận dạng theo ảnh)
              </label>
              <select
                value={industryGroup}
                onChange={(e) => {
                  setIndustryGroup(e.target.value as IndustryGroupId);
                  setManualIndustryTouched(true);
                }}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
              >
                {INDUSTRY_GROUPS.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Giá bán
              </label>
              <input
                type="text"
                value={price}
                onChange={(e) => setPrice(e.target.value)}
                placeholder="Ví dụ: 199.000đ hoặc 199k"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Khuyến mãi
              </label>
              <input
                type="text"
                value={promotion}
                onChange={(e) => setPromotion(e.target.value)}
                placeholder="Ví dụ: Giảm 25% & miễn phí vận chuyển"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Công dụng hoặc lợi ích thực tế
              </label>
              <textarea
                rows={2}
                value={benefits}
                onChange={(e) => setBenefits(e.target.value)}
                placeholder="Nhập đúng lợi ích thật của sản phẩm để AI viết kịch bản chuẩn xác..."
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Điểm nổi bật khác biệt
              </label>
              <textarea
                rows={2}
                value={highlights}
                onChange={(e) => setHighlights(e.target.value)}
                placeholder="Ví dụ: Nguyên liệu tự nhiên, pha chế tươi trong ngày, thiết kế nhỏ gọn..."
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Nội dung quảng cáo trọng tâm
              </label>
              <input
                type="text"
                value={adContent}
                onChange={(e) => setAdContent(e.target.value)}
                placeholder="Thông điệp chính muốn nhấn mạnh trong video"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Logo thương hiệu gốc liên kết (Từ Kho Bảo Toàn Logo)
              </label>
              <select
                value={logoId}
                onChange={(e) => setLogoId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
              >
                <option value="">-- Không đính kèm logo --</option>
                {logos.map((lg) => (
                  <option key={lg.id} value={lg.id}>
                    {lg.name} ({lg.width}×{lg.height})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Thông tin liên hệ (Hiển thị cỡ lớn rõ nét trên video)
              </label>
              <input
                type="text"
                value={contactInfo}
                onChange={(e) => setContactInfo(e.target.value)}
                placeholder="Ví dụ: 0901 234 567 • 128 Phố Huế, Hà Nội"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-300 mb-1">
                Lời kêu gọi mua hàng
              </label>
              <input
                type="text"
                value={callToAction}
                onChange={(e) => setCallToAction(e.target.value)}
                placeholder="Ví dụ: Đặt mua ngay hôm nay để nhận ưu đãi!"
                className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-700 text-sm text-white"
              />
            </div>
          </div>

          {/* 5 Tệp hình ảnh sản phẩm & thương hiệu (Mục V) */}
          <div className="pt-2 border-t border-slate-800 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-bold text-amber-300">
                Bộ hình ảnh tham chiếu sản phẩm & không gian kinh doanh (Tải ảnh số 1 lên để AI tự động nhận dạng)
              </div>
              {recognizing && (
                <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-500/20 border border-amber-400/40 text-amber-200 text-[11px] font-bold animate-pulse">
                  <Sparkles className="w-3.5 h-3.5" />
                  AI đang tự động nhận dạng sản phẩm...
                </span>
              )}
            </div>

            {recognition && !recognizing && (
              <div
                className={`p-3 rounded-xl border text-xs flex items-start gap-2.5 ${
                  recognition.isWearableFashion
                    ? "bg-emerald-950/35 border-emerald-500/45 text-emerald-200"
                    : "bg-sky-950/35 border-sky-500/40 text-sky-200"
                }`}
              >
                {recognition.isWearableFashion ? (
                  <Shirt className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                ) : (
                  <Sparkles className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
                )}
                <div>
                  <div className="font-extrabold">
                    AI đã nhận dạng: {recognition.industryLabelVi} •{" "}
                    {recognition.detectedCategoryVi}
                  </div>
                  <p className="mt-0.5 text-[11px] opacity-90">
                    {recognition.isWearableFashion
                      ? "Đây là trang phục Thời trang: Khi tạo video, người mẫu AI sẽ mặc trực tiếp bộ trang phục này trên người (tự động tắt tạp dề & trang phục rời khác)."
                      : "Đã tự động phân nhóm ngành hàng và điền gợi ý đặc điểm trực quan từ ảnh sản phẩm."}
                  </p>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              {[
                {
                  label: editingId ? "Ảnh sản phẩm chính (Đổi)" : "1. Ảnh sản phẩm chính *",
                  file: productImage,
                  setter: handleMainProductFileSelected,
                },
                {
                  label: "2. Bao bì sản phẩm",
                  file: packagingImage,
                  setter: setPackagingImage,
                },
                {
                  label: "3. Hình ảnh cửa hàng",
                  file: storeImage,
                  setter: setStoreImage,
                },
                {
                  label: "4. Không gian kinh doanh",
                  file: businessSpaceImage,
                  setter: setBusinessSpaceImage,
                },
                {
                  label: "5. Tham chiếu quảng cáo",
                  file: adReferenceImage,
                  setter: setAdReferenceImage,
                },
              ].map((slot) => (
                <label
                  key={slot.label}
                  className="p-3 rounded-xl bg-slate-950 border border-dashed border-slate-700 hover:border-amber-500/50 flex flex-col items-center justify-center text-center gap-1.5 cursor-pointer"
                >
                  <Upload className="w-4 h-4 text-amber-400" />
                  <span className="text-[11px] font-semibold text-slate-200">
                    {slot.label}
                  </span>
                  <span className="text-[10px] text-slate-400 truncate max-w-full">
                    {slot.file ? slot.file.name : "Chọn tệp ảnh"}
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => slot.setter(e.target.files?.[0] || null)}
                  />
                </label>
              ))}
            </div>
          </div>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="px-4 py-2 rounded-xl bg-slate-800 text-slate-300 text-xs font-semibold cursor-pointer"
            >
              Hủy
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold cursor-pointer"
            >
              {submitting ? "Đang lưu..." : editingId ? "Lưu cập nhật" : "Lưu sản phẩm"}
            </button>
          </div>
        </form>
      )}

      {/* Danh sách sản phẩm */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {products.map((prod) => {
          const linkedLogo = logos.find((l) => l.id === prod.logoId);
          return (
            <div
              key={prod.id}
              className="rounded-2xl bg-slate-900 border border-slate-800 overflow-hidden flex flex-col hover:border-amber-500/40 transition"
            >
              <div className="aspect-[16/11] bg-slate-950 relative">
                <img
                  src={prod.productImageUrl}
                  alt={prod.name}
                  className="w-full h-full object-contain p-2"
                />
                {prod.price && (
                  <span className="absolute top-3 left-3 px-3 py-1 rounded-full bg-amber-500 text-slate-950 text-xs font-extrabold shadow">
                    {prod.price}
                  </span>
                )}
                {linkedLogo && (
                  <div className="absolute top-3 right-3 bg-slate-950/85 border border-emerald-500/40 rounded-lg px-2 py-1 flex items-center gap-1.5">
                    <img
                      src={linkedLogo.overlayReadyPngUrl}
                      alt={linkedLogo.name}
                      className="h-5 w-auto object-contain"
                    />
                    <span className="text-[10px] font-bold text-emerald-300">Logo gốc</span>
                  </div>
                )}
              </div>

              <div className="p-4 flex-1 flex flex-col justify-between space-y-3">
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-amber-400">
                    <span>{prod.brandName || "Thương hiệu Việt"}</span>
                    {prod.industryGroup === "thoi-trang" || prod.isWearableFashion ? (
                      <span className="flex items-center gap-1 text-emerald-300 font-bold">
                        <Shirt className="w-3.5 h-3.5" />
                        Thời trang • Mẫu mặc trực tiếp
                      </span>
                    ) : (
                      <span className="flex items-center gap-1 text-emerald-400">
                        <PackageCheck className="w-3.5 h-3.5" />
                        Bảo toàn bao bì
                      </span>
                    )}
                  </div>
                  <h3 className="text-base font-bold text-white">{prod.name}</h3>
                  {prod.promotion && (
                    <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/20 px-2.5 py-1 rounded-lg">
                      Ưu đãi: {prod.promotion}
                    </div>
                  )}
                  <p className="text-xs text-slate-400 line-clamp-2">
                    {prod.benefits || prod.adContent}
                  </p>
                </div>

                <div className="flex items-center gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => onCreateVideoForProduct(prod.id)}
                    className="flex-1 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Clapperboard className="w-3.5 h-3.5" />
                    <span>Tạo video quảng cáo</span>
                  </button>
                  <button
                    type="button"
                    title="Chỉnh sửa thông tin sản phẩm"
                    onClick={() => openEdit(prod)}
                    className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 cursor-pointer"
                  >
                    <Edit3 className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    title="Xóa sản phẩm"
                    onClick={async () => {
                      await api.deleteProduct(prod.id);
                      await onRefresh();
                    }}
                    className="p-2 rounded-xl bg-slate-800 hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 cursor-pointer"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
