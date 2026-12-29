/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Written into the build, for app/version: GitHub sets it for deploy-web.yml.
  env: { FALCON_VERSION: process.env.GITHUB_SHA ?? "development" },
};

export default nextConfig;
