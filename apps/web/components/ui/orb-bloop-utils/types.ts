// Original source, unmodified below this header. Bloop Orb by Space UI (MIT License,
// Copyright (c) 2026 Space UI), published on 21st.dev as adrielzimbril/orb-bloop.
// Space UI original (the 21st.dev version below drops its demoMode prop): https://github.com/usespaceui/ui/blob/6489d244d1652470efdc810a79a289ebd966c177/src/registry/components/orb/bloop/types.ts
// This file, as the 21st.dev registry installs it: https://github.com/Vinstroom/DevSampler/blob/911152984ea620dd401d502b88653e722ae50ee9/data/sources/adrielzimbril/orb-bloop/src/components/ui/orb-bloop-utils/types.ts

import type React from 'react'

// Re-exported so the shared use-orb-audio.ts (borrowed from the smooth orb) still
// resolves `./types` correctly once the CLI copies it next to this file.
export type AudioMode = 'ambient' | 'mic' | 'file'

export const BloopState = {
  idle: 'idle',
  listen: 'listen',
  think: 'think',
  speak: 'speak',
} as const

export type BloopState = (typeof BloopState)[keyof typeof BloopState]

export interface OrbBloopProps {
  audioMode?: 'ambient' | 'mic' | 'file'
  audioElement?: React.RefObject<HTMLAudioElement | null>
  audioSrc?: string
  state?: BloopState
  bloopColorMain?: [number, number, number]
  bloopColorLow?: [number, number, number]
  bloopColorMid?: [number, number, number]
  bloopColorHigh?: [number, number, number]
  size?: number
  watercolorStrength?: number
  watercolorAnimated?: boolean
  /** Falcon: hold the listen state's size still (no breathing or level pulse). Not in the original. */
  steadySize?: boolean
  className?: string
  style?: React.CSSProperties
}
