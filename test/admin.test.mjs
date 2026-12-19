import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile, readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createAppServer } from '../server.mjs';

const record = {
  id: 'test-review', type: 'first_aid', title: 'Bản ghi chờ duyệt', language: 'vi-VN', jurisdiction: 'VN',
  status: 'review_required', risk_level: 'medium', summary: 'Mô tả kiểm thử đủ dài.',
  claims: [{ id: 'claim-1', text: 'Khẳng định cần nguồn.', source_ids: ['source-1'] }],
  sources: [{ source_id: 'source-1', organization: 'Test Authority', title: 'Test source', url: 'https://example.org/evidence', retrieved_at: '2026-12-19T00:00:00Z' }],
  review: { required_role: 'medical_reviewer', human_approved: false, reviewer: null, reviewed_at: null, change_reason: 'Awaiting review' },
  versioning: { revision: 1, supersedes: null },
};

async function setup(t, queueRecords = [record]) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'lantern-admin-test-'));
  await writeFile(path.join(dataDir, 'published.json'), JSON.stringify({ schema_version: '1.0', records: [] }));
  await writeFile(path.join(dataDir, 'review-queue.json'), JSON.stringify({ schema_version: '1.0', records: queueRecords }));
  const server = createAppServer({ dataDir, adminToken: 'test-admin-token' });
  t.after(async () => { await new Promise((resolve) => server.close(resolve)); await rm(dataDir, { recursive: true, force: true }); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { base: `http://127.0.0.1:${server.address().port}`, dataDir };
}
const auth = { authorization: 'Bearer test-admin-token', 'content-type': 'application/json' };

test('admin queue requires token and returns review queue records', async (t) => {
  const { base } = await setup(t);
  assert.equal((await fetch(base + '/api/admin/review-queue')).status, 401);
  const response = await fetch(base + '/api/admin/review-queue', { headers: auth });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.items[0].id, record.id);
  assert.equal(body.items[0].claims[0].text, record.claims[0].text);
});

test('approve requires reviewer identity and publishes only sourced record', async (t) => {
  const { base, dataDir } = await setup(t);
  const missingReviewer = await fetch(base + `/api/admin/review-queue/${record.id}/approve`, { method: 'POST', headers: auth, body: JSON.stringify({}) });
  assert.equal(missingReviewer.status, 400);
  const response = await fetch(base + `/api/admin/review-queue/${record.id}/approve`, { method: 'POST', headers: auth, body: JSON.stringify({ reviewer: 'Dr Reviewer', reason: 'Reviewed against source' }) });
  assert.equal(response.status, 200);
  const published = JSON.parse(await readFile(path.join(dataDir, 'published.json'), 'utf8'));
  const queue = JSON.parse(await readFile(path.join(dataDir, 'review-queue.json'), 'utf8'));
  assert.equal(published.records.length, 1);
  assert.equal(published.records[0].status, 'published');
  assert.equal(published.records[0].review.human_approved, true);
  assert.equal(published.records[0].review.reviewer, 'Dr Reviewer');
  assert.equal(queue.records.length, 0);
});

test('reject requires reason and keeps record out of public store', async (t) => {
  const { base, dataDir } = await setup(t);
  const missingReason = await fetch(base + `/api/admin/review-queue/${record.id}/reject`, { method: 'POST', headers: auth, body: JSON.stringify({ reviewer: 'Reviewer' }) });
  assert.equal(missingReason.status, 400);
  const response = await fetch(base + `/api/admin/review-queue/${record.id}/reject`, { method: 'POST', headers: auth, body: JSON.stringify({ reviewer: 'Reviewer', reason: 'Evidence insufficient' }) });
  assert.equal(response.status, 200);
  const published = JSON.parse(await readFile(path.join(dataDir, 'published.json'), 'utf8'));
  const queue = JSON.parse(await readFile(path.join(dataDir, 'review-queue.json'), 'utf8'));
  assert.equal(published.records.length, 0);
  assert.equal(queue.records[0].status, 'rejected');
  assert.equal(queue.records[0].review.change_reason, 'Evidence insufficient');
});

test('schema validation rejects malformed review records', async (t) => {
  const { base } = await setup(t, [{ ...record, claims: [{ id: 'orphan-claim', text: 'No citation', source_ids: [] }] }]);
  const response = await fetch(base + '/api/admin/review-queue', { headers: auth });
  assert.equal(response.status, 500);
});
