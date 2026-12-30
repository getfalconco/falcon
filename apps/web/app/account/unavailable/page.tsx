import Unavailable from "../Unavailable";

/** Shown by the middleware (lib/auth/session.ts), under the address that was asked for. */
export default function UnavailablePage() {
  return <Unavailable />;
}
