// Độ đậm của từng kiểu tính theo nét thân của chính font: nét kiểu mới = nét Regular × tỷ lệ. Số 100–900 chỉ là mã xếp hạng,
// không phải số đo nét. Tỷ lệ đo 22/12/2026 trên nét đứng H của các family có sẵn nhiều kiểu (Segoe UI, Calibri, Arial và
// năm họ thương mại, chỉ đo): ExtraLight 0,50–0,52; Light 0,59–0,71; SemiBold 1,41–1,67; Bold 1,52–1,93; ExtraBold 2,12–2,17;
// Black 2,33–2,65. Thin và Medium ít mẫu, lấy theo đà tăng.
// ratio: mức nhắm tới. soft: mức nhẹ tay nhất còn đúng tên kiểu, dùng khi font gốc không chịu nổi mức nhắm tới.
// range: khoảng cổng duyệt chấp nhận.
const table = {
  100: { ratio: .3, soft: .44, range: [.12, .47] }, 200: { ratio: .5, soft: .6, range: [.4, .62] },
  300: { ratio: .66, soft: .76, range: [.55, .8] }, 400: { ratio: 1, soft: 1, range: [.95, 1.05] },
  500: { ratio: 1.18, soft: 1.12, range: [1.08, 1.32] }, 600: { ratio: 1.42, soft: 1.3, range: [1.25, 1.72] },
  700: { ratio: 1.7, soft: 1.5, range: [1.45, 2] }, 800: { ratio: 2.05, soft: 1.85, range: [1.75, 2.3] },
  900: { ratio: 2.4, soft: 2.1, range: [2, 2.8] }
};
// Nét Black của nhà thiết kế không quá khoảng 1/3 chiều cao chữ hoa (Arial 0,31; đo cao nhất 0,33). Font gốc vốn đậm thì
// các kiểu đậm hơn dồn lại dưới trần này, không nhân tiếp cho tới khi bít lòng chữ.
const CEILING = .33;
const eased = (ratio, room) => ratio > 1 ? 1 + (ratio - 1) * room : ratio;
function room(regular, capHeight) {
  if (!(regular > 0 && capHeight > 0)) return 1;
  return Math.max(.2, Math.min(1, (CEILING * capHeight / regular - 1) / (table[900].ratio - 1)));
}
// Nét Regular suy từ nét của kiểu gốc (kiểu gốc có thể là Light hay Bold).
function regularStem(stem, baseWeight, capHeight) {
  const base = table[baseWeight]?.ratio ?? 1; let regular = stem / base;
  for (let i = 0; i < 12; i++) regular = stem / eased(base, room(regular, capHeight));
  return regular;
}
// Các mức nét để thử cho một kiểu, từ mức nhắm tới đến mức nhẹ tay nhất.
export function targetStems(stem, baseWeight, weight, capHeight) {
  const regular = regularStem(stem, baseWeight, capHeight), space = room(regular, capHeight), { ratio, soft } = table[weight];
  return [ratio, (ratio + soft) / 2, soft].map(value => regular * eased(value, space));
}
// Khoảng tỷ lệ nét (kiểu mới / kiểu gốc) mà cổng duyệt coi là đúng tên kiểu.
export function acceptedRatio(stem, baseWeight, weight, capHeight) {
  const regular = regularStem(stem, baseWeight, capHeight), space = room(regular, capHeight), entry = table[weight];
  return entry && table[baseWeight] ? entry.range.map(value => regular * eased(value, space) / stem) : null;
}
// Hai bản gốc khớp điểm: mỗi bước đậm lên một tỷ lệ phần trăm như nhau (Luc(as) de Groot), không chia đều số đơn vị.
export const stemBetween = (low, high, weight) => low.stem * (high.stem / low.stem) ** ((weight - low.weight) / (high.weight - low.weight));
