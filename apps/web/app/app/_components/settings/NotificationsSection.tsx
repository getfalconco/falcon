"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { ReactNode } from "react";
import type { User } from "@supabase/supabase-js";
import { ChevronDown } from "lucide-react";
import { requireSupabase } from "@/lib/supabase";
import { useAuthUser } from "@/lib/account/profile-client";
import { useWorkspace } from "../context";
import { morningNoteDefault, type AnalystSetupV1 } from "../today/AnalystSetup";
import { FilledButton, SettingRow, TextSelect, Toggle, type Option } from "./controls";

/**
 * Settings > Notifications. Three groups of rows (In Falcon, Email, On this
 * computer) over the same choices the setup wizard's "Notes and alerts" step
 * saves (AnalystSetup.tsx): the morning note time, the channels, the alert
 * level and quiet hours.
 *
 * Where they are kept: once the wizard has saved user_metadata.analyst_setup_v1,
 * changes here are merged into its `notes`, so the two never disagree. Before
 * that they go to a small key of their own, user_metadata.notifications_v1
 * (the same fields), because any analyst_setup_v1 object counts as a finished
 * setup (setupOf in lib/today/portfolio-summary.ts); when the wizard saves
 * later, analyst_setup_v1 wins. A member with neither sees the wizard's
 * defaults. The preview (no account) keeps changes in memory for the page.
 *
 * Browser notifications are this browser's own permission (the Notification
 * API): Falcon uses it to say when it finished looking at the portfolio
 * (office-run.tsx).
 */

type Notes = AnalystSetupV1["notes"];
type Channel = Notes["channels"][number];
type AlertLevel = Notes["alerts"];
type Prefs = { morningNote: string; timeZone: string; channels: Channel[]; alerts: AlertLevel; quietFrom: string; quietTo: string };

/** Words the Settings search finds this section by. */
export const NOTIFICATION_TERMS = ["Notifications", "Morning note", "Alerts", "Email", "Browser notifications", "Quiet hours", "Push"];

const ALERTS: (Option<AlertLevel> & { example: string })[] = [
  { value: "critical", label: "Only critical", example: "A stock you hold moves 8% on news." },
  { value: "important", label: "Important", example: "Also an earnings date or guidance change on a holding." },
  { value: "everything", label: "Everything", example: "Every classified story on your names." },
];
const CHANNELS: readonly Channel[] = ["app", "email", "push"];
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
/** Every quarter hour of the day, "00:00" to "23:45". */
const QUARTERS = Array.from({ length: 96 }, (_, i) => `${String(Math.floor(i / 4)).padStart(2, "0")}:${String((i % 4) * 15).padStart(2, "0")}`);
const FOCUS = "outline-none focus-visible:ring-2 focus-visible:ring-line/25";

function browserZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "America/New_York";
  } catch {
    return "America/New_York";
  }
}

const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);

/** The saved choices (the wizard's first, then notifications_v1), the wizard's defaults for what is missing. */
function prefsOf(meta: unknown): Prefs {
  const m = rec(meta);
  const src = rec(rec(m?.analyst_setup_v1)?.notes) ?? rec(m?.notifications_v1) ?? {};
  const quiet = rec(src.quietHours) ?? {};
  const time = (v: unknown, d: string) => (typeof v === "string" && TIME.test(v) ? v : d);
  return {
    morningNote: time(src.morningNote, morningNoteDefault()),
    timeZone: typeof src.timeZone === "string" && src.timeZone ? src.timeZone : browserZone(),
    channels: Array.isArray(src.channels) ? CHANNELS.filter((c) => (src.channels as unknown[]).includes(c)) : ["app"],
    alerts: ALERTS.some((a) => a.value === src.alerts) ? (src.alerts as AlertLevel) : "important",
    quietFrom: time(quiet.from, "23:00"),
    quietTo: time(quiet.to, "08:00"),
  };
}

