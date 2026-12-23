# Tổng hợp lỗi Backend & các API / Query Param đang thiếu

> **Mục đích:** Tài liệu tổng hợp bằng chứng kỹ thuật (dễ hiểu, có case tái hiện cụ thể) để gửi team Backend xử lý, thống nhất contract giữa Frontend và Backend.  
> **Phạm vi đối chiếu:** `Road2D-Backend` (commit `ea9f33f`, chỉ đọc đối chiếu — không chỉnh sửa mã nguồn Backend).  
> **Cập nhật lần cuối:** 24/12/2026

## Tóm tắt nhanh

| Nhóm | Mức độ | Vấn đề | Vị trí / Endpoint Backend |
| --- | --- | --- | --- |
| Lỗi 1 | **CRITICAL** | 1 user có thể tham gia / kích hoạt nhiều chuyến đi `ACTIVE` cùng lúc | `module/trip/service/TripService.go:513-530` |
| Lỗi 2 | **CRITICAL** | Đa nhánh tự sinh "nhánh ma 0 trạm" & thiếu `ORDER BY` khiến đảo thứ tự nhánh | `module/trip/model/GraphBranches.go:108-115`, `module/trip/repository/TripBranchRepository.go:29-64`, `module/trip/service/BranchStop.go:208-211` |
| Lỗi 3 | **CRITICAL** | Tìm bạn bè `LIMIT 100` không `ORDER BY` + lệch chuẩn hoá SĐT (`+84` vs `0`) | `module/friend/repository/FriendshipRepository.go:113-124`, `module/friend/service/RankUsername.go:63-81` |
| Thiếu 1 | **API GAP** | Thiếu lọc theo loại & thiếu producer sự kiện thông báo | `GET /v1/notifications` (`module/notification/controller/HandleList.go:31-56`) |
| Thiếu 2 | **API GAP** | Thiếu sort theo `rating`/`distance`, lọc ngày/km, lọc `available=true` & combo hệ thống | `GET /v1/feed`, `GET /v1/posts` |
| Thiếu 3 | **API GAP** | Cố tình reject `q` bằng `400`, thiếu lọc `status`/`timePhase` & phân trang | `GET /v1/trips` (`module/trip/model/TripListQuery.go:11-53`) |
| Thiếu 4 | **API GAP** | Thiếu tìm kiếm & lọc chưa đọc ở danh sách chat và lịch sử tin nhắn | `GET /v1/conversations`, `GET /v1/conversations/:id/messages` |
| Thiếu 5 | **API GAP** | Không trả & không tìm theo `displayName`, thiếu `excludeTripId`, thiếu phân trang / rate limit | `GET /v1/friends*` |
| Thiếu 6 | **API GAP** | Thiếu `friendRelation` & thống kê chuyến đi trên hồ sơ; thiếu `viewerIsFollowing` trên danh sách theo dõi | `GET /v1/auth/user/:id`, `GET /v1/users/:id/followers` |

---

## Phần 1 — 3 lỗi CRITICAL phía Backend (sai dữ liệu / sai nghiệp vụ — cần sửa gấp)

### Lỗi 1: 1 user được phép tham gia / kích hoạt nhiều chuyến đi `ACTIVE` cùng lúc

- **Vị trí code Backend:** `module/trip/service/TripService.go:513-530` (`StartTrip`).
- **Giải thích dễ hiểu:**
  - Theo nghiệp vụ, tại một thời điểm mỗi người dùng chỉ nên tham gia **duy nhất 1 chuyến đi đang diễn ra** (`ACTIVE` hoặc `STAY`).
  - Hiện tại hàm `StartTrip` ở Backend chỉ kiểm tra chuyến đang bấm bắt đầu có ở trạng thái `PLANNING` hay không (`trip.Status == enum.TripPlanning`), rồi chuyển thẳng sang `ACTIVE`.
  - Backend **chưa kiểm tra** xem người bấm khởi hành (hoặc các thành viên trong đoàn) có đang thuộc một chuyến đi khác ở trạng thái `ACTIVE` / `STAY` hay không. Tương tự, các luồng nhận lời mời / tham gia chuyến đi cũng cần chặn nếu chuyến đó đang diễn ra và user đang ở một chuyến `ACTIVE` / `STAY` khác.
