# ExamReader · Android tarama prototipi

## Yapay zekâ bağlantısı

Onaylı soru kırpımlarından çevrimiçi okuma ve öğretmen için puan önerisi alınabilir. Kamera ve hizalama yerelde çalışır. **Yapay zekâ ayarları** ekranında HTTPS adresini, sunucu erişim anahtarını ve her aşama için sağlayıcı, model ve akıl yürütme düzeyini seçin. Yeni kurulumda okuma için Gemini Helium, puanlama için Gemini 4 Hydrogen seçilidir. Önceki OpenAI ayarları açıldığında korunur.

Sunucu mobil erişim anahtarını `EXAMREADER_GATEWAY_KEY` ortam değişkeninden alır. En az 32 karakterlik ayrı bir değer kullanın. Telefondaki alan mobil anahtarı kabul eder ve Android Keystore ile şifreli saklar.

| Sağlayıcı | Aşama | Sunucu ayarı |
|---|---|---|
| Gemini API | Okuma ve puanlama | `GEMINI_API_KEY`. Gemini 4 Hydrogen `gemini-4-hydrogen`, Gemini Helium `gemini-helium` kimliğini kullanır. |
| OpenAI uyumlu Chat Completions | Okuma ve puanlama | Varsayılan Deploy uç noktasında `DEPLOY_API_KEY`. Diğer uç noktalarda `CHAT_COMPATIBLE_BASE_URL`, `CHAT_COMPATIBLE_API_KEY` ve virgülle ayrılmış `CHAT_COMPATIBLE_MODELS`. Okumada model görüntü kabul etmeli. Özel akıl yürütme alanını kabul etmeyen uç noktada **Sağlayıcı varsayılanı** seçin. |
| OpenAI Responses | Okuma ve puanlama | `OPENAI_API_KEY` |
| Antigravity CLI | Okuma | Sunucuda masaüstü ExamReader paketi, `agy` ve `agy login` oturumu gerekir. Sunucuyu masaüstü projenin Python ortamında, `PYTHONPATH` içinde masaüstü `src` diziniyle ve `--antigravity` seçeneğiyle açın. |

```powershell
python tools/ai_gateway.py --host 127.0.0.1 --port 8090
```

Bu komutta yerel portu bir HTTPS ters vekil üzerinden `/v1/` yollarıyla yayınlayın. TLS doğrudan sunucuda da `--cert` ve `--cert-key` seçenekleriyle açılabilir. Telefona güvenilir TLS sertifikası kullanan adresi girin. **Kaydet ve bağlantıyı test et** sunucuyu ve mobil anahtarı sınar.

1. Boş şablonu çekerken soru başlıklarını işaretleyin. Şablonu kaydedip **Cevap anahtarı** ekranında beklenen cevabı, varsa kısmi puan ölçütlerini ve sorunun tam puanını girin.
2. Öğrenci sayfalarının hizalamasını ve kırpımlarını onaylayın. **Tamamla ve yapay zekâ ile değerlendir** seçeneğinde gönderimi onaylayın.
3. Çalışmada okunan metinleri ve önerilen puanları inceleyin. Belirsiz okuma, eksik cevap anahtarı veya geçersiz puan öğretmen incelemesine kalır. Bağlantı kesilirse tamamlanan sonuçlar saklanır. **Yapay zekâ ile değerlendir** ile devam edin. Eski işaretsiz şablonlara soru kırpımı oluşturmak için soru başlıkları işaretli yeni bir şablon kullanın.

Okuma yalnızca ilgili soru kırpımını gönderir. Puanlama isteği metin ile öğretmenin ölçütünü içerir. Sahte sağlayıcı yanıtlarıyla istek biçimlerini sınamak için `python -B tests/ai_gateway_test.py` kullanın.

Tarama ve sayfa arşivi telefonda çalışır. Release APK, JavaScript paketini içerir ve pilot için yerel debug anahtarıyla imzalanır. Internet izni yapay zekâ sunucusuna erişim için kullanılır. Pilot denemelerde anonim kâğıt kullanın.

