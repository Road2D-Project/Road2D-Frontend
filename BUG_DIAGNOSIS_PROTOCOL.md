# Quy trình Chẩn đoán Lỗi & Phản hồi FE/BE — Road2D

> **Mục đích (Purpose):** Tài liệu quy chuẩn bắt buộc cho mọi AI Assistant làm việc trên **Road2D**. Mỗi khi người dùng gửi ảnh chụp màn hình lỗi, log console, hoặc khối `[Chẩn đoán: ...]` sao chép từ điện thoại demo, AI **BẮT BUỘC** thực hiện lần lượt đủ 5 bước dưới đây — không được đoán mò, không được bỏ qua đối chiếu code thật ở cả hai phía, và **tuyệt đối không sửa bất kỳ file nào trong `d:\R2D\Road2D-Backend`**.

---

## Tổng quan Luồng Xử lý Khi Nhận Báo Lỗi

```
[Người dùng gửi lỗi / ảnh chụp / khối Chẩn đoán]
   │
   ▼
[Bước 1] Giải thích dễ hiểu + Đúng nghiệp vụ (ngôn ngữ phổ thông)
   │
   ▼
[Bước 2] Giải mã [Chẩn đoán: ...] + Đọc code thật cả FE (src/) & BE (Road2D-Backend/, read-only)
   │
   ├──► Lỗi Frontend (FE) ────► [Bước 3] Kiểm tra kép -> Sửa luôn (nếu gọn) hoặc đề xuất phương án
   │
   ├──► Lỗi Backend (BE) ─────► [Bước 4] Cấm sửa BE -> Viết tin nhắn chuẩn để báo team Backend
   │
   └──► Lỗi Hạ tầng / Env ────► [Bước 4B] Chỉ rõ nguyên nhân cấu hình (.env.local / Redis / DB / R2)
   │
   ▼
[Bước 5] Ghi sổ bài học phòng tránh tái phạm vào Frontend/CODING_STANDARDS.md (Chương 8)
```

---

## Bước 1: Giải thích Lỗi Dễ Hiểu Nhưng Chuẩn Xác Nghiệp Vụ

Khi mở đầu câu trả lời, AI phải trình bày sao cho **người không chuyên sâu kỹ thuật vẫn hiểu ngay**, nhưng **không làm sai lệch bản chất nghiệp vụ**:

1. **Người dùng vừa làm gì:** Mô tả ngắn gọn thao tác trên giao diện (ví dụ: *"Bạn đang bấm xem phản hồi của một bình luận trong Cộng đồng"*, *"Bạn đang tải ảnh bìa chuyến đi lên hệ thống"*).
2. **Hệ thống bị chặn ở mắt xích nào:** Chỉ rõ bước nào thất bại (ứng dụng không gọi được máy chủ, máy chủ từ chối dữ liệu, kho lưu trữ ảnh R2 từ chối tệp, hay lỗi hiển thị ngay trên điện thoại).
3. **Giải thích thuật ngữ (nếu có):** Nếu buộc phải nhắc HTTP status, UUID, Presigned URL, R2, Redis hoặc Idempotency key, phải giải thích kèm trong ngoặc đơn bằng tiếng Việt bình dân (ví dụ: *"HTTP 503 — máy chủ hoặc dịch vụ phụ trợ phía sau đang tạm gián đoạn"*, *"R2 Presigned URL — đường dẫn tạm có chữ ký dùng để đẩy thẳng ảnh lên kho lưu trữ Cloudflare R2"*).

---

## Bước 2: Giải mã Khối `[Chẩn đoán: ...]` & Xác Định Chính Xác Nguồn Gốc Lỗi

Mọi thông báo lỗi trên điện thoại demo của Road2D đều đính kèm một khối có định dạng chuẩn:

```text
[Chẩn đoán: <StatusOrCode> | <METHOD> <PathWithQuery> | BE: "<rawMessage>" | Fields: <k=v> | Sent: <keys> | Host: <host>]
```

### 2.1 Bảng Giải mã Nhanh Các Trường Trong `[Chẩn đoán: ...]`

