/* ============================================================
   Sprint Analytics · arayüz
   Veri: planlama snapshot'ları (Supabase sprint_history, değişmez)
       + Google Sheet haftalık sekmelerindeki sarı (#FFF2CC) satırlar (xlsx üzerinden, canlı)
   ============================================================ */
import * as C from "./analytics-core.js?v=202612202200";

const CACHE = "dsp-analytics-v1";
const MON_TR = ["Oca", "Şub", "Mar", "Nis", "May", "Haz", "Tem", "Ağu", "Eyl", "Eki", "Kas", "Ara"];
const shortDate = iso => `${+iso.slice(8, 10)} ${MON_TR[+iso.slice(5, 7) - 1]}`;
const longDate = iso => new Date(iso + "T12:00:00").toLocaleDateString("tr-TR", { day: "numeric", month: "long", year: "numeric" });
const todayIso = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };

export function initAnalytics({ root, getSheetId, getHistory, isDesigner, toast, esc }) {
  const nf = new Intl.NumberFormat("tr-TR", { maximumFractionDigits: 1 });
  const f1 = n => n == null || Number.isNaN(n) ? "—" : nf.format(C.r1(n));
  const pct = n => n == null ? "—" : "%" + nf.format(Math.round(n * 10) / 10);
  const S = { mode: "last8", from: "", to: "", includeOngoing: false, f: { sprint: "", po: "", designer: "", size: "", platform: "", status: "", q: "" } };
  let data = null, loading = false, lastError = null, shown = false;
  try { data = JSON.parse(localStorage.getItem(CACHE) || "null"); } catch { data = null; }

  /* ---------- veri ---------- */
  function snapshots() {
    const seen = new Set();
    return (getHistory() || []).map(C.toSnapshot).filter(s => s.sprint && !seen.has(s.sprint) && seen.add(s.sprint)).sort((a, b) => a.sprint.localeCompare(b.sprint));
  }
  function allWeeks() {
    const today = todayIso();
    return snapshots().map(s => {
      const items = (data?.itemsBySprint?.[s.sprint] || []).map(i => ({ ...i, owners: i.owners.filter(isDesigner) }));
      return { ...C.computeWeek(s, items, { today }), tab: data?.tabMap?.[s.sprint] || (items.some(i => i.tab === C.IN_PROGRESS_TAB) ? C.IN_PROGRESS_TAB : null) };
    });
  }
  async function sync() {
    if (loading) return; loading = true; draw();
    try {
      const id = getSheetId(); if (!id) throw new Error("Sheet adresi yüklenmedi");
      const res = await fetch(`https://docs.google.com/spreadsheets/d/${id}/export?format=xlsx`, { cache: "no-store" });
      if (!res.ok) throw new Error("Sheet indirilemedi (HTTP " + res.status + ")");
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new Error("Sheet'e erişilemedi (paylaşım ayarını kontrol edin)");
      const sprints = snapshots().map(s => s.sprint), today = todayIso(); let tabMap = {}, dated = [];
      const wb = await C.readWorkbook(bytes, names => { dated = C.datedTabs(names, today); tabMap = Object.fromEntries(sprints.map(s => [s, C.findTabForSprint(s, names, today)])); return [...Object.values(tabMap).filter(Boolean), C.IN_PROGRESS_TAB]; });
      let itemsBySprint = {};
      for (const s of sprints) if (tabMap[s]) itemsBySprint[s] = C.extractUnplanned(wb.rowsByTab[tabMap[s]] || [], { sprint: s, tab: tabMap[s] });
      // haftalık sekmesi henüz açılmamış sarı işler: In Progress sekmesinden en son sprinte
      const ip = C.extractUnplanned(wb.rowsByTab[C.IN_PROGRESS_TAB] || [], { tab: C.IN_PROGRESS_TAB });
      itemsBySprint = C.mergeInProgress(itemsBySprint, ip, sprints, today);
      // planlama kaydı olmayan yeni haftalık sekmeler (uyarı olarak gösterilir)
      const first = sprints[0] || "9999", used = new Set(Object.values(tabMap));
      const orphanTabs = dated.filter(t => t.start >= first && !used.has(t.name)).map(t => t.name);
      data = { syncedAt: new Date().toISOString(), tabMap, itemsBySprint, orphanTabs };
      try { localStorage.setItem(CACHE, JSON.stringify(data)); } catch {}
      lastError = null;
    } catch (e) { console.warn(e); lastError = e.message || String(e); }
    loading = false; draw();
  }

  /* ---------- çizim yardımcıları ---------- */
  const syncBadge = () => {
    if (loading) return `<span class="conn-status"><span class="spinner"></span>Sheet okunuyor…</span>`;
    const t = data?.syncedAt ? new Date(data.syncedAt).toLocaleString("tr-TR", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : null;
    if (lastError) return `<span class="conn-status warn" data-tip="${esc(lastError)}"><span class="dot"></span>${t ? "Son başarılı veri · " + t : "Senkronizasyon başarısız"}</span>`;
    return t ? `<span class="conn-status ok"><span class="dot"></span>Senkron · ${t}</span>` : `<span class="conn-status"><span class="dot"></span>Henüz okunmadı</span>`;
  };
  const RANGES = [["last4", "Son 4"], ["last8", "Son 8"], ["last12", "Son 12"], ["thisMonth", "Bu ay"], ["lastMonth", "Geçen ay"], ["custom", "Özel"]];
  const kpi = (k, n, u, s, cls = "") => `<div class="bignum an-kpi ${cls}"><div class="n">${n}${u ? `<span class="u">${u}</span>` : ""}</div><div class="k">${k}</div>${s ? `<div class="s">${s}</div>` : ""}</div>`;

  function chartCapacity(weeks) {
    if (!weeks.length) return "";
    const W = 1000, H = 340, L = 46, R = 12, T = 22, B = 46, n = weeks.length, band = (W - L - R) / n, bw = Math.min(64, band * .52);
    const max = Math.max(5, ...weeks.map(w => Math.max(w.net, w.total))) * 1.14, step = max > 40 ? 10 : 5, top = Math.ceil(max / step) * step;
    const y = v => T + (H - T - B) * (1 - v / top);
    let g = "";
    for (let v = 0; v <= top; v += step) g += `<line class="an-grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text class="an-axis" x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${v}</text>`;
    let bars = "", line = "";
    weeks.forEach((w, i) => {
      const cx = L + band * i + band / 2, x = cx - bw / 2;
      const over = w.total > w.net;
      bars += `<g class="an-col" data-sprint="${w.sprint}" tabindex="0">
        <rect class="an-hit" x="${L + band * i}" y="${T}" width="${band}" height="${H - T - B}"/>
        <rect class="an-planned" x="${x}" y="${y(w.planned)}" width="${bw}" height="${Math.max(0, y(0) - y(w.planned))}" rx="3"/>
        ${w.unplannedSp ? `<rect class="an-unplanned" x="${x}" y="${y(w.total)}" width="${bw}" height="${Math.max(0, y(w.planned) - y(w.total))}" rx="3"/>` : ""}
        ${over ? `<rect class="an-over" x="${x - 3}" y="${y(w.total)}" width="${bw + 6}" height="${y(w.net) - y(w.total)}" rx="4"/>` : ""}
        <text class="an-val ${over ? "neg" : ""}" x="${cx}" y="${y(w.total) - 8}" text-anchor="middle">${f1(w.total)}</text>
        <text class="an-axis" x="${cx}" y="${H - B + 20}" text-anchor="middle">${shortDate(w.sprint)}</text>
        ${w.ongoing ? `<text class="an-axis an-ongoing" x="${cx}" y="${H - B + 36}" text-anchor="middle">devam ediyor</text>` : ""}
      </g>`;
      line += `${i ? "L" : "M"}${L + band * i + 6} ${y(w.net)} L${L + band * (i + 1) - 6} ${y(w.net)} `;
    });
    return `<svg class="an-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Haftalık kapasite ve iş yükü">${g}${bars}<path class="an-netline" d="${line}"/></svg>`;
  }
  function chartSlack(weeks) {
    if (!weeks.length) return "";
    const W = 1000, H = 260, L = 46, R = 12, T = 20, B = 40, n = weeks.length, band = (W - L - R) / n, bw = Math.min(26, band * .22);
    const hi = Math.max(2, ...weeks.map(w => Math.max(w.slack, w.unplannedSp))) * 1.2, lo = Math.min(0, ...weeks.map(w => w.slack)) * 1.3;
    const y = v => T + (H - T - B) * (hi - v) / (hi - lo);
    let g = "";
    const step = hi - lo > 20 ? 5 : 2;
    for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) g += `<line class="an-grid ${v === 0 ? "zero" : ""}" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text class="an-axis" x="${L - 8}" y="${y(v) + 4}" text-anchor="end">${v}</text>`;
    let bars = "";
    weeks.forEach((w, i) => {
      const cx = L + band * i + band / 2, sy = Math.min(y(0), y(w.slack)), sh = Math.abs(y(0) - y(w.slack));
      bars += `<g class="an-col" data-sprint="${w.sprint}" tabindex="0"><rect class="an-hit" x="${L + band * i}" y="${T}" width="${band}" height="${H - T - B}"/>
        <rect class="${w.slack < 0 ? "an-slack neg" : "an-slack"}" x="${cx - bw - 2}" y="${sy}" width="${bw}" height="${Math.max(1, sh)}" rx="3"/>
        <rect class="an-unplanned" x="${cx + 2}" y="${y(w.unplannedSp)}" width="${bw}" height="${Math.max(1, y(0) - y(w.unplannedSp))}" rx="3"/>
        <text class="an-axis" x="${cx}" y="${H - B + 20}" text-anchor="middle">${shortDate(w.sprint)}</text></g>`;
    });
    return `<svg class="an-chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Bırakılan boşluk ve plansız iş yükü">${g}${bars}</svg>`;
  }
  const bars = (list, total) => list.length ? list.slice(0, 8).map(d => `<div class="an-dist-row"><span class="an-dist-k">${esc(d.key)}</span><span class="an-dist-bar"><i style="width:${total ? Math.max(3, d.sp / total * 100) : 0}%"></i></span><span class="an-dist-v">${f1(d.sp)} SP · ${d.count}</span></div>`).join("") : `<div class="faint">Veri yok</div>`;

  /* ---------- ana çizim ---------- */
  function draw() {
    if (!root || !shown) return;
    const weeks = allWeeks(), today = todayIso();
    const sel = C.selectWeeks(weeks, { mode: S.mode, from: S.from, to: S.to, includeOngoing: S.includeOngoing, today });
    const A = C.aggregate(sel);
    const items = sel.flatMap(w => w.items);
    const opts = k => [...new Set(items.flatMap(k))].filter(Boolean).sort((a, b) => a.localeCompare(b, "tr"));
    const F = S.f, q = F.q.toLocaleLowerCase("tr");
    const shownItems = items.filter(i => (!F.sprint || i.sprint === F.sprint) && (!F.po || i.po === F.po) && (!F.designer || i.owners.includes(F.designer))
      && (!F.size || (F.size === "Eksik" ? i.sp == null : i.sizeCode === F.size)) && (!F.platform || i.channels.includes(F.platform)) && (!F.status || i.processStatus === F.status)
      && (!q || (i.name + " " + i.jiraId + " " + i.po + " " + i.owners.join(" ")).toLocaleLowerCase("tr").includes(q)));
    const U = C.uniqueStats(shownItems), shownSp = C.r1(shownItems.reduce((t, i) => t + (i.sp || 0), 0));
    const noTab = sel.filter(w => !w.tab && !w.ongoing), noData = !data;
    const sizeDist = C.distribution(shownItems, i => i.sizeCode || (i.sp == null ? "Eksik" : "")).sort((a, b) => (C.SIZE_ORDER.indexOf(a.key) + 99 * (a.key === "Eksik")) - (C.SIZE_ORDER.indexOf(b.key) + 99 * (b.key === "Eksik")));
    const sel1 = (k, label, list) => `<select class="input" data-f="${k}"><option value="">${label}</option>${list.map(v => `<option ${F[k] === v ? "selected" : ""} value="${esc(v)}">${esc(k === "sprint" ? shortDate(v) : v)}</option>`).join("")}</select>`;
    const rangeLbl = sel.length ? `${longDate(sel[0].sprint)} – ${longDate(C.addDays(sel.at(-1).sprint, 4))}` : "Seçili aralıkta sprint yok";

    root.innerHTML = `
    <div class="an-print-head"><div class="eyebrow">SPRINT ANALYTICS · RAPOR</div><h1 class="title">Kapasite ve plansız iş raporu</h1><div class="sub">${esc(rangeLbl)} · ${sel.length} sprint</div></div>
    <div class="an-head">
      <div><div class="eyebrow">SPRINT ANALYTICS</div><div class="title sm">Kapasite ve plansız iş analizi</div><div class="sub">${esc(rangeLbl)} · ${sel.length} sprint${S.includeOngoing ? " (devam eden dahil)" : ""}</div></div>
      <div class="an-acts">${syncBadge()}
        <button class="btn" data-act="sync" ${loading ? "disabled" : ""}>Yenile</button>
        <button class="btn" data-act="csv-weeks">Haftalık CSV</button><button class="btn" data-act="csv-items">Plansız işler CSV</button>
        <button class="btn btn-primary" data-act="print">Rapor · PDF</button></div>
    </div>
    <div class="an-filters">
      ${RANGES.map(([k, l]) => `<button class="chip ${S.mode === k ? "on" : ""}" data-range="${k}">${l}</button>`).join("")}
      ${S.mode === "custom" ? `<input class="input an-date" type="date" data-date="from" value="${S.from}"><span class="faint">–</span><input class="input an-date" type="date" data-date="to" value="${S.to}">` : ""}
      <label class="checkrow an-ongo"><input type="checkbox" data-act="ongoing" ${S.includeOngoing ? "checked" : ""}>Devam eden sprinti dahil et</label>
    </div>
    ${lastError ? `<div class="callout"><span class="nt">Uyarı</span>Google Sheet okunamadı (${esc(lastError)}). ${data ? "Ekranda son başarılı senkronizasyondaki veri gösteriliyor." : "Plansız iş verisi yok; yalnız planlama snapshot'ları gösteriliyor."}</div>` : ""}
    ${noData && !loading && !lastError ? `<div class="callout"><span class="nt">Bilgi</span>Plansız işler için Google Sheet henüz okunmadı.</div>` : ""}
    ${(noTab.length || A.missingSize || A.conflicts || data?.orphanTabs?.length) ? `<div class="callout an-issues"><span class="nt">Veri kontrolü</span>
      ${noTab.length ? `<div>Haftalık sekmesi bulunamayan sprint: ${noTab.map(w => shortDate(w.sprint)).join(", ")} (plansız iş 0 kabul edilmedi, eksik).</div>` : ""}
      ${A.missingSize ? `<div>${A.missingSize} plansız işin Project Size değeri tanımsız; SP toplamına dahil edilmedi.</div>` : ""}
      ${A.conflicts ? `<div>${A.conflicts} iş aynı hafta hem planlamada hem sarı listede; otomatik düzeltilmedi, hafta detayında işaretli.</div>` : ""}
      ${data?.orphanTabs?.length ? `<div>Planlama kaydı olmayan haftalık sekme: ${data.orphanTabs.map(esc).join(", ")}. Sprint kapatıldığında analize otomatik eklenir.</div>` : ""}</div>` : ""}

    <section class="an-sec" id="an-overview">
      <div class="an-sec-h"><h2>Genel bakış</h2></div>
      <div class="bignums an-kpis">
        ${kpi("Brüt kapasite", f1(A.gross), "SP", `${A.weeks} sprint`)}
        ${kpi("Net kapasite", f1(A.net), "SP", "Uygunluk düşümü sonrası")}
        ${kpi("Planlanan iş yükü", f1(A.planned), "SP", "Planlama snapshot'ları", "neutral")}
        ${kpi("Bırakılan net boşluk", f1(A.slack), "SP", "Net kapasite − planlanan", A.slack < 0 ? "bad" : "")}
        ${kpi("Plansız iş", A.unplannedCount, "kayıt", `${C.uniqueStats(items).unique} benzersiz Jira işi`, "purple")}
        ${kpi("Plansız iş yükü", f1(A.unplannedSp), "SP", A.slack > 0 ? `Bırakılan boşluğun ${pct(A.unplannedSp / A.slack * 100)}'i` : "Boşluk bırakılmamıştı", "purple")}
        ${kpi("Toplam iş yükü", f1(A.total), "SP", "Planlanan + plansız")}
        ${kpi("Kapasite aşımı", f1(A.periodOverrun), "SP", `Haftalık aşımlar toplamı ${f1(A.weeklyOverrunSum)} SP`, A.periodOverrun > 0 ? "bad" : "")}
        ${kpi("Toplam doluluk", pct(A.fill), "", "Toplam yük ÷ toplam net kapasite", A.fill > 100 ? "bad" : "")}
      </div>
    </section>

    <section class="an-sec" id="an-trends">
      <div class="an-sec-h"><h2>Kapasite trendleri</h2>
        <div class="an-legend"><span><i class="lg-planned"></i>Planlanan</span><span><i class="lg-unplanned"></i>Sonradan eklenen</span><span><i class="lg-line"></i>Net kapasite</span><span><i class="lg-over"></i>Kapasite aşımı</span></div></div>
      <div class="card an-chart-card">${sel.length ? chartCapacity(sel) : C_EMPTY()}</div>
      <div class="an-sec-h an-sub-h"><h3>Bırakılan boşluk ve plansız iş yükü</h3>
        <div class="an-legend"><span><i class="lg-slack"></i>Bırakılan boşluk</span><span><i class="lg-slack-neg"></i>Negatif boşluk</span><span><i class="lg-unplanned"></i>Plansız iş yükü</span></div></div>
      <div class="card an-chart-card">${sel.length ? chartSlack(sel) : C_EMPTY()}</div>
      <div class="hint-text">Bir haftaya tıklayınca o haftanın detayı açılır.</div>
    </section>

    <section class="an-sec" id="an-weeks">
      <div class="an-sec-h"><h2>Haftalık sprint analizi</h2></div>
      <div class="card an-table-card"><table class="table an-table">
        <thead><tr><th>Sprint</th><th class="num">Brüt</th><th class="num">Net</th><th class="num">Planlanan</th><th class="num">Boşluk</th><th class="num">Plansız</th><th class="num">Toplam</th><th class="num">Kalan</th><th class="num">Aşım</th><th>Doluluk</th></tr></thead>
        <tbody>${sel.map(w => `<tr data-sprint="${w.sprint}">
          <td><b>${shortDate(w.sprint)}</b> <span class="faint mono">${esc(w.tab || "sekme yok")}</span>${w.ongoing ? ` <span class="badge amber">DEVAM EDİYOR</span>` : ""}${w.conflicts.length ? ` <span class="badge red">ÇAKIŞMA</span>` : ""}</td>
          <td class="num">${f1(w.gross)}</td><td class="num">${f1(w.net)}</td><td class="num">${f1(w.planned)}</td>
          <td class="num ${w.slack < 0 ? "an-neg" : ""}">${f1(w.slack)}</td>
          <td class="num"><span class="an-pill">${w.unplannedCount}</span> ${f1(w.unplannedSp)}${w.missingSize.length ? `<span class="an-warn" data-tip="${w.missingSize.length} işin size'ı eksik">!</span>` : ""}</td>
          <td class="num">${f1(w.total)}</td><td class="num ${w.remaining < 0 ? "an-neg" : ""}">${f1(w.remaining)}</td>
          <td class="num ${w.overrun > 0 ? "an-neg" : ""}">${w.overrun > 0 ? f1(w.overrun) : "—"}</td>
          <td><div class="an-fill"><span class="an-fill-bar"><i style="width:${Math.min(100, w.fill || 0)}%" class="${w.fill > 100 ? "over" : ""}"></i></span><span class="num">${pct(w.fill)}</span></div></td></tr>`).join("")}</tbody>
        ${sel.length ? `<tfoot><tr><td><b>Toplam</b></td><td class="num">${f1(A.gross)}</td><td class="num">${f1(A.net)}</td><td class="num">${f1(A.planned)}</td><td class="num">${f1(A.slack)}</td><td class="num">${A.unplannedCount} · ${f1(A.unplannedSp)}</td><td class="num">${f1(A.total)}</td><td class="num">${f1(C.r1(A.net - A.total))}</td><td class="num">${f1(A.periodOverrun)}</td><td class="num">${pct(A.fill)}</td></tr></tfoot>` : ""}
      </table></div>
    </section>

    <section class="an-sec" id="an-unplanned">
      <div class="an-sec-h"><h2>Plansız işler</h2><span class="faint">${U.records} kayıt · ${U.unique} benzersiz iş · ${f1(shownSp)} SP</span></div>
      <div class="an-ifilters">
        <input class="input" data-f="q" placeholder="Proje, Jira ID, PO ara…" value="${esc(F.q)}">
        ${sel1("sprint", "Tüm sprintler", [...new Set(items.map(i => i.sprint))].sort())}
        ${sel1("po", "Tüm PO'lar", opts(i => [i.po]))}
        ${sel1("designer", "Tüm tasarımcılar", opts(i => i.owners))}
        ${sel1("size", "Tüm size'lar", [...C.SIZE_ORDER.filter(s => items.some(i => i.sizeCode === s)), ...(items.some(i => i.sp == null) ? ["Eksik"] : [])])}
        ${sel1("platform", "Tüm platformlar", opts(i => i.channels))}
        ${sel1("status", "Tüm statüler", opts(i => [i.processStatus]))}
      </div>
      <div class="an-dists">
        <div class="card"><div class="eyebrow">Project Size dağılımı</div>${bars(sizeDist, Math.max(...sizeDist.map(d => d.sp), 0))}</div>
        <div class="card"><div class="eyebrow">Tasarımcı bazında</div>${(() => { const d = C.distribution(shownItems, i => i.owners); return bars(d, Math.max(...d.map(x => x.sp), 0)); })()}</div>
        <div class="card"><div class="eyebrow">PO bazında talepler</div>${(() => { const d = C.distribution(shownItems, i => [i.po]); return bars(d, Math.max(...d.map(x => x.sp), 0)); })()}</div>
      </div>
      <div class="card an-table-card an-yellow-card"><table class="table an-table">
        <thead><tr><th>Sprint</th><th>Jira</th><th>Proje</th><th>PO</th><th>Tasarımcı</th><th>Size</th><th class="num">SP</th><th>Statü</th></tr></thead>
        <tbody>${shownItems.length ? shownItems.map(itemRow).join("") : `<tr><td colspan="8" class="faint">${items.length ? "Filtreye uyan plansız iş yok" : "Seçili aralıkta plansız iş kaydı yok"}</td></tr>`}</tbody></table></div>
      ${U.repeated.length ? `<div class="callout"><span class="nt">Tekrar eden işler</span>${U.repeated.length} iş birden fazla haftada sarı işaretlenmiş (${U.repeated.slice(0, 4).map(r => esc(r.id || r.name)).join(", ")}${U.repeated.length > 4 ? "…" : ""}). Her hafta ayrı kayıt olarak sayılır; SP toplamı o haftalara eklenen plan dışı yükü gösterir, işin gerçek toplam eforu değildir.</div>` : ""}
    </section>
    <div class="an-source hint-text">Kaynak: Google Sheet haftalık sekmeleri (arka planı #FFF2CC olan satırlar, Project Size → SP) · Planlama snapshot'ları: kapatılan sprint kayıtları (değişmez) · Son senkronizasyon: ${data?.syncedAt ? new Date(data.syncedAt).toLocaleString("tr-TR") : "—"}</div>`;
    root.querySelector(".an-filters .an-date")?.blur();
  }
  const C_EMPTY = () => `<div class="empty-rep"><div class="empty-rep-t">Seçili aralıkta sprint yok</div><div class="empty-rep-s">Tarih filtresini değiştirin</div></div>`;
  function itemRow(i) {
    return `<tr class="an-yrow"><td class="mono">${shortDate(i.sprint)}</td>
      <td class="mono">${i.jiraId ? (i.jiraUrl ? `<a href="${esc(i.jiraUrl)}" target="_blank" rel="noopener">${esc(i.jiraId)}</a>` : esc(i.jiraId)) : `<span class="faint">ID yok</span>`}</td>
      <td>${esc(i.name)}</td><td>${esc(i.po || "—")}</td><td>${esc(i.owners.join(", ") || "—")}</td>
      <td>${i.sp == null ? `<span class="badge red" data-tip="Tanımsız: ${esc(i.size || "boş")}">EKSİK</span>` : `<span class="badge amber">${esc(i.sizeCode)}</span>`}</td>
      <td class="num">${i.sp == null ? "—" : f1(i.sp)}</td><td class="faint">${esc(i.processStatus || i.projectStatus || "—")}</td></tr>`;
  }

  /* ---------- hafta detayı (sağ panel) ---------- */
  function openWeek(sprint) {
    const w = allWeeks().find(x => x.sprint === sprint); if (!w) return;
    let bg = document.getElementById("anDrawer");
    if (!bg) { bg = document.createElement("div"); bg.id = "anDrawer"; bg.className = "modal-bg drawer-bg"; bg.innerHTML = `<div class="modal drawer an-drawer"></div>`; document.body.appendChild(bg);
      bg.addEventListener("click", e => { if (e.target === bg || e.target.closest("[data-close]")) bg.classList.remove("on"); }); }
    const ex = w.plannedItems.filter(i => i.origin === "existing"), nw = w.plannedItems.filter(i => i.origin === "new");
    const conflictIds = new Set(w.conflicts.map(c => c.jiraId));
    const m = (k, v, cls = "") => `<div class="an-m ${cls}"><div class="an-m-k">${k}</div><div class="an-m-v">${v}</div></div>`;
    const prow = i => `<tr ${conflictIds.has(i.work_id) ? `class="an-conflict"` : ""}><td class="mono">${i.work_id ? esc(i.work_id) : `<span class="faint">ID yok</span>`}</td><td>${esc(i.project)}</td><td>${esc(i.product_owner || "—")}</td><td>${esc((i.owners || []).filter(isDesigner).join(", ") || "—")}</td><td><span class="badge blue">${esc(i.size || "—")}</span></td><td class="num">${f1(i.story_point)}</td><td class="faint">${i.origin === "existing" ? "Devam eden" : "Planlamada eklendi"}</td></tr>`;
    bg.firstElementChild.innerHTML = `
      <div class="drawer-head"><div class="drawer-acts"><span class="eyebrow">${esc(longDate(w.sprint))}${w.tab ? " · " + esc(w.tab) : ""}</span><span class="spring"></span><button class="icon-btn" data-close aria-label="Kapat">✕</button></div>
        <h3>Hafta detayı ${w.ongoing ? `<span class="badge amber">DEVAM EDİYOR</span>` : ""}</h3></div>
      <div class="drawer-body">
        <div class="an-metrics">
          ${m("Brüt kapasite", f1(w.gross) + " SP")}${m("Net kapasite", f1(w.net) + " SP")}
          ${m("Planlama öncesi yük", f1(w.pre) + " SP")}${m("Planlamada eklenen", f1(w.added) + " SP")}
          ${m("Planlama sonrası toplam", f1(w.planned) + " SP")}${m("Bırakılan boşluk", f1(w.slack) + " SP", w.slack < 0 ? "neg" : "")}
          ${m("Sonradan gelen iş", w.unplannedCount + " iş", "purple")}${m("Sonradan gelen yük", f1(w.unplannedSp) + " SP", "purple")}
          ${m("Son kalan kapasite", f1(w.remaining) + " SP", w.remaining < 0 ? "neg" : "")}${m("Doluluk", pct(w.fill), w.fill > 100 ? "neg" : "")}
        </div>
        ${w.conflicts.length ? `<div class="callout"><span class="nt">Çakışma</span>${w.conflicts.map(c => esc(c.jiraId)).join(", ")} hem planlamada hem sarı listede. Toplamlar otomatik düzeltilmedi.</div>` : ""}
        <h4 class="an-h4">Sprint planlamasında alınan işler</h4>
        <table class="table an-table"><thead><tr><th>Jira</th><th>Proje</th><th>PO</th><th>Tasarımcı</th><th>Size</th><th class="num">SP</th><th>Durum</th></tr></thead><tbody>
          ${ex.length ? ex.map(prow).join("") : (w.pre ? `<tr><td class="mono">—</td><td class="muted" colspan="4">Planlama öncesi devam eden işler (snapshot'ta iş detayı yok)</td><td class="num">${f1(w.pre)}</td><td></td></tr>` : "")}
          ${nw.map(prow).join("") || (w.added ? `<tr><td class="mono">—</td><td class="muted" colspan="4">Planlamada eklenen işler (snapshot'ta iş detayı yok)</td><td class="num">${f1(w.added)}</td><td></td></tr>` : "")}
        </tbody></table>
        <div class="an-ysec">
          <h4 class="an-h4">Sprint içerisinde eklenen işler <span class="faint">${w.unplannedCount} iş · ${f1(w.unplannedSp)} SP</span></h4>
          <p class="sub">Bu işler Sprint planlaması tamamlandıktan sonra hafta içerisinde eklenen, Google Sheet üzerinde sarı renkle işaretlenmiş proje kayıtlarıdır.</p>
          ${!w.tab ? `<div class="callout"><span class="nt">Sekme yok</span>Bu sprint için haftalık sekme bulunamadı.</div>` : ""}
          <table class="table an-table"><thead><tr><th>Jira</th><th>Proje</th><th>PO</th><th>Tasarımcı</th><th>Size</th><th class="num">SP</th><th>Statü</th></tr></thead><tbody>
          ${w.items.length ? w.items.map(i => itemRow(i).replace(/^<tr class="an-yrow"><td class="mono">[^<]*<\/td>/, `<tr class="an-yrow ${conflictIds.has(i.jiraId) ? "an-conflict" : ""}">`)).join("") : `<tr><td colspan="7" class="faint">Sarı işaretli iş yok</td></tr>`}</tbody></table>
        </div>
      </div>`;
    bg.classList.add("on");
  }

  /* ---------- olaylar ---------- */
  root.addEventListener("click", e => {
    const t = e.target;
    const r = t.closest("[data-range]"); if (r) { S.mode = r.dataset.range; if (S.mode === "custom" && !S.from) { const w = allWeeks(); S.from = w[0]?.sprint || ""; S.to = w.at(-1)?.sprint || ""; } return draw(); }
    const a = t.closest("[data-act]")?.dataset.act;
    if (a === "sync") return sync();
    if (a === "print") { document.body.classList.add("an-printing"); setTimeout(() => { window.print(); document.body.classList.remove("an-printing"); }, 60); return; }
    if (a === "csv-weeks" || a === "csv-items") {
      const sel = C.selectWeeks(allWeeks(), { mode: S.mode, from: S.from, to: S.to, includeOngoing: S.includeOngoing, today: todayIso() });
      const csv = a === "csv-weeks" ? C.weeklyCsv(sel) : C.itemsCsv(sel.flatMap(w => w.items));
      const link = document.createElement("a"); link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
      link.download = `${a === "csv-weeks" ? "sprint-kapasite" : "plansiz-isler"}-${todayIso()}.csv`; document.body.appendChild(link); link.click(); link.remove();
      return toast("CSV indirildi", "ok");
    }
    const col = t.closest("[data-sprint]"); if (col && !t.closest("a")) openWeek(col.dataset.sprint);
  });
  root.addEventListener("keydown", e => { const col = e.target.closest?.(".an-col[data-sprint]"); if (col && (e.key === "Enter" || e.key === " ")) { e.preventDefault(); openWeek(col.dataset.sprint); } });
  root.addEventListener("change", e => {
    const t = e.target;
    if (t.dataset.act === "ongoing") { S.includeOngoing = t.checked; return draw(); }
    if (t.dataset.date) { S[t.dataset.date] = t.value; return draw(); }
    if (t.dataset.f && t.tagName === "SELECT") { S.f[t.dataset.f] = t.value; return draw(); }
  });
  let qTimer; root.addEventListener("input", e => { if (e.target.dataset.f === "q") { clearTimeout(qTimer); const v = e.target.value; qTimer = setTimeout(() => { S.f.q = v; draw(); const el = root.querySelector('[data-f="q"]'); el?.focus(); el?.setSelectionRange(v.length, v.length); }, 250); } });
  // hover ipucu
  const tip = document.createElement("div"); tip.className = "an-tip"; document.body.appendChild(tip);
  root.addEventListener("mousemove", e => {
    const col = e.target.closest?.(".an-col"); if (!col) { tip.classList.remove("on"); return; }
    const w = allWeeks().find(x => x.sprint === col.dataset.sprint); if (!w) return;
    tip.innerHTML = `<b>${esc(longDate(w.sprint))}</b><div>Net kapasite <span>${f1(w.net)} SP</span></div><div>Planlanan <span>${f1(w.planned)} SP</span></div><div>Plansız <span>${w.unplannedCount} iş · ${f1(w.unplannedSp)} SP</span></div><div>Bırakılan boşluk <span>${f1(w.slack)} SP</span></div><div>Toplam <span>${f1(w.total)} SP · ${pct(w.fill)}</span></div>${w.overrun ? `<div class="neg">Aşım <span>${f1(w.overrun)} SP</span></div>` : ""}`;
    tip.style.left = Math.min(innerWidth - 260, e.clientX + 16) + "px"; tip.style.top = (e.clientY + 16) + "px"; tip.classList.add("on");
  });
  root.addEventListener("mouseleave", () => tip.classList.remove("on"));

  return {
    show() { shown = true; draw(); const stale = !data || (Date.now() - new Date(data.syncedAt).getTime() > 10 * 60 * 1000) || snapshots().some(x => !(x.sprint in (data.tabMap || {})));  /* yeni planlama kaydı → yeniden oku */ if (stale && getSheetId()) sync(); },
    refresh() { draw(); if (shown && data && !loading && getSheetId() && snapshots().some(x => !(x.sprint in (data.tabMap || {})))) sync(); },
    sync
  };
}
