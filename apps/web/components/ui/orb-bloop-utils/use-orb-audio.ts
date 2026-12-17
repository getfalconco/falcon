// Original source, unmodified below this header. Bloop Orb by Space UI (MIT License,
// Copyright (c) 2026 Space UI), published on 21st.dev as adrielzimbril/orb-bloop.
// Upstream: https://github.com/usespaceui/ui/blob/6489d244d1652470efdc810a79a289ebd966c177/src/registry/components/orb/smooth/use-orb-audio.ts
// As installed by the 21st.dev registry (import paths rewritten to orb-bloop-utils): https://github.com/Vinstroom/DevSampler/blob/911152984ea620dd401d502b88653e722ae50ee9/data/sources/adrielzimbril/orb-bloop/src/components/ui/orb-bloop-utils/use-orb-audio.ts

'use client'

import { useEffect, useRef, useState } from 'react'
import { AudioAnalyzer } from '@/components/ui/orb-bloop-utils/audio-analyzer'
import { toastManager } from '@/components/ui/orb-bloop-utils/toast'
import type { AudioMode } from '@/components/ui/orb-bloop-utils/types'

export function useCorsAudioSrc(src: string) {
  const [playSrc, setPlaySrc] = useState(src)

  useEffect(() => {
    let revoke: string | undefined
    if (!src) {
      setPlaySrc('')
      return
    }
    if (src.startsWith('blob:') || src.startsWith('data:') || src.startsWith('/')) {
      setPlaySrc(src)
      return
    }
    fetch(src)
      .then((response) => {
        if (!response.ok) throw new Error('audio fetch failed')
        return response.blob()
      })
      .then((blob) => {
        revoke = URL.createObjectURL(blob)
        setPlaySrc(revoke)
      })
      .catch(() => setPlaySrc(src))
    return () => {
      if (revoke) URL.revokeObjectURL(revoke)
    }
  }, [src])

  return playSrc
}

export function useOrbAudio(
  audioMode: AudioMode | undefined,
  audioElement: React.RefObject<HTMLAudioElement | null> | undefined,
  audioSrc?: string,
  useMicrophone?: boolean,
) {
  const analyzerRef = useRef<AudioAnalyzer | null>(null)

  useEffect(() => {
    const mode = audioMode || (useMicrophone ? 'mic' : 'ambient')
    let cancelled = false
    let timer = 0

    const release = () => {
      analyzerRef.current?.dispose()
      analyzerRef.current = null
    }

    async function attachFile() {
      const el = audioElement?.current
      if (cancelled) return
      if (!el || (!el.src && !audioSrc)) {
        timer = window.setTimeout(attachFile, 120)
        return
      }
      if (audioSrc && !el.src) el.src = audioSrc
      const analyzer = new AudioAnalyzer()
      const ok = await analyzer.initElement(el)
      if (cancelled) {
        analyzer.dispose()
        return
      }
      if (ok) analyzerRef.current = analyzer
    }

    async function attachMic() {
      const analyzer = new AudioAnalyzer()
      const ok = await analyzer.initMic()
      if (cancelled) {
        analyzer.dispose()
        return
      }
      if (ok) analyzerRef.current = analyzer
      else {
        toastManager.add({
          type: 'warning',
          title: 'Microphone access denied',
          description: 'Please allow microphone access to enable audio reactivity.',
        })
      }
    }

    release()
    if (mode === 'mic') attachMic()
    else if (mode === 'file') attachFile()

    return () => {
      cancelled = true
      window.clearTimeout(timer)
      release()
    }
  }, [audioMode, audioElement, audioSrc, useMicrophone])

  return analyzerRef
}
