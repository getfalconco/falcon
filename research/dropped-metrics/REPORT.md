# Açıklanmayı bırakan metrikler: deney raporu

**Karar verilemez.** Metrik bırakan şirketlerin hissesi sonradan geri kalıyor mu sorusu test edilemedi, çünkü bırakılan metriği bulan kod iki pilot turunda da yeterince doğru çalışmadı ve kural gereği getirilere bakmadan durduk.

## 1. Ana sonuç

Yok. Fiyat indirilmedi, getiri hesaplanmadı; bu yüzden güven aralığı ve maliyet sonrası sonuç da yok. Bu rapor fikrin lehine ya da aleyhine kanıt değildir. Ortada bir alım satım sinyali yok.

## 2. Pilot doğruluğu

Geçme sınırı: işaretlenen durumların en az %70'i gerçek bırakma olmalı. Bütün işaretler SEC belgelerinden tek tek okundu.

| | 1. tur | 2. tur (yeni şirketler) |
|---|---|---|
| Şirket | 20 | 215 |
| Kontrol edilen çeyrek bülteni (2019 sonrası) | 543 | 4.931 |
| İşaret | 20 | 27 |
| Gerçek bırakma | 4 | 8 |
| **Doğruluk** | **%20** | **%29,6** |
| %95 aralık | %8,1 ile %41,6 | %15,9 ile %48,5 |
| Adı değişmiş | 2 | 12 |
| Okuma hatası | 13 | 3 |
| Başka belgeye taşınmış | 0 | 2 |
| İş kolu satılmış | 1 | 2 |

İkinci turda ilk 20 şirket yalnızca 2 işaret verdi, ikisi de yanlıştı. Karar şansa kalmasın diye, tur başlamadan önce yazılan kurala göre en az 25 işarete kadar şirket eklendi. Şüpheli 3 durum gerçek sayılsa bile doğruluk %40,7 oluyor. Sonuç sınırın yakınında değil.

**Ne ters gitti:**
- **İsim değişikliği asıl sorun.** İlk turun hataları (ön sonuç bültenini asıl bülten sanmak gibi) düzeldi, ama geriye kelime benzerliğiyle çözülemeyen değişiklikler kaldı. ArcBest "Tons/Day" yerine "Tonnage / Day" yazdı. Sunrun bütün tanımlarını yeniledi. Pinterest bölgelerini yeniden çizdi.
- **Kod anlam bilmiyor.** Tanger'da içindekiler sayfasındaki satırı, Veritone'da nakit akışı satırını, Callon'da petrol koruma sözleşmesini metrik sandı.
- **Gerçek bırakma çok seyrek.** 215 şirketin 7'sinde bulundu. Olay bu kadar az olunca küçük bir hata oranı bile listeyi yanlışlarla dolduruyor.

## 3. Beş gerçek örnek

Hisse hareketi hiçbirinde hesaplanmadı: test kilitlenmeden fiyata bakmak yasaktı.

| Şirket ve tarih | Metrik, son değer | Ne oldu |
|---|---|---|
| [Axcelis, 1 Mayıs 2024](https://www.sec.gov/Archives/edgar/data/1113232/000110465924055735/0001104659-24-055735-index.htm) | Bekleyen sipariş, 1,2 milyar $ | Fikre uygun. Bültenden ve 10-Q'dan sessizce çıktı. |
| [Mobile Mini, 22 Nisan 2019](https://www.sec.gov/Archives/edgar/data/911109/000119312519113419/0001193125-19-113419-index.htm) | Birim bazında doluluk, %85,2 | Fikre uygun. Yerine farklı hesaplanan bir doluluk oranı geldi. |
| [MercadoLibre, 5 Mayıs 2021](https://www.sec.gov/Archives/edgar/data/1099590/000156276221000190/0001562762-21-000190-index.htm) | Yeni kayıtlı kullanıcı, çeyrekte 10,7 milyon (bir yıl önce 14,6) | Gerçek bırakma. Şirket 10-Q'da artık anlamlı bulmadığını yazdı. Ama şirket orta boy sayılmaz, ana teste girmezdi. |
| [Sunrun, 25 Şubat 2021](https://www.sec.gov/Archives/edgar/data/1469367/000146936721000041/0001469367-21-000041-index.htm) | Watt başına proje değeri, 4,12 $ | Yanlış işaret. Aynı bilgi yeni adla ve müşteri başına veriliyor. |
| [Reliance, 22 Nisan 2021](https://www.sec.gov/Archives/edgar/data/861884/000117184321002640/0001171843-21-002640-index.htm) | Aynı mağaza satış tonu, 1.265,4 bin ton | Yanlış işaret. Yeni satın alma olmayınca satır düz toplam olarak yazılıyor. |

## 4. Eksik veri ve sınırlar

- 2. turda 61 bülten okunamadı, 44'ünde arada eksik çeyrek vardı, 4'ü kısaltılmıştı, 420'sinde yeterli geçmiş yoktu. Hiçbiri bırakma sayılmadı.
- 215 şirketin yalnızca 107'sinde izlenebilir, düzenli bir metrik vardı.
- Kaçırılan bırakmalar ölçülmedi. Doğruluk, bulunan işaretlerin doğruluğudur.
- Etiketleri tek okuyucu (Claude) verdi, ikinci bir göz bakmadı.
- Pilotta büyüklük, yıllık rapordaki halka açık değerle ölçüldü. 2. turda eklenen şirketlerin bir kısmı bugün 300 milyon ile 10 milyar $ aralığının dışında.
- Bankalar, ilaç geliştiriciler ve boş çek şirketleri dışarıda bırakıldı.
- Borsadan çıkan şirketlerin fiyat kaybı ölçülemedi, çünkü o aşamaya gelinmedi.

## 5. Devam edelim mi?

**Bu haliyle hayır.** Kod düzelse bile örnek küçük kalıyor. Uygun yaklaşık 2.160 şirketin tamamı taransa, pilot oranıyla 70 kadar şirkette gerçek bırakma beklenir. 60 günlük getiri farkının yayılımını %20 ile %25 varsayarsak (bu bir varsayım, ölçüm değil), bu örnek ancak %6,8 ile %8,5'ten büyük bir etkiyi yakalar. Daha küçük bir etki varsa göremeyiz.

**Tek sonraki adım, istenirse:** Koda yalnızca aday buldurmak ve her adayı fiyata bakmadan elle onaylamak. Tahminen 161 şirket okunur. Test ancak bu onaylı listeyle ve önceden kilitlenmiş kuralla yapılır.

Kaynak: sayılar `out/pilot-results.json`, etiketler ve bağlantılar `out/pilot1-labels.csv` ile `out/pilot2-labels.csv`. Test yapılmadığı için `PREREGISTRATION.md` ve `events.csv` yok.
