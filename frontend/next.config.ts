import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  async rewrites() {
    const api = (process.env.NEXT_PUBLIC_API_URL || process.env.NEXT_PUBLIC_SOCKET_URL || "http://localhost:8000").replace(/\/$/, "");
    const socket = (process.env.NEXT_PUBLIC_SOCKET_URL || api).replace(/\/$/, "");
    return [
      { source: "/wakeup", destination: `${api}/wakeup` },
      { source: "/auth/:path*", destination: `${api}/auth/:path*` },
      { source: "/social/:path*", destination: `${api}/social/:path*` },
      { source: "/session-socket", destination: `${socket}/socket.io/` },
    ];
  },
  reactCompiler: true,
};

export default nextConfig;
