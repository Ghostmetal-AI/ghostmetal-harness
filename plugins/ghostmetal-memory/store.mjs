import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { mkdirSync, realpathSync } from 'node:fs';
import path from 'node:path';

const APPLICATION_ID = 1196240205;
const MAX_LIMIT = 100;
const CATEGORIES = new Set(['preference', 'project', 'fact']);
const SCOPES = new Set(['global', 'project']);
const SHORT_TOPICS = new Set(['gm', 'ai', 'ui', 'ux', 'ml']);
const STOPWORDS = new Set(`
  а без более больше был была были было быть в вам вами вас весь во вот все всего всех всю вы
  где да даже для до его ее если есть еще ей ею же за зачем здесь и из или им ими их как какая
  какие каким каких какой когда кто куда ли либо мне мной мною много может можно мы на над надо
  нас наш не него нее нет ни них но ну нужно о об обо он она они оно от по под пока после потому
  почему при про раз с сам себя со так такая такие такой там тебе тебя тем теперь те то того
  тоже только том тот тут ты у уже чего чем через что чтобы чья чьи чье чьей чьем чью чья это
  эта эти этим этих эту я хочу пожалуйста расскажи расскажите объясни объясните подскажи подскажите
  помоги помогите узнать давай давайте сделать делай сделайте лучше еще вообще пожалуйста
  a an and are as at be been being but by can could did do does doing for from had has have he
  her here hers him his how i if in into is it its just me more most my no nor not of on once
  only or other our out over own same she should so some such than that the their them then
  there these they this those through to too under until up us very was we were what when
  where which while who why will with would you your please tell explain help want need
`.trim().split(/\s+/));
const SECRET_PATTERNS = [
  /(?<![A-Za-z0-9_-])gm1_[A-Za-z0-9_-]{10,4092}(?![A-Za-z0-9_-])/,
  /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY-----/i,
  /\b(?:AKIA|ASIA|AIDA|AROA)[0-9A-Z]{16}\b/,
  /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/,
  /\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|rediss|amqp|amqps|mssql|sqlserver):\/\/[^/\s:@]+:[^/\s@]+@/i,
  /\b(?:sk|ghp|gho|github_pat|xox[baprs])[_-][a-z0-9_-]{12,}\b/i,
  /\bbearer\s+[a-z0-9._~+\/-]{12,}/i,
  /\b(?:api[_ -]?key|access[_ -]?token|secret[_ -]?key|password|passwd|пароль|токен)\s*[:=]\s*["']?[^\s"']{8,}/i,
  /[?&](?:api_key|apikey|access_token|token|key)=[^\s&#]{8,}/i,
];

function field(value, name, max, { empty = false } = {}) {
  if (typeof value !== 'string') throw new TypeError(`${name} must be a string.`);
  const result = value.normalize('NFKC').trim();
  if ((!empty && !result) || result.length > max || /\u0000/.test(result)) {
    throw new TypeError(`${name} must contain ${empty ? '0' : '1'}-${max} characters without NUL.`);
  }
  return result;
}

function limitValue(value, fallback) {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || value < 1) throw new TypeError('limit must be a positive integer.');
  return Math.min(value, MAX_LIMIT);
}

/** Preserve Windows identity while keeping POSIX paths case-sensitive. */
export function normalizeProject(value) {
  if (value === undefined || value === null || value === '') return '';
  const windows=typeof value==='string'&&/^[A-Za-z]:[\\/]|^\\\\[^\\]+\\[^\\]+/.test(value);
  const input=windows?field(value,'project',2048):value;
  if(typeof input!=='string'||!input||input.length>2048||input.includes('\0'))throw new TypeError('project must be an absolute path without NUL.');
  if (!windows && !path.posix.isAbsolute(input)) throw new TypeError('project must be an absolute path.');
  let resolved = input;
  try { if(windows===(process.platform==='win32'))resolved = realpathSync.native(input); } catch (error) {
    if (!['ENOENT', 'ENOTDIR'].includes(error.code)) throw error;
  }
  const normalized = windows?path.win32.normalize(resolved).replaceAll('/', '\\').toLowerCase():path.posix.normalize(resolved);
  const root = (windows?path.win32:path.posix).parse(normalized).root;
  return normalized.length > root.length ? normalized.replace(windows?/\\+$/:/\/+$/, '') : normalized;
}

function normalizedWords(value) {
  return [...value.normalize('NFKC').toLowerCase().replaceAll('ё', 'е').matchAll(/[\p{L}\p{N}]+/gu)]
    .map(match => match[0]);
}

