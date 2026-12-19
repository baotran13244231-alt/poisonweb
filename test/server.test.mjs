import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createAppServer, isPubliclyAvailable, searchRecords } from '../server.mjs';

const approved = {
  id: 'test-approved', type: 'first_aid', title: 'Hướng dẫn kiểm thử', summary: 'Nội dung thử nghiệm', aliases: ['kiem thu'], status: 'published', jurisdiction: 'US', updated_at: '2026-12-19T00:00:00Z',
  review: { human_approved: true, reviewer: 'Test Reviewer', reviewed_at: '2026-12-19T00:00:00Z' },
  sources: [{ title: 'Authority', organization: 'Authority', url: 'https://example.org/source', retrieved_at: '2026-12-19T00:00:00Z' }],
};

test('public search excludes drafts and records without reviewer/source evidence', () => {
  const draft = { ...approved, id: 'draft', status: 'review_required' };
  const unreviewed = { ...approved, id: 'unreviewed', review: { human_approved: false } };
  assert.equal(isPubliclyAvailable(approved), true);
  assert.equal(isPubliclyAvailable(draft), false);
  assert.equal(isPubliclyAvailable(unreviewed), false);
  assert.deepEqual(searchRecords([approved, draft, unreviewed], 'huong dan').map((item) => item.id), ['test-approved']);
});

test('HTTP API exposes only approved records and hides the review queue body', async (t) => {
  const dataDir = await mkdtemp(path.join(os.tmpdir(), 'lantern-test-'));
  await writeFile(path.join(dataDir, 'published.json'), JSON.stringify({ records: [approved, { ...approved, id: 'draft', status: 'review_required' }] }));
  await writeFile(path.join(dataDir, 'review-queue.json'), JSON.stringify({ records: [{ id: 'private-draft', status: 'review_required', secret: 'hidden' }] }));
  const server = createAppServer({ dataDir });
  t.after(async () => { await new Promise((resolve) => server.close(resolve)); await rm(dataDir, { recursive: true, force: true }); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;

  const searchResponse = await fetch(base + '/api/knowledge?q=kiem%20thu');
  const searchPayload = await searchResponse.json();
  assert.equal(searchResponse.status, 200);
  assert.deepEqual(searchPayload.items.map((item) => item.id), ['test-approved']);
  assert.equal(searchResponse.headers.get('cache-control'), 'no-store');
  const healthPayload = await fetch(base + '/api/health').then((response) => response.json());
  assert.equal(healthPayload.published_count, 1);
  assert.equal(healthPayload.pending_review_count, 1);
  const tooLong = await fetch(base + '/api/knowledge?q=' + 'x'.repeat(121));
  assert.equal(tooLong.status, 400);
  const hidden = await fetch(base + '/api/review-queue');
  assert.equal(hidden.status, 404);
});
