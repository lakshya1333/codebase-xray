import type { Category, Evidence, FileInfo } from '../types';
import { TEST_PATH } from './filter';

const INTEGRATIONS = /^(stripe|aws-sdk|@aws-sdk\/.*|boto3|openai|@anthropic-ai\/sdk|anthropic|twilio|@sendgrid\/.*|sendgrid|nodemailer|@sentry\/.*|sentry_sdk|@slack\/.*|firebase.*|@supabase\/.*|emails|smtplib|googleapis|@octokit\/.*|algoliasearch|cloudinary)$/;
const DATABASE = /^(@prisma\/client|prisma|mongoose|mongodb|drizzle-orm.*|typeorm|sequelize|pg|mysql2?|sqlite3|better-sqlite3|knex|redis|ioredis|sqlalchemy|sqlmodel|psycopg2?|pymongo|motor|jakarta\.persistence.*|javax\.persistence.*|org\.springframework\.data.*|gorm\.io\/.*|database\/sql|github\.com\/jackc\/.*|sqlx|diesel)$/;
const AUTH = /^(jsonwebtoken|express-jwt|passport.*|bcrypt(js)?|next-auth.*|@auth\/.*|@clerk\/.*|jose|jwt|pyjwt|passlib|pwdlib|authlib|org\.springframework\.security.*|github\.com\/golang-jwt\/.*)$/;

export const externalCategory = (name: string): Category | null =>
  DATABASE.test(name) ? 'database' : AUTH.test(name) ? 'auth' : INTEGRATIONS.test(name) ? 'integration' : null;

/** Assigns an architectural role. Records why, and whether the reason is structural (static) or only a naming convention (inferred). */
export function classify(info: FileInfo, source: string, hasRoutes: boolean): { category: Category; reason: string; evidence: Evidence } {
  const p = info.path.toLowerCase();
  const file = p.split('/').pop()!;
  const ext = info.imports.map((i) => i.external).filter(Boolean) as string[];
  const out = (category: Category, reason: string, evidence: Evidence) => ({ category, reason, evidence });

  if (TEST_PATH.test(info.path)) return out('test', 'Lives in a test or example location.', 'static');
  // The file that builds the application is backend, whatever SDKs it happens to initialise.
  if (/^\w+\s*=\s*(FastAPI|Flask)\(|\b(app|server)\.listen\(|@SpringBootApplication/m.test(source)) return out('backend', 'Creates or starts the server application.', 'static');
  if (/(^|\/)(\.?[\w.-]+\.config\.[a-z]+|config|settings|configuration)(\.[a-z]+)?$|(^|\/)config\//.test(p) && !hasRoutes && !/\.(tsx|jsx|vue|svelte)$/.test(p)) return out('config', 'Named or located as configuration.', 'inferred');
  if (/(^|\/|[._-])(auth|authentication|security|jwt|oauth|session|login|permissions?)([._-]|\/|service|controller|config|$)/.test(p) || /(Auth|Security)[A-Z]\w*\.java$/.test(info.path))
    return out('auth', 'Path refers to authentication or security.', 'inferred');
  if (hasRoutes) return out('api', 'Declares HTTP routes.', 'static');
  if (info.language === 'Prisma' || info.language === 'SQL') return out('database', 'Database schema or SQL.', 'verified');
  if (/@Entity\b|\bmodels\.Model\)|\btable\s*=\s*True\b|\bpgTable\(|mongoose\.(model|Schema)|new Schema\(|extends (Jpa|Crud)Repository|declarative_base|DeclarativeBase/.test(source)) return out('database', 'Defines data models or repositories.', 'static');
  if (/(^|\/)(db|database|models?|repositor(y|ies)|entities|entity|migrations|prisma|schema|dao)(\/|\.)|(repository|entity)\.(java|ts)$/.test(p)) return out('database', 'Path follows a data-layer naming convention.', 'inferred');
  const dbDep = ext.find((e) => DATABASE.test(e));
  if (dbDep && info.symbols.length <= 6) return out('database', `Imports ${dbDep}.`, 'static');
  if (/(^|\/)(services?|usecases?|use-cases|domain|business)\/|[._-]service\.[a-z]+$|service\.java$|(^|\/)(crud|services?)\.py$/.test(p)) return out('service', 'Follows a service / business-logic naming convention.', 'inferred');
  const integ = ext.find((e) => INTEGRATIONS.test(e));
  if (integ) return out('integration', `Imports the external SDK ${integ}.`, 'static');
  if (/\.(tsx|jsx|vue|svelte|astro)$/.test(file) || ext.some((e) => /^(react|react-dom|vue|svelte|@angular\/.*)$/.test(e)) || /(^|\/)(frontend|client|web|components|pages|views|hooks|ui)\//.test(p))
    return out('frontend', 'UI component or client-side code.', /\.(tsx|jsx|vue|svelte)$/.test(file) ? 'static' : 'inferred');
  if (/(^|\/)(utils?|helpers?|lib|common|shared|pkg|core)(\/|\.)|utils?\.[a-z]+$/.test(p)) return out('shared', 'Follows a shared-utility naming convention.', 'inferred');
  if (/(^|\/)(api|routes?|controllers?|handlers?|routers?|middlewares?)\/|[._-](controller|router|routes|middleware)\.|controller\.java$/.test(p)) return out('api', 'Follows a routing / controller naming convention.', 'inferred');
  if (/(^|\/)(server|backend|cmd|internal)\//.test(p) || /^(main|server|app|index)\./.test(file) && ['Python', 'Java', 'Go'].includes(info.language)) return out('backend', 'Server-side code.', 'inferred');
  if (info.imports.some((i) => /^(express|fastify|koa|fastapi|flask|django|org\.springframework)/.test(i.external ?? ''))) return out('backend', 'Imports a server framework.', 'static');
  return out('module', 'No clear architectural role was detected.', 'unknown');
}
