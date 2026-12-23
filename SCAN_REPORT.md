# ExamReader 0.1.4 · İki sayfalı tarama kontrolü

[Yerel görsel karşılaştırma](file:///D:/Temp/ExamReaderV2/report014/index.html) · [Ham ölçümler](file:///D:/Temp/ExamReaderV2/report014/measurements.json) · [Android paketi](file:///D:/Temp/ExamReaderV2/ExamReader-0.1.4.apk)

İki boş baskıyla iki dolu fotoğraf eşleştirildi. Boş sayfalar aynı klasördeki `bos1.png` ve `bos2.png`. Başlıklar ve soru metinleri görsel olarak kontrol edildi. İkinci şablon yatay kaydedilmiş. İlk dolu görüntüdeki kimlik satırı rapor küçük resimlerinde kapatıldı. Tam boy dosyalar kimlik bilgisi içerebilir. Girdiler ve çıktılar yerelde tutuldu, uygulama paketine konmadı.

## Sonuçlar

| Dosya | 0.1.3 önizleme / son | 0.1.4 önizleme / son | RANSAC desteği | Baskı örtüşmesi | Destek hatası P90 | Bilgisayar süresi |
|---|---|---|---:|---:|---:|---:|
| dolu1 → bos1 | ok / corners | ok / ok | 430 / 498 | %98,77 | 1,10 px | 729 ms |
| dolu2 → bos2 | shadow / template | ok / ok | 264 / 350 | %97,25 | 1,54 px | 758 ms |
| dolu1 → bos2 | — | ok / mismatch | 12 / 155 | ölçülmedi | — | — |
| dolu2 → bos1 | — | ok / mismatch | 11 / 126 | ölçülmedi | — | — |

0.1.3 ilk fotoğrafta son sınırı bulamadı. İkincisinde üst sınırı baskının içine taşıdı ve boş referansı okuyamadı. Bu iki çiftte eski C++ ve kardeş Python hattı sonuç üretmediği için eski dönüşümle sayısal fark verilemiyor. Yeni hatta iki doğru sayfa kontrolden geçti, iki yanlış sayfa reddedildi. Bu küçük set geliştirme sırasında kullanıldı. Bağımsız başarı oranı veya A36 performansı çıkarmak için yetersiz.

P90, modele uyan noktaların %90'ının altında kaldığı yeniden izdüşüm hatasıdır. 760 × 1060 eşleşme düzleminde ölçülür. Mutlak doğruluk veya OCR başarısı anlamına gelmez. Süreler Windows'ta tek CLI çağrısının duvar saatidir. Süreç açılışı, dosyadan önizleme, şablon okuma, doğrulama ve kayıt dahildir. Deklanşör süresi ve yeniden çekim sayısı cihazda ölçülecek.

| Deneme | Dosya önizlemesi | Son kontrol |
|---|---|---|
| Üst, sol veya alt kenarı kesik, 6 örnek | 6 ret | 6 ret |
| Bulanıklık ve kuvvetli gölge, 4 örnek | 4 ret | 4 ret |
| Çok düşük kontrast, 2 örnek | 2 ret | 2 ret, neden köşe bulunamaması |
| 90° döndürülmüş JPEG, 2 örnek | 2 uygun | 2 doğru eşleşme |
| Baskısı 105 px kaydırılmış sentetik sayfa | Uygun | Güvenilmez hizalama, tekrar çek |
| Aynı tasarımda farklı sorulu sentetik sayfa | Uygun | Python geçirdi, mobil çekirdek reddetti |

İlk dört satır gerçek dosyalardan üretilmiş kontrollü değişikliklerdir. Önizleme testi tek bir gri kare kullanır. Canlı otomatik çekim ayrıca görünürlük ve beş kararlı kare gerektirir. Önizleme sayfa kimliğini belirlemez. 12 sentetik senaryo, beş uygulama testi, TypeScript ve Android release derlemesi geçti. Python ile ortak kabul edilen dört normal sentetik çiftin köşe farkı en çok 0,966 px, eğrilik ve pozlama eklenen tekrar çekiminde 10,325 px oldu.

## FairScan davranışı

İncelenen [FairScan sürümü](https://github.com/pynicolas/FairScan/tree/a6f0a079d501555282e399875342c0af083948b4) kaynak kodu ve modeli ExamReader'a aktarılmadı. Aşağıdaki bağlantılar doğrudan dosyalara gider.

1. [app/src/main/java/org/fairscan/app/ui/screens/camera/CameraPreview.kt](https://github.com/pynicolas/FairScan/blob/a6f0a079d501555282e399875342c0af083948b4/app/src/main/java/org/fairscan/app/ui/screens/camera/CameraPreview.kt#L190-L217) CameraX ile önizlemeyi, yalnızca son RGBA karesini alan analizi ve yüksek çözünürlüklü çekimi ayırıyor.
2. [app/src/main/java/org/fairscan/app/domain/ImageSegmentation.kt](https://github.com/pynicolas/FairScan/blob/a6f0a079d501555282e399875342c0af083948b4/app/src/main/java/org/fairscan/app/domain/ImageSegmentation.kt#L40-L114) görüntüyü model boyutuna getirip kanalları normalize ediyor. LiteRT ile belge olasılık maskesi üretiyor. [app/src/main/java/org/fairscan/app/ui/screens/camera/CameraViewModel.kt](https://github.com/pynicolas/FairScan/blob/a6f0a079d501555282e399875342c0af083948b4/app/src/main/java/org/fairscan/app/ui/screens/camera/CameraViewModel.kt#L102-L180) canlı maskeden dörtgeni alıyor, dönüş bilgisini uyguluyor ve köşeleri zaman içinde kararlı hale getiriyor.
3. [imageprocessing/src/main/java/org/fairscan/imageprocessing/DocumentDetection.kt](https://github.com/pynicolas/FairScan/blob/a6f0a079d501555282e399875342c0af083948b4/imageprocessing/src/main/java/org/fairscan/imageprocessing/DocumentDetection.kt#L40-L156) canlı analizde tek, çekimde birden fazla eşik kullanıyor. Maskeyi temizleyip Canny ve konturlarla en büyük sınırı çıkarıyor. [quad/ContourOrientation.kt](https://github.com/pynicolas/FairScan/blob/a6f0a079d501555282e399875342c0af083948b4/imageprocessing/src/main/java/org/fairscan/imageprocessing/quad/ContourOrientation.kt#L30-L70) özgün en boy oranında benzer yönlü parçaları grupluyor ve dört baskın kenara uydurulan doğruları kesiştiriyor. [quad/QuadScore.kt](https://github.com/pynicolas/FairScan/blob/a6f0a079d501555282e399875342c0af083948b4/imageprocessing/src/main/java/org/fairscan/imageprocessing/quad/QuadScore.kt#L35-L46) dörtgenin iç olasılığını ve alanını değerlendiriyor. Çekimde aday bulunamazsa en küçük alanlı çevreleyen dikdörtgen deneniyor.
4. [DocumentDetection.kt içindeki extractDocument](https://github.com/pynicolas/FairScan/blob/a6f0a079d501555282e399875342c0af083948b4/imageprocessing/src/main/java/org/fairscan/imageprocessing/DocumentDetection.kt#L172-L224) boyutu ve standart sayfa oranını tahmin ediyor. Sol üstten saat yönünde dört noktayı dikdörtgene eşleyip perspektifi düzeltiyor. Ardından çözünürlük sınırlaması, görüntü iyileştirme ve yön işlemleri geliyor.

## ExamReader'da bağımsız uygulama

- [core/scanner.cpp](core/scanner.cpp) içinde [OpenCV çizgi parçası algılayıcısı](https://docs.opencv.org/4.x/db/d73/classcv_1_1LineSegmentDetector.html) uzun karşılıklı kenarları buluyor. İki uçta da kâğıt ile zemin arasındaki geçiş örnekleniyor. Bu aday yetersizse çok eşikli kontur araması her kenardaki parlaklık farkını kontrol ediyor. Önizlemede uzun kenar 640, fotoğraf analizinde 960 piksele indiriliyor.
- Kâğıtlar ayrı ayrı [perspektif dönüşümüyle](https://docs.opencv.org/4.x/da/d54/group__imgproc__transform.html) düzeltiliyor. Baskı çizgilerinin örnekleme etkisini azaltmak için iki kat çözünürlükten alan ortalaması alınıyor. [Homografi](https://docs.opencv.org/4.x/d9/d0c/group__calib3d.html) sadece beklenen boş sayfa için kestiriliyor. Destek sayısı en az 12, oranı en az %45, kapsadığı alan en az %12, düşey yayılım en az %43 olmalı. P90 sınırı 3,6 px, köşe sapma sınırı 72 px. Baskı doğrulaması en az 600 belirgin referans pikseli arıyor. Normal örtüşme sınırı %94, çok sayıda yerel boşlukta %97. En az 100 destek, %90 destek oranı ve %40 alan bir arada varsa alt sınır %88. Bu eşikler ilk pilot içindir.
- Boş sayfada baskı satırlarının eğimi ölçülüyor. Ortak 2048 × 2896 düzleme 1800 × 2546 nominal alan ve taşma payı ayrılıyor. Fotoğraf köşeleri çıktı dışına taşıyorsa işlem reddediliyor. Tam çözünürlüklü özgün dosya korunuyor. Renkli düz sayfa tek yeniden örneklemeyle oluşturuluyor. Gri tonlu okuma kopyasında yerel zemin parlaklığı ve süreklilik gösteren dikey izler dengeleniyor. Kâğıt kıvrımı yerel olarak çözülmediği için ikinci görüntünün üstünde hafif yay, her ikisinde de bir miktar dikey iz kalıyor.
- [src/Capture.tsx](src/Capture.tsx) [VisionCamera 4.7.3 kare işleyicisini](https://github.com/mrousavy/react-native-vision-camera/blob/v4.7.3/docs/docs/guides/FRAME_PROCESSORS.mdx) kullanıyor. [Scanner.kt](android/app/src/main/java/com/examreader/Scanner.kt) Y düzlemini kopyalıyor, işçi meşgulse kareyi atlıyor ve [yön ile kırpmayı](https://visioncamera.margelo.com/docs/orientation) CameraX sensör ve görünüm matrisleriyle hesaba katıyor. Otomatik ve manuel çekim aynı JNI çağrısını kullanıyor. [App.tsx](src/App.tsx) yeni düz referansı hizalı sayfayla üst üste gösteriyor.
- Öğretmen **Düz sayfa** üzerinde her soru başlığına bir kez dokunur. İşaretler şablona aittir. Eski şablonlar işaretsizdir ve sadece tam sayfa verir. Yeni kırpımlar için işaretli şablon oluşturun. **Okuma** sekmesinde her soru tam genişlikte görüntülenir. Bu düzen tek sütun içindir. Kırpım sırası her sayfada birden başlar. Alt sınır sonraki başlığın hemen önündeki boşluğa konur. Yazı taşıyorsa kırpımlar örtüşür. Son soru tuvalin altına kadar uzanır. Dördüncü sorunun el yazısı beşinci başlıkla aynı satırda olduğu için komşu baskının bir kısmı da görünür.
- [tests/scan_samples.py](tests/scan_samples.py) yalnız bu iki şablona özel başlık işaretlerini ve yedi cevap sonundan elle seçilmiş noktaları kullanıyor. Kırpımların tam okuma kopyasıyla piksel eşitliği denetlendi. Noktalardan kırpım altına uzaklıklar sırasıyla 68, 45, 536, 50, 55, 105 ve 389 px. Görsel incelemede son satırlar korundu. Bu kontrol yazının okunma doğruluğunu ölçmez.

## Galaxy A36 kontrolü

Telefon son kontrolde ADB listesinde görünmedi. APK imzası, 0.1.4 sürümü, arm64-v8a ve x86_64 kütüphaneleri doğrulandı. Manifestte INTERNET izni yok. Aşağıdaki maddeler gerçek cihazda açık.

- [ ] Uçak modunda anonim, tek sütunlu iki boş sayfa çek. Soru başlıklarını işaretle, şablonu kaydet ve uygulamayı kapatıp aç. Önceki sürümden işaretsiz şablonun da açıldığını kontrol et.
- [ ] Önizleme çerçevesini dikey ve yatay tutuşta kontrol et. İzin reddi, ekran kilidi, arka plandan dönüş ve hareket sırasında eski çerçeveden çekim olmamalı. Beş kararlı kare bir çekim üretmeli. Manuel çekim son denetimi atlamamalı.
- [ ] Eksik kenar, netlik, gölge, kontrast ve yanlış sayfada önizleme ile son kararı ayrı kaydet. Yanlış sayfada önizleme uygun olabilir. Son karar ilerlemeyi engellemeli. Başarısız yeniden çekimde eski kabul korunmalı.
- [ ] **Üst üste** görünümünde başlıkları ve alt satırları kontrol et. **Okuma** sekmesinde soluk kalem ve sınırı aşan yazı kaybolmamalı. Aynı anonim sayfanın stok kamera ve FairScan çekimlerini ayrı kaydet. FairScan'in önceden kırpılmış çıktısını ham kamera karesi gibi değerlendirme.
- [ ] En az iki farklı ışıkta tekrarla. Her sayfada ilk denemede doğru hizalama, yanlış kabul, yeniden çekim sayısı, deklanşörden sonuca süre, bellek ve ardışık çekimlerde depolamayı kaydet. Belirsiz benzer baskılarda öğretmen onayı korunmalı.

## Yeniden çalıştırma

Proje kökünde, README'deki OpenCV 4.12 ve Visual Studio hazırlığıyla çalışır. Önceki yürütülebilir dosya yoksa `--before` seçeneği kaldırılabilir.

```powershell
$b = 'D:\Temp\ExamReaderV2'
$env:Path = "$b\opencv\build\x64\vc16\bin;$env:Path"
$py = '..\ExamReader\.venv\Scripts\python.exe'
& $py -B tests/scan_samples.py "$b\scan.exe" "$HOME\Videos" "$b\report014" --before "$b\baseline013.exe"
& $py -B tests/compare.py "$b\scan.exe" --out "$b\pilot014"
```