- **Case cụ thể để Backend test (tái hiện 100%):**
  1. **Case A (Khác trưởng đoàn):** User A đang tham gia chuyến **Trip 1** (do User B làm trưởng đoàn, trạng thái `ACTIVE`). User A mở chuyến **Trip 2** (do User A làm trưởng đoàn, trạng thái `PLANNING`) hoặc User C làm trưởng đoàn Trip 2 có chứa User A → gọi `POST /v1/trips/:trip2Id/start` (hoặc tương đương). Kết quả hiện tại: BE cho phép thành công → User A cùng lúc có **2 chuyến `ACTIVE`**.
  2. **Case B (Gọi thẳng API / bypass FE):** Dùng Postman hoặc 2 thiết bị có cache cũ gọi khởi hành Trip 2 trong khi Trip 1 đã `ACTIVE`. Vì BE không chặn ở tầng service/DB, cả 2 chuyến đều chuyển sang `ACTIVE`.
  3. **Case C (Cache FE cũ / đồng thời):** Trên 2 máy cùng bấm khởi hành 2 chuyến có chung thành viên trong thời điểm gần nhau → FE không thể tự chặn tuyệt đối race condition ở client.
- **Việc Backend cần làm:**
  - Trong `StartTrip` (trong transaction), kiểm tra toàn bộ thành viên đang active của chuyến (bao gồm trưởng đoàn): nếu có bất kỳ ai đang thuộc một chuyến khác ở trạng thái `ACTIVE` hoặc `STAY`, trả về **`409 Conflict`** kèm thông báo rõ ràng (ví dụ tên/ID chuyến đang xung đột).
  - Kiểm tra tương tự ở luồng chấp nhận lời mời / tham gia chuyến đi (nếu cho phép join vào chuyến đang chạy).
  - **Lưu ý phía Frontend:** FE đã bổ sung kiểm tra trước khi gọi `startTrip` (fetch danh sách mới nhất `GET /v1/trips?hidden=include` và chặn ở client), nhưng đây chỉ là lớp bảo vệ phụ — ràng buộc chuẩn bắt buộc phải nằm ở Backend.

---

### Lỗi 2: Đa nhánh tự sinh "nhánh ma 0 trạm" (ghost row) & thiếu `ORDER BY`

- **Vị trí code Backend:**
  - `module/trip/model/GraphBranches.go:108-115`
  - `module/trip/repository/TripBranchRepository.go:29-64`
  - `module/trip/service/BranchStop.go:208-211`
  - (Đối chiếu mẫu đang chạy đúng: `TripRepository.go:83-94`)
- **Giải thích dễ hiểu:**
  - **Nhánh ma 0 trạm:** Khi trưởng đoàn tạo 1 nhánh rẽ (ví dụ: rẽ đi săn mây), đáng lẽ Database chỉ lưu 1 dòng nhánh phụ. Nhưng do cách gán biến con trỏ trong Go (`stop.TripBranch = ...`) rồi gọi `tx.Create(&branches)`, GORM lại tự lưu thành **2 dòng** cho đúng 1 nhánh đó:
    - Dòng A (**nhánh ma**): có ID riêng nhưng **0 trạm dừng** (`stops: []`).
    - Dòng B (**nhánh thật**): chứa đầy đủ các trạm dừng.
  - **Thiếu `ORDER BY`:** Khi lấy lộ trình (`GET /v1/trips/:id/graph`), câu SQL không có `ORDER BY`. Trong PostgreSQL, cứ cập nhật (`PATCH`) màu hoặc mô tả của 1 nhánh thì dòng đó bị đẩy sang vị trí khác → nhánh chính không còn đứng đầu (`branches[0]`), thậm chí nhánh ma 0 trạm có thể nhảy lên đầu.
