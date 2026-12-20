// Sprint Analytics hesaplama testleri · çalıştırma: node --test tests/
// Gerçek xlsx ile uçtan uca test için: XLSX_PATH=/yol/book.xlsx node --test tests/
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import * as C from "../analytics-core.js";
import {
  sizeToSp, sizeCode, parseWeekTab, findTabForSprint, datedTabs, extractUnplanned, toSnapshot, computeWeek, aggregate,
  uniqueStats, distribution, selectWeeks, weeklyCsv, readWorkbook, r1
} from "../analytics-core.js";

/* ---------- Doğrulama verisi (gereksinim belgesi, 8 Aralık 2026) ---------- */
const SNAPSHOTS = [   // sprint, brüt, net, önceki yük, yeni planlanan, toplam planlanan
  ["2026-10-12", 30, 27.6, 2, 18, 20], ["2026-10-19", 30, 27.6, 2, 27.5, 29.5], ["2026-10-26", 30, 18, 13, 5.5, 18.5],
  ["2026-11-02", 30, 25.2, 3, 20, 23], ["2026-11-09", 30, 30, 6, 22, 28], ["2026-11-16", 30, 30, 6, 22.5, 28.5],
  ["2026-11-23", 30, 30, 5, 20.2, 25.2], ["2026-11-30", 30, 30, 10, 16.5, 26.5], ["2026-12-07", 36, 30, 11, 17, 28]
].map(([d, g, n, pre, add, pl]) => ({ planning_date: d, base_capacity: g, net_capacity: n, existing_sp: pre, added_sp: add, planned_sp: pl }));
const UNPLANNED = { "2026-10-12": [1, 4, 1, .2], "2026-10-19": [1, 1, 1, .2], "2026-10-26": [1, .5], "2026-11-02": [.5, .5, 1, .4],
  "2026-11-09": [2, .2, .2], "2026-11-16": [.5, .5, 1, 1, .1, 1], "2026-11-23": [8, .5, .2, .2], "2026-11-30": [2, 2, 1, 2, .2] };
const item = (sprint, sp, i) => ({ sprint, sp, jiraId: `DISC-${sprint.replace(/-/g, "")}${i}`, name: `İş ${i}`, owners: [], channels: [] });
function weeks(today = "2026-12-08") {
  return SNAPSHOTS.map(toSnapshot).map(s => computeWeek(s, (UNPLANNED[s.sprint] || []).map((sp, i) => item(s.sprint, sp, i)), { today }));
}

