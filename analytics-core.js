/* ============================================================
   Sprint Analytics · hesaplama çekirdeği
   Tarayıcıdan bağımsız, saf fonksiyonlar (Node testleri: tests/analytics.test.mjs).
   - xlsx okuma: kendi zip okuyucusu (DecompressionStream) + regex tabanlı XML ayrıştırma
   - sarı satır tespiti, sekme ↔ sprint eşleme, haftalık ve dönemsel metrikler
   ============================================================ */

/* ---------- Story Point dönüşümü ---------- */
export const SIZE_SP = { "xx small": 0.2, "x small": 0.5, "small": 1, "medium": 2, "large": 4, "x large": 8 };
const SHORT_TO_LONG = { XXS: "xx small", XS: "x small", S: "small", M: "medium", L: "large", XL: "x large" };
export const SIZE_CODE = { "xx small": "XXS", "x small": "XS", "small": "S", "medium": "M", "large": "L", "x large": "XL" };
export const SIZE_ORDER = ["XXS", "XS", "S", "M", "L", "XL"];

export function normSize(raw) {
  const s = String(raw ?? "").trim().replace(/\s+/g, " ");
  if (!s) return "";
  if (SHORT_TO_LONG[s.toUpperCase()]) return SHORT_TO_LONG[s.toUpperCase()];
  return s.toLowerCase();
}
/** Tanımsız ya da boş size → null (sıfır kabul edilmez; eksik veri olarak gösterilir). */
export function sizeToSp(raw) {
  const k = normSize(raw);
  return Object.prototype.hasOwnProperty.call(SIZE_SP, k) ? SIZE_SP[k] : null;
}
export const sizeCode = raw => SIZE_CODE[normSize(raw)] || "";
export const r1 = n => Math.round((Number(n) || 0) * 10) / 10;

/* ---------- Tarih yardımcıları (ISO YYYY-MM-DD, saat dilimi yok) ---------- */
const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, agu: 7, sep: 8, oct: 9, nov: 10, dec: 11,
  oca: 0, şub: 1, sub: 1, nis: 3, haz: 5, tem: 6, ağu: 7, eyl: 8, eki: 9, kas: 10, ara: 11 };
const pad = n => String(n).padStart(2, "0");
export const isoOf = (y, m, d) => { const t = new Date(Date.UTC(y, m, d)); return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`; };
export const dayNum = iso => Math.round(Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10)) / 864e5);
export const addDays = (iso, n) => { const t = new Date((dayNum(iso) + n) * 864e5); return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`; };

/**
 * Haftalık sekme adını çözer: "12-16 Oct", "1-4 Dec", "28 Sep - 02 Oct", "29 - 3 Jul".
 * year: başlangıç ayının yılı. Dönüş: { start, end } (ISO) ya da null.
 */
export function parseWeekTab(name, year) {
  const m = String(name).trim().match(/^(\d{1,2})\s*([A-Za-zÇĞİÖŞÜçğıöşü]{3,})?\s*-\s*(\d{1,2})\s*([A-Za-zÇĞİÖŞÜçğıöşü]{3,})$/);
  if (!m) return null;
  const mon = s => MONTHS[s.slice(0, 3).toLocaleLowerCase("tr")];
  const endMon = mon(m[4]);
  if (endMon === undefined) return null;
  const d1 = +m[1], d2 = +m[3];
  let startMon = m[2] ? mon(m[2]) : (d1 > d2 ? endMon - 1 : endMon);
  if (startMon === undefined) return null;
  const startYear = year, endYear = (startMon > endMon || startMon < 0) ? year + 1 : year;
  if (startMon < 0) startMon += 12;
  return { start: isoOf(startYear, startMon, d1), end: isoOf(endYear, endMon, d2) };
}

/**
 * Haftalık sekmelere yıl atar. Sekme adlarında yıl yok; Sheet'te sekmeler yeniden eskiye dizili.
 * İlk (en yeni) sekme bugünün yılına göre konur; tarih sırası geri gittikçe yıl azaltılır.
 * Dönüş: [{ name, start, end }] (yeniden eskiye)
 */
