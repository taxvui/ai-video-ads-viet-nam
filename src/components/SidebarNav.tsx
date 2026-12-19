import React, { useEffect, useState } from "react";
import {
  Clapperboard,
  Download,
  Film,
  History,
  Home,
  LayoutGrid,
  Menu,
  Mic,
  Package,
  Settings,
  ShieldCheck,
  Shirt,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import { APP_NAME, NAV_SECTIONS } from "@shared/catalogs";
import type { AccountSettingsPublic, NavSectionId } from "@shared/types";

interface SidebarNavProps {
  activeSection: NavSectionId;
  onSelectSection: (section: NavSectionId) => void;
  onQuickCreate: () => void;
  settings: AccountSettingsPublic | null;
  activeJobCount: number;
  exportCount: number;
}

const SECTION_ICONS: Record<NavSectionId, React.ReactNode> = {
  "trang-chu": <Home className="w-4 h-4" />,
  "tao-video-moi": <Clapperboard className="w-4 h-4" />,
  "thu-vien-nhan-vat": <Users className="w-4 h-4" />,
  "thu-vien-trang-phuc": <Shirt className="w-4 h-4" />,
  "quan-ly-san-pham": <Package className="w-4 h-4" />,
  "quan-ly-logo": <ShieldCheck className="w-4 h-4" />,
  "kho-mau-quang-cao": <LayoutGrid className="w-4 h-4" />,
  "giong-doc-ai": <Mic className="w-4 h-4" />,
  "lich-su-tao-video": <History className="w-4 h-4" />,
  "video-da-xuat": <Download className="w-4 h-4" />,
  "cai-dat-tai-khoan": <Settings className="w-4 h-4" />,
};

export const SidebarNav: React.FC<SidebarNavProps> = ({
  activeSection,
  onSelectSection,
  onQuickCreate,
  settings,
  activeJobCount,
  exportCount,
}) => {
  const [drawerOpen, setDrawerOpen] = useState(false);

  const anyVideoApiConnected = Boolean(
    settings?.providers.some(
      (p) => (p.id === "gemini" || p.id === "kling") && p.configured
    )
  );

  const activeSectionLabel =
    NAV_SECTIONS.find((s) => s.id === activeSection)?.label || "Trang chủ";

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDrawerOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const handleNavigate = (section: NavSectionId) => {
    onSelectSection(section);
    setDrawerOpen(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleQuickAction = () => {
    onQuickCreate();
    setDrawerOpen(false);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const renderNavItems = () =>
    NAV_SECTIONS.map((item) => {
      const isActive = activeSection === item.id;
      return (
        <button
          key={item.id}
          type="button"
          onClick={() => handleNavigate(item.id)}
          className={`w-full flex items-center justify-between px-3.5 py-2.5 rounded-xl text-sm font-medium transition cursor-pointer ${
            isActive
              ? "bg-amber-500/15 text-amber-300 border border-amber-500/30 shadow-sm"
              : "text-slate-300 hover:bg-slate-900 hover:text-white border border-transparent"
          }`}
        >
          <span className="flex items-center gap-3 min-w-0">
            <span className={isActive ? "text-amber-400" : "text-slate-400"}>
              {SECTION_ICONS[item.id]}
            </span>
            <span className="truncate">{item.label}</span>
          </span>

          {item.id === "lich-su-tao-video" && activeJobCount > 0 ? (
            <span className="px-2 py-0.5 text-[11px] font-bold rounded-full bg-sky-500/20 text-sky-300 border border-sky-400/30 animate-pulse shrink-0">
              {activeJobCount} đang xử lý
            </span>
          ) : item.id === "video-da-xuat" && exportCount > 0 ? (
            <span className="px-2 py-0.5 text-[11px] font-semibold rounded-full bg-emerald-500/20 text-emerald-300 shrink-0">
              {exportCount}
            </span>
          ) : item.badge ? (
            <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-amber-500/20 text-amber-300 shrink-0">
              {item.badge}
            </span>
          ) : null}
        </button>
      );
    });

  const renderServerStatusCard = () => (
    <button
      type="button"
      onClick={() => handleNavigate("cai-dat-tai-khoan")}
      className="w-full text-left p-2.5 rounded-xl bg-slate-900 border border-slate-800 hover:border-slate-700 transition cursor-pointer"
    >
      <div className="flex items-center justify-between">
        <span className="text-xs font-semibold text-slate-300">
          Kết nối máy chủ AI
        </span>
        <span
          className={`inline-flex items-center gap-1.5 text-[11px] font-bold px-2 py-0.5 rounded-full ${
            anyVideoApiConnected
              ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
              : "bg-rose-500/15 text-rose-300 border border-rose-500/30"
          }`}
        >
          <span
            className={`w-1.5 h-1.5 rounded-full ${
              anyVideoApiConnected ? "bg-emerald-400" : "bg-rose-400"
            }`}
          />
          {anyVideoApiConnected ? "Đã sẵn sàng" : "Chưa kết nối"}
        </span>
      </div>
      <p className="text-[11px] text-slate-400 mt-1 leading-snug">
        {anyVideoApiConnected
          ? "API tạo video & giọng đọc tiếng Việt đã kết nối thực tế."
          : "Nhấn để nhập khóa API máy chủ trước khi kết xuất video AI."}
      </p>
    </button>
  );

  return (
    <>
      {/* ===================================================================
          1. THANH ĐẦU TRANG CHO MOBILE & TABLET (< 1024px)
         =================================================================== */}
      <header className="lg:hidden sticky top-0 z-40 bg-slate-950/92 backdrop-blur-md border-b border-slate-800/85 safe-top">
        <div className="px-3.5 sm:px-5 h-14 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-label="Mở danh mục điều hướng"
              className="w-10 h-10 rounded-xl bg-slate-900 border border-slate-800 flex items-center justify-center text-slate-200 hover:text-amber-300 active:scale-95 transition shrink-0 cursor-pointer"
            >
              <Menu className="w-5 h-5" />
            </button>

            <div
              onClick={() => handleNavigate("trang-chu")}
              className="flex items-center gap-2 min-w-0 cursor-pointer"
            >
              <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-amber-400 via-orange-500 to-rose-600 flex items-center justify-center shadow-md shadow-amber-500/20 shrink-0">
                <Film className="w-4 h-4 text-slate-950 stroke-[2.5]" />
              </div>
              <div className="min-w-0">
                <div className="font-extrabold text-xs sm:text-sm text-white truncate leading-tight">
                  {APP_NAME}
                </div>
                <div className="text-[11px] text-amber-300 font-semibold truncate">
                  {activeSectionLabel}
                </div>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {activeJobCount > 0 && (
              <button
                type="button"
                onClick={() => handleNavigate("lich-su-tao-video")}
                className="px-2.5 py-1 rounded-full bg-sky-500/20 border border-sky-400/35 text-sky-300 text-[11px] font-bold animate-pulse cursor-pointer"
              >
                {activeJobCount} đang chạy
              </button>
            )}

            <button
              type="button"
              onClick={() => handleNavigate("cai-dat-tai-khoan")}
              title={
                anyVideoApiConnected
                  ? "Máy chủ AI đã sẵn sàng"
                  : "Chưa kết nối khóa API"
              }
              className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-[11px] font-bold cursor-pointer ${
                anyVideoApiConnected
                  ? "bg-emerald-500/15 border-emerald-500/30 text-emerald-300"
                  : "bg-rose-500/15 border-rose-500/30 text-rose-300"
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full ${
                  anyVideoApiConnected ? "bg-emerald-400" : "bg-rose-400"
                }`}
              />
              <span>{anyVideoApiConnected ? "API sẵn sàng" : "Kết nối API"}</span>
            </button>

            <button
              type="button"
              onClick={handleQuickAction}
              className="px-3 py-2 rounded-xl bg-gradient-to-r from-amber-400 to-orange-500 text-slate-950 font-extrabold text-xs flex items-center gap-1.5 shadow-md shadow-amber-500/20 active:scale-95 transition cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">Tạo video ngay</span>
              <span className="sm:hidden">Tạo ngay</span>
            </button>
          </div>
        </div>

        {/* Dải điều hướng nhanh vuốt ngang dành riêng cho Máy tính bảng / iPad (768px - 1023px) */}
        <div className="hidden md:flex lg:hidden items-center gap-1.5 px-4 py-2 border-t border-slate-800/70 overflow-x-auto no-scrollbar">
          {NAV_SECTIONS.map((item) => {
            const isActive = activeSection === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavigate(item.id)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 whitespace-nowrap transition shrink-0 cursor-pointer ${
                  isActive
                    ? "bg-amber-500 text-slate-950 shadow-sm"
                    : "bg-slate-900/90 text-slate-300 border border-slate-800 hover:text-white"
                }`}
              >
                {SECTION_ICONS[item.id]}
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </header>

      {/* ===================================================================
          2. NGĂN KÉO ĐIỀU HƯỚNG TRƯỢT ĐẦY ĐỦ 11 PHÂN HỆ CHO MOBILE & TABLET
         =================================================================== */}
      {drawerOpen && (
        <div className="lg:hidden fixed inset-0 z-50 flex">
          <div
            onClick={() => setDrawerOpen(false)}
            className="fixed inset-0 bg-slate-950/80 backdrop-blur-sm"
          />
          <aside className="relative z-10 w-[84vw] max-w-[310px] bg-slate-950 border-r border-slate-800 flex flex-col h-full shadow-2xl">
            <div className="p-4 border-b border-slate-800 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-amber-400 via-orange-500 to-rose-600 flex items-center justify-center shrink-0">
                  <Film className="w-4 h-4 text-slate-950 stroke-[2.5]" />
                </div>
                <div className="min-w-0">
                  <div className="font-extrabold text-xs text-white truncate">
                    {APP_NAME}
                  </div>
                  <div className="text-[10px] text-amber-300/90 truncate">
                    Xưởng Quảng Cáo AI Chuyên Nghiệp
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Đóng danh mục"
                className="p-2 rounded-xl bg-slate-900 text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-3.5 pt-3">
              <button
                type="button"
                onClick={handleQuickAction}
                className="w-full py-2.5 px-3 rounded-xl bg-gradient-to-r from-amber-400 via-amber-500 to-orange-500 text-slate-950 font-extrabold text-xs flex items-center justify-center gap-2 shadow-lg shadow-amber-500/20 cursor-pointer"
              >
                <Sparkles className="w-4 h-4 shrink-0" />
                <span>TẠO VIDEO QUẢNG CÁO NGAY</span>
              </button>
            </div>

            <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-1">
              {renderNavItems()}
            </nav>

            <div className="p-3.5 border-t border-slate-800 bg-slate-900/50 safe-bottom">
              {renderServerStatusCard()}
            </div>
          </aside>
        </div>
      )}

      {/* ===================================================================
          3. THANH ĐIỀU HƯỚNG DƯỚI CÙNG CHUẨN ỨNG DỤNG DI ĐỘNG (< 768px)
         =================================================================== */}
      <nav
        aria-label="Điều hướng nhanh di động"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-slate-950/95 backdrop-blur-md border-t border-slate-800/90 px-2 pt-1.5 safe-bottom"
      >
        <div className="grid grid-cols-5 items-end gap-1 max-w-md mx-auto">
          <button
            type="button"
            onClick={() => handleNavigate("trang-chu")}
            className={`py-1.5 flex flex-col items-center gap-0.5 rounded-xl text-[10px] font-bold transition cursor-pointer ${
              activeSection === "trang-chu"
                ? "text-amber-400"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <Home className="w-4 h-4" />
            <span>Trang chủ</span>
          </button>

          <button
            type="button"
            onClick={() => handleNavigate("kho-mau-quang-cao")}
            className={`py-1.5 flex flex-col items-center gap-0.5 rounded-xl text-[10px] font-bold transition cursor-pointer ${
              activeSection === "kho-mau-quang-cao"
                ? "text-amber-400"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <LayoutGrid className="w-4 h-4" />
            <span>Kho mẫu</span>
          </button>

          <button
            type="button"
            onClick={handleQuickAction}
            className="flex flex-col items-center -mt-3 cursor-pointer"
          >
            <span className="w-11 h-11 rounded-2xl bg-gradient-to-br from-amber-400 via-amber-500 to-orange-500 text-slate-950 flex items-center justify-center shadow-lg shadow-amber-500/30 ring-4 ring-slate-950">
              <Sparkles className="w-5 h-5 stroke-[2.3]" />
            </span>
            <span className="text-[10px] font-extrabold text-amber-300 mt-0.5">
              Tạo ngay
            </span>
          </button>

          <button
            type="button"
            onClick={() => handleNavigate("lich-su-tao-video")}
            className={`relative py-1.5 flex flex-col items-center gap-0.5 rounded-xl text-[10px] font-bold transition cursor-pointer ${
              activeSection === "lich-su-tao-video"
                ? "text-amber-400"
                : "text-slate-400 hover:text-slate-200"
            }`}
          >
            <History className="w-4 h-4" />
            <span>Dựng & Xem</span>
            {activeJobCount > 0 && (
              <span className="absolute top-1 right-3 w-2 h-2 rounded-full bg-sky-400 animate-ping" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setDrawerOpen(true)}
            className="py-1.5 flex flex-col items-center gap-0.5 rounded-xl text-[10px] font-bold text-slate-400 hover:text-slate-200 transition cursor-pointer"
          >
            <Menu className="w-4 h-4" />
            <span>Danh mục</span>
          </button>
        </div>
      </nav>

      {/* ===================================================================
          4. THANH BÊN CỐ ĐỊNH TRÊN MÁY TÍNH (>= 1024px)
         =================================================================== */}
      <aside className="hidden lg:flex w-72 shrink-0 bg-slate-950/95 border-r border-slate-800/80 flex-col h-screen sticky top-0">
        <div className="p-5 border-b border-slate-800/80">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-amber-400 via-orange-500 to-rose-600 flex items-center justify-center shadow-lg shadow-amber-500/20">
              <Film className="w-5 h-5 text-slate-950 stroke-[2.5]" />
            </div>
            <div>
              <h1 className="font-extrabold text-sm tracking-wide text-white leading-tight">
                {APP_NAME}
              </h1>
              <p className="text-[11px] text-amber-300/90 font-medium mt-0.5">
                Xưởng Quảng Cáo AI Chuyên Nghiệp
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onQuickCreate}
            className="mt-4 w-full py-2.5 px-3 rounded-xl bg-gradient-to-r from-amber-400 via-amber-500 to-orange-500 hover:from-amber-300 hover:to-orange-400 text-slate-950 font-extrabold text-xs tracking-wide shadow-lg shadow-amber-500/20 flex items-center justify-center gap-2 transition cursor-pointer"
          >
            <Sparkles className="w-4 h-4 shrink-0" />
            <span>TẠO VIDEO QUẢNG CÁO NGAY</span>
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto px-3 py-3 space-y-1">
          {renderNavItems()}
        </nav>

        <div className="p-3.5 border-t border-slate-800/80 bg-slate-900/50">
          {renderServerStatusCard()}
        </div>
      </aside>
    </>
  );
};
