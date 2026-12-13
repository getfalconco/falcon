"use client";

import { useId, useState } from "react";
import type { InputHTMLAttributes, ReactNode } from "react";
import { Check, Eye, EyeOff, Info, Lock, Mail } from "lucide-react";
import type { PasswordRule } from "@/lib/password-rules";

/**
 * Login form fields: 56px tall, small corners, thin grey borders, and a large
 * label that floats up when the field is focused or filled.
 */

const fieldClass =
  "peer h-14 w-full rounded-[3px] border border-[#cfcfcf] bg-white px-4 pb-1.5 pt-6 text-[15px] text-[#1d1b1b] outline-none transition-colors hover:border-[#a8a8a8] focus:border-[#1d1b1b]";

const labelClass =
  "pointer-events-none absolute left-4 top-2 text-xs text-[#6b6b6b] transition-all peer-placeholder-shown:top-4 peer-placeholder-shown:text-base peer-focus:top-2 peer-focus:text-xs";

type FloatingFieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, "placeholder" | "className"> & {
  label: string;
  /** Icons or buttons on the right of the field. */
  adornment?: ReactNode;
  className?: string;
};

export function FloatingField({ label, adornment, className = "", id, required, ...rest }: FloatingFieldProps) {
  const autoId = useId();
  const inputId = id ?? autoId;
  return (
    <div className={`relative ${className}`}>
      <input
        id={inputId}
        placeholder=" "
        required={required}
        className={`${fieldClass} ${adornment ? "pr-12" : ""}`}
        {...rest}
      />
      <label htmlFor={inputId} className={labelClass}>
        {label}
        {required ? " *" : null}
      </label>
      {adornment ? (
        <div className="absolute inset-y-0 right-3 flex items-center gap-1.5">{adornment}</div>
      ) : null}
    </div>
  );
}

/** Info icon with a small tooltip on hover or keyboard focus. */
export function InfoTip({ text }: { text: string }) {
  const tipId = useId();
  return (
    <span className="group relative flex">
      <button
        type="button"
        aria-label={text}
        aria-describedby={tipId}
        className="rounded-full p-1 text-[#6b6b6b] outline-none transition hover:text-[#1d1b1b] focus-visible:ring-2 focus-visible:ring-black/20"
      >
        <Info className="h-4 w-4" aria-hidden />
      </button>
      <span
        id={tipId}
        role="tooltip"
        className="pointer-events-none absolute bottom-full right-0 z-10 mb-2 w-max max-w-[220px] rounded-[3px] bg-[#1d1b1b] px-2.5 py-1.5 text-xs text-white opacity-0 shadow transition-opacity group-focus-within:opacity-100 group-hover:opacity-100"
      >
        {text}
      </span>
    </span>
  );
}

/** Eye button that shows or hides a password field. */
export function PasswordToggle({ shown, onToggle }: { shown: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-label={shown ? "Hide password" : "Show password"}
      aria-pressed={shown}
      className="rounded p-1 text-[#4a4a4a] outline-none transition hover:text-[#1d1b1b] focus-visible:ring-2 focus-visible:ring-black/20"
    >
      {shown ? <EyeOff className="h-[18px] w-[18px]" aria-hidden /> : <Eye className="h-[18px] w-[18px]" aria-hidden />}
    </button>
  );
}

/** Password field with its eye toggle. */
export function PasswordField(props: Omit<FloatingFieldProps, "type" | "adornment">) {
  const [shown, setShown] = useState(false);
  return (
    <FloatingField
      {...props}
      type={shown ? "text" : "password"}
      adornment={<PasswordToggle shown={shown} onToggle={() => setShown((s) => !s)} />}
    />
  );
}

/**
 * The email from the first step, filled and locked. Clicking it goes back to
 * the email step to change it.
 */
export function LockedEmailField({ email, onChange }: { email: string; onChange: () => void }) {
  return (
    <button
      type="button"
      onClick={onChange}
      title="Change email"
      aria-label={`Work email address, ${email}. Change email`}
      className="relative flex h-14 w-full flex-col justify-center rounded-[3px] border border-[#e2ddd4] bg-[#f5f2ec] px-4 pr-16 text-left outline-none transition-colors hover:border-[#cfc8bb] focus-visible:border-[#1d1b1b]"
    >
      <span className="text-xs leading-4 text-[#7a756c]">Work email address</span>
      <span className="truncate text-[15px] leading-6 text-[#8a857c]">{email}</span>
      <span className="absolute inset-y-0 right-4 flex items-center gap-1.5 text-[#8a857c]" aria-hidden>
        <Mail className="h-4 w-4" />
        <Lock className="h-4 w-4" />
      </span>
    </button>
  );
}

/** Live checklist under the new-account password. */
export function PasswordChecklist({ rules, password }: { rules: readonly PasswordRule[]; password: string }) {
  return (
    <ul className="mt-2 space-y-0.5 text-xs text-[#4a4a4a]">
      {rules.map((rule) => {
        const met = rule.test(password);
        return (
          <li key={rule.id} className="flex items-center gap-1.5">
            <span
              aria-hidden
              className={`flex h-3 w-3 shrink-0 items-center justify-center rounded-[2px] border transition-colors ${
                met ? "border-[#1d1b1b] bg-[#1d1b1b] text-white" : "border-[#8a8a8a] bg-white"
              }`}
            >
              {met ? <Check className="h-2.5 w-2.5" strokeWidth={3} /> : null}
            </span>
            <span className={met ? "text-[#1d1b1b]" : undefined}>{rule.label}</span>
            <span className="sr-only">{met ? "(done)" : "(not yet)"}</span>
          </li>
        );
      })}
    </ul>
  );
}
