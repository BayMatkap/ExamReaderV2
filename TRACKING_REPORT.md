# ExamReader 0.1.7 · Köşe takibi ve otomatik çekim

## Akış ve eşikler

VisionCamera 4.7.3, Android işçisine parlaklık düzlemini verir. İşçi meşgulse ara kare atlanır. Kare sırası ve kararlılık süresi Android'in monoton saatinden gelir. CameraX sensörden önizlemeye dönüşümü uygular. React Native ekranda koordinatları yumuşatır ve kadraja sığmayı kontrol eder. Tetikleme yumuşatılmamış ölçümleri kullanır.

İlk aramada alan, dış kenar ve dörtgen geometrisi birlikte değerlendirilir. Düz boş şablon varsa seyrek ORB eşleşmeleri, yalnızca yeterli basılı ayrıntı varsa belirgin ölçek uyuşmazlığını eler. Kimlik kararı seçili boş sayfa ve basılı ayrıntılar üzerinden fotoğraftan verilir. Projede basılı seri numarası ya da QR kimliği alanı bulunmuyor. Görsel olarak ayırt edilemeyen sayfalar için öğretmen onayı geçerlidir.

| Ayar | Başlangıç değeri |
|---|---:|
| Android kare aktarımı arasındaki alt sınır | 125 ms |
| Takip araması | 640 px'lik temsilde tahminin iki yanında 12 px |
| Tam kare ile yeniden doğrulama | 950 ms |
| Sarı çerçevenin azami tutulması | Son geçerli ölçümden 380 ms |
| Otomatik çekim için kararlılık | 500 ms, en az üç güncel ölçüm |
| Geçerli ölçümler arasındaki azami boşluk | 300 ms |
| Kararlılık için köşe hareketi | Önizlemenin kısa kenarının %1,5'i |
| İşlenmiş kabul edilebilir kare yaşı | 260 ms |

Bu değerler zaman damgalı kare dizilerinde ve A36 üzerinde yerel dosya tekrarında denendi. Kamera ve arayüz dâhil fiziksel çekim için ayar bekliyor. Tam çözünürlüklü JPEG'de EXIF uygulanır ve köşeler yeniden bulunur. Homografiyi SIFT noktaları hesaplar. Basılı piksel örtüşmesi ayrıca kontrol edilir. İşaretli soru bölgelerinde şablonun iç alanı, alt cevap kısmı dâhil, ters dönüşümle orijinal fotoğrafa ve kâğıt dörtgenine geri eşlenir. Kırpımlar kâğıt kenarındaki beyaz payı da içerebilir.

## Ölçülen sonuçlar

0.1.7 imzalı APK, SM-A366B üzerinde kuruldu ve ana aktivite açıldı. Aşağıdaki tablo aynı C++ çekirdeğinin A36 üzerinde çalıştırılan **anonim dosya dizileridir**. İlk geçerli kare zamanı dizinin zaman damgasıdır. Sağdaki süre JPEG/PNG okuma, komut başlangıcı ve ADB gidiş gelişini de içerir. VisionCamera çekim gecikmesi olarak kullanılamaz.

| A36 dizisi | İlk geçerli kare | Çerçevenin kaybolması | Sonuç | Kare başına duvar saati |
|---|---:|---:|---|---:|
| Koyu zemin | İlk kare | 0 | 10/10 geçerli | 180 ms |
| Açık zemin, 202 zemin ve 236 kâğıt | İlk kare | 0 | 10/10 geçerli | 79 ms |
| Kâğıtla aynı gri tonlu zemin | Yok | 0 | 8/8 ret | 158 ms |
| Hafif hareket | İlk kare | 0 | 11/11 geçerli | 66 ms |
| Kısa gölge | İlk kare | 0 | İki kare sarı, ardından toparlandı | 143 ms |
| Tamamen çıkıp dönme | İlk kare | 1 | Çıkınca temizlendi, dönünce bulundu | 144 ms |
| Kenarı kesilip dönme | İlk kare | 1 | Kesik aşamada çerçeve temizlendi | 97 ms |
| Tek soru kutusu | Yok | 0 | 10/10 ret | 119 ms |
| Sayfanın ardından soru kutusu | İlk kare | 1 | Kutuda geçerli kare yok | 89 ms |
| Kalıcı gölge, önce temiz kare var | İlk kare | 1 | Bekleme süresi dolunca temizlendi | 99 ms |

