import { familyWeights, familyStyles, identifyFamilyStyle } from './family-styles.js';
import { createFontFamily, familyFeasibility, balanceFontFile } from './font-family.js';
import { stemReport, stemMessage } from './stem-balance.js';
import opentype from 'opentype.js';
import { familyPreflight } from './family-validation.js';
import { withXuongPrefix } from './font-rename.js';
import { charset } from './vietnamese.js';
import { ask } from './ask.js';
import { assessFont } from './font-quality.js';
import { compareStyle } from './style-evenness.js';
import { releaseBlockers } from './release-check.js';
import { finishFont, parseSfnt, readNames, FINISH_MARK } from '../src/finish-font.js';
// Font Xưởng xuất từ trước khi có bộ đóng gói (22/12/2026): đóng gói lại khi tải, giữ nguyên hình chữ. File font khác trả null.
const xuongNames = buffer => { try { return readNames(parseSfnt(buffer).get('name')); } catch { return {}; } };
const madeByXuong = buffer => { const names = xuongNames(buffer); return /draw-your-font|Fontello/i.test(names[10] || '') || (names[5] || '').includes(FINISH_MARK); };
function repack(buffer) {
  if (!madeByXuong(buffer) || (xuongNames(buffer)[5] || '').includes(FINISH_MARK)) return null;
  try { return finishFont(buffer); } catch { return null; }
}
// Store the original font files so downloads preserve the imported bytes.
let database;

// Đọc một font đã lưu theo id (dùng khi trình sửa cần kiểm lại file gốc, ví dụ dấu Xưởng trong file).
export function getFontRecord(id) { return id == null ? Promise.resolve(undefined) : accessFonts('readonly', store => store.get(id)); }
function accessFonts(mode, action) {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open('xuong-font-collection', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('fonts', { keyPath: 'id', autoIncrement: true });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  }).catch(error => {
    database = undefined;
    throw error;
  });

  return database.then(db => new Promise((resolve, reject) => {
    const transaction = db.transaction('fonts', mode);
    const request = action(transaction.objectStore('fonts'));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error ?? new Error('Lưu trữ bị gián đoạn.'));
  }));
}

async function fontDigest(blob) {
  const bytes = await blob.arrayBuffer();
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)),
    byte => byte.toString(16).padStart(2, '0')).join('');
}

async function cleanDuplicates() {
  const records = await accessFonts('readonly', store => store.getAll());
  const legacy = records.filter(record => !record.digest);
  if (!legacy.length) return 0;
  const digests = new Map(await Promise.all(legacy.map(async record => [record.id, await fontDigest(record.blob)])));
  let removed = 0;
  await accessFonts('readwrite', store => {
    const request = store.getAll();
    request.onsuccess = () => {
      const existing = new Set(request.result.map(record => record.digest).filter(Boolean));
      for (const record of request.result) {
        const digest = digests.get(record.id);
        if (record.digest || !digest) continue;
        if (existing.has(digest)) {
          store.delete(record.id);
          removed++;
        } else {
          store.put({ ...record, digest });
          existing.add(digest);
        }
      }
    };
    return request;
  });
  return removed;
}

function isHungFont(record) {
  const normalize = value => value.normalize('NFD').replace(/\p{M}/gu, '')
    .toLowerCase().replace(/[^a-z0-9]/g, '');
  return ['suvietkieuhung', 'vietsukieuhung'].includes(normalize(record.name))
    && ['suvietkieuhung', 'vietsukieuhung'].includes(normalize(record.filename.replace(/\.(ttf|otf)$/i, '')));
}

function cleanHungCopies() {
  let removed = 0;
  return accessFonts('readwrite', store => {
    const request = store.getAll();
    request.onsuccess = () => {
      const copies = request.result.filter(isHungFont);
      for (const copy of copies.slice(0, -1)) {
        store.delete(copy.id);
        removed++;
      }
    };
    return request;
  }).then(() => removed);
}

async function addFont(record) {
  const digest = await fontDigest(record.blob);
  let result;
  await accessFonts('readwrite', store => {
    const request = store.getAll();
    request.onsuccess = () => {
      const existing = request.result.find(item => item.digest === digest);
      if (existing) {
        if (record.generatedFrom != null) store.put({ ...existing, ...record, id: existing.id, digest });
        result = { id: existing.id, duplicate: true };
      } else {
        const sameName = request.result.find(item => item.name === record.name);
        // Một tên chỉ có một mục: kiểu do Tạo family sinh ra không chèn thêm mục trùng tên với font bạn đã lưu.
        if (record.generatedFrom != null && sameName && sameName.generatedFrom == null) { result = { id: sameName.id, duplicate: true, kept: true }; return; }
        // Bản nháp tự sinh không bao giờ đè lên kiểu đã được sửa tay (có thể vừa sửa ở tab khác).
        const taken = record.draft && !record.manualChars?.length && request.result.find(item => item.manualChars?.length && (item.name === record.name || (item.family === record.family && identifyFamilyStyle(item) === identifyFamilyStyle(record))));
        if (taken) { result = { id: taken.id, duplicate: true, kept: true }; return; }
        const previous = record.prefixOnly ? sameName : record.generatedFrom != null
          ? sameName || request.result.find(item => item.generatedFrom != null && item.family === record.family && identifyFamilyStyle(item) === identifyFamilyStyle(record))
          : isHungFont(record) ? request.result.findLast(isHungFont) : undefined;
        const add = previous ? store.put({ ...record, digest, id: previous.id }) : store.add({ ...record, digest });
        add.onsuccess = () => { result = { id: add.result, duplicate: false }; };
      }
    };
    return request;
  });
  return result;
}

// Prefer the typographic family, which groups weights across legacy Windows families.
function fontFamilyFromBytes(bytes) {
  const data = new DataView(bytes);
  if (data.byteLength < 12) return '';
  const tables = data.getUint16(4);
  for (let i = 0; i < tables; i++) {
    const entry = 12 + i * 16;
    if (entry + 16 > data.byteLength) break;
    if (data.getUint32(entry) !== 0x6e616d65) continue;
    const start = data.getUint32(entry + 8);
    const end = start + data.getUint32(entry + 12);
    if (end > data.byteLength || end - start < 6) return '';
    const count = data.getUint16(start + 2);
    const strings = start + data.getUint16(start + 4);
    let best = '', priority = -1;
    for (let j = 0; j < count; j++) {
      const row = start + 6 + j * 12;
      if (row + 12 > Math.min(end, strings)) break;
      const platform = data.getUint16(row);
      const language = data.getUint16(row + 4);
      const nameId = data.getUint16(row + 6);
      if (![16, 1].includes(nameId) || ![0, 3].includes(platform)) continue;
      const length = data.getUint16(row + 8);
      const offset = strings + data.getUint16(row + 10);
      if (length % 2 || offset + length > end) continue;
      const value = new TextDecoder('utf-16be').decode(new Uint8Array(bytes, offset, length)).trim();
      const rank = (nameId === 16 ? 10 : 0) + (language === 0x409 ? 2 : 0) + (platform === 3 ? 1 : 0);
      if (value && rank > priority) {
        best = value;
        priority = rank;
      }
    }
    return best;
  }
  return '';
}

