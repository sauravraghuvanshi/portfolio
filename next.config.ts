import type { NextConfig } from "next";
import path from "path";

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  pageExtensions: ["js", "jsx", "ts", "tsx", "md", "mdx"],
  serverExternalPackages: ["@azure/storage-blob"],
  images: {
    formats: ["image/avif", "image/webp"],
    remotePatterns: [
      {
        protocol: "https",
        hostname: "img.youtube.com",
        pathname: "/vi/**",
        search: "",
      },
      {
        protocol: "https",
        hostname: "sauravportfoliomedia.blob.core.windows.net",
        pathname: "/blog-images/**",
        search: "",
      },
    ],
    // Resized copies share the disk with the site's content, so they get a ceiling.
    maximumDiskCacheSize: 500 * 1024 * 1024,
  },
  // Otherwise every `next dev` writes an AGENTS.md into the repo.
  agentRules: false,
  experimental: {
    agentUpgrade: false,
    optimizePackageImports: ["lucide-react", "framer-motion"],
  },
  turbopack: {
    root: path.resolve(__dirname),
  },
  headers: async () => [
    {
      source: "/(.*)",
      headers: [
        {
          key: "Content-Security-Policy",
          value: [
            "default-src 'self'",
            // React's development build needs eval; the published site does not.
            `script-src 'self' 'unsafe-inline'${process.env.NODE_ENV === "development" ? " 'unsafe-eval'" : ""}`,
            "style-src 'self' 'unsafe-inline'",
            "img-src 'self' data: blob: https://img.youtube.com https://sauravportfoliomedia.blob.core.windows.net https://i.ytimg.com",
            "font-src 'self'",
            "connect-src 'self' https://sauravportfoliomedia.blob.core.windows.net https://*.applicationinsights.azure.com https://*.monitor.azure.com",
            "frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com",
            "media-src 'self'",
            "worker-src 'self' blob:",
            "object-src 'none'",
            "base-uri 'self'",
            "form-action 'self'",
            "frame-ancestors 'none'",
          ].join("; "),
        },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        {
          key: "Permissions-Policy",
          value: "camera=(), microphone=(), geolocation=()",
        },
        {
          key: "Strict-Transport-Security",
          value: "max-age=63072000; includeSubDomains; preload",
        },
      ],
    },
  ],
};

export default nextConfig;
