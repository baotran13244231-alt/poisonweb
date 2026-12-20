import { createServer as createHttpServer } from 'node:http';
import { existsSync } from 'node:fs';
import { readFile, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { timingSafeEqual } from 'node:crypto';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const LOCAL_ENV_FILE = path.join(ROOT, '.env.local');
if (existsSync(LOCAL_ENV_FILE)) {
  if (typeof process.loadEnvFile !== 'function') throw new Error('Node.js 20.12 or newer is required to load .env.local');
  process.loadEnvFile(LOCAL_ENV_FILE);
}
const DEFAULT_DATA_DIR = path.join(ROOT, 'data');
const PUBLIC_DIR = path.join(ROOT, 'public');
const MAX_QUERY_LENGTH = 120;
const MAX_BODY_BYTES = 16 * 1024;
const REVIEWER_ROLES = new Set(['clinician', 'medical_reviewer', 'content_reviewer']);
const KNOWLEDGE_SCHEMA_PATH = path.join(ROOT, 'schemas', 'knowledge-item.schema.json');
const STATIC_FILES = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.css', ['app.css', 'text/css; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/admin', ['admin.html', 'text/html; charset=utf-8']],
  ['/admin.js', ['admin.js', 'text/javascript; charset=utf-8']],
  ['/admin.css', ['admin.css', 'text/css; charset=utf-8']],
]);
const schema = JSON.parse(await readFile(KNOWLEDGE_SCHEMA_PATH, 'utf8'));

export function isPubliclyAvailable(record) {
  return record?.status === 'published'
    && record?.review?.human_approved === true
    && typeof record?.review?.reviewer === 'string'
    && typeof record?.review?.reviewed_at === 'string'
    && Array.isArray(record?.sources)
    && record.sources.length > 0
    && record.sources.every((source) => typeof source?.url === 'string' && source.url.startsWith('https://'));
}

function normalize(value = '') {
  return String(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase('vi');
}

function validateAgainstSchema(value, definition, root = schema) {
  if (definition.$ref) {
    const target = definition.$ref.split('/').slice(1).map((key) => key.replace(/~1/g, '/').replace(/~0/g, '~')).reduce((node, key) => node?.[key], root);
    return validateAgainstSchema(value, target, root);
  }
  const errors = [];
  if (Object.hasOwn(definition, 'const') && value !== definition.const) errors.push('must equal ' + JSON.stringify(definition.const));
  if (definition.allOf) for (const child of definition.allOf) errors.push(...validateAgainstSchema(value, child, root));
  if (definition.if) {
    const conditionMatches = validateAgainstSchema(value, definition.if, root).length === 0;
    const branch = conditionMatches ? definition.then : definition.else;
    if (branch) errors.push(...validateAgainstSchema(value, branch, root));
  }
  if (definition.type === 'object') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return ['must be an object'];
    for (const key of definition.required ?? []) if (!(key in value)) errors.push(`${key} is required`);
    if (definition.additionalProperties === false) for (const key of Object.keys(value)) if (!(key in (definition.properties ?? {}))) errors.push(`${key} is not allowed`);
    for (const [key, child] of Object.entries(definition.properties ?? {})) if (key in value) errors.push(...validateAgainstSchema(value[key], child, root).map((error) => `${key} ${error}`));
  } else if (definition.type === 'array') {
    if (!Array.isArray(value)) return ['must be an array'];
    if (definition.minItems && value.length < definition.minItems) errors.push(`must have at least ${definition.minItems} item(s)`);
    if (definition.uniqueItems && new Set(value.map((item) => JSON.stringify(item))).size !== value.length) errors.push('must contain unique items');
    if (definition.items) value.forEach((item, index) => errors.push(...validateAgainstSchema(item, definition.items, root).map((error) => `[${index}] ${error}`)));
  } else if (definition.enum && !definition.enum.includes(value)) errors.push(`must be one of ${definition.enum.join(', ')}`);
  else if (definition.type === 'string' || (Array.isArray(definition.type) && definition.type.includes('string') && typeof value === 'string')) {
    if (typeof value !== 'string') return ['must be a string'];
    if (definition.minLength && value.length < definition.minLength) errors.push(`must have at least ${definition.minLength} characters`);
    if (definition.maxLength && value.length > definition.maxLength) errors.push(`must have at most ${definition.maxLength} characters`);
    if (definition.pattern && !new RegExp(definition.pattern).test(value)) errors.push('has invalid format');
    if (definition.format === 'date-time' && Number.isNaN(Date.parse(value))) errors.push('must be a date-time');
    if (definition.format === 'uri') { try { new URL(value); } catch { errors.push('must be a URI'); } }
  } else if (definition.type === 'integer') {
    if (!Number.isInteger(value) || value < (definition.minimum ?? -Infinity) || value > (definition.maximum ?? Infinity)) errors.push('must be an integer in range');
  }
  else if (definition.type === 'boolean' && typeof value !== 'boolean') errors.push('must be a boolean');
  else if (Array.isArray(definition.type) && !definition.type.some((type) => type === 'null' ? value === null : typeof value === type)) errors.push(`must match type ${definition.type.join(' or ')}`);
  return errors;
}

