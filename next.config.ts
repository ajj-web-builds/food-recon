import type { NextConfig } from "next";

// AC-20: the browser may only talk to this origin, plus the Google origins below (AC-19). connect-src blocks any other fetch/XHR/WebSocket.
// 'unsafe-inline' scripts are needed for Next's inline bootstrap (no nonce setup); 'unsafe-eval' is dev-only (React refresh).
const isDev = process.env.NODE_ENV !== "production";
// AC-19: the only origins added for Google sign-in and the Drive bundle. Everything else stays 'self'.
const GOOGLE_GSI = "https://accounts.google.com/gsi/client"; // script-src: Google Identity Services, loaded on demand at sign-in
const GOOGLE_ACCOUNTS = "https://accounts.google.com"; // connect-src: GIS token requests
const GOOGLE_APIS = "https://www.googleapis.com"; // connect-src: Drive files.list and files.get (read-only, the bundle file only)
const GOOGLE_GSI_FRAME = "https://accounts.google.com/gsi/"; // frame-src: GIS sign-in frame
// style-src is NOT widened: the token client uses a popup and needs no stylesheet from Google.
const csp = [
  "default-src 'self'",
  `script-src 'self' ${GOOGLE_GSI} 'unsafe-inline' 'wasm-unsafe-eval'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  `connect-src 'self' ${GOOGLE_ACCOUNTS} ${GOOGLE_APIS}${isDev ? " ws:" : ""}`,
  `frame-src ${GOOGLE_GSI_FRAME}`,
  "worker-src 'self' blob:", // the pdfjs worker is bundled and served from this origin
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const nextConfig: NextConfig = {
  // The Google e2e project builds with dummy client env vars into its own folder (see playwright.config.ts).
  distDir: process.env.NEXT_DIST_DIR || ".next",
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: csp },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "no-referrer" },
        ],
      },
    ];
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
