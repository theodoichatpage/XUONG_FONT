# Bảng kê quy tắc của skill trong Xưởng

Soát lần cuối: 25/11/2026. Mỗi dòng: quy tắc, nơi Xưởng thực hiện, cách kiểm. **Tự sửa** = Xưởng tự đưa về đúng; **Báo** = chỉ đối chiếu và báo; **Hướng dẫn** = việc người dùng hoặc người sửa mã tự làm, máy không chấm được. Sửa skill thì sửa dòng tương ứng ở đây.

## 1. Bảng quy tắc tự động (`site/rule-check.js`, chạy sau mọi thao tác dựng)

| Mã | Quy tắc | Mục skill | Xưởng làm | Kiểm |
| --- | --- | --- | --- | --- |
| dot-i | Dấu chấm rộng bằng chấm chữ i (không có thì nét thân) | workflow 1b | Tự sửa | check:rules |
| colon-dots | Chấm của : ; ! ? bằng dấu chấm, giữ khoảng hở gốc | workflow 1b | Tự sửa | check:rules |
| dot-below | Dấu nặng bằng dấu chấm | workflow 1c, mark-standards Dấu nặng | Tự sửa | check:rules |
| punct-place | . , : ; ! ? ngồi đường chân; ngoặc kép đỉnh ngang chữ hoa | workflow 1b | Tự sửa | check:rules |
| heights | Chân phẳng đúng đường chân, đỉnh phẳng cùng nhóm | workflow 1 | Tự sửa (lệch nhỏ) | check:rules |
| horn | Râu liền thân, mọc từ mép phải vùng trên | design-rules Phân loại dấu, mark-standards Chỗ nối râu | Hoàn thiện ghép lại | check:rules mục 5–7 |
| horn-pair | Đầu râu ư, ơ cao bằng nhau (≤ 20/1000 em) | design-rules mục 5 | Báo | check:rules |
| outline | Viền không xù, cong không gấp khúc | workflow 2 | Hoàn thiện nắn | check:outline |
| marks | Dấu Xưởng ghép nằm trong khoảng chuẩn 20 font | mark-standards | Hoàn thiện ghép lại chữ lệch | check:marks |
| coverage | Đủ bộ ký tự (cả ₫) | checking-coverage | Hoàn thiện bổ sung | check:quality |

## 2. Dựng dấu (`site/vietnamese.js`, `site/mark-standards.js`)

