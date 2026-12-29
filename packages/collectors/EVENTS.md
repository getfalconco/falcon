# Olay yakalayıcı: gerçek veride ne çıktı

`collect events`, SEC bildirimlerinden hisseyi oynatabilecek olanları sabit kurallarla ayırır. Bu rapor kuralların doğru dosyayı seçip seçmediğini ölçer; seçilen olayların getiriyi öngördüğünü göstermez, bu test edilmedi.

**Veri:** 10 işlem günü (10-23 Aralık 2026). 3763 bildirim (313'ü düzeltme) ve 5 geç kalma bildirimi girdi. 936'sı güçlü veya orta (151 + 785), 154'ü bilanço olarak kaldı; 495'i "sınıflanamadı", 2183'ü elendi. 131 olay "taze".

| Aralık | 10 | 11 | 14 | 15 | 16 | 17 | 18 | 21 | 22 | 23 |
|---|---|---|---|---|---|---|---|---|---|---|
| Giren | 380 | 342 | 422 | 384 | 360 | 411 | 375 | 384 | 325 | 364 |
| Güçlü + orta | 79 | 101 | 102 | 79 | 88 | 108 | 104 | 103 | 75 | 94 |
| Taze | 7 | 18 | 14 | 8 | 12 | 10 | 18 | 16 | 9 | 19 |

9 Aralık akşamı gelen 16 bildirim (3 olay, 0 taze) tabloda yok.

**Elle kontrol** (dosyaları tek tek açtım; etiketler `research/event-catcher/` içinde):

| | 1. tur | 2. tur (yeni örnek) |
|---|---|---|
| Kalanlardan gerçekten önemli | 27 / 50 | 40 / 50 |
| Türü doğru | 40 / 50 | 39 / 50 |
| Olay tarihi doğru | 47 / 50 | 44 / 50 |
| Elenenlerden kalması gereken | 10 / 50 | 7 / 50 |
| Örnekteki tazelerden önemli | 0 / 7 | 4 / 7 |

"Önemli": şirket hakkında fiyatı değiştirebilecek yeni bilgi. Bu benim yargım, ikinci bir göz bakmadı. İkinci turdan sonra beş küçük hata daha düzelttim; tablolar son kurallarla, oranlar düzeltmeden önceki kurallarla. Düzeltmeler yeni örnekle ölçülmedi.

**Tanımlar.** Normal 5 günlük hareket: bildirimden 5 gün önce biten 60 işlem gününde 5 günlük hareketlerin mutlak değerinin ortancası. Taze: güçlü veya orta, haber bulunmadı, hareket normalin 1,5 katından az; burada her bildirimden 24 saat sonra bilinenle hesaplandı. Haber: Finnhub'da şirket hakkında herhangi bir yazı, kendi basın bülteni dahil. "Taranan kaynaklarda bulunmadı" haber yok demek değildir: Finnhub küçük ve yabancı şirketlerde zayıf. "Gördüğümüz an" bu denemede çalıştırma saatidir, gerçek hız değildir.

**Listenden bilerek ayrıldığım yerler.** Sıradan banka kredileri (1.01, 1.02) ve değerin %3'ünden küçük geri alımlar elenir. İlk "fiyat 1 doların altında" uyarısı (3.01) güçlü değil, orta.

**En ilginç 5 taze olay**
1. [MSS](https://www.sec.gov/Archives/edgar/data/1892292/000121390026129070/0001213900-26-129070-index.htm): 2022-2025 hesaplarına güvenilmemeli; iki tedarikçi aslında ilişkili taraf çıktı.
2. [CMCO](https://www.sec.gov/Archives/edgar/data/1005229/000100522926000075/0001005229-26-000075-index.htm): sistemlerine girildi, gizli dosyalar çalındı. Şirket etkisini önemsiz görüyor.
3. [SLN](https://www.sec.gov/Archives/edgar/data/1479615/000119312526503222/0001193125-26-503222-index.htm): AstraZeneca 2020'den beri süren ortaklığı bitirdi.
4. [BRTX](https://www.sec.gov/Archives/edgar/data/1505497/000121390026130203/0001213900-26-130203-index.htm): 2025 hesapları hatalı, yeniden yazıldı.
5. [RDY](https://www.sec.gov/Archives/edgar/data/1135951/000157587226000841/0001575872-26-000841-index.htm): FDA biyobenzer ilacını onaylamadı. 19 Aralık tarihli duyuru SEC'e 21 Aralık'ta geldi.

**5 hata** (28 Aralık'a kadarki kurallarda; bugünkülerde düzeldi, `test/events-conditions.test.ts` sınar)
1. BTCS: erken ödenen borç "sözleşme iptali" sayıldı, üstelik güçlü ve taze.
2. DEFT: yeni bir yatırım ürünü "hisse satışı" sayıldı.
3. IBG: 30 milyon dolarlık hisse satış anlaşması "ters bölünme" göründü, tarihi de boş.
4. COCH: "FDA onaylı değildir" cümlesi ilaç haberi sayıldı ve taze çıktı.
5. BIYA: küçük şirketin 4,3 milyon dolarlık, hisseye dönüşen borcu elendi.

**3. tur (28 Aralık): eski kurallar o gün kaldı, 4. turdan sonra değişti (aşağıda).** Koşul, sözleşme maddesi ve risk cümlelerini olay saymayan yeni kurallar denendi. Bu altı hatayı (yukarıdaki beşi ve SXTC) düzeltiyorlar. 1-8 Aralık'tan, önceki turlarda kullanılmamış 2.195 bildirim; kurallar örnek çekilmeden donduruldu, etiketler kararlar görülmeden yazıldı.

| Aynı 100 bildirim | Eski | Yeni |
|---|---|---|
| Kalan ve önemli | 38 / 50 | 39 / 51 |
| Kalan ama önemsiz | 12 / 50 | 12 / 51 |
| Kaçan önemli | 7 / 45 | 6 / 45 |
| Türü doğru | 44 / 50 | 45 / 51 |

100 bildirimin yalnız biri değişti: daha iyi oldukları gösterilmedi. 2.195 bildirimde kararı değişen 41'ine ayrıca bakıldı: türü doğru 3 / 18'den 23 / 34'e çıktı, kaçan önemli 16'dan 3'e indi, kalan ama önemsiz 11'den 14'e çıktı. Kalma kararı 20'sinde düzeldi, 10'unda bozuldu (p = 0,10). Etiketleyen, kuralları da yazdı: sonuç yenilerden yana olabilir. Yeni bir hata da çıktı: LOBO fiyat kuralına yeniden uymuş, denenen kurallar bunu "fiyat 1 doların altında" uyarısı saydı; 4. tura giren kurallarda düzeldi. `node research/event-catcher/round3.mjs` tabloları yazar.

**4. tur (29 Aralık): yeni kurallar kullanımda** (sürüm `0997a3defac5`, önceki `42a162ebdf0a`). 3. turun hatalarının arkasındaki genel kusurlar düzeltildi, kurallar donduruldu; 16-30 Kasım'ın 3.928 bildirimine ve kararlarına ancak ondan sonra bakıldı. Etiketleri kuralları ve kararları görmeyen ayrı bir etiketleyici yazdı. Koşul etiketlerden önce yazıldı: kararı değişen bildirimlerde kalma kararı anlamlı biçimde düzelmeli (p < 0,05), tür de sayılınca kötüleşen iyileşenden çok olmamalı. İkisi de tuttu.

3.928 bildirimin 100'ünde karar değişti; rastgele 80'i etiketlendi:

| Kararı değişen 80 bildirim (43'ü önemli) | Eski | Yeni |
|---|---|---|
| Kalan ve önemli | 30 / 64 | 36 / 52 |
| Kalan ama önemsiz | 34 / 64 | 16 / 52 |
| Kaçan önemli | 13 / 43 | 7 / 43 |
| Türü doğru | 21 / 64 | 34 / 52 |

Kalma kararı 34'ünde düzeldi, 10'unda bozuldu (p = 0,0004). Tür de sayılınca 44'ünde düzeldi, 8'inde bozuldu (p < 0,0001).

| Rastgele 100 bildirim (49'u önemli) | Eski | Yeni |
|---|---|---|
| Kalan ve önemli | 42 / 50 | 43 / 51 |
| Kalan ama önemsiz | 8 / 50 | 8 / 51 |
| Kaçan önemli | 7 / 49 | 6 / 49 |
| Türü doğru | 44 / 50 | 45 / 51 |

**Sınırları.** Rastgele 100 bildirimin yalnız 3'ünde karar değişti: kazanç, iki sürümün farklı karar verdiği bildirimlerde (40'ta 1), her bildirimde değil. Etiketleyici uzun dosyaların tamamını okumadı (metinler ana belgede 30.000, ekte 15.000 karakterde kesildi). 36 etiket "unsure"; onlar çıkarılınca da sonuç aynı yönde (27 iyi, 6 kötü). "Önemli" tanımı ve tür listesi önceki turlardan geldi, yani kuralları yazan tarafın ölçüsü. Tek etiketleyici. Sonraki getiri yine ölçülmedi.

**Kötüleşenler**
1. Öz sermaye yetersizliği uyarısı: MMA'nın NYSE American mektubu (0001493152-26-054520) güçlüydü, şimdi eleniyor.
2. Bazı ilaç haberleri artık "sınıflanamadı": FDA'nın başvuruyu kabulü (0001728117-26-000129), FDA ile deneme planında anlaşma (0001829126-26-012800), güncel Faz 1 verisi (0001193125-26-469283; eskiden yanlış türle, "guidance change" olarak kalıyordu).
3. İlk "1 doların altında" mektuplarından ikisi (0001493152-26-053526, 0001628280-26-075968) orta "price under $1 notice" iken güçlü "listing notice" oldu. İki sürüm de bunları tuttuğu için bu, yukarıdaki sayılara kötüleşme olarak girmiyor.

`node research/event-catcher/round4.mjs` tabloları, `... round4.mjs list` tek tek kararları yazar.

**Yapay zeka gerektirmeyen:** 8-K madde numaraları, geç kalma bildirimleri, bilanço, hisse satışı kapakları, saatler, fiyat, haber araması. **Sonra gerektirecek olan:** 7.01 ve 8.01'in "sınıflanamadı" kalanı (20 örnekten 6'sı önemliydi), yabancı şirketlerin 6-K'ları, 1.01 anlaşmasının büyüklüğü, haberin aynı olayla ilgili olup olmadığı.
