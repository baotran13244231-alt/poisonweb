# Review workflow nền tảng kiến thức y tế

**Trạng thái:** review thiết kế, chưa có runtime để kiểm thử thực thi. Đây là đánh giá độc lập của em, không phải kết quả từ Astra.

## Kết luận

Bản hiện tại có nền tảng tốt: tách knowledge khỏi feature flags, phân tầng rủi ro, giữ snapshot nguồn, có review queue, kiểm tra sau index và rollback. Tuy nhiên chưa nên dùng làm đặc tả triển khai nguyên trạng. Các điểm cần khóa trước tiên là đường đi publish có thể bỏ qua review, state machine sai thứ tự, và chưa định nghĩa publish/index theo phiên bản nguyên tử.

## Findings cần sửa

### P0 — Gate duyệt chưa fail-closed

`config/knowledge-workflow.yaml` phần `risk_classify` khai báo `next: [publish_gate, review_queue]`, trong khi `publish_gate` nhận `approved_or_low_risk`. Cấu hình không thể hiện rõ medium/high chỉ được sang gate sau khi có quyết định duyệt hợp lệ. Nếu scheduler hiểu danh sách `next` là fan-out, nội dung chưa duyệt có thể chạm publish gate. Ngoài ra, quy định low auto-publish ở YAML xung đột với checklist tài liệu yêu cầu mọi mục có reviewer/reviewed_at.

**Sửa:** chuyển thành nhánh điều kiện rõ ràng; `high/medium -> review_required -> approved/rejected`, chỉ `low` mới sang auto-publish gate. Quy tắc mặc định khi thiếu/không xác định risk là quarantine, không publish. Low auto-publish chỉ áp dụng metadata phi lâm sàng đã allowlist, không áp dụng claim y tế.

### P0 — Thứ tự state bị đảo

Tài liệu vẽ `published -> indexed`, nhưng mô tả sau `index_smoke_check` mới thành `published`. Có thể làm hệ thống public trước khi index kiểm tra đạt, hoặc trạng thái audit không thống nhất.

**Sửa:** `approved -> prepared/index_staged -> smoke_checked -> published/cutover`; chỉ đánh dấu public khi cả artifact và index đã sẵn sàng.

### P1 — Không có tính nguyên tử/nhất quán phiên bản khi phát hành

Rollback liệt kê JSON, chunk, embeddings và cache nhưng không quy định cách tránh người dùng truy vấn trộn phiên bản cũ/mới, hoặc xử lý thất bại giữa nhiều hệ thống.

**Sửa:** tạo immutable release manifest/version; dựng index mới song song, kiểm tra đầy đủ, rồi atomically switch active pointer; mọi truy vấn pin vào một `release_id`. Rollback là chuyển pointer về release trước, sau đó làm sạch bất đồng bộ.

### P1 — Source correction/retraction chưa có chính sách vận hành

Checklist có hỏi nguồn bị xóa/sửa ngược nhưng pipeline không định nghĩa hành động cụ thể. Không được tự xóa lịch sử hoặc âm thầm giữ hướng dẫn đã bị rút lại.

**Sửa:** giữ raw snapshot bất biến; đánh dấu nguồn `withdrawn/superseded`, mở incident/review task; chặn phát hành mới; đánh giá các claim phụ thuộc; nếu có nguy cơ an toàn thì unpublish/cutover ngay về release an toàn, phát cảnh báo và audit đầy đủ.

### P1 — Phân loại risk bằng model và lỗi/không chắc chưa được ràng buộc

Không có rule về model confidence, bất đồng phân loại, prompt injection trong tài liệu nguồn, hoặc dữ liệu trích xuất thiếu. Nội dung nguồn là dữ liệu không tin cậy; không được để chỉ thị trong tài liệu tác động hệ thống.

**Sửa:** rule-based safety floor + classifier; mức rủi ro cao nhất thắng; low chỉ khi rule allowlist chứng minh được, còn bất định/bất đồng thì quarantine. Tách extraction khỏi policy engine; chống prompt injection, ghi model/version/prompt/hash và provenance từng claim.

### P1 — Thiếu kiểm soát phù hợp vùng/ngôn ngữ và khẩn cấp