function searchExpression(query) {
  // FTS operators and quotes never enter the expression. Prefixes tolerate Russian inflection.
  // Filter conversational boilerplate before the cap, so a topic at the end is retained.
  const tokens = [...new Set(normalizedWords(query))]
    .filter(word => !STOPWORDS.has(word) && (word.length >= 3 || SHORT_TOPICS.has(word))).slice(0, 12);
  return tokens.map(word => `"${word.slice(0, /[а-я]/u.test(word) ? 5 : 8)}"*`).join(' OR ');
}

function parseRecord(row) {
  if (!row) return undefined;
  return {
    id: row.id, key: row.key, text: row.text, category: row.category,
    scope: row.scope, project: row.project, keywords: JSON.parse(row.keywords_json),
    source: JSON.parse(row.source_json), confidence: row.confidence,
    createdAt: row.created_at, updatedAt: row.updated_at,
  };
}

function prepareRecord(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('record must be an object.');
  const key = field(input.key, 'key', 120).toLowerCase();
  const text = field(input.text, 'text', 1600);
  if (!CATEGORIES.has(input.category)) throw new TypeError('Invalid memory category.');
  if (!SCOPES.has(input.scope)) throw new TypeError('Invalid memory scope.');
  const project = normalizeProject(input.project);
  if (input.scope === 'project' && !project) throw new TypeError('Project memory requires a project.');
  if (input.scope === 'global' && project) throw new TypeError('Global memory must not have a project.');
  const keywords = input.keywords ?? [];
  if (!Array.isArray(keywords) || keywords.length > 16) throw new TypeError('keywords must contain at most 16 strings.');
  const cleanKeywords = [...new Set(keywords.map(value => field(value, 'keyword', 80).toLowerCase()))];
  const source = input.source;
  if (!source || typeof source !== 'object' || Array.isArray(source)) throw new TypeError('Memory requires source evidence.');
  const cleanSource = {
    sessionId: field(source.sessionId, 'source.sessionId', 200),
    eventId: field(source.eventId, 'source.eventId', 200),
    quote: field(source.quote, 'source.quote', 2000),
  };
  const confidence = input.confidence ?? 1;
  if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) throw new TypeError('confidence must be between 0 and 1.');
  const checkedText = [key, text, ...cleanKeywords, ...Object.values(cleanSource)].join('\n');
  if (SECRET_PATTERNS.some(pattern => pattern.test(checkedText))) throw new TypeError('Memory must not contain credential-like values.');
  return { key, text, category: input.category, scope: input.scope, project,
    keywords: cleanKeywords, source: cleanSource, confidence };
}

/** Local durable facts, separate from the disposable session-search database. */
export class MemoryStore {
  constructor({ databasePath }) {
    if (typeof databasePath !== 'string' || !databasePath) throw new TypeError('databasePath is required.');
    if (databasePath !== ':memory:') mkdirSync(path.dirname(path.resolve(databasePath)), { recursive: true });
    this.db = new DatabaseSync(databasePath);
    try {
      this.db.exec('PRAGMA busy_timeout=5000;');
      const application = this.db.prepare('PRAGMA application_id').get().application_id;
      const version = this.db.prepare('PRAGMA user_version').get().user_version;
      const existing = this.db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").all();
      if ((application && application !== APPLICATION_ID) || (!application && existing.length)) {
        throw new Error('Memory database belongs to another application.');
      }
      if (version > 1) throw new Error('Memory database schema is newer than this plugin.');
      this.db.exec('PRAGMA journal_mode=WAL; PRAGMA secure_delete=ON;');
      this.db.exec(`
        PRAGMA application_id=${APPLICATION_ID};
        CREATE TABLE IF NOT EXISTS memories (
          rowid INTEGER PRIMARY KEY, id TEXT NOT NULL UNIQUE, key TEXT NOT NULL,
          text TEXT NOT NULL, category TEXT NOT NULL, scope TEXT NOT NULL, project TEXT NOT NULL,
          keywords_json TEXT NOT NULL, source_json TEXT NOT NULL, confidence REAL NOT NULL,
          created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
          UNIQUE(scope, project, key)
        ) STRICT;
        CREATE VIRTUAL TABLE IF NOT EXISTS memory_fts USING fts5(
          text, keywords, content='', contentless_delete=1, tokenize='unicode61'
        );
        CREATE TABLE IF NOT EXISTS processed_sources (
          id TEXT PRIMARY KEY, status TEXT NOT NULL, updated_at TEXT NOT NULL
        ) STRICT;
        PRAGMA user_version=1;
      `);
    } catch (error) { this.db.close(); throw error; }
  }

