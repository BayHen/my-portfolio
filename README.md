# DEVFOLIO

Nền tảng portfolio cá nhân cho lập trình viên Python Backend / Full-stack, viết bằng Next.js. Dữ liệu và đăng nhập quản trị dùng Firebase (Firestore, Auth), ảnh lưu ở Vercel Blob. Các thông tin cá nhân trong mã nguồn hiện là dữ liệu mẫu, không đại diện cho người thật.

Khi chưa đặt `FIREBASE_SERVICE_ACCOUNT`, trang dùng nội dung mẫu trong mã nguồn. Để bật quản trị tại `/admin/login`, tạo project Firebase rồi điền các biến mô tả trong [frontend/.env.example](frontend/.env.example) vào `frontend/.env.local`. Không commit file này.

## Chạy tại máy

Yêu cầu Node.js 20.9 trở lên và npm.

```bash
cd frontend
npm install
cp .env.example .env.local
npm run dev
```

Mở `http://localhost:3000`. Hiện chưa có biến môi trường bắt buộc. Trên PowerShell, có thể dùng `Copy-Item .env.example .env.local`; nếu chính sách thực thi chặn `npm.ps1`, dùng `npm.cmd`.

## Kiểm tra

Chạy trong `frontend/`: `npm run lint`, `npm run typecheck`, `npm run build`, `npm run format:check`, `npm test`, `npm run test:firebase` (trình giả lập, cần Java). Dùng `npm run format` để định dạng mã.

## Cấu trúc

- `frontend/`: ứng dụng Next.js App Router.
- `docs/`: yêu cầu, kiến trúc, lộ trình và quy trình Git.
- `.github/`: workflow CI cho frontend.

Giai đoạn 4 bổ sung chuyển động tiết chế, cấu trúc case study mở rộng và route gửi liên hệ qua Resend. Biểu mẫu chỉ bật khi máy chủ có cấu hình thật; việc phát thư chưa được xác minh. Xem [yêu cầu](docs/requirements.md), [kiến trúc](docs/architecture.md), [hệ thống thiết kế](docs/design-system.md), [trang công khai](docs/public-pages.md), [hướng dẫn Giai đoạn 4](docs/phase4.md), [lộ trình](docs/roadmap.md) và [quy trình Git](docs/git-workflow.md).
