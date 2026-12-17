"use client";

/**
 * An agent's avatar: the OrbBloop orb (components/ui/orb-bloop.tsx) in the
 * agent's own four colors, moving with what the agent is doing: working
 * thinks, sending a message speaks, waiting listens, idle and sleeping rest.
 *
 * Colors are stable per agent. The base hue comes from the agent's place in
 * the roster, spread by the golden angle so the 21 agents never look alike;
 * the rest of the palette (saturation, the accent's direction and distance)
 * is seeded by the agent id. Small avatars in lists draw one still frame;
 * only the ones passed `animate` move, and only while on screen.
 */

import { OrbBloop, BloopState } from "@/components/ui/orb-bloop";
import { hashString, paletteFromHue, type BloopPalette } from "@/components/ui/orb-bloop-utils/palettes";
import { AGENTS } from "../../../../../packages/engine/src/fund/roster.ts";

export type AvatarPalette = BloopPalette;

const GOLDEN_ANGLE = 137.508;

/** The agent's palette: hue by roster place (golden angle), details seeded by id. Pure. */
export function paletteFor(seed: string): AvatarPalette {
  const i = AGENTS.findIndex((a) => a.id === seed);
  const hue = i >= 0 ? (20 + i * GOLDEN_ANGLE) % 360 : hashString(seed) % 360;
  return paletteFromHue(hue, seed);
}

export type AvatarStatus = "working" | "waiting" | "idle" | "sleeping";

/** Agent status to orb state. Pure. */
export function stateFor(status: AvatarStatus | undefined, speaking: boolean | undefined): BloopState {
  if (status === "working") return BloopState.think;
  if (speaking) return BloopState.speak;
  if (status === "waiting") return BloopState.listen;
  return BloopState.idle;
}

export default function AgentAvatar({
  seed,
  name,
  size = 48,
  colors,
  status,
  speaking,
  animate,
  className,
}: {
  seed: string;
  name: string;
  size?: number;
  colors?: AvatarPalette;
  status?: AvatarStatus;
  speaking?: boolean;
  /** Move continuously; defaults to on for avatars of 56 px and up. */
  animate?: boolean;
  className?: string;
}) {
  const p = colors ?? paletteFor(seed);
  return (
    <OrbBloop
      size={size}
      label={name}
      state={stateFor(status, speaking)}
      audioMode="ambient"
      animate={animate ?? size >= 56}
      bloopColorMain={p.main}
      bloopColorLow={p.low}
      bloopColorMid={p.mid}
      bloopColorHigh={p.high}
      watercolorStrength={size >= 56 ? 0.5 : 0.3}
      watercolorAnimated={false}
      className={className}
    />
  );
}
