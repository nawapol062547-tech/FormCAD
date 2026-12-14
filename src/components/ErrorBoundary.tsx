import React from 'react';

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
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message || 'Unexpected rendering error',
    };
  }

  override componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('[FormCAD Studio] Unhandled UI error:', error, info.componentStack);
  }

  private handleResetAndReload = (): void => {
    try {
      window.localStorage.removeItem('formcad_studio_state_v5');
    } catch {
      // Ignore storage errors
    }
    window.location.reload();
  };

  override render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="min-h-screen flex items-center justify-center bg-[#F4F5F7] dark:bg-[#0B0D12] text-[#14171F] dark:text-[#ECEFF4] p-6">
        <div className="max-w-md w-full rounded-xl border border-black/[0.08] dark:border-white/[0.1] bg-white dark:bg-[#11141B] p-6 space-y-4 shadow-sm">
          <div className="space-y-1">
            <h1 className="text-base font-semibold">
              FormCAD Studio — เกิดข้อผิดพลาดในการแสดงผล
            </h1>
            <p className="text-sm text-[#6B7280] dark:text-[#8E96A8]">
              ระบบตรวจพบข้อผิดพลาดที่ไม่คาดคิด คุณสามารถรีโหลดหน้าหรือล้างค่าที่บันทึกไว้เพื่อกู้คืนได้
            </p>
          </div>
          {this.state.errorMessage && (
            <pre className="rounded-lg bg-[#F4F5F7] dark:bg-[#171B24] p-3 text-xs font-mono-num text-red-600 dark:text-red-400 overflow-x-auto whitespace-pre-wrap break-words">
              {this.state.errorMessage}
            </pre>
          )}
          <div className="flex items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="flex-1 rounded-lg bg-[#14171F] hover:bg-[#262B38] dark:bg-[#F3F4F6] dark:hover:bg-white px-3 py-2 text-xs font-medium text-white dark:text-[#0B0D12] transition-colors"
            >
              รีโหลดหน้า / Reload
            </button>
            <button
              type="button"
              onClick={this.handleResetAndReload}
              className="flex-1 rounded-lg border border-black/[0.12] dark:border-white/[0.14] px-3 py-2 text-xs font-medium hover:bg-[#F4F5F7] dark:hover:bg-[#1E2330] transition-colors"
            >
              รีเซ็ตค่าและโหลดใหม่
            </button>
          </div>
        </div>
      </div>
    );
  }
}
