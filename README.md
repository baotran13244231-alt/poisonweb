# Web App

Nơi lưu các ứng dụng web, frontend/backend prototype và dịch vụ nhỏ.

## Bắt đầu

- Đặt source code trong thư mục này.
- Ghi lệnh chạy và biến môi trường cần thiết vào README.
- Không commit secret hoặc file `.env` thật.

## Tài liệu workflow

- [Workflow cập nhật kiến thức và tính năng](docs/knowledge-platform-workflow.md)
- [Cấu hình workflow](config/knowledge-workflow.yaml)
- [Checklist để Astra review](docs/knowledge-platform-workflow.md#9-checklist-để-astra-review)
- [Review độc lập và đề xuất tối ưu](docs/workflow-review.md)

## Chạy MVP

Yêu cầu Node.js 20.12 trở lên. MVP dùng Node.js built-in modules, không cần cài package ngoài.

```bash
npm start
```

- Web tra cứu: `http://127.0.0.1:4173/`
- Admin review: `http://127.0.0.1:4173/admin`
- Admin chỉ đưa `review_required` vào hàng chờ thao tác; `rejected` nằm trong lịch sử chỉ xem và API chặn duyệt lại trực tiếp. Muốn review lại cần tạo revision mới; MVP chưa có màn hình gửi lại bản sửa.
- Admin cần cấu hình `ADMIN_TOKEN` bằng secret môi trường, dài tối thiểu 24 ký tự; thiếu token thì server không khởi động. Khi chạy local/cloud checkout, có thể lưu trong file `.env.local` (đã bị Git bỏ qua); server tự nạp file này khi chạy `npm start`. Token này cho phép xem queue ở chế độ chỉ xem.
- Để approve/reject, cấu hình thêm `ADMIN_REVIEWERS_JSON` bằng JSON array gồm token riêng (tối thiểu 24 ký tự), tên và role (`clinician`, `medical_reviewer` hoặc `content_reviewer`). Role của token phải khớp chính xác `review.required_role` của record; tên reviewer được lấy từ cấu hình server, không nhập tự do trên trang. Không đưa token thật vào Git.
- Chạy test: `npm test`
- Kiểm tra dữ liệu theo schema và claim→source: `npm run validate:data`

Admin dùng JSON file, chỉ phù hợp MVP một process trên máy tin cậy. Chưa được expose trực tiếp ra Internet hoặc dùng nhiều instance; production cần HTTPS reverse proxy, secret manager, RBAC/SSO, rate limit và storage giao dịch.

Mọi record y tế phải được reviewer xác nhận trước khi public; bản mẫu đang chờ review nên không xuất hiện trong API tra cứu. Ingestion tự động và RAG chưa được triển khai.
