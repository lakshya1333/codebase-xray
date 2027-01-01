# Codebase X-Ray

Don't read the entire codebase. Understand it.

Paste a public GitHub repository URL and get an architecture map, code explorer, execution flows,
API routes, data models, dependencies, an onboarding guide and a guided walkthrough. It also shows what
breaks if you change something, what a pull request touches, and where to start for a task.

## Run it

Needs Node.js 20.9 or newer.

```bash
npm install
cp .env.example .env.local   # optional
npm run dev                  # http://localhost:3000
# production:
npm run build && npm start
```

Behind an HTTP proxy, also set `NODE_USE_ENV_PROXY=1` (Node 22.21+ or 24).

Other commands: `npm test`, `npm run typecheck`,
`npm run analyze -- owner/repo` (analysis in the terminal),
`npm run preview:build -- analysis.json` (regenerate the landing page preview; produce the JSON with
`npm run analyze -- owner/repo --json analysis.json`).

## Environment variables

All optional. See `.env.example`.

| Variable | Purpose |
|---|---|
| `XRAY_LLM_API_KEY` | Turns on written AI answers and file explanations |
| `XRAY_LLM_PROVIDER`, `XRAY_LLM_MODEL`, `XRAY_LLM_BASE_URL` | Choose the model provider |
| `XRAY_GITHUB_TOKEN` | Higher GitHub rate limit. Use a token without private access |
| `DATABASE_URL` | Store analyses in PostgreSQL instead of `./.data` |
| `XRAY_TRUST_PROXY` | Per-IP rate limits behind a trusted proxy |
| `XRAY_MAX_FILES`, `XRAY_MAX_MB`, `XRAY_TIMEOUT_S` | Size and time limits per analysis |
| `XRAY_MAX_STORED` | How many analyses are kept |

## Layout

```
src/
  app/                 pages and API routes (analyze, analysis, file, search, chat, config, pr, task, tour, refs)
  components/          landing page, workspace, views
  lib/
    github/            URL validation, REST API, git fallback, archive download
    analysis/          pipeline: ingest → parse → resolve → classify → routes → graph → flow → narrate
    ai/                retrieval, prompts, model provider (the only vendor-specific code)
    store/             file or PostgreSQL persistence, keyed by repository + commit
tests/                 offline tests with a stand-in GitHub
```

To add a language: add its grammar and node types in `analysis/parse.ts` and import resolution in
`analysis/resolve.ts`. To add a framework: add a detector in `analysis/routes.ts`.

## How claims are labelled

- **verified**: read directly from a file or repository metadata
- **static analysis**: derived by parsing source
- **inferred**: based on names or conventions (module roles, authentication guards, data-access calls, HTTP links)
- **AI interpretation**: written by a model from retrieved excerpts
- **unknown**: could not be determined

The overview, onboarding guide and walkthrough are assembled from analysis findings without a model.

## Security

- Repository code is never executed or written to disk; archives are read in memory with size, count and time limits.
- Likely secrets are redacted before storage, display or model calls. `.env` and key files are never read.
  Detection is pattern-based and can miss things.
- Model prompts mark repository text as untrusted data. The model has no tools, its output is rendered without
  HTML, images or external links, and each file citation is checked against the repository.
- Private repositories are refused, even if a configured token could read them.

## Limitations

- Static analysis only: dynamic imports, reflection, dependency injection and runtime route registration can be missed.
- Only the languages listed under "Languages, folders and deployment" are parsed. Others are browsable only.
- Go route group prefixes are not resolved. Django ViewSets are listed once, not per action.
- Module roles rest largely on naming conventions. The confidence score measures coverage, not correctness.
- Very large repositories are read partially (5,000 files or 45 MB by default). The app says so, and you can analyse one folder.
- "Ask" uses keyword retrieval with structural boosts, not embeddings.
- Dependencies are not checked for vulnerabilities or newer versions.
- Without a token GitHub allows 60 REST requests an hour. The app then reads over git, and description and stars show as unknown.
- Analyses are public to anyone with the link. Rate limiting is in-process: put a shared limiter in front of multiple instances.

## Team features

| View | What it does | How far to trust it |
| --- | --- | --- |
| What breaks? | Pick a file, or one function or class in it. Lists direct and indirect dependents with the lines that use it, plus routes, entry points and tests in reach. | Names are matched in the syntax tree, without type inference. Method calls on objects are followed through the class. Runtime wiring is missed. |
| Pull request | Paste a PR link or number: changed files, functions and areas, then the same dependency walk. | Reads GitHub's public `.diff`. Hunks are matched against the analysed commit; unmatched ones are reported, never guessed. New files are not analysed. |
| Find where to start | Describe a task, get likely files in reading order. Works without a model. | Keyword matching, then ordered data → logic → routes → screens. |
| Team tour | Edit the walkthrough and create a share link. | Anyone with the link who can reach the server can read it. There are no accounts. Links are never changed or deleted by the app. |

Tours are stored next to analyses (`.data/*.tour` or the database). Saving is rate limited and stops at 2,000 tours.
`GITHUB_DIFF_URL` overrides where diffs are fetched from.

## Languages, folders and deployment

Imports and symbols are parsed for TypeScript, JavaScript, Vue, Svelte, Astro, Python, Java, Go, Rust, C, C++, C#, PHP and Ruby. Route detection was not added for C#, PHP or Ruby. Kotlin, Swift and Scala are not parsed.
A GitHub folder link (`/tree/<branch>/<folder>`) analyses only that folder. See `DEPLOY.md` for Vercel and Neon.

## Branches, tags and commits

Use the button next to the repository name, or paste a `/tree/`, `/commit/` or `/releases/tag/` link. The commit list needs GitHub's REST API; branches, tags and commit IDs work without it. Comparing two commits is not supported.