| Quy tắc | Mục skill | Trạng thái |
| --- | --- | --- |
| Thứ tự nguồn dấu: dấu vẽ trong chữ của ảnh (cả râu) → bảng dấu → dựng từ nét; font nước ngoài: dấu nhà thiết kế trước | mark-standards Nguồn hình cho dấu | Có; check:rules mục 2b, 6 |
| Cỡ, rộng, dày, hở từng dấu theo x-height, chữ o, nét thân | mark-standards bảng dấu | Có; check:marks |
| Chữ hoa: dấu 97%, hở 0.105 x-height | mark-standards Chữ hoa | Có; check:marks |
| Hai tầng dấu (ấ ầ ẩ ẫ ắ…) | mark-standards Hai tầng | Có; check:marks |
| Độ tương phản đo theo pháp tuyến nét o (đúng cả font trục nét nghiêng như Migra) | mark-standards Nét đều hay thanh-đậm | Có (25/11/2026); check:rules mục 8, check:marks |
| Độ thon theo độ tương phản (sắc/huyền, mũ, ngã, hỏi, râu) | mark-standards Nét đều hay thanh-đậm | Có |
| Đầu nét: râu theo đầu tay r (giọt nước; mũi vát sắc → râu đầu vát: chân thanh, đầu trên đậm cắt chéo, xiên dốc, ư ơ cùng một nét râu) và đầu l (tròn, nét đơn) | mark-standards Kiểu đầu nét | Có (25/11/2026); check:rules mục 7, 8 |
| & và @: dáng, nét, lòng, khoảng cách, khi nào bỏ qua; family dựng lại theo từng kiểu | complex-symbols | Có (23/12/2026, `complex-symbols.js`); check:symbols |
| Ký tự đặc biệt theo kiểu nét (thanh-đậm: nét ngang mảnh, ngoặc thon hai đầu, % thanh-đậm; nét đều giữ đều) | mark-standards Nét đều hay thanh-đậm | Có (25/11/2026, `derive-symbols.js`); check:rules mục 8 |
| Hoàn thiện dựng lại dấu Xưởng dựng từ nét (chưa khóa, chưa duyệt) khi quy tắc cho hình khác; đầu râu lưu có phiên bản | mark-standards Nét đều hay thanh-đậm | Có (25/11/2026); check:rules mục 8 |
| Râu: độ vươn, độ cao đầu, chỗ nối, advance lấn lề phải | mark-standards Râu ơ ư | Có; check:rules, compare-horn-spacing |
| Sửa tay một chữ trong Font Lab lan sang chữ liên quan: râu contour riêng lấy nguyên đường cong, dấu tách theo diện tích chồng (chữ nghiêng), lưu không bị chặn | workflow Sửa tay trong Font Lab | Có (26/11/2026); check:rules mục 9 |
| Sửa dấu ở chữ nào cũng thay dấu mẫu (kể cả dấu mẫu khóa từ lần sửa chữ khác); chữ sửa tay mang cùng dấu chỉ thay phần dấu; chữ hai tầng chia lại tỉ lệ | workflow Sửa tay trong Font Lab | Có (27/11/2026); check:rules mục 11, thử trên trình duyệt |
| Dấu hỏi, ngã dựng từ nét dày mỏng theo trục nét của chính font (nét thanh-đậm như e s g o) | mark-standards Nét đều hay nét thanh-đậm | Có (27/11/2026); check:rules mục 10, check:marks |
| Hỏi dựng dày bằng 0.8 dấu nhà thiết kế của chính font, nét mảnh không dưới 0.6 nét mảnh của chữ, giữ khung móc chuẩn | mark-standards Nét đều hay nét thanh-đậm | Có (27/11/2026); check:rules mục 10, check:marks |
| Font Lab: Dựng lại dấu theo quy tắc trên ô dấu mẫu đưa dấu sửa tay về dấu dựng (không khóa) và thay ở mọi chữ | workflow Sửa tay trong Font Lab | Có (27/11/2026); thử trên trình duyệt |
| Tạo dấu tiếng Việt dựng lại dấu mẫu Xưởng đã dựng (chưa khóa, chưa duyệt) theo quy tắc hiện hành trước khi ghép, cả khi dự án đã có dấu mẫu | workflow Bộ sưu tập và bản Việt hóa | Có (27/11/2026); thử trên trình duyệt |
| Hoàn thiện soát khoảng hở, cỡ, vị trí dấu của từng chữ có dấu theo quy tắc ghép: chữ ghép lệch thì ghép lại, chữ sửa tay thì báo | workflow Hoàn thiện 3b; `mark-place` trong rule-check.js | Tự sửa / Báo (27/11/2026); check:rules mục 11 |
| Chữ có dấu chứa nguyên nét chữ gốc hiện có (râu, mũ, trăng đồng bộ); lệch thì ghép lại ngay sau khi lan dấu sửa tay và khi Hoàn thiện | workflow Sửa tay trong Font Lab, Hoàn thiện 3b; `mark-place` | Tự sửa / Báo (27/11/2026); check:rules mục 11 |
| ơ ư Ơ Ư Xưởng ghép đúng râu theo quy tắc hiện hành; chữ khóa không bao giờ tự đổi thân (chỉ báo); râu sửa ở chữ nào cũng lan cho cả nhóm, kể cả chữ khóa; Hoàn tác trả lại cả chữ khóa | workflow Sửa tay trong Font Lab, Hoàn thiện 3b | Tự sửa / Báo (27/11/2026); check:rules mục 11, thử trên trình duyệt |
| Nặng tránh đuôi y; ị phân biệt chấm i và nặng | design-rules mục 9, bảng chi tiết | Có |
| Chữ nghiêng: dấu nghiêng theo chữ, dịch theo trục | mark-standards Chữ nghiêng | Có |
| Font toàn chữ hoa: x-height quy đổi, chấm theo chuẩn hoa | mark-standards Font toàn chữ hoa | Có; check:rules (UTM Bebas) |
| Đ/đ: gạch đủ đọc, không vươn quá xa | design-rules bảng chi tiết | Có (`deriveBarredD`) |
| ₫ = đ thu 0.7 + gạch dưới, cao ngang số | design-rules bảng chi tiết | Có (25/11/2026, `derive-symbols.js`) |

