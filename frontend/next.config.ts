import type { NextConfig } from 'next';

const backend = new URL(
  process.env.NEXT_PUBLIC_BACKEND_URL ?? 'http://localhost:3000'
);
if (backend.protocol !== 'http:' && backend.protocol !== 'https:') {
  throw new Error('NEXT_PUBLIC_BACKEND_URL must use HTTP or HTTPS');
}

const nextConfig: NextConfig = {
  images: {
    remotePatterns: [
      {
        protocol: backend.protocol === 'https:' ? 'https' : 'http',
        hostname: backend.hostname,
        port: backend.port,
        pathname: '/files/**',
      },
    ],
  },
};

export default nextConfig;