Eski 0.1.4, dış sınırı görünmeyen dört kutuyu çekime uygun bulmuştu. Yeni çekirdek dört kutuyu da ilk tespit ve fotoğraf aşamasında reddetti. Soru kutusu ve sarı durum otomatik çekime geçerli ölçüm vermez. Yedi JS davranış testi kararlı pencereyi, güncel olmayan kareleri, tek tetiklemeyi ve yeni denemeyi sınar. Fiziksel kamerada yanlış otomatik çekim sayısı henüz ölçülmedi.

Windows testinde iki doğru çift geçti, iki çapraz çift reddedildi. EXIF 8 içeren iki JPEG doğru yönle hizalandı. 13 sentetik hizalama senaryosu geçti. Şablonla eşleşebilen ancak alt kısmı fiziksel olarak kısa olan test sayfası `answerArea` ile durdu ve soru görüntüsü yazılmadı. İki örnekte de yedi el yazısı son satır noktası kırpım içindeydi. En dar ölçülen pay ilk fotoğrafta ikinci soruda 45 px. Tam boy dosyalar yerelde ve kimlik alanı içerebilir.

### Açık kalanlar

Aynı renge yaklaşan zemin, ilk tespitin sınırı. İlk kareden itibaren üst sınırı yutan ağır sentetik gölgede canlı önizleme bir iç sınır bulabildi. Tam fotoğraf denetimi bu örneği reddetti. Önce temiz görülen sayfaya sonradan gelen gölgede takip testi başarılı. Başlangıçta gölgeli ve çok düşük kontrastlı fiziksel örneklerde ölçüm yapılmadan segmentasyon kararı verilmedi.

### Fiziksel A36 denemesi

Aynı anonim boş şablon ve son satıra kadar doldurulmuş sayfayla her koşulu en az üç kez dene. Açık ve koyu zeminde, ekranı dik ve yatay tutarak başla. Ardından kenardan kısa gölge geçir, telefonu hafif oynat, sayfayı tamamen çıkarıp getir ve sadece soru kutusunu kadraja al. Eğik ama tam görünen bir sayfayı, altı kesik sayfayı ve yanlış sayfayı ayrı ayrı dene. Bir başarılı çekimden hemen sonra ve **Yeniden çek** akışında bir fiziksel çekime yalnız bir kayıt düştüğünü kontrol et. **Okuma** sekmesinde son sorunun son satırını büyüt. Bir hata varsa deneme, sayfa ve soru numarasını kaydet.

**Ölçümler** kartı ilk çerçeveye kadar milisaniyeyi, çerçeve kayıplarını, ilk denemede öğretmen onayını ve işlem süresini gösterir. İstenmeyen otomatik çekimleri aynı karttaki deneme listesiyle karşılaştır. Geliştirme derlemesinde **Kenarlar** orijinal üzerindeki dörtgeni, **Soru kutuları** hizalanmış sayfadaki alanları gösterir. **Okuma** gerçek PNG kırpımlarını açar.

Yerel tekrar için `tests/compile.cmd` ardından `tests/track_sequences.py`, `tests/outer_page.py`, `tests/scan_samples.py` ve `tests/compare.py` kullanılır. Android CLI, NDK API 24 arm64 ve uygulamayla aynı OpenCV 4.12 kütüphanesiyle derlendi. `tests/track_sequences.py` içindeki `--adb` anonim sentetik kareleri kullanır. Android derlemesi, TypeScript ve `npm test` tamamlandı.
