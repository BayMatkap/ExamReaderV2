import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, NativeModules, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { AISettings, defaults, effortsFor, mergeRubricDrafts, modelLabels, modelsFor, Provider, providers, questionId, Rubric, RubricCriterion, RubricDraft, RubricFormValues } from './ai';
import { Book } from './model';
import { Button, Header, s } from './ui';

export const gateway = NativeModules.AiGateway;
export const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : 'İşlem tamamlanamadı.';

const field = s.field;

function Choices<T extends string>({ options, value, onChange, labels }: {
  options: readonly T[]; value: T; onChange: (value: T) => void; labels?: Record<string,string>;
}) {
  return <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
    {options.map(option => <Button key={option} label={labels?.[option] || option}
      muted={value !== option} onPress={() => onChange(option)} />)}
  </View>;
}

export function AiSettings({ back }: {back: () => void}) {
  const [settings, setSettings] = useState(defaults);
  const [key, setKey] = useState('');
  const [stored, setStored] = useState(false);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    gateway.load().then((raw: string) => {
      const {hasKey, ...saved} = JSON.parse(raw);
      setSettings({...defaults,...saved,
        readProvider:saved.readProvider ?? (saved.readModel ? 'responses' : defaults.readProvider),
        gradeProvider:saved.gradeProvider ?? (saved.gradeModel ? 'responses' : defaults.gradeProvider)});
      setStored(!!hasKey);
      setReady(true);
    }).catch((error: unknown) => setMessage(errorMessage(error)));
  }, []);
  function change<K extends keyof AISettings>(field: K, value: AISettings[K]) {
    setSettings(previous => ({...previous,[field]:value}));
  }
  function options(stage: 'read' | 'grade', title: string) {
    const provider = settings[`${stage}Provider`];
    const model = settings[`${stage}Model`];
    function selectProvider(value: Provider) {
      if (value === provider) return;
      setSettings(previous => ({
        ...previous, [`${stage}Provider`]:value, [`${stage}Model`]:modelsFor(value)[0],
        [`${stage}Effort`]:value === 'chat' ? 'default' : 'low',
      }));
    }
    function selectModel(value: string) {
      setSettings(previous => ({
        ...previous, [`${stage}Model`]:value,
        [`${stage}Effort`]:effortsFor(provider,value).includes(previous[`${stage}Effort`])
          ? previous[`${stage}Effort`] : 'low',
      }));
    }
    return <View style={s.card}>
      <Text style={s.heading}>{title}</Text>
      <Choices options={stage === 'read' ? providers : providers.filter(p => p !== 'antigravity')}
        value={provider} onChange={selectProvider}
        labels={{gemini:'Gemini API',antigravity:'Antigravity CLI',responses:'OpenAI Responses',chat:'Uyumlu Chat API'}} />
      {provider === 'chat' ? <TextInput value={model} onChangeText={selectModel} style={field}
        autoCorrect={false} autoCapitalize="none" accessibilityLabel="Model kimliği" />
        : <Choices options={modelsFor(provider)} value={model}
            onChange={selectModel} labels={modelLabels} />}
      <Text style={s.body}>Akıl yürütme düzeyi</Text>
      <Choices options={effortsFor(provider,model)} value={settings[`${stage}Effort`]}
        onChange={value => change(`${stage}Effort`,value)}
        labels={{default:'Sağlayıcı varsayılanı',minimal:'En düşük',low:'Düşük',medium:'Orta',high:'Yüksek',xhigh:'Ekstra yüksek'}} />
    </View>;
  }
  async function save(test = false, clear = false) {
    setBusy(true);
    setMessage('');
    try {
      const token = clear ? '' : key.trim();
      await gateway.save(JSON.stringify(settings),token,clear);
      setStored(!clear && (!!token || stored));
      setKey('');
      if (test) {
        const result = JSON.parse(await gateway.request('health','{}',''));
        if (result.ok !== true) throw new Error('Sunucu beklenen yanıtı vermedi.');
        if (Array.isArray(result.providers) && ![settings.readProvider,settings.gradeProvider]
          .every(provider => result.providers.includes(provider)))
          throw new Error('Bağlantı kuruldu. Seçilen sağlayıcılardan biri sunucuda yapılandırılmamış.');
      }
      setMessage(clear ? 'Anahtar silindi.' : test ? 'Sunucu ve erişim anahtarı doğrulandı.' : 'Ayarlar kaydedildi.');
    } catch (error) { setMessage(errorMessage(error)); }
    finally { setBusy(false); }
  }
  return <>
    <Header title="API Ayarları" back={back} />
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.content}>
      <View style={s.card} pointerEvents={busy || !ready ? 'none' : 'auto'}>
        <Text style={s.heading}>Sunucu bağlantısı</Text>
        <Text style={s.body}>Sağlayıcı anahtarlarını sunucuda saklayın. Buraya ExamReader erişim anahtarını girin.</Text>
        <TextInput style={field} value={settings.url} onChangeText={v => change('url',v)}
          autoCapitalize="none" autoCorrect={false} placeholder="https://sunucunuz.example" placeholderTextColor="#61807C" />
        <TextInput style={field} value={key} onChangeText={setKey} secureTextEntry
          autoCapitalize="none" autoCorrect={false}
          placeholder={stored ? 'Erişim anahtarı kayıtlı' : 'API erişim anahtarı'} placeholderTextColor="#61807C" />
        {options('read','Okuma modeli')}
        {options('grade','Puanlama modeli')}
        <Button label="Kaydet ve bağlantıyı test et" muted onPress={() => void save(true)} />
        {stored && <Button label="Erişim anahtarını sil" muted onPress={() => void save(false,true)} />}
      </View>
      {!!message && <Text style={s.body} accessibilityLiveRegion="polite">{message}</Text>}
    </ScrollView>
    <View style={s.footer}>
      <Button label="Kaydet" disabled={busy || !ready} onPress={() => void save()} />
    </View>
  </>;
}

