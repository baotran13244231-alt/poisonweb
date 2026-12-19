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

Yêu cầu Node.js 20 trở lên. MVP dùng Node.js built-in modules, không cần cài package ngoài.

```bash
npm start
```

- Web tra cứu: `http://127.0.0.1:4173/`
- Admin review: `http://127.0.0.1:4173/admin`
- Admin cần cấu hình `ADMIN_TOKEN` bằng secret môi trường, dài tối thiểu 24 ký tự; thiếu token thì server không khởi động. Ví dụ: `ADMIN_TOKEN='...' npm start`.
- Chạy test: `npm test`
- Kiểm tra dữ liệu theo schema và claim→source: `npm run validate:data`

Admin dùng JSON file, chỉ phù hợp MVP một process trên máy tin cậy. Chưa được expose trực tiếp ra Internet hoặc dùng nhiều instance; production cần HTTPS reverse proxy, secret manager, RBAC/SSO, rate limit và storage giao dịch.

Mọi record y tế phải được reviewer xác nhận trước khi public; bản mẫu đang chờ review nên không xuất hiện trong API tra cứu. Ingestion tự động và RAG chưa được triển khai.
