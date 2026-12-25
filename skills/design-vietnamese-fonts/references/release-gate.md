# Cổng phát hành

Người dùng 22/12/2026: nghề tạo font có tiêu chuẩn rất cao, cần bước kiểm duyệt tốt nhất. Font chỉ được gọi là "hoàn thiện" khi **đúng file cuối cùng** (sau khi đổi tên) qua đủ bốn lớp dưới đây. Soát độc lập bằng Codex trước khi phát hành.

## Lớp 1. Đóng gói và bảng font (`src/finish-font.js`, `site/release-check.js`)

Mọi đường xuất (trình sửa, Family, tạo kiểu từ font, tải lại font cũ của Xưởng) đi qua một bộ đóng gói. Bộ này không đổi hình chữ, độ rộng, kerning; chỉ viết lại các bảng:

| Bảng | Quy tắc | Hỏng thì sao |
| --- | --- | --- |
| name | Bốn kiểu chuẩn ở ID 1, 2 (≤ 31 ký tự, dài thì viết tắt XLight, SemBd…); family đầy đủ ở ID 16, 17; tên PostScript không dấu ("Sử Việt" → "SuViet"); chỉ bản ghi Windows | Word gom sai kiểu, đổi font dự phòng ở chữ có dấu |
| OS/2 | Khai báo vùng chữ Việt (U+1E00–1EFF) và bảng mã 1258; x-height, chiều cao hoa đo từ x, H; cờ Đậm chỉ cho 700 | Office coi như font không có tiếng Việt |
| hhea, OS/2 | Ba bộ số dòng: typo = hhea, lineGap 0, bật USE_TYPO_METRICS; win ôm hết nét. Cả family dùng chung số dòng | Giãn dòng khác nhau giữa máy, dấu ấ Ẳ bị cắt |
| GSUB ccmp | Chữ gõ rời (NFD, dán từ macOS) ghép về chữ dựng sẵn, đủ 132 chữ, mọi thứ tự gõ tương đương theo Unicode | Dấu lệch hoặc rơi sang font khác |
| GPOS, GDEF | Kerning ở GPOS (giữ cả bảng kern cũ); 8 dấu rời độ rộng 0, có điểm neo | InDesign, trình duyệt mới bỏ qua kerning |
| cmap | Có U+00A0 | Chữ dán từ Word rơi font |
| .notdef, gasp, prep | Ô thiếu chữ nhìn thấy được; khử răng cưa mọi cỡ, bật dropout | |
| fsType, bản quyền | Giữ nguyên quyền nhúng và ghi công của font nhập | Vi phạm giấy phép |

`checkRelease` báo **fail** với font Xưởng đóng gói, chỉ **nhắc** với font của người khác. Kết quả nằm chung bảng kiểm font, nên trạng thái "Hoàn thiện" trong Family tự bị chặn. Bộ sưu tập hỏi trước khi tải font còn lỗi, nói rõ lỗi, và đặt đuôi `- NHAP` cho file nháp.

## Lớp 2. Duyệt nét so với kiểu gốc (`site/style-evenness.js`)

Chạy trong lúc tạo family, đo trên file cuối:

- **Độ đều nét:** tỷ lệ nét dày/mảnh giữa các chữ không được lớn hơn bản gốc quá 15%.
- **Không mất bộ phận:** gạch Đ đ, thanh ngang t f, râu ơ ư còn đủ mực.
- **Dấu không tan, không dính thân:** đủ số dấu, mỗi dấu còn ít nhất 30% mực gốc.
- **Dấu câu, ký hiệu mảnh theo chữ:** từng hàng cắt ngang phải đổi độ dày cùng tỷ lệ với nét thân; không có cục vá ở đầu nét, lỗ kim không được nở.
- **Đúng độ đậm** (`weight`): nét H nằm trong khoảng tỷ lệ của tên kiểu (bảng ở SKILL.md, Tạo family). Segoe Bold sinh ra nhẹ như SemiBold từng lọt cổng.
- **Đúng chiều cao** (`height`): chữ hoa lệch ≤ 2%, x-height ≤ 5% so với bản gốc.
- **Khe** (`slit`): lòng chữ khép còn dưới 0.15 nét thân thì in ra sẽ bít. **Cục mực** (`clot`): chỗ dày nhất của chữ không mảnh đi cùng nét.
- **Dấu đều nhau** (`heavy-mark`): kiểu mảnh không có dấu nào dày hơn 1.35 lần mức chung của các dấu (trừ dấu nặng).
- Ngưỡng hiệu chỉnh trên family của nhà thiết kế (Segoe, Arial, Calibri, Times…): font thật phải qua được gần hết, kẻo cổng báo oan.
- **Đủ bộ phận:** `?` `!` `i` `j` có chấm rời, `:` `;` `=` `“` `”` hai mảnh, `%` ba mảnh. Font viết tay có thể cố ý nối nên Xưởng chỉ nhắc; `npm run release` thì chặn.
- **Lỗ kim, khe hẹp trong nét** do dò ảnh: nhắc.

