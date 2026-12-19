import { readFile } from 'node:fs/promises';
import { isPubliclyAvailable, validateKnowledgeRecord } from '../server.mjs';

const publishedPath = new URL('../data/published.json', import.meta.url);
const queuePath = new URL('../data/review-queue.json', import.meta.url);
function assert(condition, message) { if (!condition) throw new Error(message); }

const [publishedStore, queueStore] = await Promise.all([
  readFile(publishedPath, 'utf8').then(JSON.parse),
  readFile(queuePath, 'utf8').then(JSON.parse),
]);
assert(publishedStore.schema_version === '1.0', 'Unsupported published store schema_version');
assert(Array.isArray(publishedStore.records), 'published.records must be an array');
assert(Array.isArray(queueStore.records), 'review-queue.records must be an array');
const ids = new Set();
for (const record of [...publishedStore.records, ...queueStore.records]) {
  assert(record.id && !ids.has(record.id), 'Missing or duplicate record id: ' + (record.id ?? '(empty)'));
  ids.add(record.id);
  assert(['symptom', 'poisoning', 'first_aid', 'emergency', 'medication'].includes(record.type), record.id + ': unknown type');
  assert(['draft', 'review_required', 'approved', 'published', 'rejected'].includes(record.status), record.id + ': unknown status');
  const schemaErrors = validateKnowledgeRecord(record);
  assert(schemaErrors.length === 0, record.id + ': schema errors: ' + schemaErrors.join('; '));
  assert(['low', 'medium', 'high', 'critical'].includes(record.risk_level), record.id + ': missing or invalid risk level');
  assert(Array.isArray(record.sources) && record.sources.length > 0, record.id + ': at least one source is required');
  for (const source of record.sources) {
    assert(source.source_id && source.title && source.organization, record.id + ': incomplete source metadata');
    assert(typeof source.url === 'string' && source.url.startsWith('https://'), record.id + ': source must use HTTPS');
  }
  if (record.status === 'published') assert(isPubliclyAvailable(record), record.id + ': published record lacks approval, review timestamp, or source citation');
  if (record.status === 'review_required' && ['high', 'critical', 'medium'].includes(record.risk_level)) {
    assert(record.review?.human_approved !== true || (record.review.reviewer && record.review.reviewed_at), record.id + ': approval metadata is incomplete');
  }
  for (const claim of record.claims ?? []) {
    assert(claim.id && claim.text && Array.isArray(claim.source_ids) && claim.source_ids.length > 0, record.id + ': every claim must cite source ids');
    assert(claim.source_ids.every((sourceId) => record.sources.some((source) => source.source_id === sourceId)), record.id + ': claim references an unknown source');
  }
}
assert(publishedStore.records.every(isPubliclyAvailable), 'Published store may contain only public, reviewed records');
assert(queueStore.records.every((record) => record.status !== 'published'), 'Review queue cannot contain published records');
console.log('Data valid: ' + publishedStore.records.length + ' published records; ' + queueStore.records.length + ' pending review.');
