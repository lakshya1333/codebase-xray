import { parse as parseToml } from 'smol-toml';
import { TEST_PATH } from './filter';
import type { Dependency, Manifest } from '../types';

/** Short, hand-written descriptions for widely used packages. Unknown packages get no description. */
const KNOWN: Record<string, [role: string, text: string]> = {
  react: ['framework', 'Builds the user interface from components.'], 'react-dom': ['library', 'Renders React components into the browser DOM.'],
  next: ['framework', 'React framework providing routing, server rendering and API routes.'], vue: ['framework', 'Component framework for user interfaces.'],
  svelte: ['framework', 'Compiler-based UI framework.'], '@angular/core': ['framework', 'Angular application framework.'],
  express: ['framework', 'Minimal HTTP server and routing for Node.js.'], fastify: ['framework', 'HTTP server framework for Node.js.'], koa: ['framework', 'Middleware-based HTTP framework.'],
  '@nestjs/core': ['framework', 'Structured server framework using modules and decorators.'], hono: ['framework', 'Small web framework for edge and Node runtimes.'],
  '@prisma/client': ['database', 'Generated, type-safe database client.'], prisma: ['database', 'Database schema and migration tooling.'], mongoose: ['database', 'Object modelling for MongoDB.'],
  'drizzle-orm': ['database', 'Type-safe SQL query builder and ORM.'], typeorm: ['database', 'ORM for TypeScript.'], sequelize: ['database', 'ORM for SQL databases.'], pg: ['database', 'PostgreSQL client.'],
  redis: ['database', 'Redis client, commonly used for caching and queues.'], ioredis: ['database', 'Redis client.'], mysql2: ['database', 'MySQL client.'],
  jsonwebtoken: ['auth', 'Signs and verifies JSON Web Tokens.'], 'express-jwt': ['auth', 'Express middleware that validates JWTs.'], passport: ['auth', 'Pluggable authentication middleware.'],
  bcrypt: ['auth', 'Hashes passwords.'], bcryptjs: ['auth', 'Hashes passwords.'], 'next-auth': ['auth', 'Authentication for Next.js.'],
  stripe: ['integration', 'Stripe payments API client.'], 'aws-sdk': ['integration', 'Amazon Web Services SDK.'], openai: ['integration', 'OpenAI API client.'], '@anthropic-ai/sdk': ['integration', 'Anthropic API client.'],
  nodemailer: ['integration', 'Sends email.'], '@sentry/node': ['integration', 'Error reporting to Sentry.'], axios: ['library', 'HTTP client.'], zod: ['library', 'Validates data against typed schemas.'],
  lodash: ['library', 'General-purpose utility functions.'], cors: ['library', 'Sets cross-origin request headers.'], 'body-parser': ['library', 'Parses HTTP request bodies.'], dotenv: ['library', 'Loads environment variables from .env files.'],
  typescript: ['tooling', 'Type-checked JavaScript compiler.'], jest: ['testing', 'Test runner.'], vitest: ['testing', 'Test runner.'], mocha: ['testing', 'Test runner.'], eslint: ['tooling', 'Lints source code.'],
  prettier: ['tooling', 'Formats source code.'], vite: ['tooling', 'Development server and bundler.'], webpack: ['tooling', 'Module bundler.'], tailwindcss: ['library', 'Utility-class CSS framework.'],
  '@tanstack/react-query': ['library', 'Fetches and caches server data in React.'], '@tanstack/react-router': ['library', 'Type-safe routing for React.'],
  fastapi: ['framework', 'Python API framework driven by type hints.'], flask: ['framework', 'Lightweight Python web framework.'], django: ['framework', 'Full-featured Python web framework.'],
  djangorestframework: ['framework', 'REST API toolkit for Django.'], uvicorn: ['library', 'ASGI server that runs async Python apps.'], gunicorn: ['library', 'Python WSGI server.'],
  sqlalchemy: ['database', 'Python SQL toolkit and ORM.'], sqlmodel: ['database', 'ORM combining SQLAlchemy and Pydantic.'], alembic: ['database', 'Database migrations for SQLAlchemy.'],
  psycopg: ['database', 'PostgreSQL driver.'], 'psycopg2-binary': ['database', 'PostgreSQL driver.'], pydantic: ['library', 'Data validation using type hints.'], pyjwt: ['auth', 'Encodes and decodes JSON Web Tokens.'],
  requests: ['library', 'HTTP client.'], httpx: ['library', 'Sync and async HTTP client.'], celery: ['library', 'Distributed task queue.'], pytest: ['testing', 'Test runner.'], werkzeug: ['library', 'WSGI utilities underlying Flask.'],
  jinja2: ['library', 'HTML templating.'], click: ['library', 'Builds command-line interfaces.'], 'email-validator': ['library', 'Validates email addresses.'], 'sentry-sdk': ['integration', 'Error reporting to Sentry.'],
  'org.springframework.boot:spring-boot-starter-web': ['framework', 'Spring MVC web server and REST support.'], 'org.springframework.boot:spring-boot-starter-webmvc': ['framework', 'Spring MVC web server and REST support.'],
  'org.springframework.boot:spring-boot-starter-data-jpa': ['database', 'Database access through JPA repositories.'], 'org.springframework.boot:spring-boot-starter-thymeleaf': ['library', 'Server-side HTML templates.'],
  'org.springframework.boot:spring-boot-starter-security': ['auth', 'Authentication and authorisation.'], 'org.springframework.boot:spring-boot-starter-test': ['testing', 'Spring testing support.'],
  'github.com/gin-gonic/gin': ['framework', 'HTTP web framework.'], 'github.com/gorilla/mux': ['library', 'HTTP request router.'], 'github.com/go-chi/chi/v5': ['library', 'HTTP router.'], 'github.com/spf13/cobra': ['library', 'Command-line interface builder.'],
  tokio: ['framework', 'Async runtime for Rust.'], serde: ['library', 'Serialisation framework.'], axum: ['framework', 'Rust web framework.'], clap: ['library', 'Command-line argument parser.'],
};