Các trường locale/urgency có, nhưng chưa khóa jurisdiction, số gọi cấp cứu/trung tâm độc chất đã xác minh, đơn vị đo, đối tượng đặc biệt, hoặc hành vi khi vị trí không biết. Điều này có thể khiến hướng dẫn đúng nơi này nhưng sai nơi khác.

**Sửa:** mọi hướng dẫn lâm sàng phải gắn `jurisdiction`, population, locale, effective/expiry, và nguồn được phê duyệt cho vùng đó. Không suy đoán số điện thoại; khi chưa biết vị trí hiển thị hướng dẫn tìm dịch vụ khẩn cấp tại địa phương và yêu cầu gọi cấp cứu địa phương.

### P2 — Retry/audit/quality gate chưa đủ chính xác

`max_attempts: 3` nhưng danh sách backoff có 3 khoảng chờ, không rõ số lần retry hay tổng attempt. Audit bắt buộc thiếu event id, correlation id, actor type, release id và lý do thay đổi theo claim. Golden query chưa có tiêu chí pass/fail định lượng.

**Sửa:** định nghĩa rõ tổng số attempt; retry chỉ lỗi transient, dead-letter và cảnh báo sau hết hạn; audit append-only. Đặt release gates tối thiểu: schema/provenance 100%, claim clinical có citation 100%, không có critical safety failure; golden-set coverage/groundedness threshold được chủ sở hữu y khoa phê duyệt trước triển khai.

## Các chỉnh sửa đã áp dụng trực tiếp

- Sửa YAML để mô tả nhánh risk fail-closed, state release/cutover, source withdrawal, retry/dead-letter, audit và release manifest.
- Bổ sung phụ lục workflow review vào tài liệu chính: release atomic, provenance theo claim, xử lý source retraction, jurisdiction, safety classifier và quality gates.
- Giữ nội dung hướng tối ưu đột phá ở mức **plan**, không triển khai tính năng/runtime.

## Plan tối ưu đột phá (chỉ plan)

### Evidence Graph + Safety Compiler + Shadow Release

Thay pipeline “tài liệu → chunk → embedding → publish” bằng một luồng biên dịch tri thức có thể kiểm chứng:

1. **Evidence graph:** biểu diễn claim, khuyến nghị, nhóm đối tượng, đường phơi nhiễm, mức khẩn cấp và quan hệ supersedes thành đồ thị; mỗi claim trỏ về đoạn nguồn cụ thể, thời điểm hiệu lực và vùng áp dụng.
2. **Safety compiler:** tạo output cho UI/RAG từ claim đã được duyệt; chặn build nếu claim điều trị thiếu chứng cứ, xung đột nguồn, sai locale/population, thiếu cảnh báo hoặc nguồn hết hạn. LLM chỉ hỗ trợ extraction/soạn nháp, không có quyền publish.
3. **Temporal & jurisdiction-aware retrieval:** truy xuất theo vùng, ngôn ngữ, đối tượng, thời điểm; ưu tiên protocol hiệu lực hiện tại và giữ lịch sử để giải thích câu trả lời đã thay đổi.
4. **Shadow release:** mỗi thay đổi chạy song song trên golden queries và truy vấn ẩn danh đã khử định danh; so sánh citation, recall, cảnh báo, độ trễ và quyết định triage trước khi cutover.
5. **Proof-carrying answers:** mỗi câu trả lời mang theo claim IDs, citations, release ID và mức bao phủ chứng cứ; thiếu bằng chứng thì chỉ trả lời giới hạn an toàn/chuyển tuyến, không tự điền khoảng trống.
6. **Canary + instant rollback:** chuyển active release theo tỷ lệ nhỏ, theo dõi chỉ số safety, rồi tăng dần; safety regression tự động khóa rollout và chuyển pointer về bản trước.

**Lợi ích kỳ vọng:** giảm nguy cơ hallucination do tách claim khỏi prose, phát hiện tác động dây chuyền khi nguồn đổi, phát hành có thể tái lập/audit, và mô hình nhẹ vẫn dùng được vì phần tri thức quan trọng đã được chuẩn hóa và kiểm chứng trước inference.

**Giai đoạn đề xuất:** (A) schema claim/provenance và release manifest; (B) build-time safety checks + golden set; (C) shadow release; (D) retrieval theo vùng/đối tượng/thời gian; (E) canary tự động sau khi có đủ dữ liệu đánh giá. Không nên bắt đầu bằng autonomous publishing cho nội dung lâm sàng.
