/** Where a claim comes from. Every important result carries one of these. */
export type Evidence = 'verified' | 'static' | 'inferred' | 'ai' | 'unknown';

export type Category =
  | 'frontend' | 'api' | 'backend' | 'service' | 'database' | 'auth'
  | 'integration' | 'shared' | 'config' | 'test' | 'module';

export interface SourceRef { path: string; line?: number; endLine?: number }

export interface TreeFile {
  path: string;
  size: number;
  /** Present when the file's content was retrieved and analysed. */
  analyzed: boolean;
  skipReason?: string;
}

export interface ImportBinding {
  local: string;
  imported: string;
  /** Lines where the imported name is used, excluding the import itself. */
  uses?: number[];
  /** `binding.member` accesses, by member name. */
  members?: Record<string, number[]>;
}
export interface ImportRef {
  spec: string;
  line: number;
  names: ImportBinding[];
  /** Resolved in-repository files. */
  targets: string[];
  /** External package name, when the import is not local. */
  external?: string;
}

export interface SymbolRef {
  name: string;
  kind: 'function' | 'class' | 'method' | 'type' | 'const';
  line: number;
  endLine: number;
  exported: boolean;
  doc?: string;
  parent?: string;
}

export interface CallRef { callee: string; line: number }

export interface FileInfo {
  path: string;
  language: string;
  lines: number;
  category: Category;
  categoryReason: string;
  categoryEvidence: Evidence;
  imports: ImportRef[];
  importedBy: string[];
  symbols: SymbolRef[];
  calls: CallRef[];
  /** variable or field name -> declared type / constructor */
  typed: Record<string, string>;
  /** Where this file's own functions and classes are used inside it. */
  selfUses?: Record<string, number[]>;
  doc?: string;
  parsed: boolean;
  score: number;
  isTest: boolean;
}

export interface EntryPoint { path: string; reason: string; evidence: Evidence; line?: number; kind: 'server' | 'web' | 'cli' | 'library' | 'script' }

export interface Route {
  id: string;
  method: string;
  path: string;
  file: string;
  line: number;
  endLine: number;
  handler: string;
  middleware: string[];
  auth: { required: 'yes' | 'optional' | 'unknown'; why?: string; evidence: Evidence };
  framework: string;
  request: string[];
  response: string[];
  prefixNote?: string;
}

export interface DataModel { name: string; kind: string; file: string; line: number; fields: string[] }

export interface Dependency {
  name: string;
  version: string;
  dev: boolean;
  manifest: string;
  ecosystem: string;
  description?: string;
  role?: string;
  usedBy: string[];
}

export interface Manifest { path: string; ecosystem: string; packageManager: string; scripts: Record<string, string> }

export interface GraphNode {
  id: string;
  label: string;
  category: Category;
  /** 'group' nodes contain files, 'file' nodes are single modules, 'external' are packages/services */
  kind: 'group' | 'file' | 'external';
  files: string[];
  parent?: string;
  detail?: string;
  evidence: Evidence;
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  weight: number;
  kind: 'import' | 'uses' | 'http';
  evidence: Evidence;
  refs: SourceRef[];
}

export interface Graph { nodes: GraphNode[]; edges: GraphEdge[] }

export interface FlowStep {
  title: string;
  detail: string;
  category: Category;
  evidence: Evidence;
  ref?: SourceRef;
}

export interface Flow { id: string; title: string; subtitle: string; kind: 'startup' | 'request'; steps: FlowStep[]; gaps: string[] }

export interface TourStep { title: string; body: string; nodeIds: string[]; files: SourceRef[]; evidence: Evidence }

export interface Finding { text: string; evidence: Evidence; refs: SourceRef[] }

export interface Onboarding {
  what: Finding[];
  setup: Finding[];
  folders: { path: string; why: string; files: number }[];
  firstFiles: { path: string; why: string }[];
  startup: Finding[];
  communication: Finding[];
  logic: { path: string; why: string }[];
  readingOrder: { path: string; why: string }[];
  tasks: Finding[];
}

export interface RepoMeta {
  owner: string;
  name: string;
  description: string | null;
  defaultBranch: string;
  branch: string;
  sha: string;
  stars: number | null;
  sizeKb: number | null;
  license: string | null;
  url: string;
  /** Identifies this analysis: the commit, plus a suffix when only one folder was read. */
  id: string;
  /** The folder that was analysed, when not the whole repository. */
  dir?: string;
  /** How data was retrieved. 'git' is the fallback when the REST API is unavailable. */
  source: 'api' | 'git';
}

export interface Analysis {
  version: number;
  meta: RepoMeta;
  analyzedAt: string;
  durationMs: number;
  tree: TreeFile[];
  files: Record<string, FileInfo>;
  contents: Record<string, string>;
  languages: { name: string; files: number; bytes: number }[];
  frameworks: { name: string; evidence: Evidence; source: SourceRef }[];
  configFiles: string[];
  manifests: Manifest[];
  dependencies: Dependency[];
  entryPoints: EntryPoint[];
  routes: Route[];
  models: DataModel[];
  graph: { high: Graph; detail: Graph };
  flows: Flow[];
  tour: TourStep[];
  onboarding: Onboarding;
  summary: Finding[];
  confidence: { score: number; label: 'high' | 'medium' | 'low'; reasons: { ok: boolean; text: string }[] };
  limitations: string[];
  redactions: number;
  coverage: { parsed: number; total: number; unsupported: number; overLimit: number };
  folders: { path: string; files: number }[];
}

/** What the browser receives: everything except raw file contents. */
export type ClientAnalysis = Omit<Analysis, 'contents'>;

export const STAGES = [
  ['connect', 'Connecting to repository'],
  ['tree', 'Mapping directory structure'],
  ['detect', 'Detecting technologies'],
  ['parse', 'Analysing source files'],
  ['trace', 'Tracing dependencies'],
  ['entry', 'Discovering entry points'],
  ['graph', 'Building architecture graph'],
  ['explain', 'Preparing explanations'],
] as const;
export type StageId = (typeof STAGES)[number][0];
export type Progress = { stage: StageId; detail: string; done?: boolean };