test("Story Point dönüşümleri", () => {
  assert.equal(sizeToSp("XX Small"), 0.2); assert.equal(sizeToSp("X Small"), 0.5); assert.equal(sizeToSp("Small"), 1);
  assert.equal(sizeToSp("Medium"), 2); assert.equal(sizeToSp("Large"), 4); assert.equal(sizeToSp("X Large"), 8);
  assert.equal(sizeToSp(" x  large "), 8); assert.equal(sizeToSp("XL"), 8); assert.equal(sizeCode("XX Small"), "XXS");
});
test("Tanımsız size sıfır sayılmaz, eksik veri olur", () => {
  assert.equal(sizeToSp(""), null); assert.equal(sizeToSp("Huge"), null); assert.equal(sizeToSp(undefined), null);
  const w = computeWeek(toSnapshot(SNAPSHOTS[0]), [item("2026-10-12", 1, 0), { ...item("2026-10-12", null, 1), size: "?" }]);
  assert.equal(w.unplannedSp, 1); assert.equal(w.unplannedCount, 2); assert.equal(w.missingSize.length, 1);
});
test("Sekme adı çözümleme ve sprint eşleme", () => {
  assert.deepEqual(parseWeekTab("12-16 Oct", 2026), { start: "2026-10-12", end: "2026-10-16" });
  assert.deepEqual(parseWeekTab("28 Sep - 02 Oct", 2026), { start: "2026-09-28", end: "2026-10-02" });
  assert.deepEqual(parseWeekTab("29 - 3 Jul", 2026), { start: "2026-06-29", end: "2026-07-03" });
  assert.equal(parseWeekTab("Backlog", 2026), null); assert.equal(parseWeekTab("In Progress", 2026), null);
  const tabs = ["Backlog", "In Progress", "1-4 Dec", "23-27 Nov", "16-20 Nov", "9-13 Nov", "2-6 Nov", "26-30 Oct", "19-23 Oct", "12-16 Oct", "5-9 Oct"];
  const want = { "2026-10-12": "12-16 Oct", "2026-10-19": "19-23 Oct", "2026-10-26": "26-30 Oct", "2026-11-02": "2-6 Nov", "2026-11-09": "9-13 Nov",
    "2026-11-16": "16-20 Nov", "2026-11-23": "23-27 Nov", "2026-11-30": "1-4 Dec" };
  for (const [d, t] of Object.entries(want)) assert.equal(findTabForSprint(d, tabs, "2026-12-08"), t, d);
  assert.equal(findTabForSprint("2026-12-07", tabs, "2026-12-08"), null);   // henüz sekme yok
});
test("Sekme yılları Sheet sırasından çıkarılır; geçen yılın aynı adlı sekmesi eşleşmez", () => {
  const tabs = ["Backlog", "In Progress", "1-4 Dec", "23-27 Nov", "12-16 Oct", "5-9 Jan", "29 Dec - 2 Jan", "22-26 Dec", "15-19 Dec", "1-5 Dec"];
  const d = datedTabs(tabs, "2026-12-08");
  assert.deepEqual(d.map(t => t.start), ["2026-12-01", "2026-11-23", "2026-10-12", "2026-01-05", "2025-12-29", "2025-12-22", "2025-12-15", "2025-12-01"]);
  assert.equal(findTabForSprint("2026-12-14", tabs, "2026-12-08"), null);        // 2025'in "15-19 Dec" sekmesi eşleşmemeli
  assert.equal(findTabForSprint("2025-12-15", tabs, "2026-12-08"), "15-19 Dec");
  assert.equal(findTabForSprint("2026-11-30", tabs, "2026-12-08"), "1-4 Dec");   // 2025'in "1-5 Dec" sekmesi değil
});
test("Haftalık hesaplama kuralları (12 Ekim: 6.2 SP)", () => {
  const w = weeks()[0];
  assert.equal(w.unplannedCount, 4); assert.equal(w.unplannedSp, 6.2);
  assert.equal(w.slack, 7.6); assert.equal(w.total, 26.2); assert.equal(w.remaining, 1.4); assert.equal(w.overrun, 0);
  assert.equal(r1(w.fill), 94.9);
  const o = weeks()[1];   // 19 Ekim: zaten aşılmış hafta
  assert.equal(o.slack, -1.9); assert.equal(o.total, 32.7); assert.equal(o.overrun, 5.1); assert.equal(o.remaining, -5.1);
});
test("Son 8 kapanmış sprint: yönetici özeti doğrulaması", () => {
  const all = weeks(); assert.equal(all.at(-1).ongoing, true);       // 7 Aralık devam ediyor
  const sel = selectWeeks(all, { mode: "last8", today: "2026-12-08" });
  assert.equal(sel.length, 8); assert.equal(sel[0].sprint, "2026-10-12"); assert.equal(sel.at(-1).sprint, "2026-11-30");
  const a = aggregate(sel);
  assert.equal(a.gross, 240); assert.equal(a.net, 218.4); assert.equal(a.planned, 199.2); assert.equal(a.slack, 19.2);
  assert.equal(a.unplannedCount, 32); assert.equal(a.unplannedSp, 35.9); assert.equal(a.total, 235.1);
  assert.equal(a.periodOverrun, 16.7); assert.equal(Math.round(a.fill * 10) / 10, 107.6);
  // haftalık pozitif aşımlar ayrı metrik
  assert.equal(a.weeklyOverrunSum, r1(sel.reduce((t, w) => t + w.overrun, 0)));
  assert.ok(a.weeklyOverrunSum > a.periodOverrun);
});
test("Doluluk haftalık ortalama değil, toplam/toplam", () => {
  const sel = selectWeeks(weeks(), { mode: "last8", today: "2026-12-08" });
  const avg = sel.reduce((t, w) => t + w.fill, 0) / sel.length;
  assert.notEqual(Math.round(avg * 10) / 10, Math.round(aggregate(sel).fill * 10) / 10);
});
test("Tarih filtreleri ve devam eden sprint", () => {
  const all = weeks();
  assert.equal(selectWeeks(all, { mode: "last4", today: "2026-12-08" }).length, 4);
  assert.equal(selectWeeks(all, { mode: "last12", today: "2026-12-08" }).length, 8);
  assert.equal(selectWeeks(all, { mode: "last8", includeOngoing: true, today: "2026-12-08" }).at(-1).sprint, "2026-12-07");
  assert.deepEqual(selectWeeks(all, { mode: "lastMonth", today: "2026-12-08" }).map(w => w.sprint), ["2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23", "2026-11-30"]);
  assert.deepEqual(selectWeeks(all, { mode: "thisMonth", today: "2026-12-08" }).map(w => w.sprint), []);
  assert.deepEqual(selectWeeks(all, { mode: "custom", from: "2026-10-19", to: "2026-10-26", today: "2026-12-08" }).map(w => w.sprint), ["2026-10-19", "2026-10-26"]);
});
test("Planlanan ve plansız çakışması tespit edilir, otomatik silinmez", () => {
  const snap = toSnapshot({ planning_date: "2026-11-23", base_capacity: 30, net_capacity: 30, planned_sp: 25.2, existing_sp: 5,
    newly_planned_items: [{ work_id: "DISC-13714", story_point: 8 }] });
  const w = computeWeek(snap, [{ ...item("2026-11-23", 8, 0), jiraId: "DISC-13714" }, item("2026-11-23", 1, 1)]);
  assert.equal(w.conflicts.length, 1); assert.equal(w.unplannedSp, 9); assert.equal(w.total, 34.2);
});
test("Tekrarlanan Jira ID: kayıt ve benzersiz sayısı ayrı", () => {
  const its = [{ jiraId: "DISC-1", sprint: "a", name: "x", sp: 1 }, { jiraId: "DISC-1", sprint: "b", name: "x", sp: 1 }, { jiraId: "DISC-2", sprint: "b", name: "y", sp: 2 }];
  const u = uniqueStats(its); assert.equal(u.records, 3); assert.equal(u.unique, 2); assert.deepEqual(u.repeated[0].sprints, ["a", "b"]);
  assert.deepEqual(distribution(its, i => i.jiraId).map(d => [d.key, d.count, d.sp]), [["DISC-1", 2, 2], ["DISC-2", 1, 2]]);
});
test("Sarı satır çıkarımı: özet satırı ve boş sarı satırlar sayılmaz, ID A ya da B sütununda", () => {
  const Y = "FFFFF2CC", W = "FFFFFFFF";
  const c = (v, fill = W, link = null) => ({ v, fill, link });
  const rows = [
    { r: 1, cells: { A: c("fo"), C: c("Project Size"), D: c("PO"), G: c("Project Name"), K: c("Process Owner"), L: c("Process Status") } },
    { r: 2, cells: { G: c("Done: 9\nPO Review: 4", Y) } },                                  // özet satırı
    { r: 3, cells: { A: c("DISC-1", Y, "https://jira.example.com/browse/DISC-1"), C: c("Small", Y), D: c("PO1", Y), G: c("İş 1", Y), K: c("Ada, Bora", Y) } },
    { r: 4, cells: { B: c("DISC-2", Y), C: c("Large", Y), G: c("İş 2", Y) } },             // ID B sütununda
    { r: 5, cells: { A: c("", Y), G: c("", Y) } },                                          // boş sarı satır
    { r: 6, cells: { A: c("DISC-3"), C: c("Medium"), G: c("Planlı iş") } },                 // sarı değil
    { r: 7, cells: { G: c("Kimliksiz iş", Y), C: c("", Y), D: c("PO2", Y) } }              // ID yok, size yok
  ];
  const out = extractUnplanned(rows, { sprint: "2026-10-12", tab: "12-16 Oct" });
  assert.deepEqual(out.map(i => i.name), ["İş 1", "İş 2", "Kimliksiz iş"]);
  assert.equal(out[0].jiraUrl, "https://jira.example.com/browse/DISC-1"); assert.deepEqual(out[0].owners, ["Ada", "Bora"]);
  assert.equal(out[1].jiraUrl, null);                                                       // bağlantısız ID tıklanamaz
  assert.equal(out[1].jiraId, "DISC-2"); assert.equal(out[1].sp, 4);
  assert.equal(out[2].jiraId, ""); assert.equal(out[2].jiraUrl, null); assert.equal(out[2].sp, null);   // sahte ID üretilmez
});
test("CSV: Türkçe Excel için ; ayraç ve ondalık virgül", () => {
  const csv = weeklyCsv(weeks().slice(0, 1));
  assert.ok(csv.startsWith("﻿Sprint;Sekme;")); assert.ok(csv.includes("2026-10-12;;30;27,6;2;18;20;7,6;4;6,2;26,2;1,4;0;94,9;0"));
});

