# Android pilot kaydı

## Sonucun kapsamı

Android 14 x86_64 emülatöründe uçak modu açıkken ve Metro olmadan çalıştırıldı. Arka kameraya iki anonim matematik sayfasının sentetik görüntüleri verildi. VisionCamera fotoğrafı 1280 × 960 renkli JPEG üretti. Gerçek lens, odak, el hareketi, ışık ve telefonun işlem süresi bu deneyden çıkarılamaz.

İki boş sayfa sırasıyla otomatik ve manuel çekildi. Süreler 1143 ve 1123 ms oldu. İki cevaplı fotoğrafın sırası ve basılı alanların üst üste geldiği önizlemede kontrol edildi. İlk denemede 2/2 doğru hizalama, 0 yanlış kabul, 0 yeniden çekim ve ortalama 1272 ms ölçüldü. Bu küçük örnekten genel bir başarı oranı çıkarılmamalı.

## Olumsuz denemeler

İlk çalışma tamamlandıktan sonra aynı kaydın ilk sayfası beş kez kasıtlı olarak hatalı görüntüyle yeniden çekildi. Bu denemeler temel ölçüme dahil edilmedi. Beşinde de eski kabul korundu. [Deneme süreleri ve kararlar](tests/results/android.csv) uygulamanın Ölçümler ekranından kaydedildi.

| Görüntü | Canlı karar | Son doğrulama | Süre |
|---|---|---|---:|
| Yanlış sayfa, benzer baskı | Otomatik çekti | Sayfa uyuşmadı | 1265 ms |
| Bulanık | Otomatik çekmedi | Manuel çekim reddedildi | 1009 ms |
| Sert gölge | Otomatik çekmedi | Gölge nedeniyle reddedildi | 932 ms |
| Düşük kontrast | Otomatik çekmedi | Netlik uyarısıyla reddedildi | 896 ms |
| Eksik köşe | Otomatik çekmedi | Köşe bulunamadı | 897 ms |

İlk geliştirme denemesinde gölge sınırı kâğıt kenarı sayıldı. Daha düşük parlaklıkta ikinci sınır arama ve en boy oranı denetimi eklendi. Ayrıca erken bir Android sürümünde benzer ikinci form birinci formun onay ekranına ulaştı. Bu hatalı aday öğretmen kontrolünde geri çevrildi. Basılı ayrıntı eşiği yükseltildi ve yerel baskı kayıpları denetlendi. Aynı çift sonraki denemede reddedildi. Kalibrasyonda kullanılan görüntüler bağımsız test kümesi değildir.

[Python ve ortak C++ karşılaştırmasında](tests/results/comparison.json) 10 anonim çiftin 9'unda aynı karar alındı. İkisinin de kabul ettiği dört doğru çiftte, üç ondalığa yuvarlandığında dört köşedeki en büyük dönüşüm farkı 0,000 pikseldi. Bu, yöntemlerin birbirine yakınlığını ölçer. Mutlak hizalama hatasını ölçmez. Aynı açıdaki benzer yanlış formu Python kabul etti, C++ reddetti.

## Tekrar deneme

1. README'deki karşılaştırma betiği ile anonim görselleri üretin. Emülatör için `tests/emulator_input.py blank1` ile başlangıç karesini hazırlayın. Test ayarları Pixel 4, Android 34 default x86_64, ekran 720 × 1280, yoğunluk 300, arka kamera `-camera-back imagefile:D:/Temp/ExamReaderV2/input.jpg` şeklindeydi. Betik bu emülatörün kırpmasına göre yerleşim yapar.
2. Kamera kapalıyken aynı betiğe sırayla `blank2`, `first`, `student2` verin. Uygulamada her kareyi çekip şablon ve öğrenci sırasını kontrol edin. Sonra ilk sayfanın yeniden çekiminde `blank2`, `blur`, `shadow`, `contrast`, `clipped` deneyin.
3. Fiziksel Android ölçümü için `form1.jpg`, `form2.jpg`, `answers1.jpg`, `answers2.jpg` çıktıları aynı ölçekte basılabilir. Telefon modeli, Android sürümü, fotoğraf boyutu, ışık, önizleme kararı, süre ve öğretmen doğrulamasını kaydedin. Hem otomatik hem manuel çekimi, yanlış sıralamayı, eksik köşeyi, ışık farklarını, ekranı kapatıp açmayı ve yön değişimini deneyin.
4. Aynı basılı sayfanın normal kamera ve FairScan çekimleriyle README'deki çift karşılaştırmasını ayrıca yürütün. Bu çalışmada eşlenmiş FairScan fotoğrafı ve fiziksel telefon yoktu.

## Kayıt bütünlüğü ve ekran kontrolleri

İzin reddinde ayarlar ve geri dönüş seçenekleri erişilebilir kaldı. Ekran kapatılıp açılınca manuel mod korundu. Kamera ilk açılışta geç hazır olduğunda listeyi yenileme eklendi. Uygulama kapatılıp yeniden kurulumla güncellendikten sonra önceki kabul ve deneme geçmişi açıldı. Son sürümde CameraX sensör dönüşümüyle hem yatay hem dikey kadraj tekrar kontrol edildi. Beş hatalı yeniden çekimden sonra doğru ilk sayfa otomatik çekildi ve 1313 ms içinde onaya geldi. Onaydan sonra ilk sayfa değişti, ikinci sayfa korundu. Bu altıncı yeniden çekim ayrı bir kurtarma denemesidir.

- [Dikey çerçeve](tests/results/portrait.png) ve [yatay çerçeve](tests/results/landscape.png)
- [İki sayfalı şablon](tests/results/template.png), [birinci sayfanın örtüşmesi](tests/results/overlay1.png) ve [ikinci sayfanın örtüşmesi](tests/results/overlay2.png)
- [İlk deneme ölçümleri](tests/results/baseline.png), [hata denemeleri](tests/results/failures.png) ve [onaylı tekrar](tests/results/replaced.png)
- [Gölge uyarısı](tests/results/shadow-preview.png) ve [yanlış sayfa reddi](tests/results/wrong.png)

APK 0.1, Android API 24 ve üzeri, arm64-v8a ve x86_64. İmza APK Signature Scheme v2 ile doğrulandı. Paket kamera ve ağ durumu okuma izinlerini içerir. İnternet erişimi izni yoktur. Pilot APK SHA-256 değeri `461D22AE54F6EF5844C309BEDA208A6BC4DBC9A3E6EE3C4E9944DEFBF4AFDDD9` olarak kaydedildi.