## Kullanım

1. Uçak modunu açın. Sınavı adlandırıp **Şablon oluştur** seçeneğine dokunun. Sayfanın çevresinde her yönde koyu zemin bırakın.
2. **Sayfa 1 çek** ile kamerayı açın. Otomatik modda aynı dört köşe beş uygun kare boyunca sabit kalınca bir kez çekilir. Beyaz düğme aynı son kontrolden geçen manuel çekimi başlatır. Kadraj kontrolü sayfanın kimliğini belirlemez.
3. Boş sayfayı **Düz sayfa** görünümünde kontrol edin. Soru kırpımı istiyorsanız her soru başlığına bir kez dokunun. Tekrar dokunmak çizgiyi kaldırır. Sayfayı ekleyin. **Şablonu kaydet** ile sırayı sabitleyin.
4. **Öğrenci kâğıdı tara** ile anonim bir çalışma açın. Beklenen sayfanın örneği görünür. Yalnızca bu şablon fotoğrafıyla eşleştirme yapılır. Ret sonrası beklenen sayfa değişmez.
5. Eşleşmeyi **Üst üste** görünümünde ve sayfa numarasından kontrol edin. Görsel olarak benzer sayfaları yazılım güvenle ayıramayabileceğinden tüm eşleşmelerde öğretmen onayı gerekir. Hatalı hizalama veya sayfa için **Yanlış eşleşme bildir ve tekrar çek** seçeneğini kullanın. Normal tekrarlar için **Yeniden çek** seçeneğini kullanın.
6. Tüm sayfaları onaylayıp çalışmayı tamamlayın. Kayıtlı sayfayı tekrar çekerseniz önceki fotoğraf yeni çekim onaylanana kadar korunur. Yarım kalan kayıtlar sınavın içinden açılabilir.

## Depolama ve ölçümler

Uygulamanın özel `files/papers` dizininde her denemenin ayrı klasörü vardır. `original.jpg` kameranın verdiği JPEG dosyasının değiştirilmemiş kopyasıdır. Android sürücüsü eşzamanlı akışların çözünürlüğünü sınırlayabilir. 0.1.4 ile `aligned.jpg` hem şablonda hem öğrenci çekiminde aynı 2048 × 2896 düzlemindedir. Öğrenci dosyasında `aligned-read.png` okuma kopyası, `aligned-qN.png` o sayfanın N. işaretinden başlayan kırpımdır. İşaretsiz eski şablonlarda tam sayfa üretilir. `result.json` içinde `matrix` öğrenci fotoğrafından boş fotoğrafın EXIF yönü düzeltilmiş koordinatlarına, `pageMatrix` ilgili fotoğraftan düz sayfaya dönüşümdür. `regions` alanı piksel cinsinden [x,y,genişlik,yükseklik] listesi verir. `index.json` atomik olarak güncellenir. Denemeler ve türevler depolama kullanır. Verileri temizlemek tüm arşivi siler.

**Ölçümler** kartına dokunarak denemeleri açın. İlk denemede doğruluk, ilk fotoğrafı doğru olarak onaylanan sayfaların ilk denemesi değerlendirilmiş sayfalara oranıdır. Yanlış kabul, algoritmanın geçirdiği ve öğretmenin yanlış diye işaretlediği adaydır. Yeniden çekim, her sayfada ilk çekimden sonraki fotoğraf sayısıdır. Süre deklanşör komutundan yerel işleme ve görüntü yazımının bitmesine kadardır. Öğretmenin karar süresi dahil değildir.

## Derleme

Node 24, JDK 17, Android SDK 35, Build Tools 35.0.0, NDK 27.1.12297006 ve CMake 3.22.1 kullanıldı. Bağımlılıklar ayrıca NDK 27.0.12077973 isteyebilir. Kısa bir Windows dizini kullanın. Bu makinedeki D sürücüsü ortamını kullanmak için PowerShell'de proje kökünden `./tools/build.ps1` çalıştırın. Standart Android geliştirme ortamında aşağıdaki komutlar yeterlidir.