Tải một kiểu từ Bộ sưu tập thì cổng tìm Regular cùng họ để so. Không có Regular thì báo là chưa so được, không coi là đạt.

Kiểu không đạt vẫn lưu làm bản nháp kèm lý do; family không cần đủ mọi độ đậm.

**Thu mảnh theo tỷ lệ tại chỗ** (`amountsFor`, `keepThin`, `thinHorned` trong `site/font-family.js`): mỗi chữ thu theo bề dày nét của chính nó; nét ngang mảnh thu theo bề dày của nó rồi nối dọc trục; râu ơ ư tách riêng, thu nhẹ như dấu. Dấu câu, ký hiệu và dấu thanh thu theo bề dày tại từng điểm (`thinLocally`): nét thuôn giữ được mũi nhọn, ngã của õ ẽ ũ mảnh như nhau. Thu cùng một độ cho mọi nét (cách cũ) làm Thin của Sử Việt Kiêu Hùng lệch nét 1,31 lần, mất gạch đ, hỏi của Ở như sợi tóc.

## Độ đều nét và canh hàng (cân Regular trước, rồi mới làm family)

Nguồn nghề (Design With FontForge; Microsoft Character Design Standards): vẽ H và O trước rồi suy ra chữ hoa khác, n và o cho chữ thường; chữ hoa đậm hơn chữ thường một chút; nét xiên nhẹ hơn một chút; chữ tròn nhô quá vạch. **Google Fonts không quy định số đo nét**, các nguồn trên cũng không ghi số. Số dưới đây do Xưởng đo ngày 22/12/2026 trên Noto Sans, Source Code Pro, Bebas Neue, đối chiếu Arial, Arial Narrow, Segoe UI, Calibri, Franklin Gothic, Impact. Font có chủ ý khác (serif tương phản cao, viết tay) thì không áp.

| Bộ phận | Chuẩn |
|---|---|
| Nét thẳng B D E F I J K L P R T U so với H | 1,00, nét trái = nét phải |
| Nét cong O C G Q so với H; o c e so với n | 1,00 (kiểu cạnh phẳng như Bebas, Impact) đến 1,08 |
| Nét đứng M N | 0,92–1,00 |
| Nét xiên V X Y Z v x y | 0,88–1,00 |
| Nét xiên W w (bốn nét chật) | 0,82–1,00 |
| Số so với H | 0,93–1,03 |
| Chữ hoa so với chữ thường | 1,03–1,08 (tham khảo) |
| Đỉnh chữ phẳng, chữ tròn | bằng H; nhô 1% |

- `python scripts/balance-stems.py vào.ttf ra.ttf [--carve]` cân cả font: chỉ thêm, bớt mực trong thân nét, giữ lòng chữ, đầu nét, khoảng trống hai bên. Không ghi đè file gốc. `--carve` cho kiểu mảnh: khoét tiếp đáy góc V W N v y theo hai mép nét.
- Trong Xưởng (`site/stem-balance.js`, cùng thuật toán và số): **sửa là sửa cả family trong một lần, tự động**. Bấm Tạo family trọn bộ thì Xưởng đo mọi kiểu đã có; font lệch (từ 15 chữ cái lệch quá 8%, hoặc có chữ lệch hàng quá 5%) thì cân hết các kiểu đã có và mọi kiểu sắp sinh, hiện hình trước/sau, giữ bản trước để **Hoàn tác cân nét**.
- Chữ sửa tay (`manualChars`) không bị đổi, chỉ báo; sửa tay O thì Ô Ơ… cũng giữ theo. File font gốc của nhà thiết kế không bị đè: Xưởng thêm bản XFVN đã cân.
- Kiểu mới dựng từ hình **trước** khi cân rồi mới cân từng kiểu; dựng từ Regular đã cân làm gãy đuôi m F ở kiểu mảnh.
- Tự bỏ qua font tương phản thanh đậm (nét ngang O dưới 0,5 nét đứng), chữ viết, và font mà H, n không có đúng hai nét đứng.
- Kerning chống dính (`site/collision-kerning.js`) chạy lại **sau** khi cân nét; đầu râu ơ ư cách chữ kế ít nhất 1/4 nét của chính font (ữn, ời).
- Tự nhận diện không thay được quyền sử dụng: font của người khác chỉ làm khi giấy phép cho sửa. Tên có thêm "VN" không đổi bản quyền; xem bảng name của file.
- Cổng (`release-check.py`) so với chuẩn **tuyệt đối**, không so với bản gốc: Regular lệch thì `compareStyle` vẫn báo đạt vì mọi kiểu lệch như nhau (Sử Việt Kiêu Hùng 2.000: Ơ 100, D 65, Y treo cao 62 đơn vị mà vẫn qua cổng).

