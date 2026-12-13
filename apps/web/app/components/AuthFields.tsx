"use client";

import { useState } from "react";
import type { InputHTMLAttributes, ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import { Check, Eye, EyeOff, Lock } from "lucide-react";
import type { PasswordRule } from "@/lib/password-rules";
import {
  ICON_STROKE,
  SEARCH_FIELD_ICON,
  SEARCH_FIELD_INPUT,
  SEARCH_FIELD_LG,
} from "@/components/ui/field-styles";

/**
 * Login form fields: the workspace sidebar's Search field at its 44px size
 * (components/ui/field-styles), an icon on the left and an optional button
 * on the right.
 */

type SearchStyleFieldProps = Omit<InputHTMLAttributes<HTMLInputElement>, "className"> & {
  icon: LucideIcon;
  /** Buttons on the right of the field (the eye toggle). */
  adornment?: ReactNode;
  /** Outlines the field in red and marks the input aria-invalid. */
  invalid?: boolean;
  /** Read-only and muted, with a lock on the right (the login email once the password step opens). */
  locked?: boolean;
};

export function SearchStyleField({ icon: Icon, adornment, invalid = false, locked = false, ...rest }: SearchStyleFieldProps) {
  const lockedBox = locked ? "!cursor-default !bg-surface-2 hover:!border-line/[0.08]" : "";
  return (
    <label className={`${SEARCH_FIELD_LG} ${invalid ? "ring-1 ring-red-500/70" : ""} ${lockedBox}`}>
      <Icon width={18} height={18} strokeWidth={ICON_STROKE} className={SEARCH_FIELD_ICON} aria-hidden />
      <input
        spellCheck={false}
        aria-invalid={invalid || undefined}
        readOnly={locked || undefined}
        aria-readonly={locked || undefined}
        className={`${SEARCH_FIELD_INPUT} ${locked ? "!cursor-default !text-quiet" : ""}`}
        {...rest}
      />
      {locked ? (
        <Lock width={16} height={16} strokeWidth={ICON_STROKE} className="shrink-0 text-faint" aria-hidden />
      ) : adornment ? (
        <span className="-mr-1 flex shrink-0 items-center">{adornment}</span>
      ) : null}
    </label>
  );
}

/** Password field with an eye button that shows or hides it. */
export function PasswordField(props: Omit<SearchStyleFieldProps, "type" | "icon" | "adornment">) {
  const [shown, setShown] = useState(false);
  return (
    <SearchStyleField
      {...props}
      type={shown ? "text" : "password"}
      icon={Lock}
      adornment={
        <button
          type="button"
          onClick={() => setShown((s) => !s)}
          aria-label={shown ? "Hide password" : "Show password"}
          aria-pressed={shown}
          className="rounded p-1 text-quiet outline-none transition hover:text-fore focus-visible:ring-2 focus-visible:ring-line/20"
        >
          {shown ? <EyeOff className="h-[18px] w-[18px]" aria-hidden /> : <Eye className="h-[18px] w-[18px]" aria-hidden />}
        </button>
      }
    />
  );
}

/** Live checklist under the new-account password. */
export function PasswordChecklist({ rules, password }: { rules: readonly PasswordRule[]; password: string }) {
  return (
    <ul className="space-y-0.5 text-xs text-[#4a4a4a]">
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