- **Case cụ thể để Backend test (tái hiện 100%):**
  1. Tạo 1 chuyến đi có tuyến chính: **Sài Gòn → Bảo Lộc → Đà Lạt**.
  2. Thêm 1 nhánh phụ: **Bảo Lộc → Đồi Chè → Đà Lạt** bằng `PUT /v1/trips/:tripId/graph`.
  3. Gọi `GET /v1/trips/:tripId/graph` (hoặc `SELECT id FROM trip_branches WHERE trip_id = ...`): thấy **3 nhánh thay vì 2** — trong đó có 1 nhánh có `stops: []` (nhánh ma).
  4. Thử sửa hoặc đổi thứ tự 1 trạm trên tuyến chính bằng `PATCH /v1/trips/:tripId/branches/:mainBranchId/stops/:destinationId` → BE trả **`400 invalid trip graph`** vĩnh viễn vì bước kiểm tra ở `BranchStop.go:208-211` phát hiện tồn tại nhánh 0 trạm trong chuyến đi.
  5. Gọi `PATCH /v1/trips/:tripId/branches/:branchId` để đổi màu nhánh → gọi lại `GET /v1/trips/:tripId/graph` thấy thứ tự mảng `branches[]` bị đảo lung tung.
- **Việc Backend cần làm:**
  - Trong `GraphBranches.go` và `ReplaceTripBranches`: không gán `stop.TripBranch` trỏ sang struct riêng trước khi copy; dùng `.Omit(...)` giống `TripRepository.go:83-94` để GORM không tự tạo thêm bản ghi nhánh ma.
  - Trong `FindTripWithBranches`: thêm `ORDER BY` ưu tiên nhánh chính (`split_from_destination_id IS NULL AND merge_to_destination_id IS NULL`) đứng đầu, sau đó theo `created_at ASC, id ASC`.
  - Dọn dẹp (migration/cleanup) các dòng nhánh ma `0 trạm` đang tồn tại sẵn trong DB (nếu có).

---

### Lỗi 3: Tìm bạn bè bốc ngẫu nhiên 100 dòng (`LIMIT 100` không `ORDER BY`) + lệch đầu số SĐT

- **Vị trí code Backend:**
  - `module/friend/repository/FriendshipRepository.go:113-124`
  - `module/friend/service/RankUsername.go:63-81`
- **Giải thích dễ hiểu:**
  - **Bốc đại 100 người rồi mới xếp hạng:** Khi tìm `q=an`, SQL lấy 100 tài khoản bất kỳ có chứa chuỗi `"an"` (không có `ORDER BY` ưu tiên người khớp chính xác), rồi mới đưa vào Go để xếp hạng và lấy top 20. Nếu có hơn 100 tài khoản chứa `"an"`, tài khoản khớp đúng 100% (`@an`) hoặc khớp đúng SĐT có thể bị cắt bỏ ngay từ câu SQL.
  - **Lệch SĐT `+84` và `0`:** Backend chỉ bỏ dấu `+`, `-`, khoảng trắng rồi so sánh bằng tuyệt đối (`number_phone = ?`), không quy đổi giữa đầu `0` và đầu `84`.
- **Case cụ thể để Backend test:**
  1. **Case 1 (Gõ đúng 100% username nhưng không thấy):** Giả sử DB có 120 user tên `an001..an120` và 1 user tên đúng là `an` (tạo sau cùng). Gọi `GET /v1/friends/search?q=an` → SQL cắt 100 dòng đầu không có `an` → kết quả không hiện `@an`.
  2. **Case 2 (Tìm SĐT khác đầu số):** User B đăng ký SĐT lưu là `0901234567`. User A gõ tìm `+84901234567` → BE chuyển thành `"84901234567"`, so sánh `"84901234567" = "0901234567"` → trả mảng rỗng `[]`.
- **Việc Backend cần làm:**
  - Đẩy `ORDER BY` ưu tiên (khớp SĐT → khớp chính xác `username` → bắt đầu bằng `q`) vào thẳng câu SQL **trước** `LIMIT`.
  - Chuẩn hoá SĐT về 1 định dạng duy nhất (ví dụ luôn quy `+84`/`84` về `0` hoặc chuẩn E.164) ở cả lúc lưu vào DB và lúc truy vấn tìm kiếm.

---

## Phần 2 — 6 nhóm API / Query Param Backend hiện CHƯA CÓ

> Do Backend chưa hỗ trợ các tham số/endpoint này nên Frontend **chưa thể đẩy 100% logic tìm kiếm, lọc, sắp xếp và phân trang lên Backend**.

### 1) `GET /v1/notifications` — Thiếu lọc theo loại & thiếu sự kiện thông báo

