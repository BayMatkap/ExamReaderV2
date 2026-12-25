import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

export const hint: Record<string, string> = {
  corners: 'Kâğıdın kenarları algılanmadı. Zeminle arasında kontrast bırakın.',
  cropped: 'Bir köşe görüntü sınırında. Telefonu biraz geri çekin.',
  starting: 'Kâğıt aranıyor…',
  checking: 'Sayfa sınırları kontrol ediliyor…',
  holding: 'Kenar yeniden aranıyor. Telefonu sabit tutun.',
  captureFailed: 'Çekim tamamlanamadı. Tekrar çekebilirsiniz.',
  shadow: 'Gölgeyi giderin ve sayfayı düz tutun',
  distance: 'Sayfaya biraz yaklaşın',
  contrast: 'Daha koyu bir zemin ve iyi ışık seçin',
  blur: 'Netleşmesi için telefonu sabit tutun',
  detail: 'Basılı ayrıntılar seçilemiyor',
  mismatch: 'Sayfa eşleşmedi. Sırayı ve netliği kontrol edin.',
  wrongPage: 'Bu görüntü başka bir şablon sayfasıyla eşleşiyor. Sayfa sırasını kontrol edin.',
  pageOrder: 'Sayfa başka bir şablon sayfasıyla da eşleşiyor. Basılı sayfa numarasını ve sırayı kontrol edin.',
  duplicate: 'Aynı görüntü başka bir sayfada kullanıldı. Beklenen sayfayı yeniden çekin.',
  alignment: 'Hizalama güvenilir değil. Kâğıdı düzleştirip tüm kenarlarıyla tekrar çekin.',
  boundary: 'Kâğıt sınırı şablondan fazla kaydı. Dört kenarın çevresinde koyu zemin bırakın.',
  canvas: 'Kâğıdın tamamı hizalı görüntüye sığmadı. Kenarlarda boşluk bırakarak yeniden çekin.',
  answerArea: 'Cevap alanının tamamı görünmüyor. Kâğıdın alt kenarıyla birlikte tekrar çekin.',
  distortion: 'Yazı satırları çakışmıyor. Kâğıdı düzleştirip telefonu sayfaya paralel tutun.',
  support: 'Baskı yalnızca bir bölgede eşleşti. Tüm sayfayı eşit aydınlatın.',
  template: 'Şablon okunamadı. Boş sayfayı kontrol edin.',
  file: 'Görüntü işlenemedi. Depolama alanını kontrol edin.',
  camera: 'Canlı analiz bekleniyor. İsterseniz manuel çekin.',
  still: 'Telefonu sabit tutun',
  ok: 'Çekime hazır',
  saving: 'Fotoğraf kontrol ediliyor…',
  mlkit: 'Google ML Kit Belge Tarayıcı',
};
export function Button({
  label,
  onPress,
  muted = false,
  disabled = false,
}: {
  label: string;
  onPress: () => void;
  muted?: boolean;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        s.button,
        muted && s.soft,
        (disabled || pressed) && { opacity: 0.52 },
      ]}
    >
      <Text style={[s.buttonText, muted && { color: '#194648' }]}>{label}</Text>
    </Pressable>
  );
}

export function Header({ title, tag, back, step, settings, action }: {
  title: string; tag?: string; back?: () => void; step?: string; settings?: () => void;
  action?: React.ReactNode;
}) {
  return (
    <View style={[s.row, { paddingHorizontal: 20, paddingVertical: 14 }]}>
      {back && (
        <Pressable accessibilityRole="button" accessibilityLabel="Geri" onPress={back} hitSlop={12}>
          <Text style={{ fontSize: 28, color: '#165957' }}>‹</Text>
        </Pressable>
      )}
      <View style={s.fill}>
        {!!tag && <Text style={s.tag}>{tag}</Text>}
        <Text numberOfLines={1} style={s.title}>
          {title}
        </Text>
      </View>
      {!!step && <Text style={s.body}>{step}</Text>}
      {action}
      {settings && (
        <Pressable accessibilityRole="button" accessibilityLabel="API Ayarları" onPress={settings} style={s.iconButton}>
          <Text style={s.icon}>⚙</Text>
        </Pressable>
      )}
    </View>
  );
}

export const s = StyleSheet.create({
  fill: { flex: 1 },
  screen: { flex: 1, backgroundColor: '#F3F6F4' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  center: { flex: 1, padding: 24, justifyContent: 'center', gap: 16 },
  content: { paddingHorizontal: 18, paddingBottom: 32, gap: 12 },
  footer: { paddingHorizontal: 18, paddingTop: 10, paddingBottom: 18 },
  listRow: { minHeight: 64, paddingVertical: 12, borderBottomColor: '#DFE8E4', borderBottomWidth: 1 },
  empty: { paddingVertical: 28, textAlign: 'center' },
  field: { padding: 12, borderRadius: 10, color: '#143735', backgroundColor: '#E8F0ED' },
  iconButton: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  icon: { color: '#165957', fontSize: 26 },
  button: {
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 15,
    alignItems: 'center',
    backgroundColor: '#12635F',
    minHeight: 48,
  },
  buttonText: { color: 'white', fontWeight: '700', fontSize: 15 },
  soft: { backgroundColor: '#E0ECE8' },
  tag: { fontWeight: '700', fontSize: 11, letterSpacing: 1.5, color: '#24716C' },
  title: { fontSize: 24, fontWeight: '800', color: '#123635', letterSpacing: -0.6 },
  body: { color: '#506764', fontSize: 15, lineHeight: 22 },
  heading: { color: '#153E3B', fontSize: 17, fontWeight: '700' },
  card: {
    backgroundColor: '#FFF',
    padding: 16,
    borderWidth: 1,
    borderColor: '#DFE8E4',
    borderRadius: 18,
    gap: 10,
  },
  section: { fontSize: 13, color: '#53736D', fontWeight: '700', marginTop: 10, letterSpacing: 0.7 },
  warn: { fontSize: 15, lineHeight: 21, fontWeight: '600', color: '#954323' },
  photo: { width: '100%', height: 320, backgroundColor: '#122E30', borderRadius: 12 },
});