  put(input) {
    const record = prepareRecord(input);
    const now = new Date().toISOString();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const existing = this.db.prepare('SELECT rowid, id, created_at FROM memories WHERE scope=? AND project=? AND key=?')
        .get(record.scope, record.project, record.key);
      const id = existing?.id ?? randomUUID();
      const createdAt = existing?.created_at ?? now;
      this.db.prepare(`INSERT INTO memories(id,key,text,category,scope,project,keywords_json,source_json,confidence,created_at,updated_at)
        VALUES(?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(scope,project,key) DO UPDATE SET
        text=excluded.text,category=excluded.category,keywords_json=excluded.keywords_json,
        source_json=excluded.source_json,confidence=excluded.confidence,updated_at=excluded.updated_at`)
        .run(id, record.key, record.text, record.category, record.scope, record.project,
          JSON.stringify(record.keywords), JSON.stringify(record.source), record.confidence, createdAt, now);
      const row = this.db.prepare('SELECT * FROM memories WHERE id=?').get(id);
      this.db.prepare('DELETE FROM memory_fts WHERE rowid=?').run(row.rowid);
      this.db.prepare('INSERT INTO memory_fts(rowid,text,keywords) VALUES(?,?,?)').run(row.rowid,
        normalizedWords(record.text).join(' '), normalizedWords(record.keywords.join(' ')).join(' '));
      this.db.exec('COMMIT');
      return parseRecord(row);
    } catch (error) { this.db.exec('ROLLBACK'); throw error; }
  }

  search({ query, project, limit } = {}) {
    const text = field(query, 'query', 2000, { empty: true });
    const expression = searchExpression(text);
    if (!expression) return [];
    const currentProject = normalizeProject(project);
    return this.db.prepare(`SELECT memories.* FROM memory_fts
      JOIN memories ON memories.rowid=memory_fts.rowid
      WHERE memory_fts MATCH ? AND (memories.scope='global' OR (memories.scope='project' AND memories.project=?))
      ORDER BY bm25(memory_fts), memories.updated_at DESC, memories.id LIMIT ?`)
      .all(expression, currentProject, limitValue(limit, 6)).map(parseRecord);
  }

  list({ project, scope, limit } = {}) {
    if (scope !== undefined && !SCOPES.has(scope)) throw new TypeError('Invalid memory scope.');
    const currentProject = normalizeProject(project);
    if (scope === 'project' && !currentProject) return [];
    return this.db.prepare(`SELECT * FROM memories WHERE
      (scope='global' OR (scope='project' AND project=?)) AND (? IS NULL OR scope=?)
      ORDER BY updated_at DESC,id LIMIT ?`)
      .all(currentProject, scope ?? null, scope ?? null, limitValue(limit, 50)).map(parseRecord);
  }

  forget({ id, project, scope } = {}) {
    const recordId = field(id, 'id', 200);
    if (!SCOPES.has(scope)) throw new TypeError('Explicit scope is required to forget a memory.');
    const currentProject = normalizeProject(project);
    if (scope === 'project' && !currentProject) throw new TypeError('Project memory requires a project.');
    if (scope === 'global' && currentProject) throw new TypeError('Global memory must not have a project.');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const row = this.db.prepare('SELECT rowid FROM memories WHERE id=? AND scope=? AND project=?').get(recordId, scope, currentProject);
      if (row) {
        this.db.prepare('DELETE FROM memory_fts WHERE rowid=?').run(row.rowid);
        this.db.prepare('DELETE FROM memories WHERE rowid=?').run(row.rowid);
        this.db.exec("INSERT INTO memory_fts(memory_fts) VALUES('optimize')");
      }
      this.db.exec('COMMIT');
      if (row) this.db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      return { deleted: Boolean(row) };
    } catch (error) {
      if (this.db.isTransaction) this.db.exec('ROLLBACK');
      throw error;
    }
  }

  stats() {
    const row = this.db.prepare(`SELECT COUNT(*) AS records,
      SUM(CASE WHEN scope='global' THEN 1 ELSE 0 END) AS global,
      SUM(CASE WHEN scope='project' THEN 1 ELSE 0 END) AS project FROM memories`).get();
    return { records: row.records, global: row.global ?? 0, project: row.project ?? 0,
      processed: this.db.prepare('SELECT COUNT(*) AS n FROM processed_sources').get().n };
  }

  isProcessed(sourceId) {
    return Boolean(this.db.prepare('SELECT 1 FROM processed_sources WHERE id=?').get(field(sourceId, 'sourceId', 450)));
  }

  markProcessed(sourceId, status = 'processed') {
    this.db.prepare(`INSERT INTO processed_sources(id,status,updated_at) VALUES(?,?,?)
      ON CONFLICT(id) DO UPDATE SET status=excluded.status,updated_at=excluded.updated_at`)
      .run(field(sourceId, 'sourceId', 450), field(status, 'status', 40), new Date().toISOString());
  }

  close() { if (this.db.isOpen) this.db.close(); }
}

export default MemoryStore;
// Local memory revision 1.0.0: scoped retrieval and explicit provenance.
