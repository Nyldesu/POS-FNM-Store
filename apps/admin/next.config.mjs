/** @type {import('next').NextConfig} */
const API = process.env.API_ORIGIN ?? 'http://localhost:3000';
const isStatic = process.env.NEXT_OUTPUT === 'export';

export default isStatic
  ? {
      // Hosted build (Cloudflare Pages): plain static files that call the API at NEXT_PUBLIC_API_URL.
      output: 'export',
      trailingSlash: true,
    }
  : {
      // Local development: /api is proxied to the API on this computer.
      async rewrites() {
        return [{ source: '/api/:path*', destination: `${API}/api/:path*` }];
      },
    };
