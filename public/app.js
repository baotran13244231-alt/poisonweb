const form = document.querySelector('#search-form');
const input = document.querySelector('#query');
const results = document.querySelector('#results');
const resultsMeta = document.querySelector('#results-meta');

function textElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.textContent = text;
  return element;
}

function showEmpty(query = '') {
  results.replaceChildren();
  const card = document.createElement('div');
  card.className = 'empty-state';
  card.append(textElement('span', 'empty-star', '✳'));
  const copy = document.createElement('div');
  copy.append(textElement('strong', '', query ? 'Chưa có mục đã duyệt khớp nội dung này.' : 'Thư viện đang chờ review y khoa.'));
  copy.append(textElement('p', '', 'Bản nháp và hướng dẫn chưa được duyệt sẽ không xuất hiện ở đây. Nếu đây là tình huống khẩn cấp, dùng liên kết cấp cứu phía trên.'));
  card.append(copy);
  results.append(card);
}

function renderItems(items, query = '') {
  results.replaceChildren();
  if (!items.length) {
    showEmpty(query);
    resultsMeta.textContent = query ? 'Không tìm thấy hướng dẫn đã duyệt.' : 'Chưa có hướng dẫn nào được duyệt để công khai.';
    return;
  }
  resultsMeta.textContent = items.length + ' mục kiến thức đã duyệt';
  for (const item of items) {
    const card = document.createElement('article');
    card.className = 'result-card';
    card.append(textElement('span', 'result-type', item.type + ' · ' + (item.jurisdiction ?? 'vùng chưa xác định')));
    card.append(textElement('h3', '', item.title));
    card.append(textElement('p', '', item.summary ?? ''));
    const sourceList = document.createElement('div');
    sourceList.className = 'result-sources';
    for (const source of item.sources ?? []) {
      const link = document.createElement('a');
      link.href = source.url;
      link.target = '_blank';
      link.rel = 'noreferrer';
      link.textContent = (source.organization ?? source.title) + ' ↗';
      sourceList.append(link);
    }
    card.append(sourceList);
    results.append(card);
  }
}

async function search(query = '') {
  resultsMeta.textContent = 'Đang tìm…';
  try {
    const response = await fetch('/api/knowledge?q=' + encodeURIComponent(query), { cache: 'no-store' });
    if (!response.ok) throw new Error('search_failed');
    const payload = await response.json();
    renderItems(payload.items, query);
  } catch {
    results.replaceChildren(textElement('p', 'empty-state', 'Không tải được thư viện lúc này. Hãy thử lại sau.'));
    resultsMeta.textContent = 'Lỗi kết nối';
  }
}

form.addEventListener('submit', (event) => {
  event.preventDefault();
  search(input.value.trim());
});
document.querySelectorAll('[data-query]').forEach((button) => {
  button.addEventListener('click', () => { input.value = button.dataset.query; search(input.value); input.focus(); });
});

async function loadHealth() {
  try {
    const response = await fetch('/api/health', { cache: 'no-store' });
    if (!response.ok) throw new Error('health_failed');
    const health = await response.json();
    document.querySelector('#published-count').textContent = health.published_count;
    document.querySelector('#review-count').textContent = health.pending_review_count;
  } catch {
    document.querySelector('#published-count').textContent = '—';
    document.querySelector('#review-count').textContent = '—';
    document.querySelector('#status-description').textContent = 'Không tải được trạng thái thư viện. Nội dung chưa xác nhận sẽ không được hiển thị.';
  }
}
const regionSelect = document.querySelector('#region');
const usContacts = document.querySelector('#us-contacts');
const otherGuidance = document.querySelector('#other-guidance');
regionSelect.addEventListener('change', () => {
  usContacts.hidden = regionSelect.value !== 'US';
  otherGuidance.hidden = regionSelect.value !== 'other';
});
search();
loadHealth();
