# Quy trình vận hành nền tảng kiến thức y tế

Tài liệu này mô tả workflow cho hai luồng riêng:

1. cập nhật knowledge base về triệu chứng, sơ cứu và phơi nhiễm độc chất;
2. cập nhật cấu hình tính năng của web mà không cần deploy lại toàn bộ ứng dụng.

Pipeline có thể tự động thu thập, chuẩn hóa, kiểm tra, tạo embedding và mở hàng đợi duyệt. Nội dung y tế rủi ro cao không được tự động công khai khi chưa có người duyệt phù hợp.

## 1. Trạng thái của một bản ghi kiến thức

~~~text
source_registered
  -> fetched
  -> parsed
  -> normalized
  -> validated
  -> risk_classified
  -> draft
  -> review_required
  -> approved
  -> published
  -> indexed
  -> superseded

Có thể chuyển sang:
  rejected       từ review_required
  rolled_back    từ published hoặc indexed
  expired        từ published hoặc indexed khi quá hạn
~~~

Trong MVP, trang `/admin` chỉ cho approve/reject mục `review_required`. Mục `rejected` được giữ trong lịch sử chỉ xem; muốn review lại phải tạo revision mới, không thể đổi quyết định cũ thành publish bằng một lần bấm. Danh tính và role đến từ `ADMIN_REVIEWERS_JSON`; `ADMIN_TOKEN` chỉ cho phép xem queue. Quyết định bị từ chối nếu role token không khớp role yêu cầu của record.

Mỗi chuyển trạng thái phải ghi audit_event gồm actor, timestamp, input version, output version, reason và checksum.

## 2. Phân loại rủi ro và quyền duyệt

| Mức | Ví dụ | Quyền duyệt | Tự động publish |
|---|---|---|---|
| high | ngộ độc, cấp cứu, thuốc giải độc, liều lượng, trẻ em | bác sĩ hoặc chuyên gia độc chất | không |
| medium | hướng dẫn sơ cứu theo đường phơi nhiễm | người duyệt y khoa được phân quyền | không |
| low | từ điển thuật ngữ, alias, metadata không điều trị | content reviewer | có thể, sau rule validation |

Nếu bản ghi tăng mức rủi ro sau khi diff, workflow phải quay về review_required.

## 3. Workflow cập nhật kiến thức hằng ngày

~~~mermaid
flowchart TD
    A[Scheduler 02:00 UTC] --> B[Fetch allowlisted sources]
    B --> C[Store raw snapshot + checksum]
    C --> D[Parse RSS/API/PDF/HTML]
    D --> E[Normalize to clinical JSON]
    E --> F[Schema, provenance, duplication checks]
    F --> G[Risk classification + medical safety rules]
    G --> H{Risk level}
    H -->|low| I[Automated publish gate]
    H -->|medium/high| J[Review queue]
    J --> K{Reviewer decision}
    K -->|approve| I
    K -->|reject| L[Rejected + reason]
    I --> M[Create RAG chunks and embeddings]
    M --> N[Update hybrid index]
    N --> O[Post-publish smoke checks]
    O --> P[Published + audit event]
~~~

### Jobs

| Job | Lịch chạy | Đầu vào | Đầu ra |
|---|---|---|---|
| source_sync | hằng ngày, 02:00 UTC | source registry | raw snapshots |
| parse_normalize | sau source_sync | raw snapshots | normalized drafts |
| validate_diff | sau parse_normalize | drafts + previous version | validation report, diff |
| risk_classify | sau validate_diff | diff + policy rules | risk level, required reviewer |
| review_queue | sau risk_classify | medium/high drafts | review tasks |
| publish_gate | theo event approve | approved draft | published record |
| rag_index | sau publish | published record | chunks + embeddings + index update |
| freshness_check | mỗi 6 giờ | source registry + published records | stale-source alerts |
| index_smoke_check | sau rag_index | index + golden queries | pass/fail report |

Nếu một job thất bại, job đó được retry với exponential backoff. Sau số lần retry tối đa, bản ghi dừng ở trạng thái hiện tại và tạo alert; không tự động xóa phiên bản đang chạy.