const base = (p: string) => p.split('/').pop()!;
const rec = (o: unknown): Record<string, string> => (o && typeof o === 'object' ? o as Record<string, string> : {});

export function readManifests(contents: Record<string, string>, allPaths: string[]) {
  const manifests: Manifest[] = [];
  const deps: Dependency[] = [];
  const errors: string[] = [];
  const nearby = (dir: string, file: string) => allPaths.includes(dir + file) || allPaths.includes(file);

  for (const [p, text] of Object.entries(contents)) {
    const file = base(p), dir = p.slice(0, p.length - file.length);
    if (TEST_PATH.test(p)) continue;
    const add = (name: string, version: string, dev: boolean, ecosystem: string) => {
      const k = KNOWN[name] ?? KNOWN[name.toLowerCase()];
      deps.push({ name, version: String(version).slice(0, 80), dev, manifest: p, ecosystem, role: k?.[0], description: k?.[1], usedBy: [] });
    };
    const manifest = (ecosystem: string, packageManager: string, scripts: Record<string, string> = {}) => manifests.push({ path: p, ecosystem, packageManager, scripts });
    try {
      if (file === 'package.json') {
        const j = JSON.parse(text);
        const pm = j.packageManager?.split('@')[0] ?? (nearby(dir, 'pnpm-lock.yaml') ? 'pnpm' : nearby(dir, 'yarn.lock') ? 'yarn' : nearby(dir, 'bun.lock') || nearby(dir, 'bun.lockb') ? 'bun' : nearby(dir, 'package-lock.json') ? 'npm' : 'npm (assumed)');
        manifest('npm', pm, rec(j.scripts));
        for (const [n, v] of Object.entries(rec(j.dependencies))) add(n, v, false, 'npm');
        for (const [n, v] of Object.entries(rec(j.devDependencies))) add(n, v, true, 'npm');
      } else if (/^requirements[\w.-]*\.txt$/.test(file)) {
        manifest('pypi', 'pip');
        for (const l of text.split('\n')) {
          const m = /^\s*([A-Za-z0-9_.-]+)(\[[^\]]*\])?\s*([<>=!~].*)?/.exec(l.split('#')[0]);
          if (m?.[1] && !l.trim().startsWith('-')) add(m[1].toLowerCase(), m[3]?.trim() ?? '', /dev|test/.test(file), 'pypi');
        }
      } else if (file === 'pyproject.toml') {
        const j = parseToml(text) as any;
        const poetry = j.tool?.poetry;
        manifest('pypi', poetry ? 'poetry' : nearby(dir, 'uv.lock') || j.tool?.uv ? 'uv' : 'pip', rec(j.project?.scripts ?? poetry?.scripts));
        const spec = (s: string, dev: boolean) => { const m = /^([A-Za-z0-9_.-]+)(\[[^\]]*\])?\s*(.*)/.exec(s); if (m) add(m[1].toLowerCase(), m[3].split(';')[0], dev, 'pypi'); };
        for (const s of j.project?.dependencies ?? []) spec(s, false);
        for (const group of [...Object.values(j.project?.['optional-dependencies'] ?? {}), ...Object.values(j['dependency-groups'] ?? {}), j.tool?.uv?.['dev-dependencies'] ?? []] as unknown[][])
          for (const s of group) if (typeof s === 'string') spec(s, true);
        for (const [n, v] of Object.entries(poetry?.dependencies ?? {})) if (n !== 'python') add(n.toLowerCase(), typeof v === 'string' ? v : '', false, 'pypi');
      } else if (file === 'go.mod') {
        manifest('go', 'go modules');
        for (const m of text.matchAll(/^\s*(?:require\s+)?([\w.-]+\.[a-z]+\/\S+)\s+(v\S+)(.*)$/gm)) if (!m[3].includes('indirect')) add(m[1], m[2], false, 'go');
      } else if (file === 'Cargo.toml') {
        const j = parseToml(text) as any;
        manifest('cargo', 'cargo');
        for (const [key, dev] of [['dependencies', false], ['dev-dependencies', true]] as const)
          for (const [n, v] of Object.entries(j[key] ?? {})) add(n, typeof v === 'string' ? v : (v as any).version ?? 'workspace/path', dev, 'cargo');
      } else if (file === 'pom.xml') {
        manifest('maven', 'Maven');
        const clean = text.replace(/<!--[\s\S]*?-->/g, '').replace(/<(dependencyManagement|build|profiles)>[\s\S]*?<\/\1>/g, '');
        for (const m of clean.matchAll(/<dependency>([\s\S]*?)<\/dependency>/g)) {
          const tag = (t: string) => new RegExp(`<${t}>\\s*([^<]+?)\\s*</${t}>`).exec(m[1])?.[1];
          add(`${tag('groupId')}:${tag('artifactId')}`, tag('version') ?? 'managed', tag('scope') === 'test', 'maven');
        }
      } else if (/^build\.gradle(\.kts)?$/.test(file)) {
        manifest('maven', 'Gradle');
        for (const m of text.matchAll(/^\s*(implementation|api|runtimeOnly|compileOnly|testImplementation|testRuntimeOnly|developmentOnly)\s*\(?\s*['"]([^:'"]+:[^:'"]+):?([^'"]*)['"]/gm))
          add(m[2], m[3] || 'managed', /^(test|development)/.test(m[1]), 'maven');
      }
    } catch {
      errors.push(`${p} could not be parsed.`);
    }
  }
  return { manifests, dependencies: deps, errors };
}
