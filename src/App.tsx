import React, { useCallback, useEffect, useMemo, useState } from "react";
import { LogOut } from "lucide-react";
import type { NavSectionId, VideoProject } from "@shared/types";
import {
  api,
  ApiError,
  AUTH_REQUIRED_EVENT,
  type BootstrapPayload,
} from "./api";
import { LoginGate } from "./components/LoginGate";
import { SidebarNav } from "./components/SidebarNav";
import { HomeView } from "./components/HomeView";
import { CreateVideoView } from "./components/CreateVideoView";
import { CharactersView } from "./components/CharactersView";
import { OutfitsView } from "./components/OutfitsView";
import { ProductsView } from "./components/ProductsView";
import { LogosView } from "./components/LogosView";
import { TemplatesView } from "./components/TemplatesView";
import { VoicesView } from "./components/VoicesView";
import { HistoryAndEditorView } from "./components/HistoryAndEditorView";
import { ExportedVideosView } from "./components/ExportedVideosView";
import { SettingsView } from "./components/SettingsView";

export const App: React.FC = () => {
  const [data, setData] = useState<BootstrapPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  const [authChecked, setAuthChecked] = useState(false);
  const [authRequired, setAuthRequired] = useState(false);
  const [authenticated, setAuthenticated] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);

  const [activeSection, setActiveSection] = useState<NavSectionId>("trang-chu");
  const [createMode, setCreateMode] = useState<"nhanh" | "day-du">("nhanh");
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);

  const [preTemplateId, setPreTemplateId] = useState<string | undefined>();
  const [preCharacterId, setPreCharacterId] = useState<string | undefined>();
  const [preOutfitId, setPreOutfitId] = useState<string | undefined>();
  const [preProductId, setPreProductId] = useState<string | undefined>();
  const [preVoiceId, setPreVoiceId] = useState<string | undefined>();

  const refreshData = useCallback(async () => {
    try {
      const payload = await api.getBootstrap();
      setData(payload);
      setLoadError("");
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setAuthRequired(true);
        setAuthenticated(false);
        setLoadError("");
        return;
      }
      setLoadError(
        err instanceof Error ? err.message : "Không thể tải dữ liệu từ máy chủ."
      );
    } finally {
      setLoading(false);
    }
  }, []);

  const checkAuthAndBootstrap = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const status = await api.getAuthStatus();
      setAuthChecked(true);
      setAuthRequired(Boolean(status.authRequired));
      setAuthenticated(Boolean(status.authenticated));

      if (status.authRequired && !status.authenticated) {
        setLoading(false);
        return;
      }

      await refreshData();
    } catch (err) {
      setAuthChecked(true);
      setLoadError(
        err instanceof Error
          ? err.message
          : "Không thể kiểm tra trạng thái xác thực với máy chủ."
      );
      setLoading(false);
    }
  }, [refreshData]);

  useEffect(() => {
    checkAuthAndBootstrap();
  }, [checkAuthAndBootstrap]);

  // Chuyển về màn hình đăng nhập ngay lập tức khi phiên làm việc hết hạn (HTTP 401)
  useEffect(() => {
    const handleAuthRequired = () => {
      setAuthChecked(true);
      setAuthRequired(true);
      setAuthenticated(false);
      setLoadError("");
      setLoading(false);
    };

    window.addEventListener(AUTH_REQUIRED_EVENT, handleAuthRequired);
    return () => {
      window.removeEventListener(AUTH_REQUIRED_EVENT, handleAuthRequired);
    };
  }, []);

  const hasRunningProject = useMemo(() => {
    if (!data) return false;
    return (
      data.queue.activeCount > 0 ||
      data.queue.queuedCount > 0 ||
      data.projects.some((p) =>
        [
          "trong-hang-doi",
          "dang-viet-kich-ban",
          "dang-tao-giong-doc",
          "dang-tao-canh-video",
          "dang-ghep-logo-va-dung-phim",
          "dang-kiem-dinh-logo",
        ].includes(p.status)
      )
    );
  }, [data]);

  // Tự động cập nhật tiến trình thời gian thực khi đã đăng nhập, không có lỗi kết nối và có dự án đang chạy
  useEffect(() => {
    if (!hasRunningProject || loadError) return;
    if (authRequired && !authenticated) return;

    const timer = setInterval(() => {
      void refreshData();
    }, 2500);
    return () => clearInterval(timer);
  }, [hasRunningProject, loadError, authRequired, authenticated, refreshData]);

  const handleLoginSuccess = useCallback(async () => {
    setAuthenticated(true);
    setAuthChecked(true);
    setLoadError("");
    setLoading(true);
    await refreshData();
  }, [refreshData]);

  const handleLogout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      await api.logoutAdmin();
    } catch {
      // Kể cả khi phiên đã hết hạn phía máy chủ, vẫn đưa giao diện về màn hình đăng nhập
    } finally {
      setData(null);
      setAuthenticated(false);
      setLoadError("");
      setLoggingOut(false);
    }
  };

  const handleOpenQuickCreate = () => {
    setCreateMode("nhanh");
    setActiveSection("tao-video-moi");
  };

  const handleOpenFullCreate = () => {
    setCreateMode("day-du");
    setActiveSection("tao-video-moi");
  };

  const handleProjectCreated = (prj: VideoProject) => {
    setSelectedProjectId(prj.id);
    setActiveSection("lich-su-tao-video");
  };

  if (loading) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center">
        <div className="text-center space-y-3">
          <div className="w-10 h-10 border-4 border-amber-400 border-t-transparent rounded-full animate-spin mx-auto" />
          <p className="text-sm font-bold text-amber-300">
            Đang khởi động nền tảng AI VIDEO ADS VIỆT NAM...
          </p>
        </div>
      </div>
    );
  }

  if (authChecked && authRequired && !authenticated) {
    return <LoginGate onSuccess={handleLoginSuccess} />;
  }

  if (loadError || !data) {
    return (
      <div className="min-h-screen bg-slate-950 flex items-center justify-center p-6">
        <div className="max-w-md p-6 rounded-2xl bg-slate-900 border border-rose-500/40 text-center space-y-3">
          <h2 className="text-lg font-bold text-white">Lỗi kết nối máy chủ</h2>
          <p className="text-xs text-rose-300">{loadError}</p>
          <button
            type="button"
            onClick={() => void checkAuthAndBootstrap()}
            className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs cursor-pointer transition"
          >
            Thử kết nối lại
          </button>
        </div>
      </div>
    );
  }

  const activeJobs =
    data.queue.activeCount +
    data.queue.queuedCount +
    data.projects.filter((p) => p.status.startsWith("dang-")).length;

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col lg:flex-row">
      <SidebarNav
        activeSection={activeSection}
        onSelectSection={setActiveSection}
        onQuickCreate={handleOpenQuickCreate}
        settings={data.settings}
        activeJobCount={activeJobs}
        exportCount={data.exports.length}
      />

      <main className="flex-1 min-w-0 px-3.5 py-4 sm:p-6 lg:p-8 pb-24 md:pb-10 overflow-x-hidden">
        <div className="max-w-7xl mx-auto">
          {authRequired && (
            <div className="flex justify-end mb-3">
              <button
                type="button"
                disabled={loggingOut}
                onClick={handleLogout}
                title="Đăng xuất phiên quản trị"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-900/90 hover:bg-slate-800 border border-slate-800 hover:border-slate-700 text-[11px] font-bold text-slate-300 hover:text-amber-300 disabled:opacity-50 transition cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5 shrink-0" />
                <span>{loggingOut ? "Đang đăng xuất..." : "Đăng xuất"}</span>
              </button>
            </div>
          )}

          {activeSection === "trang-chu" && (
            <HomeView
              settings={data.settings}
              templates={data.templates}
              projects={data.projects}
              characterCount={data.characters.length}
              outfitCount={data.outfits.length}
              logoCount={data.logos.length}
              onQuickCreate={handleOpenQuickCreate}
              onFullCreate={handleOpenFullCreate}
              onUseTemplate={(tplId) => {
                setPreTemplateId(tplId);
                setCreateMode("nhanh");
                setActiveSection("tao-video-moi");
              }}
              onNavigate={setActiveSection}
              onOpenProject={(prjId) => {
                setSelectedProjectId(prjId);
                setActiveSection("lich-su-tao-video");
              }}
            />
          )}

          {activeSection === "tao-video-moi" && (
            <CreateVideoView
              initialMode={createMode}
              preselectedTemplateId={preTemplateId}
              preselectedCharacterId={preCharacterId}
              preselectedOutfitId={preOutfitId}
              preselectedProductId={preProductId}
              preselectedVoiceId={preVoiceId}
              characters={data.characters}
              outfits={data.outfits}
              products={data.products}
              logos={data.logos}
              templates={data.templates}
              voices={data.voices}
              musicTracks={data.musicTracks}
              settings={data.settings}
              onRefresh={refreshData}
              onProjectCreated={handleProjectCreated}
              onNavigate={setActiveSection}
            />
          )}

          {activeSection === "thu-vien-nhan-vat" && (
            <CharactersView
              characters={data.characters}
              onRefresh={refreshData}
              onSelectForVideo={(charId) => {
                setPreCharacterId(charId);
                setCreateMode("day-du");
                setActiveSection("tao-video-moi");
              }}
            />
          )}

          {activeSection === "thu-vien-trang-phuc" && (
            <OutfitsView
              outfits={data.outfits}
              onRefresh={refreshData}
              onSelectForVideo={(outId) => {
                setPreOutfitId(outId);
                setCreateMode("day-du");
                setActiveSection("tao-video-moi");
              }}
            />
          )}

          {activeSection === "quan-ly-san-pham" && (
            <ProductsView
              products={data.products}
              logos={data.logos}
              onRefresh={refreshData}
              onCreateVideoForProduct={(prodId) => {
                setPreProductId(prodId);
                setCreateMode("nhanh");
                setActiveSection("tao-video-moi");
              }}
            />
          )}

          {activeSection === "quan-ly-logo" && (
            <LogosView logos={data.logos} onRefresh={refreshData} />
          )}

          {activeSection === "kho-mau-quang-cao" && (
            <TemplatesView
              templates={data.templates}
              onUseTemplate={(tplId) => {
                setPreTemplateId(tplId);
                setCreateMode("nhanh");
                setActiveSection("tao-video-moi");
              }}
            />
          )}

          {activeSection === "giong-doc-ai" && (
            <VoicesView
              voices={data.voices}
              onSelectVoiceForVideo={(vId) => {
                setPreVoiceId(vId);
                setCreateMode("nhanh");
                setActiveSection("tao-video-moi");
              }}
              onNavigate={setActiveSection}
            />
          )}

          {activeSection === "lich-su-tao-video" && (
            <HistoryAndEditorView
              projects={data.projects}
              products={data.products}
              characters={data.characters}
              logos={data.logos}
              voices={data.voices}
              musicTracks={data.musicTracks}
              selectedProjectId={selectedProjectId}
              onSelectProject={setSelectedProjectId}
              onRefresh={refreshData}
              onNavigate={setActiveSection}
            />
          )}

          {activeSection === "video-da-xuat" && (
            <ExportedVideosView
              exports={data.exports}
              onNavigate={setActiveSection}
            />
          )}

          {activeSection === "cai-dat-tai-khoan" && (
            <SettingsView settings={data.settings} onRefresh={refreshData} />
          )}
        </div>
      </main>
    </div>
  );
};
