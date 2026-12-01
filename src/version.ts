declare const __FLOW_DIAG_VERSION__: string | undefined;

/** Injected by the build; falls back for `tsx` runs during development. */
export const VERSION: string =
  typeof __FLOW_DIAG_VERSION__ === "string" ? __FLOW_DIAG_VERSION__ : "0.0.0-dev";

export const PRODUCT = "flow-diag";
export const DEFAULT_PORT = 4319;
