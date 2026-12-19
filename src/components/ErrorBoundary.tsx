import React from "react";
import { AlertTriangle, Home, RotateCw } from "lucide-react";

interface ErrorBoundaryProps {
  children: React.ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<
  ErrorBoundaryProps,
  ErrorBoundaryState
> {
  public constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = {
      hasError: false,
      errorMessage: "",
    };
  }

  public static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage:
        error?.message ||
        "Đã xảy ra lỗi không mong muốn trong giao diện ứng dụng.",
    };
  }

  public componentDidCatch(error: Error, errorInfo: React.ErrorInfo): void {
    // Ghi log cục bộ để hỗ trợ kiểm tra sự cố khi phát triển
    console.error("[ErrorBoundary] Lỗi giao diện:", error, errorInfo);
  }

  private handleReload = (): void => {
    window.location.reload();
  };

  private handleGoHome = (): void => {
    this.setState({ hasError: false, errorMessage: "" });
    if (window.location.pathname !== "/") {
      window.location.assign("/");
    }
  };

  public render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-4 sm:p-6">
        <div className="w-full max-w-lg rounded-3xl bg-slate-900 border border-rose-500/35 p-6 sm:p-8 shadow-2xl space-y-5 text-center">
          <div className="w-14 h-14 rounded-2xl bg-rose-500/15 border border-rose-500/35 text-rose-400 flex items-center justify-center mx-auto">
            <AlertTriangle className="w-7 h-7" />
          </div>

          <div className="space-y-2">
            <h1 className="text-lg sm:text-xl font-extrabold text-white">
              Giao diện gặp sự cố ngoài ý muốn
            </h1>
            <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
              Ứng dụng tạm dừng hiển thị để bảo vệ dữ liệu của bạn. Vui lòng tải
              lại giao diện hoặc quay về trang chủ để tiếp tục làm việc.
            </p>
          </div>

          {this.state.errorMessage && (
            <div className="rounded-2xl bg-slate-950 border border-slate-800 px-4 py-3 text-left">
              <div className="text-[11px] font-bold text-rose-300 mb-1">
                Mô tả lỗi ngắn gọn:
              </div>
              <p className="text-xs text-slate-300 break-words font-mono">
                {this.state.errorMessage.slice(0, 260)}
              </p>
            </div>
          )}

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-center gap-2.5 pt-1">
            <button
              type="button"
              onClick={this.handleReload}
              className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs flex items-center justify-center gap-2 transition cursor-pointer"
            >
              <RotateCw className="w-4 h-4" />
              <span>Tải lại giao diện</span>
            </button>

            <button
              type="button"
              onClick={this.handleGoHome}
              className="px-5 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 font-bold text-xs flex items-center justify-center gap-2 transition cursor-pointer"
            >
              <Home className="w-4 h-4 text-amber-400" />
              <span>Về trang chủ</span>
            </button>
          </div>
        </div>
      </div>
    );
  }
}
