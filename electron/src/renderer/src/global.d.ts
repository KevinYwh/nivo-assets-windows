import type { NivoApi } from "@shared/types"

declare global {
  interface Window {
    nivo: NivoApi
  }
}

export {}
