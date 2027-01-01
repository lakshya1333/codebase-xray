const env = (name: string, fallback: number) => Number(process.env[name]) || fallback;
// Sized for a 2 GB, 300 second serverless function (Vercel's free tier). Raise them on a bigger server.
export const LIMITS = {
  maxFiles: env('XRAY_MAX_FILES', 5000),
  maxFileBytes: 600_000,
  maxTotalBytes: env('XRAY_MAX_MB', 45) * 1_000_000,
  maxArchiveBytes: 700_000_000,
  maxTreeEntries: 60_000,
  timeoutMs: env('XRAY_TIMEOUT_S', 240) * 1000,
};

export const SOURCE_FILE = /\.(tsx?|jsx?|mjs|cjs|mts|cts|py|java|go|rs|cpp|cc|cxx|c|h|hpp|hh|cs|rb|php|vue|svelte|astro|kt|swift|scala)$/i;

const VENDOR = /(^|\/)(node_modules|vendor|third_party|thirdparty|dist|build|out|target|\.next|\.nuxt|\.git|coverage|__pycache__|\.venv|venv|site-packages|Pods|bower_components|\.yarn|compiled|\.turbo|\.cache)\//;
const BINARY = /\.(png|jpe?g|gif|webp|avif|ico|icns|bmp|tiff|psd|mp[34]|mov|avi|webm|wav|ogg|flac|pdf|zip|gz|tgz|bz2|xz|7z|rar|jar|war|class|exe|dll|so|dylib|a|o|bin|dat|wasm|woff2?|ttf|otf|eot|db|sqlite|pyc|snap|map|parquet|onnx|pt|pkl|npy)$/i;
const GENERATED = /(\.min\.(js|css)|\.bundle\.js|\.generated\.[a-z]+|_pb2(_grpc)?\.py|\.pb\.go|\.g\.dart|\.gen\.(ts|go|tsx))$/i;
const LOCK = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|Cargo\.lock|poetry\.lock|uv\.lock|go\.sum|Gemfile\.lock|composer\.lock|bun\.lockb?|Pipfile\.lock)$/;
/** Files whose whole purpose is to hold secrets: listed in the tree, content never read. */
const SECRET_FILE = /(^|\/)(\.env(\.(?!example|sample|template|dist)[\w.-]+)?|id_rsa|id_ed25519|.*\.pem|.*\.key|.*\.p12|.*\.pfx|\.npmrc|\.pypirc|credentials(\.json)?|secrets?\.(json|ya?ml|toml))$/i;
const TEXT = /\.(tsx?|jsx?|mjs|cjs|mts|cts|py|java|kt|go|rs|c|cc|cpp|cxx|h|hh|hpp|cs|rb|php|swift|scala|vue|svelte|astro|sql|prisma|graphql|proto|json|ya?ml|toml|ini|cfg|xml|gradle|properties|md|mdx|txt|sh|html|css|scss|mod)$/i;
const TEXT_NAMES = /(^|\/)(Dockerfile|Makefile|Procfile|Gemfile|Rakefile|CMakeLists\.txt|\.env\.(example|sample|template|dist)|README|LICENSE|\.gitignore|\.babelrc|\.eslintrc|\.nvmrc|go\.mod)$/i;

export function skipReason(path: string, size: number): string | null {
  if (VENDOR.test(path)) return 'vendor or build output';
  if (BINARY.test(path)) return 'binary or asset';
  if (GENERATED.test(path)) return 'generated';
  if (LOCK.test(path)) return 'lock file';
  if (SECRET_FILE.test(path)) return 'may contain secrets';
  if (!TEXT.test(path) && !TEXT_NAMES.test(path)) return 'unsupported file type';
  if (size > LIMITS.maxFileBytes) return 'too large';
  return null;
}

export const TEST_PATH = /(^|\/)(tests?|__tests__|spec|__mocks__|e2e|fixtures?|testdata|examples?|benchmarks?|docs?_src)\/|(\.|_)(test|spec)\.[a-z]+$|(^|\/)test_[^/]+\.py$|_test\.go$|Tests?\.java$|(^|\/)conftest\.py$/i;

/** Higher is analysed first when a repository exceeds the limits. */
export function priority(path: string): number {
  let p = 100 - path.split('/').length * 6;
  if (/(^|\/)(package\.json|pyproject\.toml|go\.mod|Cargo\.toml|composer\.json|pom\.xml|build\.gradle(\.kts)?|requirements[\w-]*\.txt|setup\.py|tsconfig\.json|README\.md|schema\.prisma|Dockerfile)$/i.test(path)) p += 200;
  if (/\.(tsx?|jsx?|mjs|cjs|py|java|go|rs|cpp|cc|c|h|hpp|cs|rb|php|vue|svelte|astro)$/i.test(path)) p += 60;
  if (/(^|\/)(src|app|lib|server|api|cmd|internal|pkg|packages)\//.test(path)) p += 25;
  if (/(^|\/)(main|index|app|server)\.[a-z]+$/i.test(path)) p += 30;
  if (TEST_PATH.test(path)) p -= 80;
  return p;
}