- **Vị trí đối chiếu:** `module/notification/controller/HandleList.go:31-56`.
- **Giải thích dễ hiểu:**
  - Hiện BE chỉ nhận đúng 3 tham số: `limit`, `cursor`, `unreadOnly`. Nếu FE truyền thêm `category=community` hoặc `type=user.followed`, BE trả lỗi **`400 Bad Request`** ngay.
  - BE hiện chỉ tạo thông báo cho theo dõi mới (`user.followed`) và mời/duyệt chuyến đi — **chưa tạo thông báo** khi ai đó thích bài, bình luận, đánh giá sao, hoặc gửi/đồng ý lời mời kết bạn.
- **Case cụ thể:**
  - **Case lọc bị thiếu trang:** User có 25 thông báo mới nhất đều thuộc chuyến đi; thông báo thứ 26 là *"An đã theo dõi bạn"* (Cộng đồng). FE tải trang 1 (`limit=20`), user bấm tab **Cộng đồng** → vì BE không lọc từ DB nên màn hình hiện *"Chưa có thông báo cộng đồng"* dù thông báo thứ 26 vẫn tồn tại trong DB. Ngoài ra `unreadCount` chỉ trả 1 số tổng, không biết riêng từng tab còn bao nhiêu tin chưa đọc.
  - **Case thiếu sự kiện:** User B bình luận bài viết của User A hoặc gửi lời mời kết bạn → `/v1/notifications` của User A không có dòng nào và không nhận sự kiện realtime qua WebSocket.
- **Cần Backend bổ sung:**
  - Query param `category` (vd: `community | explore | invitations`) hoặc `types` trên `GET /v1/notifications`.
  - Số đếm chưa đọc tách theo từng nhóm (vd: `unreadCounts: { community, explore, invitations }`).
  - Producer thông báo cho: thích bài viết, bình luận, phản hồi bình luận, đánh giá sao, và lời mời / chấp nhận kết bạn.

---

### 2) `GET /v1/feed` & `GET /v1/posts` — Thiếu sort theo rating/km, lọc ngày/km, lọc `available=true` & combo hệ thống

- **Giải thích dễ hiểu:**
  - Hiện BE chỉ sắp xếp bài viết theo thời gian đăng mới nhất (`created_at DESC`). Chưa hỗ trợ sắp xếp theo số sao đánh giá hoặc quãng đường (km), chưa có lọc theo số ngày đi / khoảng km, và chưa có bảng/API lộ trình đề xuất của hệ thống.
  - Khi không gõ tìm kiếm (`q=""`), `GET /v1/feed?mode=explore&type=trip` vẫn trả kèm các bài có chuyến đi đã đổi sang riêng tư (`tripAttachment.available: false`), buộc FE phải tự bỏ bớt sau khi nhận trang.
- **Case cụ thể:**
  - **Case sai thứ tự nếu sort ở FE:** DB có 100 bài chia sẻ cung đường. Bài số 80 (đăng 2 tuần trước) đạt `5.0 sao` (20 lượt đánh giá), còn 30 bài mới nhất hôm nay chưa có đánh giá. Nếu chỉ lấy trang 1 (30 bài mới nhất) rồi FE tự sort thì bài 5 sao biến mất khỏi kết quả.
  - **Case trang bị hụt item:** FE gọi `limit=30`, BE trả 30 bài nhưng có 8 bài `tripAttachment.available: false` → sau khi lọc hiển thị chỉ còn 22 bài.
- **Cần Backend bổ sung:**
  - Query param `sortBy=createdAt|rating|distance`, `sortOrder=asc|desc`, `minDistanceM`, `maxDistanceM`, `minDays`, `maxDays` cho `GET /v1/feed` & `GET /v1/posts`.
  - Tự lọc sẵn `tripAttachment.available = true` khi gọi `mode=explore&type=trip` (kể cả lúc `q=""`).
  - Endpoint riêng cho **combo/lộ trình đề xuất của hệ thống** (nếu sản phẩm vẫn giữ mục "Đề xuất" ở tab Khám phá).

---

### 3) `GET /v1/trips` — Cố tình chặn `q` (`400`), thiếu lọc `status` & thiếu phân trang