## 4. Workflow cập nhật tính năng

Feature config tách khỏi medical knowledge để có thể bật/tắt tính năng theo lịch. Config phải được validate, ký và có rollback riêng.

~~~yaml
version: 12
effective_at: 2026-12-20T00:00:00Z
features:
  rag_chat: true
  daily_digest: true
  offline_mode: false
rollout:
  rag_chat: 100
  daily_digest: 50
rollback:
  previous_version: 11
  kill_switch: false
~~~

Luồng xử lý:

~~~text
feature draft -> schema validation -> security validation -> staged rollout
              -> health checks -> full rollout -> archived version
~~~

Feature config không được thay đổi prompt safety, quyền truy cập dữ liệu hoặc policy y tế nếu không qua review riêng.

## 5. Hợp đồng dữ liệu RAG

Mỗi rag_chunk phải truy ngược được về bản ghi và nguồn gốc:

~~~json
{
  "chunk_id": "poisoning-unknown-first-aid-v3",
  "item_id": "poisoning.unknown-substance",
  "section": "first_aid",
  "text": "...",
  "metadata": {
    "locale": "vi-VN",
    "population": "general",
    "urgency": "emergency",
    "risk_level": "high",
    "source_ids": ["source-001"],
    "record_revision": 3,
    "reviewed_at": "2026-12-19T00:00:00Z"
  }
}
~~~

Prompt runtime phải buộc model:

- chỉ dùng context đã truy xuất;
- ưu tiên red_flags và emergency_when;
- trả lời “chưa đủ thông tin” khi không có bằng chứng;
- không tự sinh liều hoặc thuốc giải độc;
- hiển thị source_ids, ngày review và giới hạn thông tin;
- chuyển người dùng sang cấp cứu hoặc trung tâm chống độc khi policy kích hoạt.

## 6. Kiểm tra trước khi publish

- JSON hợp lệ theo schema hiện hành.
- Tất cả claim điều trị có source evidence.
- Không còn placeholder trong phần hiển thị cho người dùng.
- Có reviewer, reviewed_at, risk_level và expires_at.
- Có diff so với phiên bản trước.
- Có test query đại diện cho từng section.
- Không có chunk không truy ngược được về source_id.
- Safety rules không bị thay đổi bởi bản cập nhật dữ liệu.

## 7. Rollback và xử lý sự cố

Rollback phải khôi phục đồng thời:

1. bản ghi JSON public;
2. các RAG chunks và embeddings;
3. trạng thái cache hoặc CDN;
4. feature config nếu sự cố do tính năng mới;
5. audit event kèm lý do rollback.

Sau rollback, hệ thống tạo incident record và khóa tự động publish cho source hoặc rule đang gây lỗi cho đến khi có người xác nhận mở lại.

## 8. Điều kiện nghiệm thu

- Mỗi bản ghi có source, revision, reviewer và audit trail.
- Nội dung high và medium không thể đi thẳng từ fetch tới public.
- Một phiên bản lỗi có thể rollback trong một thao tác.
- Khi nguồn ngoài không truy cập được, phiên bản đang chạy vẫn được giữ nguyên.
- Khi RAG không tìm thấy bằng chứng, model không suy đoán.
- Câu hỏi có dấu hiệu khẩn cấp được ưu tiên trước phần giải thích dài.
- Có alert cho nguồn hỏng, dữ liệu quá hạn, citation thiếu, index lỗi và review backlog tăng cao.

## 9. Checklist để Astra review

1. Các mức risk_level và quyền duyệt đã đủ chưa?
2. Có trường hợp nào có thể tự động publish nội dung y tế nguy hiểm không?
3. Rollback đã khôi phục cả JSON, index và cache chưa?
4. Có thiếu trạng thái hoặc audit event nào trong state machine không?
5. Chính sách khi nguồn ngoài bị xóa hoặc sửa ngược đã rõ chưa?
6. Có cần tách thêm public protocol và clinician-only protocol không?
7. Bộ golden queries nào cần dùng để kiểm tra groundedness và citation coverage?