## 3. Dựng chữ và nét (`site/reference-image.js`, `site/derive-letters.js`, `site/app.js`)

| Quy tắc | Mục skill | Trạng thái |
| --- | --- | --- |
| Tách tay: bỏ mẩu chạm mép, Otsu, không bào mòn, giữ nét mảnh, bỏ hạt nhiễu | workflow Tách thủ công | Có |
| Dấu phẩy phải có đuôi; cắt đuôi thì không lưu | workflow Tách thủ công | Có |
| Dấu câu cỡ theo ảnh, đối chiếu chấm i, đặt theo thông số font | workflow Tách thủ công | Có |
| Chữ cái thiếu dựng từ bộ phận (không chép l ↔ I) | SKILL.md Chữ cái gốc còn thiếu | Có |
| Kerning tiếng Việt có tính dấu, chỉ font Xưởng dựng | workflow 4, design-rules 3–4 | Có |
| Nét ảnh chỉ dời, co ≤ 5%, nắn nhẹ; chữ khóa, chữ duyệt giữ nguyên | workflow Hoàn thiện | Có |

## 4. Family (`site/font-family.js`)

| Quy tắc | Trạng thái |
| --- | --- |
| 18 vị trí, độ đậm gốc đo thật, kiểu không làm được bị làm mờ | Có; check-family, check:rules mục 3 |
| Nới/thu nét góc nhọn, góc lõm hẹp theo tỷ lệ nét | Có; check-family |
| Chữ có dấu giữ hệ dấu font gốc, râu không đứt, cỡ hỏi ±12% | Có; check:rules mục 4 |
| Bề dày dấu theo độ đậm, tính riêng từng dấu | Có |

## 5. Kiểm trước xuất (`site/font-quality.js`)

| Quy tắc | Trạng thái |
| --- | --- |
| 146 ký tự, NFC/NFD, cmap Đ đ, metadata, đọc lại file xuất | Có; check:quality |
| Va chạm trong cả từ (cặp thử) | Báo (đo giao outline cặp thử), không tự sửa |

## 6. Còn thiếu hoặc chỉ là hướng dẫn

- **Hòa hợp cho dấu hỏi, ngã:** đã dày mỏng theo trục nét của font (27/11/2026); chưa gắn đầu nét giọt nước/mũi vát như râu.
- **Chữ viết nối nét** (u, o có nét nối chìa lên phải): râu dựng vẫn bám vào nét nối; cần ảnh mẫu ư/ơ.
- **Cặp râu Ư Ơ hoa:** không chấm (font chuẩn không thống nhất).
- **Va chạm dấu với chữ trước/sau** (design-rules mục 2): chỉ báo, chưa tự sửa.
- **Mở font từ Bộ sưu tập** tự ghép chữ có dấu nhưng không chạy bảng quy tắc; bấm Tạo dấu tiếng Việt hoặc Hoàn thiện để sửa.
- Hướng dẫn, máy không chấm: xác định đầu vào, chọn đúng loại sửa, xem ở nhiều cỡ, thử cài font thật, báo kết quả, không tự nhận đạt chuẩn thương mại, bộ thử (`proof-corpus.md`).

## Cổng phát hành (22/12/2026)

