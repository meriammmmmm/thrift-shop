import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  typescript: {
    // Warning: This allows production builds to successfully complete even if
    // your project has type errors.
    ignoreBuildErrors: false,
  },
  images: {
    // Vercel's image optimizer now answers 402 (OPTIMIZED_IMAGE_REQUEST_PAYMENT_REQUIRED),
    // so every /_next/image request failed and product photos broke. The photos
    // are already hosted on a Blob CDN, so serve them directly instead of through it.
    unoptimized: true,
    remotePatterns: [
      {
        protocol: 'https',
        hostname: 'images.unsplash.com',
      },
      {
        protocol: 'https',
        hostname: 'raw.githubusercontent.com',
      },
      {
        protocol: 'https',
        hostname: '**.githubusercontent.com',
      },
      {
        protocol: 'https',
        hostname: 'oiwvvxyewszwwfnvsnza.supabase.co',
      },
      {
        protocol: 'https',
        hostname: '**.supabase.co',
      },
      {
        protocol: 'https',
        hostname: '**.supabase.in',
      },
      {
        protocol: 'https',
        hostname: 'res.cloudinary.com',
      },
      {
        protocol: 'https',
        hostname: '**.cloudinary.com',
      },
      {
        protocol: 'https',
        hostname: '**.fly.dev',
      },
      {
        protocol: 'https',
        hostname: '**.railway.app',
      },
      {
        protocol: 'https',
        hostname: '**.onrender.com',
      },
      {
        protocol: 'https',
        hostname: '**.vercel.app',
      },
      {
        // The shop's photos live in a Blob store; the image optimizer has to
        // be allowed to fetch them, or every product card comes back blank.
        protocol: 'https',
        hostname: '**.blob.vercel-storage.com',
      },
      {
        protocol: 'https',
        hostname: 'blob.vercel-storage.com',
      },
      {
        protocol: 'http',
        hostname: 'localhost',
      },
    ],
    formats: ['image/avif', 'image/webp'],
    minimumCacheTTL: 3600,
  },
  compress: true,
  experimental: {
    optimizePackageImports: ['react-icons'],
    // Set by `next upgrade --agent=security`: the app was moved from
    // Next.js 16.4.2 to 16.4.6 because 16.4.2 is covered by a published
    // security advisory (cache leak / information disclosure through
    // `use cache` and `unstable_cache`). See the commit message for the
    // advisory links.
    agentUpgrade: "security",
  },
};

export default nextConfig;