/** Merges the choices into analyst_setup_v1.notes when the wizard saved one, else into notifications_v1. Reads the account fresh first. */
async function savePrefs(p: Prefs): Promise<void> {
  const client = requireSupabase();
  const { data, error } = await client.auth.getUser();
  if (error || !data.user) throw error ?? new Error("signed out");
  const notes = { morningNote: p.morningNote, timeZone: p.timeZone, channels: p.channels, alerts: p.alerts, quietHours: { from: p.quietFrom, to: p.quietTo } };
  const setup = rec(data.user.user_metadata?.analyst_setup_v1);
  const patch = setup
    ? { analyst_setup_v1: { ...setup, notes: { ...(rec(setup.notes) ?? {}), ...notes } } }
    : { notifications_v1: { version: 1, savedAt: new Date().toISOString(), ...notes } };
  const { error: saveError } = await client.auth.updateUser({ data: patch });
  if (saveError) throw saveError;
}

/* The preview's choices, in memory for this page. */
let previewPrefs: Prefs | null = null;

export function NotificationsSection({ headingId }: { headingId: string }) {
  const { getToken } = useWorkspace();
  // The preview has no account: getToken answers null there, even when a session exists in this browser.
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    void getToken().then((t) => live && setSignedIn(Boolean(t)));
    return () => {
      live = false;
    };
  }, [getToken]);
  const user = useAuthUser(signedIn === true);
  const ready = signedIn === false || (signedIn === true && user !== undefined);

  return (
    <div>
      <h3 id={headingId} className="sr-only">
        Notifications
      </h3>
      {!ready ? (
        <p className="text-fs-14 leading-fs-22 text-quiet">Loading</p>
      ) : (
        <Rows key={user?.id ?? "preview"} user={signedIn ? (user ?? null) : null} preview={signedIn === false} />
      )}
    </div>
  );
}

function Rows({ user, preview }: { user: User | null; preview: boolean }) {
  const ids = useId();
  const [prefs, setPrefs] = useState<Prefs>(() => (preview ? (previewPrefs ?? prefsOf(null)) : prefsOf(user?.user_metadata)));
  const [failed, setFailed] = useState(false);
  const queue = useRef<Promise<void>>(Promise.resolve());
  const perm = useNotificationPermission();

  // The latest choices, so quick changes build on each other (and a save is never sent twice by a state updater).
  const latest = useRef(prefs);
  const change = useCallback(
    (patch: Partial<Prefs> | ((cur: Prefs) => Partial<Prefs>)) => {
      const next = { ...latest.current, ...(typeof patch === "function" ? patch(latest.current) : patch) };
      latest.current = next;
      setPrefs(next);
      if (preview) {
        previewPrefs = next;
        console.log("[preview] would save notification settings", next);
      } else if (user) {
        // One save at a time, in order, so quick toggles land as clicked.
        queue.current = queue.current.then(() =>
          savePrefs(next).then(
            () => setFailed(false),
            () => setFailed(true),
          ),
        );
      }
    },
    [preview, user],
  );

  const has = (c: Channel) => prefs.channels.includes(c);
  const setChannel = (c: Channel, on: boolean) => change((cur) => ({ channels: CHANNELS.filter((x) => (x === c ? on : cur.channels.includes(x))) }));
  const alert = ALERTS.find((a) => a.value === prefs.alerts) ?? ALERTS[1]!;
  const email = user?.email ?? null;

  return (
    <>
      {preview ? <p className="mb-4 text-fs-14 leading-fs-22 text-quiet">Preview, no account. Nothing here is saved.</p> : null}

      <div className="flex flex-col gap-[35px]">
      <Group id={`${ids}-falcon`} title="In Falcon">
        <SettingRow id={`${ids}-note`} title="Morning note" description="Your holdings before the US open, on Today.">
          <Toggle labelledBy={`${ids}-note`} checked={has("app")} onChange={(on) => setChannel("app", on)} />
        </SettingRow>
        <SettingRow id={`${ids}-time`} title="Morning note time" description={`${prefs.timeZone.replace(/_/g, " ")} time.`}>
          <TimeSelect label="Morning note time" value={prefs.morningNote} onChange={(morningNote) => change({ morningNote, timeZone: browserZone() })} />
        </SettingRow>
        <SettingRow id={`${ids}-alerts`} title="Alerts on your holdings" description={alert.example}>
          <TextSelect label="Alerts on your holdings" value={prefs.alerts} options={ALERTS} onChange={(alerts) => change({ alerts })} />
        </SettingRow>
      </Group>

      <Group id={`${ids}-email`} title="Email">
        <SettingRow id={`${ids}-mail`} title="Morning note and alerts by email" description={email ? `Sent to ${email}.` : "Sent to your account email."}>
          <Toggle labelledBy={`${ids}-mail`} checked={has("email")} onChange={(on) => setChannel("email", on)} />
        </SettingRow>
      </Group>

      <Group id={`${ids}-here`} title="On this computer">
        <SettingRow id={`${ids}-browser`} title="Browser notifications" description={PERMISSION_TEXT[perm.state]}>
          {perm.state === "default" ? (
            <FilledButton onClick={() => void perm.request()}>Allow</FilledButton>
          ) : perm.state === "granted" || perm.state === "denied" ? (
            <span className="px-3 text-fs-14 text-quiet">{perm.state === "granted" ? "Allowed" : "Blocked"}</span>
          ) : null}
        </SettingRow>
        <SettingRow id={`${ids}-push`} title="Morning note and alerts as notifications" description="Shown by your browser, even when Falcon is in another tab.">
          <Toggle
            labelledBy={`${ids}-push`}
            checked={has("push")}
            onChange={(on) => {
              setChannel("push", on);
              if (on && perm.state === "default") void perm.request();
            }}
          />
        </SettingRow>
        <SettingRow id={`${ids}-quiet`} title="Quiet hours" description="Critical alerts during quiet hours arrive together in the morning.">
          <span className="flex items-center gap-1 text-fs-14 text-quiet">
            <TimeSelect label="Quiet hours from" value={prefs.quietFrom} onChange={(quietFrom) => change({ quietFrom })} />
            <span>to</span>
            <TimeSelect label="Quiet hours to" value={prefs.quietTo} onChange={(quietTo) => change({ quietTo })} />
          </span>
        </SettingRow>
      </Group>
      </div>

      {failed ? (
        <p role="alert" className="mt-4 text-fs-13 text-down">
          Could not save your last change. Please try again.
        </p>
      ) : null}
    </>
  );
}