export function validateKnowledgeRecord(record) {
  const errors = validateAgainstSchema(record, schema);
  const sourceIds = new Set((record?.sources ?? []).map((source) => source.source_id));
  for (const claim of record?.claims ?? []) for (const sourceId of claim.source_ids ?? []) if (!sourceIds.has(sourceId)) errors.push(`claim ${claim.id} references unknown source ${sourceId}`);
  if (record?.status === 'published' && (!record.review?.human_approved || !record.review?.reviewer || !record.review?.reviewed_at)) errors.push('published record requires human approval metadata');
  return errors;
}

export function searchRecords(records, query = '') {
  const needle = normalize(query.trim());
  return records.filter(isPubliclyAvailable)
    .filter((record) => !needle || normalize([record.title, record.summary, ...(record.aliases ?? []), ...(record.tags ?? [])].join(' ')).includes(needle))
    .map(({ id, type, title, summary, aliases = [], tags = [], jurisdiction, updated_at, sources }) => ({
      id, type, title, summary, aliases, tags, jurisdiction, updated_at,
      sources: sources.map(({ title: sourceTitle, url, organization, retrieved_at }) => ({ title: sourceTitle, url, organization, retrieved_at })),
    }));
}

async function loadJson(filePath, fallback) {
  try { return JSON.parse(await readFile(filePath, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT') return fallback; throw error; }
}

async function saveJsonAtomic(filePath, value) {
  const tempPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tempPath, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
  await rename(tempPath, filePath);
}

function sendJson(response, status, payload) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  response.end(JSON.stringify(payload));
}

function setSecurityHeaders(response) {
  response.setHeader('x-content-type-options', 'nosniff');
  response.setHeader('referrer-policy', 'no-referrer');
  response.setHeader('x-frame-options', 'DENY');
  response.setHeader('permissions-policy', 'camera=(), microphone=(), geolocation=()');
  response.setHeader('content-security-policy', "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'");
}

async function readJsonBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw Object.assign(new Error('body_too_large'), { status: 413 });
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw Object.assign(new Error('invalid_json'), { status: 400 }); }
}

function tokenMatches(request, configuredToken) {
  if (!configuredToken) return false;
  const token = (request.headers.authorization ?? '').replace(/^Bearer\s+/i, '');
  const left = Buffer.from(token);
  const right = Buffer.from(configuredToken);
  return left.length === right.length && timingSafeEqual(left, right);
}

function parseAdminReviewers(raw = process.env.ADMIN_REVIEWERS_JSON) {
  if (!raw) return [];
  let reviewers;
  try { reviewers = JSON.parse(raw); } catch { throw new Error('ADMIN_REVIEWERS_JSON must be valid JSON'); }
  if (!Array.isArray(reviewers)) throw new Error('ADMIN_REVIEWERS_JSON must be an array');
  const tokens = new Set();
  for (const reviewer of reviewers) {
    if (!reviewer || typeof reviewer.token !== 'string' || reviewer.token.length < 24) throw new Error('Each reviewer token must be at least 24 characters');
    if (typeof reviewer.name !== 'string' || reviewer.name.trim().length < 2 || reviewer.name.trim().length > 120) throw new Error('Each reviewer must have a valid name');
    if (!REVIEWER_ROLES.has(reviewer.role)) throw new Error('Each reviewer must have a supported role');
    if (tokens.has(reviewer.token)) throw new Error('Reviewer tokens must be unique');
    tokens.add(reviewer.token);
  }
  return reviewers.map(({ token, name, role }) => ({ token, name: name.trim(), role }));
}

