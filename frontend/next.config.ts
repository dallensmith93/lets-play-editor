import type { NextConfig } from "next";
const config: NextConfig = {
  turbopack: { root: process.cwd() },
  async rewrites() {
    return [
      {
        source: "/api/:path*",
        destination: "http://127.0.0.1:8000/api/:path*",
      },
    ];
  },
  experimental: { proxyTimeout: 600000 },
};
if (process.env.NETLIFY === "true") {
  config.env = { NEXT_PUBLIC_HOSTED_STUDIO: "true" };
  config.output = "export";
  delete config.rewrites;
}
export default config;