- **Vị trí đối chiếu:** `module/trip/model/TripListQuery.go:11-53`.
- **Giải thích dễ hiểu:**
  - Hiện `GET /v1/trips` chỉ cho phép `hidden`, `sortBy`, `sortOrder`. Nếu FE truyền `q=...` để tìm chuyến đi của mình, BE chủ động từ chối bằng **`400 Bad Request`**.
  - BE cũng trả về toàn bộ danh sách chuyến đi một lần, chưa có lọc theo `status` (`PLANNING` / `ACTIVE` / `COMPLETED`) và chưa có phân trang (`cursor` / `limit`).
- **Case cụ thể:**
  - User đã tham gia 80 chuyến đi. Khi mở màn hình **Đăng bài khoảnh khắc** (chỉ cho phép chọn chuyến `COMPLETED`) và gõ tìm `"Đà Lạt"`, FE không thể gọi `GET /v1/trips?status=completed&q=Đà Lạt` (sẽ bị `400`). FE buộc phải tải toàn bộ 80 chuyến về rồi tự lọc `COMPLETED` và tự tìm chữ `"Đà Lạt"` ở client.
- **Cần Backend bổ sung:**
  - Mở các tham số `q`, `status`, `timePhase`, và phân trang `cursor`/`limit` trên `GET /v1/trips`.

---

### 4) `GET /v1/conversations` & `GET /v1/conversations/:id/messages` — Thiếu tìm kiếm & lọc chưa đọc

- **Giải thích dễ hiểu:**
  - Danh sách phòng chat (`GET /v1/conversations`) hiện chỉ nhận `cursor` và `limit` — không có `q` tìm theo tên nhóm và không có `unreadOnly=true` để lọc các nhóm có tin chưa đọc.
  - Danh sách tin nhắn (`/messages`) chỉ kéo từng khúc tối đa 100 tin theo `beforeSeq`/`afterSeq` — chưa có API tìm kiếm chữ xuyên suốt lịch sử tin nhắn.
- **Case cụ thể:**
  - **Case tìm nhóm chat:** User có 45 nhóm chat; app tải trang đầu 30 nhóm. Nhóm *"Phượt Tà Xùa"* nằm ở vị trí thứ 38. Gõ `"Tà Xùa"` ở thanh tìm kiếm trên client sẽ không thấy nhóm nào vì trang 2 chưa được tải.
  - **Case tìm tin nhắn cũ:** Nhóm có 500 tin nhắn; địa chỉ homestay nằm ở tin thứ 120. User mở tìm kiếm tin nhắn và gõ `"homestay"` → vì FE chỉ đang giữ 100 tin mới nhất (`401–500`) nên không thể tìm thấy tin thứ 120.
- **Cần Backend bổ sung:**
  - Thêm `q` và `unreadOnly` cho `GET /v1/conversations`.
  - Thêm `q` cho `GET /v1/conversations/:id/messages` (hoặc endpoint `GET /v1/conversations/:id/messages/search?q=...`).

---

### 5) `GET /v1/friends*` — Không tìm & không trả `displayName`, thiếu `excludeTripId` & phân trang

- **Giải thích dễ hiểu:**
  - Trong khi API theo dõi (`/v1/users/:id/followers?q=...`) đã vừa tìm được vừa trả về `displayName` (tên hiển thị tiếng Việt), toàn bộ nhóm API `/v1/friends`, `/v1/friends/search`, `/v1/friends/requests` hiện **chỉ có `username`**.
  - `/v1/friends` chưa hỗ trợ loại trừ thành viên đã ở trong chuyến đi (`excludeTripId`), còn `/v1/friends/search` cắt cứng 20 người và chưa có rate limit / phân trang.
- **Case cụ thể:**
  - **Case không tìm được theo tên hiển thị:** User B có `@minh99`, tên hiển thị *"Nguyễn Hoàng Minh"*. User A thấy tên *"Nguyễn Hoàng Minh"* ở bài viết Cộng đồng, sang tab Tìm bạn gõ `"Hoàng Minh"` → BE trả rỗng `[]` vì chỉ tìm cột `username` (`minh99`).
  - **Case mời bạn vào đoàn:** Mở modal mời bạn trong chuyến đi, FE phải tự tải danh sách bạn bè rồi tự loại trừ người đã ở trong đoàn; còn người đang có lời mời chờ duyệt thì BE chưa loại sẵn nên bấm mời tiếp sẽ bị trả `409 already invited`.
