import FullscreenLock from "../components/FullscreenLock";
import "../auth-theme.css";

/** Same shell as /sign-in: light auth theme, viewport locked. */
export default function WelcomeLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="auth-theme auth-theme-light auth-fullscreen font-sans">
      <FullscreenLock background="#fdfdfd" />
      {children}
    </div>
  );
}