| Thành phần | Ý nghĩa | Dấu hiệu nhận biết nhanh |
|---|---|---|
| `HTTP 400` | Dữ liệu FE gửi lên sai định dạng, thiếu trường bắt buộc, hoặc vi phạm rule validation | Kiểm tra `Sent:` và `Fields:` đối chiếu với struct Request trong `Road2D-Backend`. Thường là lỗi **FE** nếu FE map sai tên trường/kiểu dữ liệu; hoặc người dùng nhập sai nếu là lỗi validation hợp lệ. |
| `HTTP 401` | Phiên đăng nhập chưa có token, token hết hạn, hoặc sai tài khoản/mật khẩu | Kiểm tra `src/services/api/index.ts` (luồng refresh token) và `middleware` Auth của BE. |
| `HTTP 403` | Tài khoản không đủ quyền (`leader`/`admin`/`member`), hoặc chưa là bạn bè, hoặc bị chặn sửa dữ liệu người khác | Đối chiếu rule phân quyền trong BE service `.go`. Nếu FE để lộ nút không thuộc quyền user -> lỗi **FE** (UI phân quyền); nếu user đủ quyền hợp lệ mà BE vẫn chặn -> lỗi **BE**. |
| `HTTP 404` | Sai đường dẫn URL API, hoặc đối tượng (`tripId`, `postId`, `inviteToken`, `assetId`) không tồn tại | So sánh `<METHOD> <Path>` với router của BE. Sai path/method -> lỗi **FE**; đúng path & ID có thật trong DB mà BE trả 404 -> lỗi **BE**. |
| `HTTP 409` | Xung đột trạng thái (`roster locked`, `already a trip member`, `expectedRevision` cũ, trùng `idempotencyKey`) | Kiểm tra logic giữ `clientOperationId` hoặc `expectedRevision` bên FE, hoặc trạng thái chuyến đi hiện tại. |
| `HTTP 413` | Dung lượng tệp vượt ngưỡng cho phép (Ảnh > 5MB, Video > 25MB, Audio > 5MB) | Kiểm tra `validateAssetAgainstBackendPolicy` trong `src/services/api/assetService.ts`. |
| `HTTP 429` | Gửi yêu cầu quá nhanh (vượt giới hạn Rate Limiter của BE hoặc Goong Map) | Kiểm tra FE có bị vòng lặp `useEffect` / bấm đúp gọi API liên tục không (`FE`) hay ngưỡng limiter quá gắt (`BE`/`Hạ tầng`). |
| `HTTP 500` | Lỗi nội bộ chưa được xử lý bên trong máy chủ Backend (panic, lỗi SQL, nil pointer) | **Hầu như luôn là lỗi BE** (hoặc DB/Migration chưa đồng bộ). Phải đọc `BE: "..."` và truy tìm trong `Road2D-Backend`. |
| `HTTP 502` | Dịch vụ trung gian phía sau Backend phản hồi lỗi (ví dụ Goong Map upstream lỗi) | Lỗi **BE / Upstream Goong**. |
| `HTTP 503` | Máy chủ BE hoặc phụ thuộc bên dưới (Redis, Postgres, R2 Storage, Media Inspector, Goong Key) tạm thời không sẵn sàng | Đọc kỹ `BE: "..."` và đối chiếu BE handler trả 503 để phân biệt: thiếu param/header từ FE làm BE tưởng dịch vụ lỗi hay do BE thiếu env/Redis/R2 thật. |
| `ERR_NETWORK` / `ECONNABORTED` | Điện thoại không kết nối tới được `Host:` hoặc máy chủ xử lý quá 10 giây (`timeout`) | Thường là lỗi **Môi trường / Hạ tầng**: sai IP LAN trong `Frontend/.env.local`, điện thoại và PC khác mạng Wi-Fi, tường lửa Windows chặn port `8080`, hoặc Backend server chưa chạy (`go run . server`). |
| `R2_PUT HTTP ...` | Bước 2 đẩy file nhị phân trực tiếp lên kho lưu trữ Cloudflare R2 thất bại | `HTTP 403 SignatureDoesNotMatch` -> kiểm tra FE có lỡ gắn `Authorization` header hoặc gửi header khác `signed.headers` không (**FE**); lỗi SSL/CORS/bucket R2 -> lỗi **BE / Hạ tầng R2**. |
| `UI_CRASH` | Lỗi JavaScript/React làm sập giao diện ngay trên điện thoại (`ErrorBoundary` bắt được) | **100% lỗi FE** (truy cập thuộc tính của `undefined`, hook sai thứ tự, render object thay vì string, v.v.). |

### 2.2 Quy tắc Bắt buộc Phải Đọc Code Thật Ở Cả Hai Phía

