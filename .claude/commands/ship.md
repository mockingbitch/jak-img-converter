---
description: Chốt một tính năng — chạy cổng chất lượng, rà đặc tả bằng spec-reviewer, kiểm bất biến, rồi tổng kết Definition of Done
argument-hint: "[tên tính năng]"
allowed-tools: Bash, Read, Grep, Glob, Agent
---

Chốt hoàn thành tính năng: **$ARGUMENTS**

Thực hiện theo thứ tự, không bỏ bước:

1. **Diff hiện trạng:** liệt kê file đã thay đổi (`git status`, `git diff --stat` nếu là git repo).
2. **Cổng chất lượng:** chạy như lệnh `/check` (typecheck, lint, fmt, clippy, test). Sửa lỗi nhỏ tại chỗ.
3. **Rà đặc tả:** giao cho agent `spec-reviewer` rà diff so với `docs/` và 6 bất biến trong CLAUDE.md. Chờ báo cáo.
4. **Kiểm chứng runtime:** nếu thay đổi có mặt runtime, gọi skill `/verify` hoặc chạy `npm run tauri dev` để xác nhận luồng thực tế hoạt động.
5. **Test cho logic mới:** xác nhận thuật toán/logic mới có test (nếu thiếu, giao `pixelforge-tester`).
6. **Tổng kết Definition of Done** (CLAUDE.md mục 7): checklist PASS/FAIL từng mục. Nêu rõ blocker nếu còn. KHÔNG kết luận "xong" khi còn FAIL hoặc bất biến bị vi phạm.

Không tự commit/push trừ khi người dùng yêu cầu.
