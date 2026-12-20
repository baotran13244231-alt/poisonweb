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
const rejectedRecord = {
  ...record,
  id: 'test-rejected',
  status: 'rejected',
  review: { ...record.review, human_approved: false, reviewer: 'Dr Reviewer', reviewed_at: '2026-12-19T00:00:00Z', change_reason: 'Evidence insufficient' },
};

async function setup(t, queueRecords = [record], reviewers = [{ token: 'reviewer-token-long-enough-123456789', name: 'Dr Reviewer', role: 'medical_reviewer' }]) {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'lantern-admin-test-'));
  await writeFile(path.join(dataDir, 'published.json'), JSON.stringify({ schema_version: '1.0', records: [] }));
  await writeFile(path.join(dataDir, 'review-queue.json'), JSON.stringify({ schema_version: '1.0', records: queueRecords }));
  const server = createAppServer({ dataDir, adminToken: 'test-admin-token', reviewers });
  t.after(async () => { await new Promise((resolve) => server.close(resolve)); await rm(dataDir, { recursive: true, force: true }); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { base: `http://127.0.0.1:${server.address().port}`, dataDir };
}
const auth = { authorization: 'Bearer test-admin-token', 'content-type': 'application/json' };
const reviewAuth = { authorization: 'Bearer reviewer-token-long-enough-123456789', 'content-type': 'application/json' };

test('admin queue separates pending items from read-only rejected history', async (t) => {
  const { base } = await setup(t, [record, rejectedRecord]);
  assert.equal((await fetch(base + '/api/admin/review-queue')).status, 401);
  const response = await fetch(base + '/api/admin/review-queue', { headers: auth });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.items[0].id, record.id);
  assert.equal(body.items[0].claims[0].text, record.claims[0].text);
  assert.equal(body.items.length, 1);
  const rejectedResponse = await fetch(base + '/api/admin/review-queue?status=rejected', { headers: auth });
  assert.equal(rejectedResponse.status, 200);
  assert.equal((await rejectedResponse.json()).items[0].id, rejectedRecord.id);
  assert.equal((await fetch(base + '/api/admin/review-queue?status=published', { headers: auth })).status, 400);
});

test('review session identity comes from the reviewer credential', async (t) => {
  const { base } = await setup(t);
  const readOnlySession = await fetch(base + '/api/admin/session', { headers: auth });
  assert.deepEqual(await readOnlySession.json(), { can_review: false, reviewer: null });
  const reviewerSession = await fetch(base + '/api/admin/session', { headers: reviewAuth });
  assert.deepEqual(await reviewerSession.json(), { can_review: true, reviewer: { name: 'Dr Reviewer', role: 'medical_reviewer' } });
});

test('approve requires a reviewer credential and publishes only a sourced record', async (t) => {
  const { base, dataDir } = await setup(t);
  const missingReviewerCredential = await fetch(base + '/api/admin/review-queue/' + record.id + '/approve', { method: 'POST', headers: auth, body: JSON.stringify({ reason: 'Checked the evidence' }) });
  assert.equal(missingReviewerCredential.status, 403);
  const missingReason = await fetch(base + '/api/admin/review-queue/' + record.id + '/approve', { method: 'POST', headers: reviewAuth, body: JSON.stringify({}) });
  assert.equal(missingReason.status, 400);
  const nullPayload = await fetch(base + '/api/admin/review-queue/' + record.id + '/approve', { method: 'POST', headers: reviewAuth, body: 'null' });
  assert.equal(nullPayload.status, 400);
  const response = await fetch(base + '/api/admin/review-queue/' + record.id + '/approve', { method: 'POST', headers: reviewAuth, body: JSON.stringify({ reviewer: 'Forged name', reason: 'Reviewed against source' }) });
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
  const missingReason = await fetch(base + '/api/admin/review-queue/' + record.id + '/reject', { method: 'POST', headers: reviewAuth, body: JSON.stringify({}) });
  assert.equal(missingReason.status, 400);
  const response = await fetch(base + '/api/admin/review-queue/' + record.id + '/reject', { method: 'POST', headers: reviewAuth, body: JSON.stringify({ reviewer: 'Forged name', reason: 'Evidence insufficient' }) });
  assert.equal(response.status, 200);
  const published = JSON.parse(await readFile(path.join(dataDir, 'published.json'), 'utf8'));
  const queue = JSON.parse(await readFile(path.join(dataDir, 'review-queue.json'), 'utf8'));
  assert.equal(published.records.length, 0);
  assert.equal(queue.records[0].status, 'rejected');
  assert.equal(queue.records[0].review.change_reason, 'Evidence insufficient');
  const reapprove = await fetch(base + '/api/admin/review-queue/' + record.id + '/approve', { method: 'POST', headers: reviewAuth, body: JSON.stringify({ reason: 'Changed my mind' }) });
  assert.equal(reapprove.status, 409);
});

test('a reviewer must have the role required by the item', async (t) => {
  const { base } = await setup(t, [record], [{ token: 'clinician-token-long-enough-123456789', name: 'Dr Clinician', role: 'clinician' }]);
  const response = await fetch(base + '/api/admin/review-queue/' + record.id + '/approve', { method: 'POST', headers: { authorization: 'Bearer clinician-token-long-enough-123456789', 'content-type': 'application/json' }, body: JSON.stringify({ reason: 'Reviewed against source' }) });
  assert.equal(response.status, 403);
  assert.equal((await response.json()).error, 'reviewer_role_mismatch');
});

test('schema validation rejects malformed review records', async (t) => {
  const { base } = await setup(t, [{ ...record, claims: [{ id: 'orphan-claim', text: 'No citation', source_ids: [] }] }]);
  const response = await fetch(base + '/api/admin/review-queue', { headers: auth });
  assert.equal(response.status, 500);
});

test('schema rejects a pending item carrying a previous approval decision', async (t) => {
  const { base } = await setup(t, [{ ...record, review: { ...record.review, human_approved: true } }]);
  const response = await fetch(base + '/api/admin/review-queue', { headers: auth });
  assert.equal(response.status, 500);
});
