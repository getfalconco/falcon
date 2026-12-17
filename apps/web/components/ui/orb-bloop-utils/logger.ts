// Original source, unmodified below this header. Bloop Orb by Space UI (MIT License,
// Copyright (c) 2026 Space UI), published on 21st.dev as adrielzimbril/orb-bloop.
// Upstream: https://github.com/usespaceui/ui/blob/6489d244d1652470efdc810a79a289ebd966c177/src/registry/utils/logger/index.ts
// As installed by the 21st.dev registry (import paths rewritten to orb-bloop-utils): https://github.com/Vinstroom/DevSampler/blob/911152984ea620dd401d502b88653e722ae50ee9/data/sources/adrielzimbril/orb-bloop/src/components/ui/orb-bloop-utils/logger.ts

export const logger = {
  log: (...args: any[]) => console.log('[🫗LOGGER]', ...args),
  warn: (...args: any[]) => console.warn('[⚠️ LOGGER]', ...args),
  error: (...args: any[]) => console.error('[❌LOGGER]', ...args),
  info: (...args: any[]) => console.info('[ℹ️ LOGGER]', ...args),
  trace: (...args: any[]) => console.trace('[🔎 LOGGER]', ...args),
  debug: (...args: any[]) => {
    if (typeof process !== 'undefined' && process.env?.NODE_ENV === 'development') {
      console.debug('[🪲LOGGER]', ...args)
    }
  },
}
