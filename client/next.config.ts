import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Fully static build (out/): host on any CDN (Vercel, Netlify, Cloudflare Pages),
  // so the page is served from the edge nearest each player and loads instantly.
  output: "export",
  reactStrictMode: true,
  poweredByHeader: false,
};

export default nextConfig;
