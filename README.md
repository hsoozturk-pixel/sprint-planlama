# Design Sprint Planlama

Haftalık design sprint toplantısında ekran paylaşılarak kullanılan planlama sayfası.

- **Veri:** Ekibin ana Google Sheet'i, salt okunur. Backlog sekmesi → Backlog; In Progress sekmesi (Project Status = In Progress, Resp. Team = Product Design) → Devam Eden.
- **Kayıt:** Eforlar, sprinte eklenenler, uygunluklar ve kapatılan sprintler Supabase'de (`supabase/setup.sql`).
- **Yetki:** Sayfa giriş ister (e-posta linki). Yalnız izin listesindeki adresler görüntüler; yalnız sahip düzenler ve listeyi yönetir. Sheet adresi kodda değil, Supabase `app_config` tablosundadır.
- **Tasarım:** Matcha DS (`matcha-ds/matcha.css`) + sayfaya özel `sprint.css`.

Kısayollar (düzenleme modunda): `T` toplantı modu · `1`–`7` boyut · `Enter` sprinte al · `←` `→` gezin · `Esc` çık.