export function datedTabs(tabNames, today) {
  const t = today || new Date().toISOString().slice(0, 10);
  let year = +t.slice(0, 4), prev = null;
  const out = [];
  for (const name of tabNames) {
    let p = parseWeekTab(name, year);
    if (!p) continue;
    if (!prev && dayNum(p.start) > dayNum(t) + 45) { year -= 1; p = parseWeekTab(name, year); }   // gelecekte görünüyorsa geçen yıl
    while (prev && dayNum(p.start) >= dayNum(prev)) { year -= 1; p = parseWeekTab(name, year); }  // sıra geri gitmeli
    out.push({ name, ...p }); prev = p.start;
  }
  return out;
}
/**
 * Sprint başlangıcına (Pazartesi) karşılık gelen haftalık sekmeyi bulur.
 * Sekmenin başlangıcı sprint haftasının içinde olmalı (ör. 30 Kasım → "1-4 Dec").
 */
export function findTabForSprint(sprintIso, tabNames, today) {
  const s = dayNum(sprintIso);
  let best = null;
  for (const tab of datedTabs(tabNames, today)) {
    const diff = dayNum(tab.start) - s;
    if (diff >= -2 && diff <= 6 && (!best || Math.abs(diff) < Math.abs(best.diff))) best = { ...tab, diff };
  }
  return best ? best.name : null;
}

/* ---------- Minimal xlsx okuyucu ---------- */
const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

/** Zip içindeki dosyaların listesini çıkarır (ZIP64 olmayan arşivler). */
export function zipIndex(bytes) {
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) if (u32(bytes, i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error("Geçersiz xlsx (zip dizini bulunamadı)");
  const count = u16(bytes, eocd + 10); let p = u32(bytes, eocd + 16);
  const dec = new TextDecoder(), files = {};
  for (let i = 0; i < count; i++) {
    if (u32(bytes, p) !== 0x02014b50) throw new Error("Geçersiz xlsx (zip kaydı)");
    const method = u16(bytes, p + 10), csize = u32(bytes, p + 20), nlen = u16(bytes, p + 28), elen = u16(bytes, p + 30), clen = u16(bytes, p + 32), off = u32(bytes, p + 42);
    const name = dec.decode(bytes.subarray(p + 46, p + 46 + nlen));
    files[name] = { method, csize, off };
    p += 46 + nlen + elen + clen;
  }
  return files;
}
/** Tek bir dosyayı açar ve metin olarak döndürür. */
export async function zipText(bytes, files, name) {
  const f = files[name]; if (!f) return null;
  const nlen = u16(bytes, f.off + 26), elen = u16(bytes, f.off + 28), start = f.off + 30 + nlen + elen;
  const data = bytes.subarray(start, start + f.csize);
  if (f.method === 0) return new TextDecoder().decode(data);
  if (f.method !== 8) throw new Error("Desteklenmeyen sıkıştırma: " + f.method);
  const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
  return new Response(stream).text();
}

const decodeXml = s => s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e) => e[0] === "#"
  ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : +e.slice(1))
  : ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" })[e.toLowerCase()]);
const attr = (tag, a) => { const m = tag.match(new RegExp(`\\s${a}="([^"]*)"`)); return m ? decodeXml(m[1]) : null; };

