# GANO Hesaplayıcı

Dönem ortalaması (DNO) ve genel ağırlıklı not ortalaması (GANO) hesaplayan, telefona uygulama gibi yüklenebilen ve çevrimdışı çalışan bir PWA.

## Özellikler

- **8 yarıyıl**: 1. yarıyıl Güz, 2. yarıyıl Bahar, 3. yarıyıl Güz… şeklinde otomatik etiketlenir, sınıflara göre gruplanır.
- **Yaz okulu** (isteğe bağlı): Ayarlar'dan açılınca her akademik yılın sonuna bir yaz dönemi eklenir.
- **Ders ekleme**: ders kodu, adı, ağırlığı (AKTS veya kredi, ondalıklı olabilir: `7,5`) ve harf notu.
- **Dönem ortalaması + genel ortalama**: her dönemin DNO'su başlığında, GANO ve dönem grafiği en üstte.
- **Harf notu karşılıkları düzenlenebilir**: harf ekle/sil/yeniden adlandır, katsayıyı değiştir; "ortalamaya katılmaz" notlar (Muaf, Geçti vb.) hesaba girmez.
- **Tekrar alınan dersler**: aynı ders kodu birden fazla dönemde varsa GANO'ya yalnızca son not katılır (Ayarlar'dan kapatılabilir). `fiz101`, `FIZ 101`, `FİZ101` aynı ders sayılır.
- **Veri kaybına karşı koruma** (aşağıya bakın): yedek bağlantısı, yedek dosyası, yedek hatırlatıcısı, kalıcı depolama izni.
- **Gizlilik**: hiçbir sunucu yok; veriler kullanıcının kendi tarayıcısında (`localStorage`) durur.
- Karanlık mod, mobil uyumlu arayüz, silmeyi geri alma, yeni sürüm çıkınca "Güncelle" bildirimi.

## Veri kaybına karşı koruma

Sunucu olmadığı için veriler tarayıcıda durur. Kullanıcı "tarayıcı verilerini temizle" derse veya telefonunu değiştirirse veriler gider. Bunun için:

- **Yedek bağlantısı** (önerilen): Tüm veriler sıkıştırılıp tek bir bağlantıya konur (ör. 4 ders ≈ 500 karakter). Telefonda paylaşım menüsü açılır (WhatsApp, Notlar, e-posta), bilgisayarda panoya kopyalanır. Bağlantı açılınca, onay sorulduktan sonra veriler geri yüklenir. Veriler adresin `#` kısmında durduğu için sunucuya hiç gönderilmez.
- **Yedek dosyası**: `.json` olarak indirilir veya telefonda doğrudan Drive/iCloud'a paylaşılır; "Dosyadan geri yükle" ile geri alınır.
- **Hatırlatıcı**: En az 3 ders girilip hiç yedek alınmamışsa ya da son yedekten 7 gün geçip yeni değişiklik yapılmışsa sarı bir uyarı çıkar. "Sonra" denirse 3 gün susar. Ayarlar'da son yedeğin tarihi görünür.
- **Kalıcı depolama**: Tarayıcıdan `navigator.storage.persist()` ile izin istenir; böylece disk dolduğunda tarayıcı verileri kendiliğinden silmez. (Kullanıcının elle temizlemesini engellemez.)
- **iPhone uyarısı**: Safari, ana ekrana eklenmemiş sitelerin verilerini bir süre kullanılmazsa silebilir. iOS'ta uygulama yüklü değilse "Ana Ekrana Ekle" önerisi gösterilir.

Verileri gerçekten "kaybolmaz" hale getirmenin tek yolu hesap + bulut senkronizasyonudur (aşağıda *İleride* bölümüne bakın).

## Hesaplama

```
DNO  = Σ(ders ağırlığı × harf katsayısı) / Σ(ders ağırlığı)      (yalnızca o dönemin dersleri)
GANO = aynı formül, tüm dönemler için (tekrar alınan derste son not)
```

Notu girilmemiş, ağırlığı 0 olan veya "ortalamaya katılmaz" işaretli harf notu alan dersler hesaba girmez.

## Yerelde çalıştırma

Derleme adımı yoktur; düz HTML/CSS/JS'dir.

```bash
python3 -m http.server 8000
```

Sonra tarayıcıda `http://localhost:8000` açın. (Service worker `file://` ile çalışmaz, bir sunucu gerekir.)

## Ücretsiz yayına alma

Uygulama tamamen statik olduğu ve veriler kullanıcının cihazında tutulduğu için kullanıcı sayısı arttıkça sunucu maliyeti oluşmaz; aşağıdaki servislerin hepsi ücretsiz planla yeterlidir.

| Servis | Ücretsiz plan | Not |
| --- | --- | --- |
| **GitHub Pages** (önerilen) | Ücretsiz, HTTPS dahil, ~100 GB/ay bant genişliği (esnek sınır) | Kod zaten GitHub'da; ek hesap gerekmez. Adres: `https://camkaya.github.io/gano_hesaplayici/` |
| **Cloudflare Pages** | Sınırsız bant genişliği ve istek | Çok fazla kullanıcı beklenirse en rahat seçenek. GitHub reposunu bağlamak yeterli. |
| **Netlify** | 100 GB/ay bant genişliği | Repo bağla, "Build command" boş, "Publish directory" `.` |
| **Vercel** | Hobby planı | Ücretsiz plan yalnızca ticari olmayan kullanım içindir. |

Hepsi otomatik HTTPS verir (PWA kurulumu için HTTPS şarttır) ve isterseniz kendi alan adınızı bağlayabilirsiniz.

### GitHub Pages ile yayınlama

1. Repoda **Settings → Pages** sayfasını açın.
2. **Source**: *Deploy from a branch* seçin.
3. **Branch**: uygulamanın bulunduğu dalı (ör. `main`) ve klasör olarak `/ (root)` seçip **Save**'e basın.
4. 1–2 dakika sonra uygulama `https://camkaya.github.io/gano_hesaplayici/` adresinde yayında olur.

### Cloudflare Pages ile yayınlama

1. dash.cloudflare.com → **Workers & Pages → Create → Pages → Connect to Git**.
2. `gano_hesaplayici` reposunu seçin. Framework: *None*, Build command: boş, Build output directory: `/`.
3. **Deploy**. Adres `https://<proje-adı>.pages.dev` olur; her push'ta otomatik güncellenir.

### Güncelleme yayınlarken

Dosyaları değiştirdikten sonra `sw.js` içindeki `CACHE` sürümünü artırın (ör. `gano-v1` → `gano-v2`). Böylece uygulamayı yüklemiş kullanıcılara "Yeni sürüm hazır · Güncelle" bildirimi çıkar.

### İleride: cihazlar arası senkronizasyon

Kullanıcıların giriş yapıp verilerini farklı cihazlarda görmesi istenirse ücretsiz planı olan bir arka uç eklenebilir: **Supabase** (Postgres + kimlik doğrulama) veya **Firebase** (Firestore + Authentication, Spark planı). Bu durumda kişisel veri sunucuda tutulacağı için KVKK kapsamında aydınlatma metni gerekir. Şu anki sürümde böyle bir yükümlülük yoktur, çünkü veri cihazdan çıkmaz.

## Dosyalar

```
index.html            Arayüz
styles.css            Stil (açık/koyu tema)
app.js                Durum, hesaplama, olaylar
sw.js                 Service worker (çevrimdışı önbellek)
manifest.webmanifest  PWA manifesti
icons/                Uygulama ikonları
```