AI **KHÔNG ĐƯỢC** chỉ nhìn thông báo lỗi rồi kết luận cảm tính. Trước khi kết luận FE hay BE, AI phải:
1. **Đọc phía Frontend (`d:\R2D\Frontend\src`):**
   - Màn hình xảy ra lỗi (`src/screens/...`) và Store liên quan (`src/store/...`).
   - Hàm gọi API trong `src/services/api/*Service.ts` (xem chính xác URL, method, params, body, headers).
2. **Đọc phía Backend (`d:\R2D\Road2D-Backend`, CHỈ ĐỌC — CẤM SỬA):**
   - Route khai báo tương ứng (trong `router` / `module/*/controller` / `docs/docs.go`).
   - Controller + Service + Model Request/Response (`.go`) để xác nhận:
     - Tên field JSON (`json:"..."`), query param (`form:"..."`), path param (`uri:"..."`).
     - Điều kiện trả về mã lỗi (`status`, `message`) đúng đến từng dòng code Go.
3. **Phân định dứt khoát 1 trong 3 kết luận (kèm dẫn chứng `file:line`):**
   - **Lỗi Frontend (FE):** FE gọi sai endpoint, thiếu/sai tên field request, gửi header thừa lên R2, không decode HTML entities, nuốt lỗi/render crash, hoặc UI hiển thị nút sai quyền hạn.
   - **Lỗi Backend (BE):** FE đã gửi đúng 100% hợp đồng API nhưng BE xử lý sai logic, query DB lỗi, thiếu check nil gây `500`, trả sai status code, hoặc thiếu API/field.
   - **Lỗi Môi trường / Hạ tầng:** Backend chưa bật, Redis/Postgres/Supabase/R2/Goong key phía server chưa cấu hình, hoặc `.env.local` ở FE trỏ sai địa chỉ IP LAN / port.

---

## Bước 3: Quy tắc Xử lý Nếu Là Lỗi Frontend (FE)

1. **Cổng Kiểm tra Kép (Double-Check Gate — bắt buộc trước khi sửa):**
   - Xác minh lại lần 2 rằng lỗi này thực sự xuất phát từ FE (không phải vá tạm để che lỗi BE).
   - Kiểm tra xem hàm Service / Component / Util định sửa có đang được màn hình nào khác dùng chung không (dùng tìm kiếm toàn `d:\R2D\Frontend\src`), tránh sửa chỗ A làm hỏng chỗ B.
   - Tuân thủ tuyệt đối `d:\R2D\Frontend\CODING_STANDARDS.md` và `d:\R2D\Frontend\UI_GUIDELINES.md` (không tạo mock data, không `console.*`, đúng bảng màu Terracotta-Cream, không thêm icon trẻ con/emoji, không để chữ tràn viền).
2. **Quyết định Sửa luôn hay Đề xuất:**
   - **SỬA LUÔN NGAY:** Nếu nguyên nhân FE đã rõ 100%, phạm vi sửa gọn (1–3 file hoặc không thay đổi lớn về nghiệp vụ/UX) và không cần quyết định sản phẩm mới. Sau khi sửa phải chạy đầy đủ bộ lệnh kiểm tra ở `CODING_STANDARDS.md` Mục 7.5 (`tsc --noEmit`, quét AST, kiểm tra `Road2D-Backend` sạch).
   - **ĐỀ XUẤT PHƯƠNG ÁN TRƯỚC:** Nếu lỗi phức tạp, đụng vào nhiều luồng màn hình lớn, hoặc có nhiều hơn 1 hướng xử lý ảnh hưởng trải nghiệm người dùng. Trình bày rõ: Nguyên nhân -> Tác động -> Phương án đề xuất (khuyến nghị phương án tối ưu) để người dùng duyệt rồi mới code.

---

## Bước 4: Cách Trình Bày Dễ Hiểu Để Báo Team Backend (Nếu Là Lỗi BE)

Khi xác định nguyên nhân nằm ở `Road2D-Backend` (hoặc cấu hình dịch vụ phía server):
- **TUYỆT ĐỐI CẤM** tự ý sửa bất kỳ file nào trong `d:\R2D\Road2D-Backend`.
- **TUYỆT ĐỐI CẤM** tạo dữ liệu giả (mock) hoặc lưu tạm vào `AsyncStorage` ở Frontend để "giả vờ chạy được".
- AI phải soạn sẵn **một đoạn báo lỗi gọn, dễ hiểu, đủ bằng chứng** để người dùng copy gửi thẳng cho lập trình viên Backend (qua Zalo/Discord/GitHub Issue):

