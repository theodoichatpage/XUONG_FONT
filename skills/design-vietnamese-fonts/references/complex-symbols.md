# Ký hiệu & và @

Người dùng duyệt mẫu 22/12/2026 (Sử Việt Kiêu Hùng 2.120) và yêu cầu ghi thành chuẩn để không phải vẽ tay lại, dùng được cho nhiều loại font. Code: `site/complex-symbols.js`. Kiểm: `npm run check:symbols`. Quy tắc dấu tiếng Việt không áp cho hai ký hiệu này.

Mọi số đo lấy từ **chính font đang làm**: nét thân `s` và nét ngang từ O, cao hoa `T` từ H, hai bụng từ 8, vết cắt từ S, chân từ I và H, chữ a. Không lấy hình của font khác. Đơn vị 1000/em. Hệ số dưới đây là của mẫu đã duyệt, chỉnh lại khi soát trên 22 font; không phải số của Google Fonts.

## &

Dáng cổ điển, một nét bút bắt chéo. **Không lấy số 8 gắn thêm tay**: chỉnh thế nào cũng đọc thành 8 (hai lượt mẫu bị loại).

| Bộ phận | Chuẩn |
|---|---|
| Nét đứng so với thân | 0,94–1,01 ở mẫu; font rất đậm (`s/T` > 0,18) bớt thêm tối đa 18% để lòng chữ còn mở |
| Nét chéo | 0,94 (Thin) → 0,75 (Bold) nét thân |
| Tay phải | 0,94 → 0,64; thắt 16% chỗ gặp nét chéo ở kiểu đậm |
| Đỉnh, chân | bằng số 8 |
| Lòng chữ | đúng hai lòng, mỗi lòng rộng và cao ≥ 0,15 nét thân |
| Đầu tay | cắt xiên như S; font có chân (chân I **và** H ≥ 1,8 nét thân) thì gạch ngang phẳng |
| Chân nét chéo | cắt phẳng trên đường chân |
| Font thanh-đậm | nét chéo đậm; nét quay lại và tay mảnh |
| Font rộng | thu hẹp hai bụng; tay cầm theo cung elip để hông trái không gãy |

Nét vòng trên không dày hơn bán kính cong, nếu không lòng chữ có khấc. Tay được cắt đầu **trước** khi ghép vào thân (cắt sau thì vết cắt ăn vào vòng trên).

## @

Vành là một nét liền, bên trong là chữ a của font thu nhỏ còn 0,64–0,71.

| `s/T` | 0,056 | 0,063 | 0,081 | 0,12 | 0,14 | 0,167 | 0,177 | 0,26 |
|---|---|---|---|---|---|---|---|---|
| Vành / nét thân | 0,74 | 0,72 | 0,69 | 0,66 | 0,635 | 0,60 | 0,585 | 0,50 |

- Font rộng nét đều: nhân thêm đến 1,14. Font thanh-đậm: nhân 0,62.
- Nét ngang của vành theo nét ngang chữ O, nhưng ở font nét đều không dưới 0,81 nét đứng của vành.
- Chữ a trong: nét đứng 0,86 vành; nới ngang tối đa 1,27 rồi mới thêm hoặc bớt nét, tối đa khoảng 20%. Bỏ đuôi và chân bên phải; dưới chỗ nối không được chìa gai.
- Đỉnh và chân bằng O. Font hẹp: vành cạnh thẳng, đuôi thẳng. Font rộng: vành tròn, đuôi vểnh nhưng còn cách chỗ nối.
- Trong family: vành và nét ngang tăng qua từng độ đậm; kiểu mảnh không quá 1,15 lần tỷ lệ của Regular.

## Khoảng cách

- `&`: lề trái như số 8, lề phải 0,95 lần. `@`: 1,55 lần lề chữ O.
- Đặt cạnh H E O S L n o e t u của font: khe dưới 8 đơn vị thì nới lề. Cặp với X K R không chật hơn cặp chéo của chính font.
- Font đơn cách: giữ đúng bề rộng cố định; phải nén dưới 0,72 thì bỏ qua.

## Khi nào không dựng

Bỏ qua và **nói lý do**, không trả hình xấu: chữ viết tay hoặc O hai bên lệch quá 35%, nghiêng quá 0,42, O không phải một vòng kín, `s/T` ngoài 0,015–0,37, thiếu O, font chỉ có chữ hoa (không dựng @). Khi đó cần ảnh mẫu.

## Trong Xưởng

- Tạo dấu, Việt hóa, Hoàn thiện chỉ điền khi **còn thiếu**; nét của nhà thiết kế hoặc sửa tay giữ nguyên.
- Tạo family: & @ do Xưởng dựng thì dựng lại từ nét của từng kiểu, không làm đậm hình của Regular. Nét người vẽ thì chỉ đổi độ đậm như chữ khác. Nhận ra bằng cách so hình với bản dựng lại.
- Hình cuối (sau khi làm cong, nén) phải tự kiểm lại: một viền ngoài, đủ lòng, khe tay còn mở, không cạnh gần đứng 0,1–2°, không đoạn dưới 4 đơn vị.

## Thêm hoặc sửa một ký hiệu

1. Đo bộ phận từ chính font, chọn dáng nghề quen dùng.
2. Dựng ở mọi độ đậm và mọi loại font trong `check:symbols`, không chỉ font đang làm.
3. Xem hình phóng to cạnh 8, S, a, O. Codex soát hình và code độc lập; đo lại từng góp ý rồi sửa hoặc bác.
4. Chỉ đưa người dùng duyệt khi không còn lỗi đã biết. Lần đầu có hình mới vẫn cần người dùng duyệt.