## Kerning

- Đọc kerning gốc từ GPOS trước, bảng `kern` sau (`fontKernPairs`): phần lớn font hiện đại chỉ còn GPOS, đọc mỗi bảng `kern` là mất hết kerning khi Việt hóa.
- **Chống dính** (`site/collision-kerning.js`): cặp chữ chồng nét (Ế–T của "TẾT") thì giãn riêng cặp đó; mức chạm cho phép lấy từ H–H, n–n của chính font. Chỉ giãn, không siết. Font viết nối nét và font của nhà thiết kế khác thì không áp dụng lúc Việt hóa.

## Lớp 3. Công cụ chuẩn nghề

```
npm run release -- <thư mục nguồn> <thư mục ra> --base <Regular.ttf> --version 1.100 --legal legal.json [--allow-missing "&@"]
uv run --python 3.12 --with "fontbakery[googlefonts]" --with opentype-sanitizer --with uharfbuzz scripts/release-check.py <thư mục ra>
```

OTS là bộ lọc font của Chrome và Firefox; HarfBuzz dàn chữ như trình duyệt, Android; FontBakery universal kiểm cả family cùng lúc. Lỗi được bỏ qua phải ghi lý do trong `ALLOW`. `npm run release` còn đòi đủ số, dấu câu và & @ # % ₫ $; thiếu ký tự nào phải ghi rõ bằng `--allow-missing`. File không đạt nằm trong thư mục `NHAP`, không lẫn vào gói giao.

## Lớp 4. Tờ duyệt bằng mắt (`scripts/proof-font.cjs`)

Xem từng kiểu, không suy từ Regular: 144 chữ Việt hoa thường, số và dấu câu (chữ thiếu hiện bằng font khác nên lộ ngay), chuỗi dễ va dấu, hai dòng sát nhau, thang cỡ 12–48. Câu hỏi khi xem: có chữ nào đọc thành chữ khác không (đ/d, t/l, ơ/o)? Có chữ nào đậm nhạt khác hẳn chữ bên cạnh? Dấu có cùng một độ đậm? Phát hiện bằng mắt thì viết thành phép kiểm ở lớp 1 hoặc 2, đừng chỉ sửa chữ đó.

## Chưa làm được

- Chưa có hinting cho cỡ nhỏ trên màn hình thường (chỉ bật khử răng cưa).
- Font nhập để Việt hóa vẫn mất tính năng OpenType gốc (liga, ss01) vì Xưởng dựng lại file.
- Chưa thử tự động trong Word, Adobe; cần cài và xem tay trước khi bán. Trước khi thử bản mới phải gỡ bản cũ cùng tên và mở lại Word, nếu không Word vẫn hiện bản cũ (gặp khi thử Sử Việt Kiêu Hùng 2.120).

## Nguồn

[Google Fonts: vertical metrics](https://googlefonts.github.io/gf-guide/metrics.html), [diacritics](https://googlefonts.github.io/gf-guide/diacritics.html), [QA](https://googlefonts.github.io/gf-guide/qa.html), [Glyphs: Vietnamese double accents](https://glyphsapp.com/learn/localize-your-font-vietnamese-double-accents), [Microsoft OS/2](https://learn.microsoft.com/en-us/typography/opentype/spec/os2), kiểm bằng FontBakery universal.