export function AnswerKey({
  book, back, mark, save,
  scanKey,
  drafts,
  draftNotes,
  scanProgress,
  scanStatus,
  scanBusy = false,
  clearDrafts,
}: {
  book: Book;
  back: () => void;
  mark: () => void;
  save: (key: Record<string,Rubric>) => void;
  scanKey?: (mode: 'fill-empty' | 'overwrite') => void;
  drafts?: { mode: 'fill-empty' | 'overwrite'; items: Record<string,RubricDraft> };
  draftNotes?: Record<string,string>;
  scanProgress?: string;
  scanStatus?: string;
  scanBusy?: boolean;
  clearDrafts?: () => void;
}) {
  const [values, setValues] = useState<RubricFormValues>(() =>
    Object.fromEntries(Object.entries(book.answerKey || {}).map(([id,value]) =>
      [id,{
        answer: value.answer,
        max: String(value.max),
        criteria: (value.criteria || []).map(item => ({ text: item.text, points: String(item.points) })),
      }])));
  const [error,setError] = useState('');
  const creating = !book.saved;
  const ids = book.pages.flatMap((page,i) => (page.starts || []).map((_,q) => questionId(i,q)));

  useEffect(() => {
    if (!drafts) return;
    setValues(previous => mergeRubricDrafts(previous, drafts.items, drafts.mode));
    setError('');
    clearDrafts?.();
  }, [clearDrafts, drafts]);

  function update(id: string, field: 'answer' | 'max', value: string) {
    setValues(previous => ({
      ...previous,
      [id]: {...(previous[id] ?? {answer:'',max:'',criteria:[]}),[field]:value},
    }));
  }

  function addCriterion(id: string) {
    setValues(previous => {
      const current = previous[id] ?? { answer: '', max: '', criteria: [] };
      return {
        ...previous,
        [id]: { ...current, criteria: [...(current.criteria ?? []), { text: '', points: '' }] },
      };
    });
  }

  function updateCriterion(id: string, index: number, field: 'text' | 'points', value: string) {
    setValues(previous => {
      const current = previous[id] ?? { answer: '', max: '', criteria: [] };
      const criteria = (current.criteria ?? []).map((item, i) =>
        i === index ? { ...item, [field]: value } : item);
      return { ...previous, [id]: { ...current, criteria } };
    });
  }

  function removeCriterion(id: string, index: number) {
    setValues(previous => {
      const current = previous[id] ?? { answer: '', max: '', criteria: [] };
      const criteria = (current.criteria ?? []).filter((_, i) => i !== index);
      return { ...previous, [id]: { ...current, criteria } };
    });
  }

  function requestScan() {
    if (!scanKey || scanBusy) return;
    const hasExisting = ids.some(id =>
      !!values[id]?.answer.trim() || !!values[id]?.max.trim() ||
      (values[id]?.criteria ?? []).some(item => !!item.text.trim() || !!item.points.trim()));
    if (!hasExisting) {
      scanKey('overwrite');
      return;
    }
    Alert.alert(
      'Mevcut cevap anahtarı alanları var',
      'Taranan cevap anahtarından çıkarılan rubrikler nasıl uygulansın?',
      [
        { text: 'Vazgeç', style: 'cancel' },
        { text: 'Yalnız boşları doldur', onPress: () => scanKey('fill-empty') },
        { text: 'Tümünü güncelle', onPress: () => scanKey('overwrite') },
      ],
    );
  }

  function commit() {
    const key: Record<string,Rubric> = {};
    for (const id of ids) {
      const entry = values[id];
      const answer = entry?.answer.trim() || '';
      const rawMax = entry?.max.trim() || '';
      const criteria: RubricCriterion[] = [];
      for (const [ci, row] of (entry?.criteria ?? []).entries()) {
        const text = row.text.trim();
        const rawPoints = row.points.trim();
        if (!text && !rawPoints) continue;
        const points = Number(rawPoints.replace(',', '.'));
        if (!text || !Number.isFinite(points) || points <= 0 || points > 1000) {
          setError(`${id} · ${ci + 1}. ölçüt için açıklama ve geçerli bir puan girin.`);
          return;
        }
        criteria.push({ text, points });
      }
      if (!answer && !criteria.length && !rawMax) continue;
      const criteriaSum = criteria.length
        ? Math.round(criteria.reduce((total, item) => total + item.points, 0) * 100) / 100
        : NaN;
      const max = rawMax ? Number(rawMax.replace(',','.')) : criteriaSum;
      if ((!answer && !criteria.length) || !Number.isFinite(max) || max <= 0 || max > 1000) {
        setError(`${id} için beklenen cevap veya puan ölçütü ve geçerli bir tam puan girin.`);
        return;
      }
      key[id] = { answer, max, ...(criteria.length ? { criteria } : {}) };
    }
    setError('');
    save(key);
  }
  return <>
    <Header title="Cevap Anahtarı" step={creating ? '2 / 2' : undefined} back={scanBusy ? undefined : back} />
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.content}>
      {!!ids.length && !!scanKey && (
        <View style={s.card}>
          <Text style={s.heading}>Cevap anahtarı taraması</Text>
          <Text style={s.body}>
            Doldurulmuş cevap anahtarı kâğıtlarını tarayın. Yapay zekâ sorulardaki çözümlerden rubrik, puan ölçütleri ve tam puan taslağı çıkarıp alanları doldurur; kaydetmeden önce inceleyip düzenleyebilirsiniz.
          </Text>
          <Button
            label={scanBusy ? 'Rubrik çıkarılıyor…' : 'Cevap anahtarı kâğıdını tara'}
            disabled={scanBusy}
            onPress={requestScan}
          />
          {scanBusy && <ActivityIndicator color="#12635F" />}
          {!!scanProgress && <Text style={s.body} accessibilityLiveRegion="polite">{scanProgress}</Text>}
          {!!scanStatus && !scanBusy && <Text style={s.tag}>{scanStatus}</Text>}
        </View>
      )}
      <Text style={s.body}>{ids.length
        ? 'Her soru için beklenen cevabı, puan ölçütlerini ve tam puanı girin. Anahtarı boş sorular okunur ve öğretmen incelemesine bırakılır.'
        : 'Boş sayfanın fotoğrafında her sorunun başladığı satıra dokunarak soru ekleyin.'}</Text>
      {!ids.length && <Button muted label="Soruları işaretle" onPress={mark} />}
      {ids.map(id => {
        const entry = values[id];
        const criteria = entry?.criteria ?? [];
        const pointsSum = criteria.reduce((total, row) => {
          const n = Number(row.points.replace(',', '.'));
          return Number.isFinite(n) && n > 0 ? total + n : total;
        }, 0);
        return <View key={id} style={s.card}>
          <Text style={s.heading}>{id}</Text>
          {!!draftNotes?.[id] && <Text style={s.tag}>İnceleme notu · {draftNotes[id]}</Text>}
          <Text style={s.body}>Beklenen cevap</Text>
          <TextInput style={field} value={entry?.answer || ''} onChangeText={v => update(id,'answer',v)}
            multiline maxLength={8000} editable={!scanBusy}
            accessibilityLabel={`${id} beklenen cevap`} />
          <Text style={s.body}>Puan ölçütleri</Text>
          {criteria.map((row, ci) => (
            <View key={ci} style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
              <TextInput
                style={[field, s.fill]}
                value={row.text}
                onChangeText={v => updateCriterion(id, ci, 'text', v)}
                multiline
                maxLength={1000}
                editable={!scanBusy}
                placeholder={`${ci + 1}. ölçüt`}
                placeholderTextColor="#61807C"
                accessibilityLabel={`${id} ${ci + 1}. puan ölçütü`}
              />
              <TextInput
                style={[field, { width: 76, textAlign: 'center' }]}
                value={row.points}
                onChangeText={v => updateCriterion(id, ci, 'points', v)}
                keyboardType="decimal-pad"
                editable={!scanBusy}
                placeholder="Puan"
                placeholderTextColor="#61807C"
                accessibilityLabel={`${id} ${ci + 1}. ölçüt puanı`}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`${id} ${ci + 1}. ölçütü sil`}
                disabled={scanBusy}
                onPress={() => removeCriterion(id, ci)}
                style={{ width: 40, height: 44, alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ fontSize: 22, color: '#61807C', fontWeight: '700' }}>×</Text>
              </Pressable>
            </View>
          ))}
          <Button muted label="+ Puan ölçütü ekle" disabled={scanBusy} onPress={() => addCriterion(id)} />
          <Text style={s.body}>
            Tam puan{pointsSum > 0 ? ` (ölçüt toplamı: ${Math.round(pointsSum * 100) / 100})` : ''}
          </Text>
          <TextInput style={field} value={entry?.max || ''} onChangeText={v => update(id,'max',v)}
            keyboardType="decimal-pad" editable={!scanBusy}
            placeholder={pointsSum > 0 ? String(Math.round(pointsSum * 100) / 100) : ''}
            placeholderTextColor="#61807C"
            accessibilityLabel={`${id} tam puan`} />
        </View>;
      })}
      {!!error && <Text style={s.warn}>{error}</Text>}
    </ScrollView>
    {(creating || !!ids.length) && <View style={s.footer}>
      <Button label={creating ? 'Sınavı Kaydet' : 'Cevap anahtarını kaydet'} disabled={scanBusy} onPress={commit} />
    </View>}
  </>;
}
