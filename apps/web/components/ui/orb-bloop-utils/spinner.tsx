// Original source, unmodified below this header. Bloop Orb by Space UI (MIT License,
// Copyright (c) 2026 Space UI), published on 21st.dev as adrielzimbril/orb-bloop.
// Upstream: https://github.com/usespaceui/ui/blob/6489d244d1652470efdc810a79a289ebd966c177/src/registry/primitives/spinner/index.tsx
// As installed by the 21st.dev registry (import paths rewritten to orb-bloop-utils): https://github.com/Vinstroom/DevSampler/blob/911152984ea620dd401d502b88653e722ae50ee9/data/sources/adrielzimbril/orb-bloop/src/components/ui/orb-bloop-utils/spinner.tsx

import * as React from 'react'
import { Loader2 } from 'lucide-react'
import { cn } from '@/lib/utils'

export function Spinner({ className, ...props }: React.ComponentProps<typeof Loader2>): React.ReactElement {
  return (
    <Loader2
      aria-label="Loading"
      className={cn('animate-spin', className)}
      role="status"
      data-slot="spinner"
      {...props}
    />
  )
}
