import React, { useEffect, useState } from 'react';
import { NativeModules, ScrollView, Text, TextInput, View } from 'react-native';
import { AISettings, defaults, effortsFor, modelLabels, modelsFor, Provider, providers, questionId, Rubric } from './ai';
import { Book } from './model';
import { Button, Header, s } from './ui';

export const gateway = NativeModules.AiGateway;
export const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : 'İşlem tamamlanamadı.';

const field = { padding: 12, borderRadius: 10, color: '#143735', backgroundColor: '#EFF5F2' };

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
    <Header title="Yapay zekâ" tag="AYARLAR" back={back} />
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
        <Button label="Kaydet" onPress={() => void save()} />
        <Button label="Kaydet ve bağlantıyı test et" muted onPress={() => void save(true)} />
        {stored && <Button label="Erişim anahtarını sil" muted onPress={() => void save(false,true)} />}
      </View>
      {!!message && <Text style={s.body} accessibilityLiveRegion="polite">{message}</Text>}
    </ScrollView>
  </>;
}

export function AnswerKey({ book, back, save }: {
  book: Book; back: () => void; save: (key: Record<string,Rubric>) => void;
}) {
  const [values, setValues] = useState<Record<string,{answer:string; max:string}>>(() =>
    Object.fromEntries(Object.entries(book.answerKey || {}).map(([id,value]) =>
      [id,{answer:value.answer,max:String(value.max)}])));
  const [error,setError] = useState('');
  const ids = book.pages.flatMap((page,i) => (page.starts || []).map((_,q) => questionId(i,q)));
  function update(id: string, field: 'answer' | 'max', value: string) {
    setValues(previous => ({
      ...previous,
      [id]: {...(previous[id] ?? {answer:'',max:''}),[field]:value},
    }));
  }
  function commit() {
    const key: Record<string,Rubric> = {};
    for (const id of ids) {
      const answer = values[id]?.answer.trim();
      const max = Number(values[id]?.max.replace(',','.'));
      if (!answer && !values[id]?.max.trim()) continue;
      if (!answer || !Number.isFinite(max) || max <= 0 || max > 1000) {
        setError(`${id} için cevap ölçütü ve geçerli bir tam puan girin.`);
        return;
      }
      key[id] = {answer,max};
    }
    save(key);
  }
  return <>
    <Header title="Cevap anahtarı" tag={book.title} back={back} />
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.content}>
      <Text style={s.body}>{ids.length
        ? 'Her soru için beklenen cevabı, varsa kısmi puan ölçütlerini ve tam puanı girin. Anahtarı boş sorular okunur ve öğretmen incelemesine bırakılır.'
        : 'Soru eklemek için boş şablonu çekerken her soru başlığını işaretleyin.'}</Text>
      {ids.map(id => <View key={id} style={s.card}>
        <Text style={s.heading}>{id}</Text>
        <TextInput style={field} value={values[id]?.max || ''} onChangeText={v => update(id,'max',v)}
          keyboardType="decimal-pad" placeholder="Tam puan" placeholderTextColor="#61807C" />
        <TextInput style={field} value={values[id]?.answer || ''} onChangeText={v => update(id,'answer',v)}
          multiline maxLength={8000} placeholder="Beklenen cevap ve puan ölçütleri" placeholderTextColor="#61807C" />
      </View>)}
      {!!error && <Text style={s.warn}>{error}</Text>}
      {!!ids.length && <Button label="Cevap anahtarını kaydet" onPress={commit} />}
    </ScrollView>
  </>;
}
