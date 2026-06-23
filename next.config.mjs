/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // The WASM modules are loaded at runtime by /lib/wasm-runner.ts via
  // dynamic fetch; static WASM assets are served from /public/wasm.
  webpack: (config) => {
    config.experiments = { ...config.experiments, asyncWebAssembly: true };
    return config;
  },
};

export default nextConfig;