export function parseWorkbook(workbookXml, relsXml) {
  const rels = {};
  for (const m of relsXml.matchAll(/<Relationship\b[^>]*>/g)) rels[attr(m[0], "Id")] = attr(m[0], "Target");
  return [...workbookXml.matchAll(/<sheet\b[^>]*>/g)].map(m => {
    const target = rels[attr(m[0], "r:id")] || "";
    return { name: attr(m[0], "name"), path: target.startsWith("/") ? target.slice(1) : "xl/" + target.replace(/^\.?\//, "") };
  });
}
/** styles.xml → her stil (s) için dolgu rengi (ARGB, büyük harf) */
export function parseFills(stylesXml) {
  const fillsSec = (stylesXml.match(/<fills\b[^>]*>([\s\S]*?)<\/fills>/) || [])[1] || "";
  const fills = [...fillsSec.matchAll(/<fill>([\s\S]*?)<\/fill>|<fill\/>/g)].map(m => {
    const fg = (m[1] || "").match(/<fgColor\b[^>]*>/); return fg ? (attr(fg[0], "rgb") || "").toUpperCase() : "";
  });
  const xfSec = (stylesXml.match(/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/) || [])[1] || "";
  return [...xfSec.matchAll(/<xf\b[^>]*>/g)].map(m => fills[+(attr(m[0], "fillId") || 0)] || "");
}
export function parseSharedStrings(xml) {
  if (!xml) return [];
  return [...xml.matchAll(/<si>([\s\S]*?)<\/si>/g)].map(m => decodeXml([...m[1].matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(t => t[1]).join("")));
}
/** Bir sayfanın satırları: [{ r, cells: { A: { v, fill, link } } }] */
export function parseSheet(sheetXml, sharedStrings, styleFills, relsXml) {
  const relTargets = {};
  if (relsXml) for (const m of relsXml.matchAll(/<Relationship\b[^>]*>/g)) relTargets[attr(m[0], "Id")] = attr(m[0], "Target");
  const links = {};
  for (const m of sheetXml.matchAll(/<hyperlink\b[^>]*>/g)) { const t = relTargets[attr(m[0], "r:id")]; if (t) links[attr(m[0], "ref")] = t; }
  const rows = [];
  for (const rm of sheetXml.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
    const r = +attr(" " + rm[1], "r"), cells = {};
    for (const cm of rm[2].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const a = " " + cm[1], ref = attr(a, "r"), col = ref.replace(/\d+/g, ""), t = attr(a, "t"), s = +(attr(a, "s") || 0), body = cm[2] || "";
      let v = "";
      const vm = body.match(/<v>([\s\S]*?)<\/v>/);
      if (t === "s" && vm) v = sharedStrings[+vm[1]] ?? "";
      else if (t === "inlineStr") v = decodeXml([...body.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)].map(x => x[1]).join(""));
      else if (vm) v = decodeXml(vm[1]);
      cells[col] = { v, fill: styleFills[s] || "", link: links[ref] || null };
    }
    rows.push({ r, cells });
  }
  return rows;
}

/** xlsx baytlarından yalnız istenen sekmelerin satırlarını okur. */
export async function readWorkbook(bytes, pickTabs) {
  const files = zipIndex(bytes);
  const [wbXml, relXml, styXml, ssXml] = await Promise.all(["xl/workbook.xml", "xl/_rels/workbook.xml.rels", "xl/styles.xml", "xl/sharedStrings.xml"].map(n => zipText(bytes, files, n)));
  const sheets = parseWorkbook(wbXml, relXml), fills = parseFills(styXml), strings = parseSharedStrings(ssXml);
  const wanted = pickTabs(sheets.map(s => s.name));
  const rowsByTab = {};
  for (const s of sheets.filter(s => wanted.includes(s.name))) {
    const rels = await zipText(bytes, files, s.path.replace(/worksheets\/(sheet\d+\.xml)$/, "worksheets/_rels/$1.rels"));
    rowsByTab[s.name] = parseSheet(await zipText(bytes, files, s.path), strings, fills, rels);
  }
  return { tabNames: sheets.map(s => s.name), rowsByTab };
}

/* ---------- Sarı (plansız) satır çıkarımı ---------- */
export const IN_PROGRESS_TAB = "In Progress";
/**
 * "In Progress" sekmesindeki sarı işleri en son sprinte (bugün ve öncesi) ekler.
 * Herhangi bir haftalık sekmede zaten bulunan Jira ID'leri atlanır (çift sayım yok).
 */
export function mergeInProgress(itemsBySprint, ipItems, sprints, today) {
  const latest = [...sprints].filter(s => !today || s <= today).sort().pop();
  if (!latest || !ipItems.length) return itemsBySprint;
  const seen = new Set(Object.values(itemsBySprint).flat().map(i => i.jiraId).filter(Boolean));
  const add = ipItems.filter(i => !i.jiraId || !seen.has(i.jiraId)).map(i => ({ ...i, sprint: latest, tab: IN_PROGRESS_TAB }));
  return { ...itemsBySprint, [latest]: [...(itemsBySprint[latest] || []), ...add] };
}

export const YELLOW = "FFF2CC";
const ID_RE = /^[A-Z][A-Z0-9]+-\d+$/;
const SUMMARY_RE = /^(done|po review|design in progress|content in progress)\s*:/i;
const HEAD = ["Project Size", "PO", "Channels", "Project Status", "Project Name", "Process Owner", "Process Status", "Resp. Team", "Design Size", "Haftalık Design Size"];
export const isYellow = fill => String(fill || "").toUpperCase().endsWith(YELLOW);

/** Haftalık sekmenin satırlarından sarı işaretli iş kayıtlarını çıkarır. */
export function extractUnplanned(rows, { sprint, tab, jiraBase = "" } = {}) {
  let col = null; const out = [];
  for (const row of rows) {
    const cells = row.cells;
    if (!col) {
      const hit = Object.entries(cells).find(([, c]) => String(c.v).trim() === "Project Name");
      if (hit) { col = {}; for (const [k, c] of Object.entries(cells)) if (HEAD.includes(String(c.v).trim())) col[String(c.v).trim()] = k; }
      continue;
    }
    const get = h => (col[h] && cells[col[h]] ? String(cells[col[h]].v ?? "").trim() : "");
    const name = get("Project Name");
    const yellow = Object.values(cells).some(c => isYellow(c.fill));
    if (!yellow || !name || SUMMARY_RE.test(name)) continue;
    // Jira ID çoğunlukla A sütununda, bazı satırlarda B'de
    const idCell = ["A", "B"].map(k => cells[k]).find(c => c && ID_RE.test(String(c.v).trim()));
    const jiraId = idCell ? String(idCell.v).trim() : "";
    const size = get("Project Size"), po = get("PO");
    if (!jiraId && !size && !po) continue;                    // boş sarı satır
    out.push({
      key: `${sprint}|${jiraId || name}`, sprint, tab, row: row.r,
      jiraId, jiraUrl: idCell?.link || (jiraId && jiraBase ? jiraBase + jiraId : null),   // Sheet'teki gerçek bağlantı; uydurma ID yok
      name, size, sizeCode: sizeCode(size), sp: sizeToSp(size),
      po, owners: get("Process Owner").split(/,|&/).map(s => s.trim()).filter(Boolean),
      projectStatus: get("Project Status"), processStatus: get("Process Status"), team: get("Resp. Team"),
      channels: get("Channels").split(",").map(s => s.trim()).filter(Boolean),
      designSize: get("Design Size"), weeklyDesignSize: get("Haftalık Design Size")
    });
  }
  return out;
}

/* ---------- Planlama snapshot'ları ---------- */
const num = v => Number(v) || 0;
const arr = v => Array.isArray(v) ? v : [];
/** Supabase sprint_history kaydını analiz için sade bir snapshot'a çevirir. */
export function toSnapshot(rec) {
  const ex = arr(rec.existing_sprint_items), nw = arr(rec.newly_planned_items);
  const pre = rec.existing_sp != null ? num(rec.existing_sp) : r1(ex.reduce((t, i) => t + num(i.story_point), 0));
  const added = rec.added_sp != null ? num(rec.added_sp) : r1(nw.reduce((t, i) => t + num(i.story_point), 0));
  return {
    sprint: rec.planning_date || String(rec.created_at || "").slice(0, 10),
    gross: num(rec.base_capacity), net: num(rec.net_capacity), pre, added,
    planned: rec.planned_sp != null ? num(rec.planned_sp) : r1(pre + added),
    plannedItems: [...ex.map(i => ({ ...i, origin: "existing" })), ...nw.map(i => ({ ...i, origin: "new" }))],
    designers: num(rec.designer_count), archiveId: rec.archive_id
  };
}

/* ---------- Haftalık ve dönemsel metrikler ---------- */
export function computeWeek(snap, items, { today } = {}) {
  const counted = items.filter(i => i.sp != null);
  const unplannedSp = r1(counted.reduce((t, i) => t + i.sp, 0));
  const total = r1(snap.planned + unplannedSp);
  const plannedIds = new Set(snap.plannedItems.map(i => i.work_id).filter(Boolean));
  return {
    ...snap,
    slack: r1(snap.net - snap.planned),
    unplannedCount: items.length, unplannedSp, missingSize: items.filter(i => i.sp == null),
    total, remaining: r1(snap.net - total), overrun: r1(Math.max(0, total - snap.net)),
    fill: snap.net > 0 ? total / snap.net * 100 : null,
    conflicts: items.filter(i => i.jiraId && plannedIds.has(i.jiraId)),
    ongoing: today ? dayNum(today) < dayNum(snap.sprint) + 5 : false,   // Pzt–Cuma; Cumartesi itibarıyla kapanmış sayılır
    items
  };
}
export function aggregate(weeks) {
  const s = k => r1(weeks.reduce((t, w) => t + num(w[k]), 0));
  const gross = s("gross"), net = s("net"), planned = s("planned"), unplannedSp = s("unplannedSp"), total = r1(planned + unplannedSp);
  return {
    weeks: weeks.length, gross, net, planned, slack: r1(net - planned),
    unplannedCount: weeks.reduce((t, w) => t + w.unplannedCount, 0), unplannedSp, total,
    periodOverrun: r1(Math.max(0, total - net)),                      // dönemsel net aşım
    weeklyOverrunSum: s("overrun"),                                    // haftalık pozitif aşımların toplamı
    fill: net > 0 ? total / net * 100 : null,                          // toplam yük / toplam net kapasite
    missingSize: weeks.reduce((t, w) => t + w.missingSize.length, 0),
    conflicts: weeks.reduce((t, w) => t + w.conflicts.length, 0)
  };
}
/** Aynı Jira ID farklı haftalarda tekrar ediyorsa: kayıt sayısı ve benzersiz iş sayısı ayrı. */
export function uniqueStats(items) {
  const by = new Map();
  for (const i of items) { const k = i.jiraId || "name:" + i.name; if (!by.has(k)) by.set(k, []); by.get(k).push(i); }
  const repeated = [...by.entries()].filter(([, l]) => l.length > 1).map(([k, l]) => ({ id: k.startsWith("name:") ? "" : k, name: l[0].name, sprints: l.map(i => i.sprint) }));
  return { records: items.length, unique: by.size, repeated };
}
export function distribution(items, keysOf) {
  const m = new Map();
  for (const i of items) for (const k of [].concat(keysOf(i)).filter(Boolean)) { const e = m.get(k) || { key: k, count: 0, sp: 0 }; e.count++; e.sp = r1(e.sp + (i.sp || 0)); m.set(k, e); }
  return [...m.values()].sort((a, b) => b.sp - a.sp || b.count - a.count || a.key.localeCompare(b.key, "tr"));
}

/* ---------- Tarih aralığı seçimi ---------- */
/** weeks: sprint tarihine göre artan. mode: last4|last8|last12|thisMonth|lastMonth|custom */
export function selectWeeks(weeks, { mode = "last8", from, to, includeOngoing = false, today }) {
  const pool = weeks.filter(w => includeOngoing || !w.ongoing);
  const n = { last4: 4, last8: 8, last12: 12 }[mode];
  if (n) return pool.slice(-n);
  const t = today || new Date().toISOString().slice(0, 10);
  let a, b;
  if (mode === "thisMonth") { a = t.slice(0, 8) + "01"; b = addDays(isoOf(+t.slice(0, 4), +t.slice(5, 7), 1), -1); }
  else if (mode === "lastMonth") { const y = +t.slice(0, 4), m = +t.slice(5, 7) - 1; a = isoOf(y, m - 1, 1); b = addDays(isoOf(y, m, 1), -1); }
  else { a = from || "0000-01-01"; b = to || "9999-12-31"; }
  return pool.filter(w => w.sprint >= a && w.sprint <= b);
}

/* ---------- CSV ---------- */
const csvCell = v => { const s = typeof v === "number" ? String(r1(v)).replace(".", ",") : String(v ?? ""); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
export const toCsv = (head, rows) => "﻿" + [head, ...rows].map(r => r.map(csvCell).join(";")).join("\r\n");
export function weeklyCsv(weeks) {
  return toCsv(["Sprint", "Sekme", "Brüt kapasite", "Net kapasite", "Planlama öncesi yük", "Planlamada eklenen", "Planlanan", "Bırakılan boşluk", "Plansız iş adedi", "Plansız iş SP", "Toplam yük", "Son kalan", "Kapasite aşımı", "Doluluk %", "Eksik size"],
    weeks.map(w => [w.sprint, w.tab || "", w.gross, w.net, w.pre, w.added, w.planned, w.slack, w.unplannedCount, w.unplannedSp, w.total, w.remaining, w.overrun, w.fill == null ? "" : r1(w.fill), w.missingSize.length]));
}
export function itemsCsv(items) {
  return toCsv(["Sprint", "Sekme", "Jira ID", "Proje", "PO", "Tasarımcı", "Project Size", "SP", "Design Size", "Haftalık Design Size", "Kanallar", "Project Status", "Process Status"],
    items.map(i => [i.sprint, i.tab, i.jiraId, i.name, i.po, i.owners.join(", "), i.size, i.sp == null ? "eksik" : i.sp, i.designSize, i.weeklyDesignSize, i.channels.join(", "), i.projectStatus, i.processStatus]));
}