function findReviewer(request, reviewers) {
  return reviewers.find((reviewer) => tokenMatches(request, reviewer.token)) ?? null;
}

function validateStoreRecords(records) {
  return Array.isArray(records) && records.every((record) => validateKnowledgeRecord(record).length === 0);
}

export function createAppServer({ dataDir = DEFAULT_DATA_DIR, adminToken = process.env.ADMIN_TOKEN, reviewers = parseAdminReviewers() } = {}) {
  const reviewCredentials = parseAdminReviewers(JSON.stringify(reviewers));
  if (reviewCredentials.some((reviewer) => reviewer.token === adminToken)) throw new Error('Reviewer tokens must differ from ADMIN_TOKEN');
  return createHttpServer(async (request, response) => {
    setSecurityHeaders(response);
    const url = new URL(request.url ?? '/', 'http://localhost');
    const adminPath = url.pathname.startsWith('/api/admin/');
    const reviewer = findReviewer(request, reviewCredentials);
    if (adminPath && !tokenMatches(request, adminToken) && !reviewer) { sendJson(response, 401, { error: 'unauthorized' }); return; }

    if (url.pathname === '/api/admin/session' && request.method === 'GET') {
      sendJson(response, 200, { can_review: Boolean(reviewer), reviewer: reviewer ? { name: reviewer.name, role: reviewer.role } : null });
      return;
    }

    if (url.pathname === '/api/admin/review-queue' && request.method === 'GET') {
      try {
        const queue = await loadJson(path.join(dataDir, 'review-queue.json'), { schema_version: '1.0', records: [] });
        if (!validateStoreRecords(queue.records)) { sendJson(response, 500, { error: 'review_queue_schema_invalid' }); return; }
        const status = url.searchParams.get('status') ?? 'review_required';
        if (!['review_required', 'rejected'].includes(status)) { sendJson(response, 400, { error: 'invalid_review_queue_status' }); return; }
        sendJson(response, 200, { items: queue.records.filter((item) => item.status === status) });
      } catch { sendJson(response, 500, { error: 'review_queue_unavailable' }); }
      return;
    }

    const decisionMatch = url.pathname.match(/^\/api\/admin\/review-queue\/([a-zA-Z0-9._-]+)\/(approve|reject)$/);
    if (decisionMatch && request.method === 'POST') {
      if (!reviewer) { sendJson(response, 403, { error: 'reviewer_credential_required' }); return; }
      let payload;
      try { payload = await readJsonBody(request); } catch (error) { sendJson(response, error.status ?? 400, { error: error.message }); return; }
      const reason = payload && typeof payload === 'object' && typeof payload.reason === 'string' ? payload.reason.trim() : '';
      if (reason.length < 5 || reason.length > 1000) { sendJson(response, 400, { error: 'review_reason_required' }); return; }
      try {
        const queuePath = path.join(dataDir, 'review-queue.json');
        const publicPath = path.join(dataDir, 'published.json');
        const [queue, published] = await Promise.all([loadJson(queuePath, { schema_version: '1.0', records: [] }), loadJson(publicPath, { schema_version: '1.0', records: [] })]);
        const index = queue.records.findIndex((record) => record.id === decisionMatch[1]);
        if (index < 0) { sendJson(response, 404, { error: 'review_item_not_found' }); return; }
        const item = queue.records[index];
        if (item.status !== 'review_required') { sendJson(response, 409, { error: 'invalid_review_state' }); return; }
        if (reviewer.role !== item.review.required_role) { sendJson(response, 403, { error: 'reviewer_role_mismatch', required_role: item.review.required_role }); return; }
        const now = new Date().toISOString();
        if (decisionMatch[2] === 'approve') {
          const candidate = { ...item, status: 'published', updated_at: now, review: { ...item.review, human_approved: true, reviewer: reviewer.name, reviewed_at: now, change_reason: reason } };
          const errors = validateKnowledgeRecord(candidate);
          if (errors.length) { sendJson(response, 422, { error: 'record_schema_invalid', details: errors }); return; }
          const nextPublished = { ...published, records: [...published.records.filter((record) => record.id !== candidate.id), candidate] };
          const nextQueue = { ...queue, records: queue.records.filter((record) => record.id !== candidate.id) };
          await saveJsonAtomic(publicPath, nextPublished);
          await saveJsonAtomic(queuePath, nextQueue);
          sendJson(response, 200, { status: 'published', id: candidate.id, reviewed_at: now });
        } else {
          const rejected = { ...item, status: 'rejected', review: { ...item.review, human_approved: false, reviewer: reviewer.name, reviewed_at: now, change_reason: reason } };
          const errors = validateKnowledgeRecord(rejected);
          if (errors.length) { sendJson(response, 422, { error: 'record_schema_invalid', details: errors }); return; }
          const nextQueue = { ...queue, records: queue.records.map((record, i) => i === index ? rejected : record) };
          await saveJsonAtomic(queuePath, nextQueue);
          sendJson(response, 200, { status: 'rejected', id: rejected.id, reviewed_at: now });
        }
      } catch { sendJson(response, 500, { error: 'review_decision_failed' }); }
      return;
    }

    if (request.method !== 'GET') { response.setHeader('allow', 'GET'); sendJson(response, 405, { error: 'method_not_allowed' }); return; }
    if (url.pathname === '/api/health') {
      try {
        const [published, queue] = await Promise.all([loadJson(path.join(dataDir, 'published.json'), { records: [] }), loadJson(path.join(dataDir, 'review-queue.json'), { records: [] })]);
        sendJson(response, 200, { status: 'ok', published_count: (published.records ?? []).filter(isPubliclyAvailable).length, pending_review_count: (queue.records ?? []).filter((record) => record.status === 'review_required').length, service: 'read-only-knowledge-mvp' });
      } catch { sendJson(response, 500, { error: 'knowledge_store_unavailable' }); }
      return;
    }
    if (url.pathname === '/api/knowledge') {
      const query = url.searchParams.get('q') ?? '';
      if (query.length > MAX_QUERY_LENGTH) { sendJson(response, 400, { error: 'query_too_long', max_length: MAX_QUERY_LENGTH }); return; }
      try {
        const store = await loadJson(path.join(dataDir, 'published.json'), { records: [] });
        const items = searchRecords(store.records ?? [], query);
        sendJson(response, 200, { items, count: items.length });
      } catch { sendJson(response, 500, { error: 'knowledge_store_unavailable' }); }
      return;
    }
    const staticEntry = new Map([...STATIC_FILES].map(([route, [file, type]]) => [route, [file, type]])).get(url.pathname);
    if (staticEntry) {
      try {
        const [fileName, contentType] = staticEntry;
        const content = await readFile(path.join(PUBLIC_DIR, fileName));
        response.writeHead(200, { 'content-type': contentType, 'cache-control': fileName.endsWith('.html') ? 'no-cache' : 'public, max-age=300' });
        response.end(content);
      } catch { sendJson(response, 500, { error: 'static_asset_unavailable' }); }
      return;
    }
    sendJson(response, 404, { error: 'not_found' });
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT ?? 4173);
  const host = process.env.HOST ?? '127.0.0.1';
  const adminToken = process.env.ADMIN_TOKEN;
  if (!adminToken || adminToken.length < 24) {
    console.error('ADMIN_TOKEN is required and must be at least 24 characters; admin server not started.');
    process.exitCode = 1;
  } else {
    const server = createAppServer({ adminToken });
    server.listen(port, host, () => console.log('Web MVP listening on http://' + host + ':' + port));
  }
}