- **Cần Backend bổ sung:**
  - Trả thêm `displayName` và tìm kiếm trên cả `username` + `display_name` ở toàn bộ `/v1/friends*`.
  - Thêm `excludeTripId` (loại luôn cả người đã là thành viên hoặc đang chờ duyệt mời) ở `GET /v1/friends`.
  - Bổ sung phân trang (`cursor`/`limit`) và rate limit cho `GET /v1/friends/search`.

---

### 6) `GET /v1/auth/user/:id` & `GET /v1/users/:id/followers` — Thiếu trạng thái quan hệ & thống kê chuyến đi

- **Giải thích dễ hiểu:**
  - Khi bấm vào avatar bất kỳ ai để mở popup hồ sơ (`GET /v1/auth/user/:id`), BE có trả `viewerIsFollowing`, nhưng **chưa trả `friendRelation`** (đã kết bạn / đã gửi lời mời / đang chờ duyệt / chưa quen) và **chưa trả số chuyến đi / tổng km đã đi**.
  - Trong danh sách Người theo dõi (`GET /v1/users/:id/followers`), mỗi dòng user chưa có cờ `viewerIsFollowing` để biết mình đã follow lại người đó chưa.
- **Case cụ thể:**
  - **Case mở popup hồ sơ tốn thêm 3 API thừa:** Chỉ để hiển thị đúng 1 nút (`Kết bạn` / `Huỷ lời mời` / `Chấp nhận` / `Bạn bè`) trong popup xem hồ sơ 1 người, FE hiện phải bắn thêm 3 request (`GET /v1/friends`, `GET /v1/friends/requests?box=in`, `GET /v1/friends/requests?box=out`) rồi tự dò ID ở client. Ngoài ra cũng chưa hiển thị được số chuyến đi / tổng km của người khác.
  - **Case danh sách Người theo dõi (>50 người):** User A đang theo dõi 80 người. Khi mở danh sách *"Người theo dõi"*, vì BE không trả `viewerIsFollowing` cho từng dòng, FE chỉ tải tạm 50 người đầu tiên để đối chiếu → **30 người còn lại bị hiển thị sai nút "Theo dõi"** dù thực tế đã follow rồi.
- **Cần Backend bổ sung:**
  - Bổ sung `friendRelation`, `completedTripCount`, `totalDistanceM` vào `GET /v1/auth/user/:id` (và `/me` nếu cần đồng bộ).
  - Bổ sung `viewerIsFollowing: bool` vào từng phần tử của `GET /v1/users/:id/followers` và `/following`.

---

## Thứ tự ưu tiên đề xuất cho team Backend

1. **Ưu tiên 1 (Sửa ngay — ảnh hưởng tính đúng đắn dữ liệu & nghiệp vụ):**
   - **Lỗi 1:** Chặn 1 user tham gia / kích hoạt nhiều chuyến `ACTIVE` cùng lúc (`409 Conflict`).
   - **Lỗi 2:** Sửa nhánh ma 0 trạm + thêm `ORDER BY` trong `FindTripWithBranches`.
   - **Lỗi 3:** Đẩy `ORDER BY` trước `LIMIT 100` & chuẩn hoá SĐT `+84`/`0` trong tìm bạn bè.
2. **Ưu tiên 2 (Bổ sung để đồng bộ hoàn toàn luồng UI đang dùng):**
   - Nhóm **6** (`friendRelation`, `completedTripCount`, `totalDistanceM`, `viewerIsFollowing`).
   - Nhóm **5** (`displayName` & `excludeTripId` trên `/v1/friends*`).
   - Nhóm **1** (`category` & producer sự kiện thông báo trên `/v1/notifications`).
3. **Ưu tiên 3 (Hoàn thiện tìm kiếm / lọc / phân trang server-side):**
   - Nhóm **2** (`sortBy`, `minDistanceM`/`maxDistanceM`, `available=true` trên `/v1/feed` & `/v1/posts`).
   - Nhóm **3** (`q`, `status`, `cursor`/`limit` trên `/v1/trips`).
   - Nhóm **4** (`q`, `unreadOnly` trên `/v1/conversations` & tìm kiếm tin nhắn).
