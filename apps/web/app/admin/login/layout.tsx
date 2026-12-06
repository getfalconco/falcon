import FullscreenLock from "../../components/FullscreenLock";
import "../../auth-theme.css";

/** The admin sign-in uses the member login's light, full-screen auth layout (app/login/layout.tsx). */
export default function AdminLoginLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="auth-theme auth-theme-light auth-fullscreen font-sans">
      <FullscreenLock background="#fdfdfd" />
      {children}
    </div>
  );
}
