import React, { useState } from "react";
import {
  AlertCircle,
  Eye,
  EyeOff,
  Film,
  Lock,
  LogIn,
  ShieldCheck,
} from "lucide-react";
import { APP_NAME } from "@shared/catalogs";
import { api, ApiError } from "../api";

interface LoginGateProps {
  onSuccess: () => void | Promise<void>;
}

export const LoginGate: React.FC<LoginGateProps> = ({ onSuccess }) => {
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = password.trim();
    if (!trimmed) {
      setErrorMsg("Vui lòng nhập mật khẩu quản trị để tiếp tục.");
      return;
    }

    setSubmitting(true);
    setErrorMsg("");
    try {
      await api.loginAdmin(trimmed);
      setPassword("");
      await onSuccess();
    } catch (err) {
      if (err instanceof ApiError && err.status === 429) {
        setErrorMsg(
          err.message ||
            "Bạn đã thử đăng nhập quá nhiều lần. Vui lòng đợi ít phút rồi thử lại."
        );
      } else if (err instanceof ApiError && err.status === 401) {
        setErrorMsg(
          err.message || "Mật khẩu quản trị không chính xác. Vui lòng kiểm tra lại."
        );
      } else {
        setErrorMsg(
          err instanceof Error
            ? err.message
            : "Không thể đăng nhập vào máy chủ. Vui lòng thử lại."
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4 sm:p-6">
      <div className="w-full max-w-md rounded-3xl bg-slate-900 border border-amber-500/30 p-6 sm:p-8 shadow-2xl shadow-amber-500/5 space-y-6">
        <div className="text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-amber-400 via-orange-500 to-rose-600 flex items-center justify-center shadow-lg shadow-amber-500/20 mx-auto">
            <Film className="w-6 h-6 text-slate-950 stroke-[2.5]" />
          </div>

          <div className="space-y-1">
            <h1 className="text-lg sm:text-xl font-extrabold text-white tracking-tight">
              {APP_NAME}
            </h1>
            <p className="text-xs text-amber-300/95 font-medium leading-relaxed">
              Chế độ Quản trị Đơn (Single Admin) — Phiên đăng nhập bảo mật HttpOnly
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label
              htmlFor="admin-password-input"
              className="block text-xs font-bold text-slate-200"
            >
              Mật khẩu quản trị
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="admin-password-input"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                autoFocus
                disabled={submitting}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (errorMsg) setErrorMsg("");
                }}
                placeholder="Nhập mật khẩu quản trị máy chủ..."
                className="w-full pl-10 pr-10 py-3 rounded-xl bg-slate-950 border border-slate-700 focus:border-amber-400 focus:outline-none text-sm text-white placeholder:text-slate-500 disabled:opacity-60"
              />
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
                title={showPassword ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-slate-400 hover:text-amber-300 transition cursor-pointer"
              >
                {showPassword ? (
                  <EyeOff className="w-4 h-4" />
                ) : (
                  <Eye className="w-4 h-4" />
                )}
              </button>
            </div>
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="p-3 rounded-xl bg-rose-500/15 border border-rose-500/35 text-xs text-rose-200 flex items-start gap-2"
            >
              <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
              <span className="leading-relaxed">{errorMsg}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-3 rounded-xl bg-gradient-to-r from-amber-400 via-amber-500 to-orange-500 hover:from-amber-300 hover:to-orange-400 disabled:opacity-60 text-slate-950 font-extrabold text-sm flex items-center justify-center gap-2 shadow-lg shadow-amber-500/20 transition cursor-pointer"
          >
            {submitting ? (
              <>
                <span className="w-4 h-4 border-2 border-slate-950 border-t-transparent rounded-full animate-spin" />
                <span>Đang xác thực phiên đăng nhập...</span>
              </>
            ) : (
              <>
                <LogIn className="w-4 h-4" />
                <span>Đăng nhập quản trị</span>
              </>
            )}
          </button>
        </form>

        <div className="pt-3 border-t border-slate-800 flex items-center justify-center gap-1.5 text-[11px] text-slate-400">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          <span>Cookie HttpOnly • Không lưu mật khẩu trên trình duyệt</span>
        </div>
      </div>
    </div>
  );
};