function familyName(value) {
  // Some legacy fonts include the weight in the family field itself.
  return value.replace(/(?:[\s_-]+(?:extra[\s_-]*light|xlight|ultra[\s_-]*light|thin|light|book|regular|medium|semi[\s_-]*bold|demi[\s_-]*bold|extra[\s_-]*bold|x[\s_-]*bold|ultra[\s_-]*bold|bold|black|heavy|italic|oblique|roman))+$/iu, '').trim() || value;
}

const nameOrder = new Intl.Collator('vi', { sensitivity: 'base', numeric: true });

export function setupFontCollection(getCurrentFont, vietnamize, assess) {
  const $ = id => document.getElementById(id);
  const dialog = $('font-collection');
  const files = $('collection-files');
  const fonts = $('collection-families');
  const name = $('collection-name');
  const sample = $('collection-sample');
  const preview = $('collection-preview');
  const download = $('collection-download');
  const saveCurrent = $('collection-save-current');
  const status = $('collection-status');
  let records = [];
  let selectedId;
  let page = 0;
  let groups = [];
  const expandedFamilies = new Set();
  const previousPage = $('collection-previous');
  const nextPage = $('collection-next');
  const familiesByDigest = new Map();
  let objectURL;
  let previewFace;
  let previewRevision = 0;
  let working = false;
  let editingRecord;
  const workspace = $('font-workspace');
  const createTab = $('open-font-workspace');
  const collectionTab = $('open-font-collection');
  const rulesTab = $('open-font-rules');
  const checkerTab = $('open-font-checker');
  const checkerPanel = $('font-checker');
  const rulesPanel = $('font-rules');
  const collectionVisible = () => !dialog.hidden;
  const tabs = [createTab, collectionTab, rulesTab, checkerTab];
  function selectTab(value) {
    const active = value === 'checker' ? checkerTab : value === 'rules' ? rulesTab : value ? collectionTab : createTab;
    workspace.hidden = active !== createTab;
    dialog.hidden = active !== collectionTab;
    rulesPanel.hidden = active !== rulesTab;
    checkerPanel.hidden = active !== checkerTab;
    for (const tab of tabs) {
      tab.setAttribute('aria-selected', String(tab === active));
      tab.tabIndex = tab === active ? 0 : -1;
    }
    if (active !== collectionTab) clearPreview();
  }
  createTab.addEventListener('click', () => selectTab(false));
  rulesTab.addEventListener('click', () => selectTab('rules'));
  checkerTab.addEventListener('click', () => selectTab('checker'));
  for (const tab of tabs) tab.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const index = tabs.indexOf(tab);
    const next = event.key === 'Home' ? tabs[0] : event.key === 'End' ? tabs.at(-1)
      : tabs[(index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length];
    next.click(); next.focus();
  });

  // Cổng phát hành: font Xưởng làm còn lỗi thì hỏi trước khi tải, nói rõ lỗi gì; tải tiếp thì tên file mang chữ NHÁP.
  // Mỗi link chỉ chạy một lượt kiểm một lúc và tải bằng link tạm riêng, không đụng href của link đang hiện.
  // Đọc riêng một file Thin không biết gạch đ có mất hay không: phải đặt cạnh Regular cùng họ trong Bộ sưu tập.
  async function againstRegular(record, file) {
    if (record.quality) return [];   // vừa tạo family: đã so với đúng font gốc lúc dựng, kết quả nằm trong quality.evenness
    const read = async blob => opentype.parse(await blob.arrayBuffer());
    const about = font => { const n = font.names.windows || font.names, first = key => Object.values(n[key] || {})[0] || ''; return { family: (first('preferredFamily') || first('fontFamily')).normalize('NFC').toLocaleLowerCase('vi'), weight: font.tables.os2?.usWeightClass, italic: !!font.tables.post?.italicAngle || !!((font.tables.os2?.fsSelection || 0) & 1) }; };
    const styled = await read(file), own = about(styled);
    if (own.weight === 400 && !own.italic) return [];
    for (const other of [...records].reverse()) {
      if (other.id === record.id) continue;
      let font; try { font = await read(other.blob); } catch { continue; }
      const its = about(font);
      if (its.family === own.family && its.weight === 400 && !its.italic) return compareStyle(font, styled, { from: 400, to: own.weight }).problems.map(p => p.chars + ': ' + p.message);
    }
    status.textContent = 'Chưa so được nét với kiểu Regular: Bộ sưu tập không có Regular cùng họ với “' + record.name + '”.';
    return [];
  }
  // Nét lệch chuẩn H, n so với chuẩn tuyệt đối: Regular lệch thì cả family lệch theo, so với Regular không thấy được.
  function stemBlockers(buffer) { try { const message = stemMessage(stemReport(opentype.parse(buffer))); return message ? [message + ' Bấm Tạo family trọn bộ để Xưởng cân cả family.'] : []; } catch { return []; } }
  function gateDownload(link, record) {
    let checking = false;
    link.onclick = async event => {
      event.preventDefault();
      if (checking) return;
      checking = true;
      try {
        let blockers = [], file = record.blob;
        try {
          const buffer = await record.blob.arrayBuffer(), packed = repack(buffer);
          if (packed) file = new Blob([packed], { type: 'font/ttf' });
          if (madeByXuong(buffer) || record.draft || record.quality || record.fromImages) blockers = [...releaseBlockers(await assessFont({ ...record, blob: file })), ...await againstRegular(record, file), ...stemBlockers(await file.arrayBuffer())];
        } catch (error) { blockers = ['Không đọc lại được file: ' + error.message]; }
        if (blockers.length && !(await ask('“' + record.name + '” chưa đạt cổng phát hành, còn ' + blockers.length + ' lỗi:\n• ' + blockers.slice(0, 6).join('\n• ') + (blockers.length > 6 ? '\n• …' : '') + '\nTải bản nháp để thử?', { ok: 'Tải bản nháp' }))) return;
        const url = URL.createObjectURL(file), temporary = document.createElement('a');
        temporary.href = url; temporary.download = blockers.length ? record.filename.replace(/(\.\w+)?$/, ' - NHAP$1') : record.filename;
        document.body.append(temporary); temporary.click(); temporary.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
      } finally { checking = false; }
    };
  }
  function clearPreview() {
    previewRevision++;
    if (objectURL) URL.revokeObjectURL(objectURL);
    objectURL = undefined;
    if (previewFace) document.fonts.delete(previewFace);
    previewFace = undefined;
    download.removeAttribute('href');
    preview.style.removeProperty('font-family');
  }

  async function showSelection() {
    clearPreview();
    const revision = previewRevision;
    const record = records.find(item => item.id === selectedId);
    $('collection-editor').hidden = !record;
    $('collection-empty').hidden = !!record;
    if (!record) return;
    name.value = record.name;
    const twins = records.filter(item => item.id !== record.id && item.name === record.name);
    $('collection-dedupe').hidden = !twins.length;
    $('collection-dedupe').textContent = 'Giữ mục này, xóa ' + twins.length + ' mục trùng tên';
    renderFamilyMatrix(record);
    preview.textContent = sample.value;
    objectURL = URL.createObjectURL(record.blob);
    download.href = objectURL;
    download.download = record.filename;
    gateDownload(download, record);
    try {
      const face = new FontFace('collection-preview-' + revision, await record.blob.arrayBuffer());
      await face.load();
      if (revision !== previewRevision || !collectionVisible()) return;
      document.fonts.add(face);
      previewFace = face;
      preview.style.fontFamily = face.family + ', serif';
    } catch {
      if (revision === previewRevision && collectionVisible()) status.textContent = 'Trình duyệt chưa xem thử được font này.';
    }
  }

  async function refresh(preferred = selectedId) {
    records = await accessFonts('readonly', store => store.getAll());
    // Font làm trên Xưởng lưu từ trước khi có tiền tố XFVN: đổi tên một lần (giữ bản cũ trong renamedFrom).
    const madeInXuong = record => 'fromImages' in record || record.generatedFrom != null || /Việt hóa/i.test(record.name);
    const pending = records.filter(record => madeInXuong(record) && !record.name.startsWith('XFVN - '));
    if (pending.length) {
      for (const record of pending) {
        try {
          const renamed = await withXuongPrefix(record);
          const digest = await fontDigest(renamed.blob);
          await accessFonts('readwrite', store => store.put({ ...renamed, digest,
            renamedFrom: record.renamedFrom || { name: record.name, filename: record.filename, blob: record.blob, digest: record.digest } }));
        } catch { /* Giữ nguyên font không đọc được bảng tên. */ }
      }
      records = await accessFonts('readonly', store => store.getAll());
    }
    // On first opening, automatically show the most recently saved font.
    // IndexedDB assigns increasing numeric IDs to newly added font records.
    const newest = records.reduce((latest, record) =>
      !latest || Number(record.id) > Number(latest.id) ? record : latest, null);
    selectedId = records.some(record => record.id === preferred)
      ? preferred
      : newest?.id;
    const grouped = new Map();
    for (const record of records) {
      let family = record.family || familiesByDigest.get(record.digest);
      if (!family) {
        const raw = fontFamilyFromBytes(await record.blob.arrayBuffer());
        family = familyName(raw || record.filename.replace(/\.(ttf|otf)$/i, '') || record.name);
        familiesByDigest.set(record.digest, family);
      }
      const key = family.normalize('NFC').toLocaleLowerCase('vi');
      if (!grouped.has(key)) grouped.set(key, { key, family, members: [] });
      grouped.get(key).members.push(record);
    }
    groups = [...grouped.values()].sort((a, b) => nameOrder.compare(a.family, b.family));
    for (const group of groups) {
      group.members.sort((a, b) => familyStyles.findIndex(style => style.style === identifyFamilyStyle(a)) - familyStyles.findIndex(style => style.style === identifyFamilyStyle(b)) || nameOrder.compare(a.name,b.name));
      if (group.members.some(record => record.id === selectedId)) expandedFamilies.add(group.key);
    }
    // Đặt lại tên bản Việt hóa ghép theo kiểu chữ cho khớp font gốc (chỉ tên trong bộ sưu tập), một lần.
    const renames = pairGroups().flatMap(group => group.rows.filter(row => row.renameTo && row.vietnamized.name !== row.renameTo));
    if (renames.length) {
      for (const row of renames) await accessFonts('readwrite', store => store.put({ ...row.vietnamized, name: row.renameTo, renamedFrom: row.vietnamized.renamedFrom || { name: row.vietnamized.name } }));
      return refresh(preferred);
    }
    $('collection-fonts').hidden = !records.length;
    $('collection-count').textContent = '(' + records.length + ')';
    renderFamilies(true);
    if (collectionVisible()) await showSelection();
  }

  function renderFamilyMatrix(selectedRecord) {
    const group = groups.find(group => group.members.some(item => item.id === selectedRecord.id));
    const matrix = $('collection-family-matrix'); matrix.replaceChildren();
    if (!group) return;
    const title = document.createElement('h3');
    const slots = new Set(group.members.map(identifyFamilyStyle).filter(style => familyStyles.some(item => item.style === style)));
    title.textContent = group.family + ' · ' + slots.size + ' kiểu đã có · không bắt buộc đủ ' + familyStyles.length; matrix.append(title);
    const grid = document.createElement('div'); grid.className = 'family-matrix';
    for (const weight of familyWeights) {
      const label = document.createElement('strong'); label.textContent = weight.name; grid.append(label);
      for (const italic of [false,true]) {
        const style = weight.name + (italic ? ' Italic' : '');
        const member = group.members.find(item => identifyFamilyStyle(item) === style);
        const button = document.createElement('button'); button.type = 'button';
        button.textContent = (italic ? 'Nghiêng' : 'Đứng') + ' · ' + (member ? member.draft ? 'Bản nháp · cần duyệt' : 'Đã có' : 'Chưa tạo');
        button.title = style; button.disabled = !member;
        button.setAttribute('aria-pressed', String(member?.id === selectedRecord.id));
        button.addEventListener('click', () => {
          if (working || familyRunning) return;
          selectedId = member.id; renderFamilies(true); showSelection();
        });
        grid.append(button);
      }
    }
    matrix.append(grid);
  }

  // Danh sách hai cột: mỗi dòng là một kiểu, trái là font gốc, phải là bản Việt hóa (XFVN) tương ứng.
  // Family gốc và family XFVN cùng tên được gộp thành một nhóm, tiêu đề ghi tiến độ Việt hóa.
  const VI_PREFIX = 'XFVN - ';
  const isVietnamized = record => record.name.startsWith(VI_PREFIX);
  // "Regular"/"Normal" ở cuối tên là kiểu mặc định: "XFVN - Sử Việt Kiêu Hùng Regular" vẫn là bản Việt hóa của "Sử Việt Kiêu Hùng".
  const matchKey = name => name.replace(/^XFVN - /, '').replace(/\s*Việt hóa\s*$/i, '').replace(/[\s_-]+(regular|normal)\s*$/i, '').normalize('NFC').toLocaleLowerCase('vi').replace(/[^\p{L}\p{N}]/gu, '');
  function pairGroups() {
    const merged = new Map();
    for (const group of groups) {
      const family = group.family.replace(/^XFVN - /, '').trim() || group.family;
      const key = family.normalize('NFC').toLocaleLowerCase('vi');
      if (!merged.has(key)) merged.set(key, { key, family, originals: [], vietnamized: [] });
      for (const record of group.members) merged.get(key)[isVietnamized(record) ? 'vietnamized' : 'originals'].push(record);
    }
    for (const group of merged.values()) {
      const used = new Set();
      group.rows = group.originals.map(original => {
        const pair = group.vietnamized.find(item => !used.has(item.id) && matchKey(item.name) === matchKey(original.name));
        if (pair) used.add(pair.id);
        return { original, vietnamized: pair };
      });
      // Bản Việt hóa cũ mang tên lệch (ví dụ "XFVN - Gilroy Thin" của "SVN-Gilroy Thin", đặt theo ô Tên bộ font lúc làm):
      // ghép theo kiểu chữ khi tên không khớp font gốc nào; nhiều bản cùng kiểu thì lấy bản lưu sau cùng.
      const originalKeys = new Set(group.originals.map(item => matchKey(item.name)));
      for (const row of group.rows) {
        if (row.vietnamized) continue;
        const style = identifyFamilyStyle(row.original);
        const candidates = group.vietnamized.filter(item => !used.has(item.id) && !originalKeys.has(matchKey(item.name)) && identifyFamilyStyle(item) === style);
        if (!candidates.length || group.rows.filter(other => !other.vietnamized && identifyFamilyStyle(other.original) === style).length > 1) continue;
        row.vietnamized = candidates.reduce((a, b) => Number(b.id) > Number(a.id) ? b : a);
        row.renameTo = VI_PREFIX + row.original.name;
        used.add(row.vietnamized.id);
      }
      for (const item of group.vietnamized) if (!used.has(item.id)) group.rows.push({ vietnamized: item });
      group.done = group.rows.filter(row => row.original && row.vietnamized).length;
    }
    return [...merged.values()].sort((a, b) => nameOrder.compare(a.family, b.family));
  }

  function renderFamilies(revealSelected = false, focusKey) {
    fonts.replaceChildren();
    const choose = (record, button) => {
      if (working || familyRunning) return;
      fonts.querySelectorAll('[aria-pressed="true"]').forEach(item => item.setAttribute('aria-pressed', 'false'));
      button.setAttribute('aria-pressed', 'true');
      selectedId = record.id;
      showSelection();
    };
    const cell = record => {
      if (!record) { const empty = document.createElement('span'); empty.className = 'collection-empty-cell'; empty.textContent = '—'; return empty; }
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'collection-variant';
      const twins = records.filter(item => item.name === record.name);
      // Mục trùng tên (lưu từ trước bản sửa): ghi rõ bản nào lưu sau để dễ chọn giữ.
      button.textContent = record.name + (twins.length > 1 ? (Math.max(...twins.map(item => Number(item.id))) === Number(record.id) ? ' · bản lưu sau' : ' · bản lưu trước') : '');
      button.title = button.textContent;
      button.setAttribute('aria-pressed', String(record.id === selectedId));
      button.addEventListener('click', () => choose(record, button));
      return button;
    };
    for (const group of pairGroups()) {
      if (group.rows.some(row => row.original?.id === selectedId || row.vietnamized?.id === selectedId) && revealSelected) expandedFamilies.add(group.key);
      const expanded = expandedFamilies.has(group.key);
      const header = document.createElement('button');
      header.type = 'button';
      header.className = 'collection-family';
      const progress = group.originals.length ? ' · Việt hóa ' + group.done + '/' + group.originals.length : ' · ' + group.vietnamized.length + ' bản Việt hóa';
      header.textContent = (expanded ? '▾ ' : '▸ ') + group.family + progress;
      header.title = header.textContent.slice(2);
      header.setAttribute('aria-expanded', String(expanded));
      header.addEventListener('click', () => {
        if (expanded) expandedFamilies.delete(group.key);
        else expandedFamilies.add(group.key);
        renderFamilies(false, group.key);
      });
      fonts.append(header);
      if (focusKey === group.key) header.focus();
      if (!expanded) continue;
      const head = document.createElement('div');
      head.className = 'collection-pair collection-pair-head';
      head.innerHTML = '<span>Font gốc</span><span>Việt hóa</span>';
      fonts.append(head);
      for (const row of group.rows) {
        const line = document.createElement('div');
        line.className = 'collection-pair' + (row.original && !row.vietnamized ? ' pending' : '');
        line.append(cell(row.original), cell(row.vietnamized));
        fonts.append(line);
      }
    }
    // Legacy paging controls are no longer needed.
    previousPage.hidden = true;
    nextPage.hidden = true;
    $('collection-page').hidden = true;
  }

  previousPage.addEventListener('click', () => { page--; renderFamilies(); });
  nextPage.addEventListener('click', () => { page++; renderFamilies(); });

  async function run(action) {
    // Đang chạy việc trước (lưu, Việt hóa cả family...): báo rõ thay vì im lặng không phản hồi khi bấm nút.
    if (working) { status.textContent = 'Bộ sưu tập đang xử lý việc trước, đợi xong rồi bấm lại.'; return; }
    working = true;
    files.disabled = saveCurrent.disabled = true;
    fonts.setAttribute('aria-busy', 'true');
    status.textContent = '';
    try {
      await action();
    } catch (error) {
      status.textContent = 'Không thể cập nhật bộ sưu tập. ' + error.message;
    } finally {
      working = false;
      files.disabled = false;
      fonts.removeAttribute('aria-busy');
      saveCurrent.disabled = !getCurrentFont();
    }
  }

  $('open-font-collection').addEventListener('click', () => {
    selectTab(true);
    run(async () => {
      const removed = await cleanHungCopies() + await cleanDuplicates();
      await refresh();
      if (removed) status.textContent = 'Đã xóa ' + removed + ' bản trùng font. Mỗi file chỉ giữ một bản.';
      else if (!records.length) status.textContent = 'Bạn chưa lưu font nào.';
    });
  });

  sample.addEventListener('input', () => { preview.textContent = sample.value; });

  files.addEventListener('change', () => {
    const batch = [...files.files];
    files.value = '';
    if (!batch.length) return;
    run(async () => {
      let saved = 0, last;
      const invalid = [], duplicates = [];
      for (const file of batch) {
        try {
          if (!/\.(ttf|otf)$/i.test(file.name)) throw new Error();
          const test = new FontFace('collection-validation', await file.arrayBuffer());
          await test.load();
        } catch {
          invalid.push(file.name);
          continue;
        }
        let base = file.name.replace(/\.(ttf|otf)$/i, '').slice(0, 94), next = base;
        const used = new Set((await accessFonts('readonly', store => store.getAll())).map(item => item.name));
        for (let n = 2; used.has(next); n++) next = base + ' (' + n + ')';   // không tạo hai mục cùng tên
        const record = { name: next, filename: file.name, blob: file };
        const result = await addFont(record);
        last = result.id;
        if (result.duplicate) duplicates.push(file.name);
        else saved++;
      }
      await refresh(last);
      status.textContent = `Đã lưu ${saved} font.` + (duplicates.length ? '\nTrùng font, đã bỏ qua: ' + duplicates.join(', ') : '')
        + (invalid.length ? '\nKhông đọc được: ' + invalid.join(', ') : '');
    });
  });

  saveCurrent.addEventListener('click', () => run(async () => {
    const record = getCurrentFont();
    if (!record) return;
    let result;
    if (editingRecord && record.name === editingRecord.name.slice(0, 40)) {
      const updated = { ...editingRecord, ...record, unbalanced: undefined, digest: await fontDigest(record.blob) };
      await accessFonts('readwrite', store => store.put(updated));
      editingRecord = updated;
      result = { id: updated.id, duplicate: false };
    } else {
      // Cùng tên tức là cùng font đang làm tiếp (ví dụ sau khi tải lại trang): lưu đè bản mới nhất cùng tên,
      // không tạo thêm một mục trùng tên. Muốn giữ bản cũ thì đổi tên trước khi lưu.
      const all = await accessFonts('readonly', store => store.getAll());
      const same = all.filter(item => item.name === record.name).sort((a, b) => Number(b.id) - Number(a.id))[0];
      if (same) {
        const updated = { ...same, ...record, unbalanced: undefined, id: same.id, digest: await fontDigest(record.blob) };
        await accessFonts('readwrite', store => store.put(updated));
        editingRecord = updated;
        result = { id: same.id, duplicate: false, replaced: true };
      } else result = await addFont(record);
    }
    const { id, duplicate, replaced } = result;
    await refresh(id);
    status.textContent = duplicate ? 'Trùng font: ' + record.name + ' đã có trong bộ sưu tập.'
      : replaced ? 'Đã cập nhật ' + record.name + ' (lưu đè bản cùng tên, không tạo mục mới).' : 'Đã lưu ' + record.name + '.';
  }));

  $('collection-dedupe').addEventListener('click', async () => {
    const record = records.find(item => item.id === selectedId);
    const twins = record ? records.filter(item => item.id !== record.id && item.name === record.name) : [];
    if (working || !twins.length || !(await ask('Giữ mục đang chọn và xóa ' + twins.length + ' mục khác cùng tên “' + record.name + '” khỏi bộ sưu tập? Không hoàn tác được.', { ok: 'Xóa mục trùng' }))) return;
    run(async () => {
      await accessFonts('readwrite', store => twins.map(item => store.delete(item.id)).at(-1));
      await refresh(record.id);
      status.textContent = 'Đã xóa ' + twins.length + ' mục trùng tên, giữ mục đang chọn.';
    });
  });

  $('collection-rename').addEventListener('submit', event => {
    event.preventDefault();
    const record = records.find(item => item.id === selectedId);
    const next = name.value.trim();
    if (!record || !next) return;
    run(async () => {
      await accessFonts('readwrite', store => store.put({ ...record, name: next }));
      await refresh(record.id);
      status.textContent = 'Đã lưu tên font.';
    });
  });

  // Font gốc đã đủ chữ tiếng Việt (ví dụ font SVN-...): không ghép dấu, chỉ lưu bản sao mang tiền tố XFVN
  // (đổi tên trong file, outline giữ nguyên từng byte). Cùng family còn font như vậy thì hỏi làm luôn cả family.
  const vietnameseLetters = charset.filter(char => [...char.normalize('NFD')].length > 1 || char === 'đ' || char === 'Đ');
  async function hasVietnamese(record) {
    try {
      const font = opentype.parse(await record.blob.arrayBuffer());
      return vietnameseLetters.every(char => font.charToGlyphIndex(char) > 0);
    } catch { return false; }
  }
  async function addPrefixedCopy(record) {
    const copy = await withXuongPrefix({ name: record.name, filename: record.filename, blob: record.blob, ...(record.family ? { family: record.family } : {}), generatedFrom: record.id });
    await addFont({ ...copy, generatedFrom: record.id, prefixOnly: true });
  }
  $('collection-vietnamize').addEventListener('click', () => {
    const record = records.find(item => item.id === selectedId);
    if (!record) return;
    run(async () => {
      if (!isVietnamized(record) && await hasVietnamese(record)) {
        const group = pairGroups().find(item => item.rows.some(row => row.original?.id === record.id));
        const others = [];
        for (const row of group?.rows || []) if (row.original && !row.vietnamized && row.original.id !== record.id && await hasVietnamese(row.original)) others.push(row.original);
        const targets = [record, ...(others.length && await ask(record.name + ' đã có đủ chữ tiếng Việt nên chỉ cần thêm tiền tố XFVN. Làm luôn cho ' + others.length + ' font cùng family cũng đã có tiếng Việt và chưa có bản XFVN?', { ok: 'Làm cả family', cancel: 'Chỉ font này' }) ? others : [])];
        for (const item of targets) await addPrefixedCopy(item);
        await refresh(record.id);
        status.textContent = 'Font đã có tiếng Việt: chỉ thêm tiền tố XFVN, không ghép lại dấu. Đã tạo ' + targets.length + ' bản: ' + targets.map(item => 'XFVN - ' + item.name).join(', ') + '.';
        return;
      }
      const before = getCurrentFont();
      if (!(await vietnamize(record))) return;
      editingRecord = undefined; selectTab(false);
      // Lưu luôn bản Việt hóa để bấm Tạo family trọn bộ được ngay. Đã có bản cùng tên (có thể mang chữ sửa tay) thì không đè.
      let made; for (let i = 0; i < 100 && !made; i++) { await new Promise(done => setTimeout(done, 200)); const now = getCurrentFont(); if (now && now !== before) made = now; }
      const taken = made && (await accessFonts('readonly', store => store.getAll())).some(item => item.name === made.name), note = $('status');
      if (made && !taken) { const { id } = await addFont(made); await refresh(id); }
      if (note) note.textContent += !made ? ' Chưa lưu vào Bộ sưu tập: bấm Lưu font đang làm.' : taken ? ' Bộ sưu tập đã có ' + made.name + ' nên chưa lưu đè; muốn thay thì bấm Lưu font đang làm.' : ' Đã lưu ' + made.name + ' vào Bộ sưu tập; xem ưng thì sang đó bấm Tạo family trọn bộ.';
      if (made && note) { const uneven = stemMessage(stemReport(opentype.parse(await made.blob.arrayBuffer()))); if (uneven) note.textContent += ' ' + uneven + ' Bấm Tạo family trọn bộ thì Xưởng tự cân nét cả family.'; }
    });
  });


  for (const [id, wholeFamily] of [['collection-quality', false], ['collection-family-quality', true]]) $(id).addEventListener('click', () => {
    const record = records.find(item => item.id === selectedId);
    if (!record || working || familyRunning) return;
    const group = groups.find(group => group.members.some(item => item.id === record.id));
    run(async () => { selectTab(false); await assess(wholeFamily ? group.members : [record]); });
  });

  $('collection-edit').addEventListener('click', () => {
    const record = records.find(item => item.id === selectedId);
    if (!record) return;
    run(async () => {
      // Bản Việt hóa (XFVN): đưa kèm font gốc để biết chữ nào do Xưởng ghép, cho phép Tạo dấu tiếng Việt ghép lại.
      const original = isVietnamized(record) ? records.find(item => !isVietnamized(item) && matchKey(item.name) === matchKey(record.name)) : undefined;
      if (await vietnamize(record, { editOnly: true, original })) {
        editingRecord = record;
        selectedId = record.id;
        selectTab(false);
      }
    });
  });

  const familyDialog = $('family-dialog');
  let familyRecord;
  let familyRunning = false;
  const familyAssets = [];
  const picker = $('family-style-picker');
  for (const weight of familyWeights) {
    const row = document.createElement('div'); row.className = 'family-picker-row';
    const title = document.createElement('strong'); title.textContent = weight.name + ' · ' + weight.weight; row.append(title);
    for (const italic of [false, true]) {
      const style = weight.name + (italic ? ' Italic' : '');
      const label = document.createElement('label'); label.className = 'check';
      const check = document.createElement('input'); check.type = 'checkbox'; check.checked = !italic; check.value = style; check.name = 'family-style';
      label.append(check, document.createTextNode(style)); row.append(label);
    }
    picker.append(row);
  }
  // Kiểm trước kiểu nào font gốc làm được theo quy tắc skill: kiểu không đạt làm mờ, không chọn được (rê chuột xem lý do).
  let feasibilityRun = 0;
  async function checkFeasibility() {
    const run = ++feasibilityRun, record = familyRecord, note = $('family-status');
    if (!record) return;
    picker.querySelectorAll('input').forEach(input => {
      if (!input.dataset.infeasible) return;
      delete input.dataset.infeasible; input.disabled = !!input.dataset.occupied;
      input.parentElement.title = input.disabled ? 'Đã có: giữ nguyên file và bản sửa hiện tại.' : 'Sinh bản nháp cần duyệt';
    });
    note.textContent = 'Đang kiểm kiểu nào font gốc làm được…';
    try {
      const verdict = await familyFeasibility(record, { baseWeight: $('family-base-weight').value }, name => { if (run === feasibilityRun) note.textContent = 'Đang kiểm kiểu ' + name + '…'; });
      if (run !== feasibilityRun) return;
      const bad = [];
      picker.querySelectorAll('input').forEach(input => {
        const reason = verdict.get(input.value.replace(/ Italic$/, ''));
        if (!reason || input.dataset.occupied) return;
        input.dataset.infeasible = 'true'; input.disabled = true; input.checked = false;
        input.parentElement.title = 'Font gốc không làm được kiểu này: ' + reason;
        if (!input.value.endsWith(' Italic')) bad.push(input.value + ' (' + reason + ')');
      });
      updateFamilyCount();
      note.textContent = bad.length ? 'Kiểu mờ là kiểu font gốc không làm được theo quy tắc, nên không tạo: ' + bad.join('; ') + '.' : 'Font gốc làm được mọi kiểu chưa có.';
    } catch (error) { if (run === feasibilityRun) note.textContent = 'Chưa kiểm trước được: ' + error.message; }
  }
  $('family-base-weight').addEventListener('change', checkFeasibility);
  function updateFamilyCount() {
    $('family-selection-count').textContent = picker.querySelectorAll('input:checked').length + ' / ' + familyStyles.length + ' kiểu';
  }
  picker.addEventListener('change', updateFamilyCount);
  for (const [id, condition] of [['family-select-all', () => true],['family-select-none', () => false],['family-select-upright', input => !input.value.endsWith(' Italic')]]) $(id).addEventListener('click', () => {
    if (familyRunning) return;
    picker.querySelectorAll('input').forEach(input => { input.checked = !input.dataset.occupied && !input.dataset.infeasible && condition(input); }); updateFamilyCount();
  });
  const showUnbalance = () => { $('family-unbalance').hidden = !groups.find(group => group.members.some(item => item.id === familyRecord?.id))?.members.some(item => item.unbalanced); };
  async function openFamily() {
    if (working || familyRunning) return;
    familyRecord = records.find(record => record.id === selectedId);
    if (!familyRecord) return;
    const group = groups.find(group => group.members.some(record => record.id === familyRecord.id));
    familyRecord = { ...familyRecord, family: group?.family || familyRecord.name };
    $('family-status').textContent = '';
    $('family-source').textContent = 'Font gốc: ' + familyRecord.name + '. Các kiểu đã có được giữ nguyên; chỉ sinh kiểu chưa có.';
    const anchor = familyStyles.find(style => style.style === identifyFamilyStyle(familyRecord));
    $('family-base-weight').value = String(anchor?.weight || 400);
    const occupied = new Set(group?.members.map(identifyFamilyStyle) || []);
    picker.querySelectorAll('input').forEach(input => {
      input.dataset.occupied = occupied.has(input.value) ? 'true' : '';
      input.disabled = occupied.has(input.value);
      input.checked = !input.disabled && !input.value.endsWith(' Italic');
      input.parentElement.title = input.disabled ? 'Đã có: giữ nguyên file và bản sửa hiện tại.' : 'Sinh bản nháp cần duyệt';
    });
    updateFamilyCount();
    showUnbalance();
    familyDialog.hidden = false;
    const checked = checkFeasibility();
    $('family-title').focus();
    familyDialog.scrollIntoView({ block: 'start', behavior: 'smooth' });
    return checked;
  }
  // Tự cân nét cả family trong một lần (người dùng 22/12/2026: sửa là sửa toàn bộ family, tự động tối đa): kiểu Xưởng đã có
  // trong Bộ sưu tập được cân tại chỗ (giữ bản trước để hoàn tác), font gốc của nhà thiết kế thì giữ nguyên và thêm bản đã
  // cân, kiểu sắp sinh được cân lúc dựng. Chữ sửa tay không đổi, chỉ báo. Trả về { balance: kiểu sắp sinh có cân không, note }.
  async function evenFamily(record, say) {
    // Nhận kiểu do Xưởng làm theo dấu trong file, không chỉ theo tên: nạp lại từ máy thì mục mang tên file, không có tiền tố.
    const members = [], own = new Set();
    for (const item of groups.find(group => group.members.some(v => v.id === record.id))?.members || []) { if (isVietnamized(item) || madeByXuong(await item.blob.arrayBuffer())) own.add(item.id); if (own.has(item.id) || item.id === record.id) members.push(item); }
    const report = async item => stemReport(opentype.parse(await item.blob.arrayBuffer()));
    say('Đang đo độ đều nét của ' + members.length + ' kiểu đã có…');
    const base = await report(record); if (!base.applies) return { balance: false, note: '' };
    let uneven = 0;
    for (const item of members) { try { const r = await report(item); if (r.applies && r.needs && !item.unbalanced) uneven++; } catch { /* file lạ: để nguyên */ } await new Promise(done => setTimeout(done, 0)); }
    if (!uneven) return { balance: !!record.unbalanced || !base.off.length, note: '' };
    const made = [], failed = [];
    for (const item of members) {
      const style = identifyFamilyStyle(item), known = familyStyles.find(v => v.style === style); if (!known || item.unbalanced) continue;
      say('Đang cân nét ' + style + '…'); await new Promise(done => setTimeout(done, 0));
      try { made.push({ item, style, blob: await balanceFontFile(item.blob, { family: item.family || record.family, style, weight: known.weight, italic: known.italic, locked: item.manualChars || [] }) }); } catch (error) { failed.push(style + ' (' + error.message + ')'); }
    }
    for (const { item, style, blob } of made) {
      if (own.has(item.id)) { const { quality, ...kept } = item, digest = await fontDigest(blob); await accessFonts('readwrite', store => store.put({ ...kept, blob, digest, unbalanced: { blob: item.blob, digest: item.digest } })); }
      else { const { id, digest, ...copy } = item; const added = await addFont(await withXuongPrefix({ ...copy, blob, family: item.family || record.family, generatedFrom: id, draft: true })); if (added?.kept) failed.push(style + ' (Bộ sưu tập đã có bản cùng tên, không ghi đè)'); }
    }
    // Hình trước và sau của kiểu gốc, mảnh nhất, đậm nhất: việc tự làm thì phải cho thấy ngay.
    const order = made.filter(v => !v.style.endsWith('Italic')).sort((a, b) => familyStyles.findIndex(v => v.style === a.style) - familyStyles.findIndex(v => v.style === b.style)), proof = document.createElement('div');
    proof.className = 'even-proof'; for (const text of ['', 'Trước khi cân nét', 'Sau khi cân nét']) { const head = document.createElement('b'); head.textContent = text; proof.append(head); }
    for (const v of new Set([order[0], order.find(v => v.item.id === record.id), order.at(-1)].filter(Boolean))) { const label = document.createElement('b'); label.textContent = v.style; proof.append(label);
      for (const blob of [v.item.blob, v.blob]) { const cell = document.createElement('span'); cell.textContent = 'ĐDOƠUƯERQYVWN Quê hương Ý Yên'; try { const face = new FontFace('even-' + crypto.randomUUID(), await blob.arrayBuffer()); await face.load(); document.fonts.add(face); familyAssets.push({ face, url: '' }); cell.style.fontFamily = face.family; } catch { cell.textContent = 'Chưa xem thử được'; } proof.append(cell); } }
    if (order.length) $('family-results').append(proof);
    const hand = [...new Set(made.flatMap(v => v.item.manualChars || []))];
    return { balance: made.length > 0, note: (made.length ? ' Đã tự cân nét, canh hàng ' + made.length + ' kiểu đã có (lệch: ' + base.off.join(' ') + ').' : '') + (hand.length ? ' Chữ sửa tay giữ nguyên: ' + hand.slice(0, 20).join(' ') + (hand.length > 20 ? ' …' : '') + '.' : '') + (failed.length ? ' Chưa cân được: ' + failed.join('; ') + '.' : '') };
  }
  $('family-unbalance').addEventListener('click', async () => {
    if (familyRunning || working || !familyRecord) return;
    const group = groups.find(group => group.members.some(v => v.id === familyRecord.id)), members = (group?.members || []).filter(item => item.unbalanced);
    if (!members.length || !(await ask('Trả ' + members.length + ' kiểu về nét trước khi cân? Kiểu sinh ra sau khi cân vẫn giữ nét đã cân; muốn đổi thì xóa rồi tạo lại.', { ok: 'Hoàn tác cân nét' }))) return;
    for (const { unbalanced, ...item } of members) await accessFonts('readwrite', store => store.put({ ...item, ...unbalanced }));
    await refresh(familyRecord.id); familyRecord = { ...records.find(item => item.id === familyRecord.id), family: familyRecord.family };
    $('family-unbalance').hidden = true; $('family-status').textContent = 'Đã trả ' + members.length + ' kiểu về nét trước khi cân.';
  });
  $('collection-family-open').addEventListener('click', openFamily);
  // Một nút: kiểm kiểu nào font gốc làm được, chọn hết kiểu chưa có (đứng và nghiêng) rồi tạo luôn.
  $('collection-family-all').addEventListener('click', async () => {
    if (working || familyRunning) return;
    await openFamily();
    if (!familyRecord || familyRunning || familyDialog.hidden) return;   // đã đóng trong lúc kiểm thì thôi
    $('family-select-all').click(); $('family-create').click();
  });
  $('family-close').addEventListener('click', () => {
    if (familyRunning) return;
    familyDialog.hidden = true;
    for (const asset of familyAssets) { URL.revokeObjectURL(asset.url); document.fonts.delete(asset.face); }
    familyAssets.length = 0;
    $('family-results').replaceChildren();
  });
  $('family-create').addEventListener('click', async () => {
    if (familyRunning || !familyRecord) return;
    if (familyRecord.italic || identifyFamilyStyle(familyRecord).endsWith(' Italic')) { $('family-status').textContent = 'Chọn một kiểu đứng làm font gốc để tránh nghiêng chữ hai lần.'; return; }
    const styles = [...picker.querySelectorAll('input:checked:not(:disabled)')].map(input => input.value);
    familyRunning = true;
    $('family-create').disabled = $('family-close').disabled = true;
    for (const input of familyDialog.querySelectorAll('input,select')) input.disabled = true;
    for (const asset of familyAssets) { URL.revokeObjectURL(asset.url); document.fonts.delete(asset.face); }
    familyAssets.length = 0;
    $('family-results').replaceChildren();
    $('family-status').textContent = 'Đang tạo family…';
    let savedCount = 0;
    const failures = [];
    const anchor = familyWeights.find(item => item.weight === Number($('family-base-weight').value));
    const sourceId = familyRecord.id;
    try {
      $('family-status').textContent = 'Đang kiểm file gốc trước khi tạo…';
      const preflight = familyPreflight(opentype.parse(await familyRecord.blob.arrayBuffer()), { baseWeight: anchor.weight });
      if (!preflight.ready) throw new Error(preflight.problems.join('. ') + '. Hãy mở để chỉnh sửa và kiểm lại.');
      const even = await evenFamily(familyRecord, text => { $('family-status').textContent = text; });
      if (!styles.length) { await refresh(familyRecord.id); $('family-status').textContent = even.note ? even.note.trim() + ' Family đã có đủ các kiểu làm được.' : 'Không có kiểu mới để tạo, nét của các kiểu đã có đều.'; return; }
      $('family-status').textContent = 'Đang tạo family…';
      const existingStyles = groups.find(group => group.family === familyRecord.family)?.members.map(identifyFamilyStyle) || [];
      // Dựng kiểu mới từ hình trước khi cân rồi cân từng kiểu: dựng từ bản đã cân làm gãy đuôi m F ở kiểu mảnh.
      const before = records.find(item => item.id === sourceId)?.unbalanced || familyRecord.unbalanced;
      await createFontFamily(before && even.balance ? { ...familyRecord, blob: before.blob } : familyRecord, styles, $('family-text').value, async result => {
        const face = new FontFace('family-proof-' + crypto.randomUUID(), await result.blob.arrayBuffer());
        let previewLoaded = false;
        try { await face.load(); document.fonts.add(face); previewLoaded = true; }
        catch { /* Preview failure must not discard a validated exported font. */ }
        const url = URL.createObjectURL(result.blob);
        familyAssets.push({ face, url });
        const row = document.createElement('section');
        row.style.cssText = 'padding:12px 0;border-bottom:1px solid var(--line)';
        const label = document.createElement('strong');
        label.textContent = result.style + (result.draft ? result.italic ? ' · Oblique tự động · cần duyệt' : ' · Bản nháp' : ' · Font gốc');
        // Kết quả tự đối chiếu quy tắc skill của kiểu vừa sinh (đo trong createFontFamily).
        const auditLine = document.createElement('p');
        auditLine.className = 'help';
        auditLine.textContent = result.quality?.audit || '';
        const proof = document.createElement('p');
        proof.style.cssText = 'font-size:32px;line-height:1.6;font-weight:400;font-style:normal;font-synthesis:none;letter-spacing:0;margin:8px 0;overflow-wrap:anywhere;white-space:pre-wrap';
        if (previewLoaded) proof.style.fontFamily = face.family;
        else proof.title = 'Trình duyệt chưa xem thử được kiểu này. Bạn vẫn có thể tải font để kiểm tra.';
        proof.textContent = result.text;
        const link = document.createElement('a');
        link.className = 'download'; link.href = url; link.download = result.filename; link.textContent = 'Tải ' + result.style; gateDownload(link, result);
        // Regular already exists as the selected source. Save only new styles.
        let savedId = result.isSource ? sourceId : undefined;
        if (!result.isSource) {
          const { text, ...saved } = result;
          savedId = (await addFont(await withXuongPrefix({ ...saved, generatedFrom: familyRecord.generatedFrom ?? familyRecord.id })))?.id;
        }
        const savedLabel = document.createElement('span');
        savedCount++;
        savedLabel.textContent = result.isSource ? 'Font gốc trong bộ sưu tập' : 'Đã tự lưu vào ' + result.family;
        const editButton = document.createElement('button');
        editButton.disabled = true;
        editButton.dataset.familyEdit = '';
        editButton.type = 'button'; editButton.textContent = 'Chỉnh sửa ' + result.style;
        // Kiểu đã lưu mang tên "XFVN - ..." nên tìm theo id vừa lưu, không theo tên family gốc.
        editButton.addEventListener('click', () => run(async () => {
          const target = records.find(item => item.id === savedId);
          if (!target) { $('family-status').textContent = 'Không tìm thấy ' + result.style + ' trong bộ sưu tập. Hãy mở từ danh sách bộ sưu tập.'; return; }
          const original = isVietnamized(target) ? records.find(item => !isVietnamized(item) && matchKey(item.name) === matchKey(target.name)) : undefined;
          if (await vietnamize(target, { editOnly: true, original })) { editingRecord = target; selectedId = target.id; selectTab(false); }
        }));
        const actions = document.createElement('div'); actions.className = 'tool-row'; actions.append(link,editButton,savedLabel);
        row.append(label,auditLine,proof,actions); $('family-results').append(row);
        $('family-status').textContent = 'Đã hoàn tất ' + savedCount + ' / ' + styles.length + ': ' + result.style + '.';
      }, { existingStyles, balance: even.balance, baseWeight: anchor.weight, masters: (groups.find(group => group.family === familyRecord.family)?.members || []).filter(item => item.id !== sourceId && !item.generatedFrom && !item.quality && !identifyFamilyStyle(item).endsWith(' Italic')).map(item => ({ blob: item.blob, weight: familyStyles.find(style => style.style === identifyFamilyStyle(item))?.weight })).filter(item => item.weight), angle: Number($('family-italic-angle').value), onError: (style, error) => { failures.push(style + ': ' + error.message); } });
      await refresh(familyRecord.id);
      $('family-status').textContent = 'Hoàn tất ' + savedCount + ' / ' + styles.length + ' kiểu trong family ' + familyRecord.family + '.' + even.note + (failures.length ? '\nChưa tạo được: ' + failures.join('\n') : ' Các bản nháp đã qua kiểm glyph và metadata; còn cần duyệt dấu, lòng chữ, khoảng cách và ứng dụng thực tế.');
    } catch (error) {
      await refresh(familyRecord.id);
      $('family-status').textContent = 'Tạo family chưa hoàn tất: ' + error.message + '. Các kiểu đã lưu vẫn có trong bộ sưu tập.';
    }
    finally { familyRunning = false; showUnbalance(); $('family-create').disabled = $('family-close').disabled = false;
      for (const input of familyDialog.querySelectorAll('input,select')) input.disabled = !!input.dataset.occupied;
      familyDialog.querySelectorAll('[data-family-edit]').forEach(button => { button.disabled = false; });
    }
  });

  $('collection-remove').addEventListener('click', async () => {
    const record = records.find(item => item.id === selectedId);
    if (working || !record || !(await ask('Xóa “' + record.name + '” khỏi bộ sưu tập?', { ok: 'Xóa font' }))) return;
    run(async () => {
      await accessFonts('readwrite', store => store.delete(record.id));
      await refresh();
      status.textContent = 'Đã xóa khỏi bộ sưu tập.';
    });
  });
  return {
    async storeProjectStyle(record) {
      const all=await accessFonts('readonly',store=>store.getAll());
      const existing=all.find(item=>item.projectId===record.projectId&&item.style===record.style)||all.filter(item=>item.name===record.name).sort((a,b)=>Number(b.id)-Number(a.id))[0];
      const digest=await fontDigest(record.blob);
      if(existing)await accessFonts('readwrite',store=>store.put({...record,id:existing.id,digest}));
      else await accessFonts('readwrite',store=>store.add({...record,digest}));
      await refresh();
    },
    async editRecord(record) {
      if (working || familyRunning) return false;
      let opened = false;
      await run(async () => {
        if (await vietnamize(record, { editOnly: true })) {
          editingRecord = record.id != null ? record : undefined;
          selectedId = record.id; selectTab(false); opened = true;
        }
      });
      return opened;
    }
  };

}
