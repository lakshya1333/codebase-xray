import type { NextConfig } from 'next';

const config: NextConfig = {
  serverExternalPackages: ['web-tree-sitter', '@vscode/tree-sitter-wasm', 'pg'],
  outputFileTracingIncludes: {
    '/api/**': ['./node_modules/@vscode/tree-sitter-wasm/wasm/*.wasm', './node_modules/web-tree-sitter/*.wasm'],
  },
  async headers() {
    return [{
      source: '/(.*)',
      headers: [
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
      ],
    }];
  },
};
export default config;