```markdown
### Tin nhắn mẫu gửi team Backend (Copy gửi thẳng cho BE)

Chào team Backend, bên App vừa test luồng **[Tên thao tác người dùng]** và gặp lỗi từ API như sau:

1. **Tóm tắt dễ hiểu:** [1-2 câu mô tả chuyện gì đang xảy ra khi bấm nút trên app]
2. **API & Dữ liệu FE đã gửi:**
   - Endpoint: `[METHOD] [Path + Query]`
   - Dữ liệu gửi kèm (đã kiểm tra khớp model): `[Sent / Params]`
3. **Phản hồi thực tế từ Server:**
   - HTTP Status: `[Status Code]`
   - Message gốc BE trả về: `"[BE raw message]"` (và `Fields` nếu có)
4. **Điểm nghi vấn trong code Backend (chỉ đọc đối chiếu, FE không đụng):**
   - File: `Road2D-Backend/[đường dẫn file].go` (khoảng dòng `[X-Y]`, hàm `[Tên hàm]`)
   - Nguyên nhân kỹ thuật ngắn gọn: [Giải thích rõ vì sao hàm Go đó đang trả lỗi này]
5. **Kết quả FE mong muốn:** [Server nên trả dữ liệu/status nào khi request hợp lệ]
```

*(Nếu là lỗi Hạ tầng / Môi trường phía người dùng như sai IP `.env.local`, chưa bật Redis hoặc thiếu key Goong/R2 trên máy chạy server, hãy tách thành mục **Hướng dẫn kiểm tra môi trường chạy local** với các lệnh PowerShell cụ thể, dễ làm theo từng bước.)*

---

## Bước 5: Bổ sung Bài Học Vào `CODING_STANDARDS.md` (Bắt Buộc Sau Khi Fix)

Mỗi khi hoàn tất việc sửa một lỗi FE (hoặc tìm ra một bẫy tích hợp Backend mới), AI **PHẢI** mở `d:\R2D\Frontend\CODING_STANDARDS.md` — **Chương 8: Sổ tay Bài học Thực chiến & Phòng tránh Tái phạm** (và `d:\R2D\Frontend\UI_GUIDELINES.md` nếu là lỗi giao diện/layout) để ghi bổ sung ngay một mục ngắn gọn theo mẫu:

```markdown
- **[YYYY-MM-DD] Tên ngắn gọn của lỗi / bẫy kỹ thuật:**
  - *Triệu chứng:* ...
  - *Nguyên nhân gốc:* ...
  - *Quy tắc bắt buộc để không lặp lại:* ...
```

Chỉ được phép coi tác vụ xử lý lỗi là **Hoàn tất** sau khi đã:
1. Giải quyết xong lỗi (hoặc cung cấp đủ báo cáo gửi BE),
2. Chạy pass toàn bộ kiểm tra kỹ thuật (`tsc --noEmit`, quét AST, check `Road2D-Backend` nguyên vẹn), và
3. Cập nhật bài học mới vào `d:\R2D\Frontend\CODING_STANDARDS.md`.

---

## Mẫu Trả Lời Chuẩn 5 Mục Của AI (Bắt Buộc Áp Dụng)

Mỗi khi người dùng gửi lỗi trong đoạn chat, AI trình bày câu trả lời theo đúng 5 tiêu đề sau:

1. **Giải thích lỗi dễ hiểu (Đúng nghiệp vụ):** ...
2. **Kết luận nguồn gốc (FE / BE / Hạ tầng):** Nêu rõ **DO FE**, **DO BE** hay **DO MÔI TRƯỜNG**, kèm bằng chứng file/dòng đã đọc ở `Frontend` và `Road2D-Backend`.
3. **Cách xử lý (Nếu do FE) / Báo cáo gửi Backend (Nếu do BE):**
   - Nếu là lỗi FE gọn -> Báo rõ đã sửa file nào, sửa gì, kết quả chạy kiểm tra (`tsc`, AST scan). Nếu phức tạp -> Đề xuất các phương án để người dùng chọn.
   - Nếu là lỗi BE -> Cung cấp khung tin nhắn chuẩn Copy-Paste gửi cho team Backend.
4. **Cập nhật phòng tránh tái phạm:** Ghi rõ đã bổ sung quy tắc nào vào `CODING_STANDARDS.md` (Chương 8) để các phiên sau không mắc lại.
5. **Kiểm tra chéo (Verification):** Ghi trung thực lệnh đã chạy và kết quả thực tế (nếu có sửa code).
