/** @type {import('next').NextConfig} */
const nextConfig = {
  // Нужен для src/instrumentation.ts (внутренний планировщик в Docker).
  experimental: { instrumentationHook: true },
};

export default nextConfig;
