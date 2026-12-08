# Design Sprint Planlama

Haftalık design sprint toplantısında ekran paylaşılarak kullanılan planlama sayfası.

- **Veri:** Ekibin ana Google Sheet'i, salt okunur. Backlog sekmesi → Backlog; In Progress sekmesi (Project Status = In Progress, Resp. Team = Product Design) → Devam Eden.
- **Kayıt:** Eforlar, sprinte eklenenler, uygunluklar ve kapatılan sprintler Supabase'de (`supabase/setup.sql`).
- **Yetki:** Sayfa giriş ister (e-posta linki). Yalnız izin listesindeki adresler görüntüler; yalnız sahip düzenler ve listeyi yönetir. Sheet adresi kodda değil, Supabase `app_config` tablosundadır.
- **Tasarım:** Matcha DS (`matcha-ds/matcha.css`) + sayfaya özel `sprint.css`.

Kısayollar (düzenleme modunda): `T` toplantı modu · `1`–`7` boyut · `Enter` sprinte al · `←` `→` gezin · `Esc` çık.

## Sprint Analytics (Analitik sekmesi)

- **Planlama verisi:** kapatılan sprint kayıtları (Supabase `sprint_history`) değişmez snapshot olarak kullanılır.
- **Plansız işler:** Google Sheet haftalık sekmelerinde arka planı `#FFF2CC` olan satırlar. Sheet giriş sonrası xlsx olarak indirilir, hücre stilleri tarayıcıda okunur (API anahtarı ya da backend yok).
- **Sekme eşleme:** sekme adlarında yıl olmadığı için yıl, Sheet'teki yeniden eskiye sıralamadan çıkarılır; sekme başlangıcı sprint haftasının içinde olmalı (30 Kasım → "1-4 Dec").
- **Hesaplama:** `analytics-core.js` (saf fonksiyonlar). Testler: `npm test`; gerçek xlsx ile uçtan uca: `XLSX_PATH=/yol/book.xlsx npm test`.