```powershell
npm.cmd ci
npm.cmd test
npm.cmd run typecheck
Set-Location android
.\gradlew.bat :app:assembleRelease
adb install -r app/build/outputs/apk/release/app-release.apk
```

## Görüntü çekirdeği

`core/scanner.cpp` platformdan bağımsız OpenCV C++17 kodudur. Android'e özgü Y düzlemi, sensör dönüşü, JNI, yerel kayıt ve dosya işlemleri `android/app/src/main` altındadır. React Native akışı `src` içindedir. İleride iOS için aynı JSON sözleşmesiyle VisionCamera eklentisi ve dosya köprüsü gerekir.

Python referansı kardeş projenin `src/examreader/page_alignment.py` dosyasıdır. Eşleşme 760 × 1060 düzleminde SIFT ve RANSAC ile yapılır. Baskıdaki belirgin vuruşlar ve sayfaya yayılmış destek noktaları kontrol edilir. Çıktı doğrudan tam çözünürlüklü fotoğraftan üretilir. [0.1.4 doğrulama raporu](SCAN_REPORT.md) algoritmayı, yerel fotoğraf testini ve A36 kontrol listesini içerir.

## Tekrarlanabilir test

0.1.6 sürümünde aynı sayfanın tekrar çekimi için en az 200 destek ve %25 alan bulunduğunda ikinci bir homografi denenir. Dört piksel içinde kalan noktaların sayısı ilk desteğin en az %90'ı ve kapsama alanı en az önceki kadar olmalıdır. En az 250 destek, %60 destek oranı ve %35 kapsama bir arada ise köşe sınırı 92 px, P90 sınırı 3,9 px olur. Bu durumda %93 baskı örtüşmesi için ayrıca P90 en fazla 3,2 px olmalıdır. Çıktı sınırı denetimi her durumda geçerlidir. A36'da önceki dört ret cihazda yeniden değerlendirildi. Üçü onay adayı oldu, 227 px sapma gösteren örnek reddedildi. Bunlar yeni çekim veya öğretmen onayı değildir.

0.1.5 sürümünde, canlı kare ve fotoğraf için her kenarın iki tarafı birkaç uzaklıkta örneklenir. Soru kutusunun dışında aynı kâğıt devam ediyorsa aday elenir. Yeşil çerçeve iki tutarlı kareden sonra görünür, otomatik çekim beş kare bekler. Kâğıt ile masa aynı tondaysa farklı renk bir zemin kullanın.

`tests/outer_page.py <scan.exe> <geçici_klasör>` dış sınırları görünen üç örnek ve kâğıt sınırının eksik ya da ayırt edilemez olduğu dört örnekte hem önizlemeyi hem fotoğraf kararını sınar.

OpenCV 4.12 Windows paketinin `build` klasörü ve Visual Studio C++ araçlarıyla `tests/compile.cmd <vcvarsall.bat> <build>` çalıştırın. OpenCV'nin `x64/vc16/bin` dizinini PATH'e ekleyin. Kardeş projenin Python ortamında proje kökünden çalıştırın.

```powershell
..\ExamReader\.venv\Scripts\python.exe tests/compare.py D:\Temp\ExamReaderV2\scan.exe --out D:\Temp\ExamReaderV2\pilot
```

Betik iki anonim form, cevaplı örnekler ve bozuk çekimler üretir. `comparison.json` her görüntüde canlı kaliteyi, iki son kararı ve başarılı çiftlerde dört köşe dönüşümünün en büyük farkını verir. Karşılaştırma için aynı boş sayfayla `--pair blank.jpg normal.jpg --pair blank.jpg fairscan.jpg` eklenebilir. Perspektif düzeltmesi veya kenar kırpması uygulanmış FairScan çıktısını ayrı etiketleyin. Mobil kamera doğrulamasını atlamak için kullanmayın.

