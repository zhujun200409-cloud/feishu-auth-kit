import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // Multi-Zones：生产中网关把 /dashboard/* 转发到本应用；本地开发直接跑在 :3001
  basePath: process.env.ZONE_BASE_PATH || undefined,
  transpilePackages: ['@org/auth-sdk'],
};

export default nextConfig;
