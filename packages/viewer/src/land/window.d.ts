import type { Engine } from "./engine";

declare global {
  interface Window {
    /** For the browser tests and the measurements in bench/land/. The page itself never reads it. */
    __kenmapLand?: Engine;
  }
}
