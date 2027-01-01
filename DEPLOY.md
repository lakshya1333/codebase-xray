# Deploying on Vercel (free plan) with Neon

Not yet tried on Vercel itself: it was tested with the production build and a local Postgres.

1. Create a project at neon.tech and copy the **pooled** connection string.
2. Create an empty repository on github.com (no README), then in the project folder run:

```
git init
git add .
git status
git commit -m "Codebase X-Ray"
git branch -M main
git remote add origin https://github.com/YOUR-NAME/codebase-xray.git
git push -u origin main
```

   Check the `git status` list before committing: `.env.local`, `node_modules` and `npm-cache` must not be in it.
3. On vercel.com choose **Add New → Project** and import that repository. Keep the Next.js defaults.
4. Under **Settings → Environment Variables** add:

| Name | Value |
| --- | --- |
| `DATABASE_URL` | the Neon connection string (required) |
| `XRAY_GITHUB_TOKEN` | optional, a token with no private-repository access; raises GitHub's limit |
| `XRAY_LLM_PROVIDER` | `openai` (for Gemini) |
| `XRAY_LLM_BASE_URL` | `https://generativelanguage.googleapis.com/v1beta/openai` |
| `XRAY_LLM_MODEL` | `gemini-3.8-flash` |
| `XRAY_LLM_API_KEY` | your key |

5. Deploy, then analyse a small repository first, and then a large one.

## Things to know

- Vercel's free plan is for personal, non-commercial use. Charging money needs a paid plan.
- The tables are created automatically. Only the 15 most recent analyses are kept (`XRAY_MAX_STORED`); tour links are kept.
- An evicted analysis is rebuilt when someone opens its link.
- Rate limits are counted per server instance, so they are a brake, not a hard cap. Your AI quota is shared by all visitors.
- Without an AI key everything works except written answers in "Ask".

## Limits

| Setting | Default | Env var |
| --- | --- | --- |
| Files read per analysis | 5,000 | `XRAY_MAX_FILES` |
| Text read per analysis | 45 MB | `XRAY_MAX_MB` |
| Time per analysis | 240 s | `XRAY_TIMEOUT_S` |
| One file | 600 KB | |

Bigger repositories are read partially, with a warning and a folder picker.