/** A group: a semibold heading, then its rows with hairlines between them. */
function Group({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id}>
      <h4 id={id} className="text-fs-16 font-semibold leading-fs-24 text-fore">
        {title}
      </h4>
      <div className="mt-2">{children}</div>
    </section>
  );
}

/**
 * A 24 hour time ("16:30") over the quarter hours, plus the current value
 * when it falls between them, as a native select dressed like TextSelect
 * (plain text and a chevron).
 */
function TimeSelect({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  const times = QUARTERS.includes(value) ? QUARTERS : [...QUARTERS, value].sort();
  return (
    <span className="relative inline-flex">
      <select
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className={`h-[26px] cursor-pointer appearance-none rounded-[7px] bg-transparent pl-3 pr-[30px] text-fs-14 tabular-nums text-fore transition-colors hover:bg-line/[0.05] ${FOCUS}`}
      >
        {times.map((t) => (
          <option key={t} value={t}>
            {t}
          </option>
        ))}
      </select>
      <ChevronDown width={14} height={14} strokeWidth={1.5} className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-fore-3" aria-hidden />
    </span>
  );
}

type PermissionState = NotificationPermission | "unsupported" | "loading";

const PERMISSION_TEXT: Record<PermissionState, string> = {
  loading: "",
  default: "Falcon tells you when it finishes looking at your portfolio while you're in another tab.",
  granted: "Falcon tells you when it finishes looking at your portfolio while you're in another tab.",
  denied: "Blocked for this site. Allow them in your browser's site settings.",
  unsupported: "This browser doesn't show notifications.",
};

/** This browser's notification permission for the site, kept current, and a way to ask for it (from a click). */
function useNotificationPermission(): { state: PermissionState; request: () => Promise<void> } {
  const [state, setState] = useState<PermissionState>("loading");
  useEffect(() => {
    if (typeof Notification === "undefined") {
      setState("unsupported");
      return;
    }
    setState(Notification.permission);
    // Changes made in the browser's own site settings while Settings is open.
    let status: PermissionStatus | null = null;
    const sync = () => setState(Notification.permission);
    navigator.permissions
      ?.query({ name: "notifications" })
      .then((s) => {
        status = s;
        s.addEventListener("change", sync);
      })
      .catch(() => {});
    return () => status?.removeEventListener("change", sync);
  }, []);
  const request = useCallback(async () => {
    if (typeof Notification === "undefined") return;
    try {
      setState(await Notification.requestPermission());
    } catch {
      setState(Notification.permission);
    }
  }, []);
  return { state, request };
}
