const tokenInput = document.querySelector('#token');
const connectButton = document.querySelector('#connect');
const authError = document.querySelector('#auth-error');
const queue = document.querySelector('#queue');
const queueState = document.querySelector('#queue-state');
let token = '';
const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

async function api(path, options = {}) {
  const response = await fetch(path, { ...options, headers: { authorization: `Bearer ${token}`, ...(options.body ? { 'content-type': 'application/json' } : {}), ...options.headers }, cache: 'no-store' });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error ?? `request_failed_${response.status}`);
  return body;
}

function render(items) {
  queue.replaceChildren();
  if (!items.length) {
    queue.append(el('p', 'empty', 'Không có mục nào cần xử lý.'));
    return;
  }
  for (const item of items) {
    const card = el('article', 'review-card');
    const heading = el('div', 'card-heading');
    heading.append(el('span', 'risk', `RỦI RO ${item.risk_level}`), el('code', '', item.id));
    card.append(heading, el('h2', '', item.title), el('p', 'summary', item.summary));
    const facts = el('dl', 'facts');
    for (const [label, value] of [['Loại', item.type], ['Ngôn ngữ', item.language], ['Khu vực', item.jurisdiction], ['Vai trò yêu cầu', item.review?.required_role]]) {
      facts.append(el('dt', '', label), el('dd', '', value ?? 'Chưa khai báo'));
    }
    card.append(facts, el('h3', '', 'Claims cần đối chiếu'));
    for (const claim of item.claims ?? []) {
      const claimBox = el('div', 'claim');
      claimBox.append(el('p', '', claim.text));
      const sourceIds = new Set(claim.source_ids ?? []);
      for (const source of item.sources ?? []) if (sourceIds.has(source.source_id)) {
        const link = el('a', '', `${source.organization}: ${source.title} ↗`);
        link.href = source.url;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        claimBox.append(link);
      }
      card.append(claimBox);
    }
    card.append(el('h3', '', 'Nguồn đã khai báo'));
    for (const source of item.sources ?? []) {
      const link = el('a', 'source', `${source.organization} — ${source.title} · lấy lúc ${source.retrieved_at}`);
      link.href = source.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      card.append(link);
    }
    const form = el('form', 'decision-form');
    const reviewerLabel = el('label', '', 'Tên người duyệt');
    const reviewer = el('input'); reviewer.required = true; reviewer.minLength = 2; reviewer.maxLength = 120; reviewer.placeholder = 'Tên reviewer';
    reviewerLabel.append(reviewer);
    const reasonLabel = el('label', '', 'Nhận xét / căn cứ quyết định');
    const reason = el('textarea'); reason.required = true; reason.minLength = 5; reason.maxLength = 1000; reason.placeholder = 'Ghi ngắn gọn việc đã đối chiếu và lý do quyết định';
    reasonLabel.append(reason);
    const actions = el('div', 'actions');
    const approve = el('button', 'approve', 'Duyệt & xuất bản'); approve.type = 'button';
    const reject = el('button', 'reject', 'Từ chối'); reject.type = 'button';
    async function decide(decision) {
      if (!form.reportValidity()) return;
      approve.disabled = true; reject.disabled = true;
      try {
        await api(`/api/admin/review-queue/${encodeURIComponent(item.id)}/${decision}`, { method: 'POST', body: JSON.stringify({ reviewer: reviewer.value, reason: reason.value }) });
        await loadQueue();
      } catch (error) { queueState.textContent = `Không lưu được quyết định: ${error.message}`; approve.disabled = false; reject.disabled = false; }
    }
    approve.addEventListener('click', () => decide('approve'));
    reject.addEventListener('click', () => decide('reject'));
    actions.append(approve, reject); form.append(reviewerLabel, reasonLabel, actions); card.append(form); queue.append(card);
  }
}

async function loadQueue() {
  queueState.textContent = 'Đang tải hàng đợi…';
  try {
    const result = await api('/api/admin/review-queue');
    render(result.items);
    queueState.textContent = `${result.items.length} mục trong hàng đợi review.`;
  } catch (error) {
    queue.replaceChildren();
    queueState.textContent = error.message === 'unauthorized' ? 'Token không đúng hoặc chưa được cấp quyền.' : `Không tải được queue: ${error.message}`;
  }
}

connectButton.addEventListener('click', async () => {
  token = tokenInput.value;
  authError.textContent = '';
  try { await loadQueue(); document.querySelector('#auth-panel').classList.add('connected'); }
  catch { token = ''; authError.textContent = 'Không thể xác thực.'; }
});
tokenInput.addEventListener('keydown', (event) => { if (event.key === 'Enter') connectButton.click(); });
