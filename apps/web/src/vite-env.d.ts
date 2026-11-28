/// <reference types="vite/client" />

declare module "virtual:ebb-deployments" {
  /** Raw `deployments/9800.json`, or null if it doesn't exist at build time. */
  export const deployment: unknown;
  /** Raw `deployments/attack-latest.json`, or null if it doesn't exist at build time. */
  export const attack: unknown;
}

interface ImportMetaEnv {
  readonly VITE_EBB_MOCK?: string;
  readonly VITE_RELAY_URL?: string;
  readonly VITE_WC_PROJECT_ID?: string;
}
