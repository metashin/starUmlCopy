/**
 * Application version, injected at build time from the root package.json
 * (packages/app/vite.config.ts). The installer version comes from the same
 * file (src-tauri/tauri.conf.json → "version": "../package.json"), so the
 * About dialog always matches the installed package.
 */
declare const __APP_VERSION__: string | undefined;

export const APP_VERSION: string = typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "dev";