| Quy tắc | Nơi thực hiện | Kiểm |
| --- | --- | --- |
| Mọi file xuất qua bộ đóng gói; bảng font đạt trên file cuối | release-gate lớp 1; `src/finish-font.js`, `site/release-check.js` | Tự sửa / Chặn; check:release |
| Kiểu trong family đều nét, không mất gạch, râu, dấu | release-gate lớp 2; `site/style-evenness.js` | Chặn; check:release mục 6 |
| Thu mảnh theo bề dày từng chữ, giữ nét ngang mảnh, râu tách riêng | release-gate lớp 2; `site/font-family.js` | Tự sửa; check:rules, check:family |
| Dấu câu, ký hiệu mảnh theo chữ; ký tự đủ bộ phận; không lỗ kim | release-gate lớp 2; `site/style-evenness.js`, `thinLocally` | Chặn (thiếu bộ phận, lỗ kim: nhắc trong Xưởng) |
| Đọc kerning gốc từ GPOS; giãn cặp chồng nét theo mức H–H, n–n của font | release-gate mục Kerning; `src/finish-font.js`, `site/collision-kerning.js` | Tự sửa; check:release mục 7, 8 |
| OTS, HarfBuzz NFC = NFD, FontBakery universal | release-gate lớp 3; `scripts/release-check.py` | Chặn |
| Tờ duyệt bằng mắt từng kiểu | release-gate lớp 4; `scripts/proof-font.cjs` | Hướng dẫn |
| Độ đậm từng kiểu theo tỷ lệ nét Regular của chính font; chiều cao chữ không đổi | SKILL.md Tạo family; `site/stem-ratio.js`, `site/style-evenness.js` | Tự sửa / Chặn; check:rules mục 12 |
| Lòng chữ không khép thành khe, không cục mực, dấu mảnh đều | release-gate lớp 2; `site/style-evenness.js` | Chặn |
| Râu, hỏi, ngã, sắc cùng độ đậm, viền ít điểm neo | mark-standards (Dấu và râu cùng một nét); `mark-sync` trong `site/rule-check.js` | Báo; check:rules mục 12 |
| Chữ có dấu rộng đúng bằng chữ gốc | design-rules; `spacing` trong `site/rule-check.js` | Báo; check:rules mục 12 |
| Thiếu ký tự nào thì kể tên sau khi Việt hóa (kèm lý do khi & @ không dựng được) | checking-coverage; `coverage` | Báo |
| Đ lấy đúng nét Ð của nhà thiết kế nếu font có; gạch đ cùng chiều với thân, không dài quá mép trái chữ | mark-standards; `deriveBarredD` (một công thức cho mọi đường Việt hóa) | Tự sửa; check:rules mục 12 |
| Việt hóa từ Bộ sưu tập chạy đủ như nút Tạo dấu: ký hiệu thiếu, sửa theo bảng quy tắc, đối chiếu, tự lưu bản XFVN (không đè bản cùng tên) | xuong-font-workflow Luồng chính; `site/app.js`, `site/font-collection.js` | Tự sửa / Báo |
| Mọi dấu ghép vào chữ cùng chiều vẽ với thân; đảo chiều phải giữ đường cong. Ngược chiều thì family làm đậm dấu như thân, dính vào chữ (Ă Bold) | `sameDirection`, `reversePath` trong `site/vietnamese.js` | Tự sửa; check:rules mục 12 |
| Kiểu đậm: dấu đậm theo mức riêng của dấu, không theo thân (lỗi Ở Bold); ị có chấm nặng rời chân chữ, chấm trên bằng chấm của i | `recomposeOwn`, `splitMarks` trong `site/font-family.js`; luật `heavy-mark`, `faded-mark` | Tự sửa; check:family, cổng phát hành |
| Kiểu mảnh: gạch Đ đ thu theo bề dày của chính gạch, không thu bằng độ thu của thân (Codex soát 22/12/2026) | `keepBar` trong `site/font-family.js` | Tự sửa; check:family |
| Kiểu mảnh: râu dạng nét vát lấy nguyên contour râu, thu như dấu, cắm lại sâu như bản gốc; không mọc ngạnh | `thinHorned` | Tự sửa; xem hình |
| Kiểu đậm: miệng e a c s phải còn hở; khép thì chữ đó nhẹ tay hơn | `mouthOpen` | Tự sửa |
| Bản nháp tự sinh không đè kiểu đã sửa tay; Việt hóa lại bản đã sửa tay vẫn giữ khóa | `addFont`, `site/app.js` | Tự sửa |
| Trước khi giao: Codex soát hình độc lập, từng góp ý phải đo lại rồi mới sửa hoặc bác | release-gate | Người làm |
| Nét thẳng mọi chữ hoa bằng H, chữ thường bằng n; đỉnh chữ thẳng vạch; so với chuẩn tuyệt đối, không so với bản gốc | `site/stem-balance.js` (Tạo family trọn bộ tự cân cả family), `scripts/balance-stems.py`, `scripts/release-check.py` | Tự cân, cổng tải chặn; `check:family` |