/* ---------- Gerçek Google Sheet xlsx dosyasıyla uçtan uca ---------- */
test("Gerçek xlsx: 8 hafta 32 kayıt / 35.9 SP, 12 Ekim 6.2 SP", { skip: !process.env.XLSX_PATH && "XLSX_PATH verilmedi" }, async () => {
  const bytes = new Uint8Array(await readFile(process.env.XLSX_PATH));
  const sprints = ["2026-10-12", "2026-10-19", "2026-10-26", "2026-11-02", "2026-11-09", "2026-11-16", "2026-11-23", "2026-11-30"];
  let map = {};
  const wb = await readWorkbook(bytes, names => { map = Object.fromEntries(sprints.map(s => [s, findTabForSprint(s, names, "2026-12-08")])); return Object.values(map); });
  const per = sprints.map(s => extractUnplanned(wb.rowsByTab[map[s]], { sprint: s, tab: map[s] }));
  const exp = [[4, 6.2], [4, 3.2], [2, 1.5], [4, 2.4], [3, 2.4], [6, 4.1], [4, 8.9], [5, 7.2]];
  per.forEach((items, i) => assert.deepEqual([items.length, r1(items.reduce((t, x) => t + (x.sp || 0), 0))], exp[i], sprints[i]));
  assert.equal(per.flat().length, 32); assert.equal(r1(per.flat().reduce((t, x) => t + (x.sp || 0), 0)), 35.9);
  assert.ok(per.flat().every(i => i.sp != null), "eksik size olmamalı");
});

test("In Progress sarıları en son sprinte eklenir, haftalık sekmede olanlar atlanır", () => {
  const ip = [{ jiraId: "DISC-1", sp: 1, owners: [] }, { jiraId: "DISC-2", sp: 2, owners: [] }];
  const r = C.mergeInProgress({ "2026-12-07": [{ jiraId: "DISC-1", sp: 1 }] }, ip, ["2026-12-07", "2026-12-14", "2026-12-21"], "2026-12-20");
  assert.deepEqual(r["2026-12-14"].map(i => i.jiraId), ["DISC-2"]);
  assert.equal(r["2026-12-14"][0].tab, "In Progress");
  assert.equal(r["2026-12-21"], undefined);
});

test("Sprint Cuma sonrası kapanmış sayılır", () => {
  const snap = { sprint: "2026-12-14", gross: 36, net: 36, pre: 7, added: 33.5, planned: 40.5, plannedItems: [] };
  assert.equal(C.computeWeek(snap, [], { today: "2026-12-18" }).ongoing, true);
  assert.equal(C.computeWeek(snap, [], { today: "2026-12-19" }).ongoing, false);
});
