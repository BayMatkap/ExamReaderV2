import React, { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  BackHandler,
  Image,
  NativeModules,
  Pressable,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { Capture } from './Capture';
import { Attempt, Book, addAttempt, decide, stats, markRow } from './model';
import { Button, Header, hint, s } from './ui';
import Svg, { Polygon, Rect } from 'react-native-svg';
import { AiSettings, AnswerKey, errorMessage, gateway } from './AiScreens';
import { normalizeReading, questionsFor, scoreProposal } from './ai';
import type { QuestionResult, Reading } from './ai';

const local = NativeModules.Scanner;
const uri = (path: string) => ({ uri: 'file://' + path });

function Review({
  event,
  blank,
  resolve,
}: {
  event: Attempt;
  blank?: Attempt;
  resolve: (decision: 'accepted' | 'incorrect' | 'retry', starts?: number[]) => void;
}) {
  const [layer, setLayer] = useState(0);
  const { height: h, width: w } = useWindowDimensions();
  const [starts, setStarts] = useState<number[]>([]);
  const reference = event.reference || blank?.aligned || blank?.original;
  const marking = !blank && !!event.aligned && layer === 0;
  const width = Math.min(w - 48, h * 0.49);
  const height = width * 2896 / 2048;
  const tabs = blank
    ? ['Hizalı', 'Üst üste', 'Şablon', 'Orijinal', ...(event.reading ? ['Okuma'] : [])]
    : ['Düz sayfa', '', '', 'Orijinal'];
  if (__DEV__ && event.corners?.length === 8) tabs[5] = 'Kenarlar';
  if (__DEV__ && event.regions?.length) tabs[6] = 'Soru kutuları';
  const path =
    layer === 2 && reference
      ? reference
      : layer === 4 && event.reading
      ? event.reading
      : layer === 3 || layer === 5
      ? event.original
      : event.aligned || event.original;
  const sourceWidth = layer === 5 ? (event.imageWidth || event.width) : 2048;
  const sourceHeight = layer === 5 ? (event.imageHeight || event.height) : 2896;
  return (
    <ScrollView contentContainerStyle={s.content}>
      <Text style={s.heading}>
        Sayfa {event.page + 1} · {blank ? 'Hizalamayı kontrol edin' : 'Boş sayfayı kontrol edin'}
      </Text>
      <Pressable
        disabled={!marking}
        onPress={(e) => {
          const y = e.nativeEvent.locationY / height;
          setStarts((rows) => markRow(rows, y));
        }}
        style={{ width, height, alignSelf: 'center' }}>
        <Image resizeMode="contain" source={uri(path)} style={StyleSheet.absoluteFill} />
        {layer === 1 && reference && (
          <Image
            resizeMode="contain"
            source={uri(reference)}
            style={[StyleSheet.absoluteFill, { opacity: 0.5 }]}
          />
        )}
        {__DEV__ && (layer === 5 || layer === 6) && (
          <Svg pointerEvents="none" style={StyleSheet.absoluteFill}
            viewBox={`0 0 ${sourceWidth} ${sourceHeight}`}>
            {layer === 5 && <Polygon points={event.corners?.join(' ')} fill="none"
              stroke="#20D98E" strokeWidth={14} />}
            {layer === 6 && event.regions?.map(([x,y,w,h], index) =>
              <Rect key={index} x={x} y={y} width={w} height={h} fill="none"
                stroke={index%2 ? '#D57200' : '#169565'} strokeWidth={10} />)}
          </Svg>
        )}
        {marking && starts.map((y) => (
          <View key={y} pointerEvents="none" style={{
            position: 'absolute', left: 0, right: 0, top: y * height,
            borderTopColor: '#07866D', borderTopWidth: 2
          }} />
        ))}
      </Pressable>
      {marking && (
        <Text style={s.body}>
          Soru kırpımı için her soru başlığına dokunun. Çizgiye tekrar dokunarak kaldırın.
          {' '}{starts.length ? starts.length + ' soru işaretli.' : 'İsteğe bağlı.'}
        </Text>
      )}
      {event.aligned && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {tabs.map((title, i) => title ? (
            <Pressable
              key={title}
              onPress={() => setLayer(i)}
              style={{
                borderRadius: 12,
                backgroundColor: i === layer ? '#12635F' : '#DEEBE7',
                padding: 10,
              }}
            >
              <Text style={{ fontWeight: '600', color: i === layer ? 'white' : '#164842' }}>
                {title}
              </Text>
            </Pressable>
          ) : null)}
        </View>
      )}
      {layer === 4 && event.crops?.map((crop, i) => (
        <View key={crop}>
          <Text style={s.tag}>Sayfa içi kırpım {i + 1}</Text>
          <Image resizeMode="contain" source={uri(crop)} style={{ height: 186 }} />
        </View>
      ))}
      <Text style={s.body}>
        {blank
          ? 'Sayfa sırasını ve baskıların çakıştığını doğrulayın. Benzer sayfaları numarasından kontrol edin.'
          : 'Tüm sayfa ve basılı ayrıntılar net görünmeli.'}
      </Text>
      <Text style={s.tag}>
        {event.width} × {event.height} / {event.ms} ms
      </Text>
      <Button
        label={blank ? 'Doğru hizalandı · Kabul et' : 'Sayfayı ekle'}
        onPress={() => resolve('accepted', starts)}
      />
      {blank && (
        <Button
          muted
          label="Yanlış eşleşme bildir ve tekrar çek"
          onPress={() => resolve('incorrect')}
        />
      )}
      <Button muted label="Yeniden çek" onPress={() => resolve('retry')} />
    </ScrollView>
  );
}

function Shelf({
  books,
  open,
  create,
  ai,
}: {
  books: Book[];
  open: (id: string) => void;
  create: (title: string) => void;
  ai: () => void;
}) {
  const [title, setTitle] = useState('');
  return (
    <>
      <Header tag={`MOBİL TARAMA  ·  ${local.version}`} title="ExamReader" />
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.content}>
        <Button label="Yapay zekâ ayarları" muted onPress={ai} />
        <View style={s.card}>
          <Text style={s.heading}>Yeni sınav</Text>
          <Text style={s.body}>
            Önce boş sayfaları sırayla çekin. Her öğrenci için aynı şablonu kullanabilirsiniz.
          </Text>
          <TextInput
            placeholder="Sınav adı"
            placeholderTextColor="#61807C"
            maxLength={60}
            value={title}
            onChangeText={setTitle}
            style={{ padding: 12, color: '#143735', backgroundColor: '#EFF5F2', borderRadius: 12 }}
          />
          <Button
            label="+   Şablon oluştur"
            onPress={() =>
              create(title.trim() || 'Sınav ' + (books.filter((b) => !b.template).length + 1))
            }
          />
        </View>
        {books.length > 0 && <Text style={s.section}>SINAVLARIM</Text>}
        {books
          .filter((b) => !b.template)
          .map((b) => (
            <Pressable key={b.id} style={[s.card, s.row]} onPress={() => open(b.id)}>
              {b.pages.length > 0 && (
                <Image
                  source={uri(b.pages[0].aligned || b.pages[0].original)}
                  style={{ width: 56, height: 72, borderRadius: 8 }}
                />
              )}
              <View style={s.fill}>
                <Text style={s.heading}>{b.title}</Text>
                <Text style={s.body}>
                  {b.pages.length} sayfa ·{' '}
                  {b.saved
                    ? books.filter((d) => d.template === b.id).length + ' çalışma'
                    : 'Taslak'}
                </Text>
              </View>
              <Text style={s.title}>›</Text>
            </Pressable>
          ))}
      </ScrollView>
    </>
  );
}

function Summary({ book }: { book: Book }) {
  const m = stats(book);
  const [expanded, setExpanded] = useState(false);
  return (
    <Pressable style={s.card} onPress={() => setExpanded(!expanded)}>
      <Text style={s.heading}>Ölçümler {expanded ? '−' : '+'}</Text>
      {book.template && (
        <Text style={s.body}>
          İlk denemede doğru {m.firstGood}/{m.total}
          {m.total > 0 ? '   (%' + Math.round((100 * m.firstGood) / m.total) + ')' : ''}
          {'\n'}Bildirilen yanlış kabul {m.wrong}
        </Text>
      )}
      <Text style={s.body}>
        {m.retries} yeniden çekim · Ort. {m.mean} ms
      </Text>
      {expanded &&
        book.history.map((a, i) => (
          <Text style={s.body} key={a.original}>
            {i + 1}. Sayfa {a.page + 1} · {a.mode === 'auto' ? 'Otomatik' : 'Manuel'} · {a.ms} ms
            {a.firstFrameMs !== undefined && ` · İlk çerçeve ${a.firstFrameMs} ms`}
            {a.frameLosses !== undefined && ` · ${a.frameLosses} çerçeve kaybı`}
            {'\n'}
            {hint[a.preview] || a.preview} →{' '}
            {a.decision === 'accepted'
              ? 'Onaylandı'
              : a.decision === 'incorrect'
              ? 'Yanlış kabul'
              : a.decision === 'retry'
              ? 'Tekrar'
              : hint[a.reason || a.status]}
          </Text>
        ))}
    </Pressable>
  );
}

export default function App() {
  const [books, setBooks] = useState<Book[]>();
  const [id, open] = useState<string>();
  const [target, aim] = useState<number>();
  const [error, setError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [panel, setPanel] = useState<'ai' | 'key'>();
  const [progress, setProgress] = useState('');
  const runningAi = useRef(false);
  const writing = useRef(false);
  const book = books?.find((b) => b.id === id);
  const template = books?.find((b) => b.id === book?.template);
  const last = book?.history[book.history.length - 1];
  function load() {
    setError(false);
    local
      .load()
      .then((raw: string) => setBooks(raw ? JSON.parse(raw) : []))
      .catch(() => setError(true));
  }
  useEffect(load, []);
  function back() {
    open(book?.template);
  }
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (runningAi.current) return true;
      if (panel) { setPanel(undefined); return true; }
      if (!book) return false;
      if (!writing.current && target === undefined) back();
      return true;
    });
    return () => sub.remove();
  });

  async function save(next: Book, after?: () => void) {
    if (!books || writing.current || runningAi.current) return;
    writing.current = true;
    setSaving(true);
    const updated = [next, ...books.filter((b) => b.id !== next.id)];
    try {
      await local.save(JSON.stringify(updated));
      setBooks(updated);
      open(next.id);
      after?.();
    } catch {
      Alert.alert('Kaydedilemedi', 'Depolama alanını kontrol edin. Önceki kayıt korundu.');
      aim(undefined);
    } finally {
      writing.current = false;
      setSaving(false);
    }
  }
  function create(title: string, ref?: string) {
    void save({
      id: String(Date.now()),
      template: ref,
      title,
      saved: false,
      pages: [],
      history: [],
    });
  }

  async function runAi(work: Book, blank: Book) {
    if (!books || runningAi.current || writing.current) return;
    runningAi.current = true;
    setProgress('Onaylı soru kırpımları denetleniyor…');
    let current = work;
    let archive = books;
    async function checkpoint(next: Book) {
      const updated = archive.map(item => item.id === next.id ? next : item);
      await local.save(JSON.stringify(updated));
      archive = updated;
      current = next;
      setBooks(updated);
    }
    try {
      const jobs = questionsFor(work.pages,blank.pages);
      const settings = JSON.parse(await gateway.load());
      if (!settings.url || !settings.hasKey) throw new Error('Ana menüden yapay zekâ bağlantısını ayarlayın.');
      const readProfile = JSON.stringify([3,settings.url,settings.readProvider,settings.readModel,settings.readEffort]);
      const gradeProfile = JSON.stringify([3,settings.url,settings.gradeProvider,settings.gradeModel,settings.gradeEffort]);
      if (!current.saved) await checkpoint({...current,saved:true});
      for (const [index,job] of jobs.entries()) {
        setProgress(`${index+1}/${jobs.length} · ${job.id}`);
        const rubric = blank.answerKey?.[job.id];
        const previous = current.aiResults?.[job.id];
        const sameSource = previous?.source === job.source && previous.readProfile === readProfile;
        if (sameSource && previous.gradeProfile === gradeProfile && previous.score !== null && rubric &&
            previous.rubric?.max === rubric.max && previous.rubric.answer === rubric.answer) continue;
        const reading: Reading = sameSource && previous.status !== 'unreadable'
          ? normalizeReading(previous)
          : normalizeReading(JSON.parse(await gateway.request('read','{}',job.source)));
        const result: QuestionResult = {...job,...reading,rubric,score:null,readProfile,
          note: reading.status === 'unreadable' ? 'Puanlama için yeterli metin okunamadı.'
            : !rubric ? 'Cevap anahtarı eksik.' : 'Puanlama bekleniyor.'};
        await checkpoint({...current, aiResults:{...current.aiResults,[job.id]:result}});
        if (rubric && reading.status !== 'unreadable') {
          const proposal = reading.status === 'blank'
            ? {score:0,review:false,note:'Cevap boş.'}
            : JSON.parse(await gateway.request('grade',JSON.stringify({...rubric,text:reading.gradingText,status:reading.status}), ''));
          const graded = {...result,gradeProfile,score:scoreProposal(proposal.score,rubric.max,proposal.review),
            note: typeof proposal.note === 'string' && proposal.note.trim()
              ? proposal.note.slice(0,1500) : 'Öğretmen incelemesi gerekli.'};
          await checkpoint({...current,aiResults:{...current.aiResults,[job.id]:graded}});
        }
      }
    } catch (error) {
      Alert.alert('Yapay zekâ işlemi durdu',errorMessage(error));
    } finally {
      setProgress('');
      runningAi.current = false;
    }
  }

  function askAi(work: Book, blank: Book) {
    Alert.alert('Yapay zekâ ile değerlendir',
      'Onaylanmış soru kırpımları ve cevap anahtarı, okuma ve puan önerisi için ayarladığınız sunucuya gönderilir.',
      [{text:'Vazgeç',style:'cancel'},{text:'Gönder ve değerlendir',onPress:() => void runAi(work,blank)}]);
  }

  function render() {
    if (error)
      return (
        <View style={s.center}>
          <Text style={s.warn}>Arşiv açılamadı.</Text>
          <Button label="Tekrar dene" onPress={load} />
        </View>
      );
    if (!books) return <ActivityIndicator style={s.fill} />;
    if (panel === 'ai') return <AiSettings back={() => setPanel(undefined)} />;
    if (panel === 'key' && book) return <AnswerKey book={book} back={() => setPanel(undefined)}
      save={answerKey => { void save({...book,answerKey},() => setPanel(undefined)); }} />;
    if (!book) return <Shelf books={books} open={open} create={create} ai={() => setPanel('ai')} />;
    if (target !== undefined)
      return (
        <Capture
          page={target}
          blank={template?.pages[target]}
          cancel={() => aim(undefined)}
          commit={(a) => save(addAttempt(book, a, template), () => aim(undefined))}
        />
      );
    const students = books.filter((b) => b.template === id);
    const next = book.pages.length;
    const more = !template || next < template.pages.length;
    const header = (
      <Header back={back} tag={template ? template.title : 'BOŞ ŞABLON'} title={book.title} />
    );
    if (last?.decision === 'pending')
      return (
        <>
          {header}
          <Review
            event={last}
            blank={template?.pages[last.page]}
            resolve={(decision, starts) =>
              save(decide(book, decision, starts), () => {
                if (decision !== 'accepted') aim(last.page);
              })
            }
          />
        </>
      );
    const failed = last && last.decision !== 'accepted' && !book.saved;
    return (
      <>
        {header}
        <ScrollView contentContainerStyle={s.content}>
          {failed && (
            <View style={s.card}>
              <Text style={s.warn}>
                Sayfa {last.page + 1} ·{' '}
                {hint[last.reason || last.status] || 'Tekrar çekin'}
              </Text>
              {book.pages[last.page] && <Text style={s.body}>Önceki sayfa korunuyor.</Text>}
              {__DEV__ && !!last.imageWidth && !!last.imageHeight && (
                <View style={{ height: 230 }}>
                  <Image resizeMode="contain" source={uri(last.original)} style={StyleSheet.absoluteFill} />
                  <Svg pointerEvents="none" style={StyleSheet.absoluteFill}
                    viewBox={`0 0 ${last.imageWidth} ${last.imageHeight}`}>
                    {!!last.corners?.length && <Polygon points={last.corners.join(' ')}
                      fill="none" stroke="#FFB654" strokeWidth={14} />}
                  </Svg>
                </View>
              )}
              <Button
                label={'Sayfa ' + (last.page + 1) + ' için tekrar dene'}
                onPress={() => aim(last.page)}
              />
            </View>
          )}
          {!book.saved && (
            <>
              {more && (!failed || last.page !== next) && (
                <View style={s.card}>
                  <Text style={s.heading}>
                    {template
                      ? 'Beklenen sayfa ' + (next + 1) + ' / ' + template.pages.length
                      : 'Boş sayfa ' + (next + 1)}
                  </Text>
                  {template && (
                    <Image
                      source={uri(template.pages[next].aligned || template.pages[next].original)}
                      resizeMode="contain"
                      style={{ height: 145, backgroundColor: '#E1EAE7', borderRadius: 10 }}
                    />
                  )}
                  <Button label={'Sayfa ' + (next + 1) + ' çek'} onPress={() => aim(next)} />
                </View>
              )}
              {next > 0 && (!template || !more) && (
                <Button
                  label={template ? 'Çalışmayı tamamla' : 'Şablonu kaydet · ' + next + ' sayfa'}
                  onPress={() => save({ ...book, saved: true })}
                />
              )}
              {template && !more && (
                <Button muted label="Tamamla ve yapay zekâ ile değerlendir" onPress={() => askAi(book,template)} />
              )}
            </>
          )}
          {book.saved && !template && (
            <>
              <Button muted label="Cevap anahtarı" onPress={() => setPanel('key')} />
              <Button
                label="+   Öğrenci kâğıdı tara"
                onPress={() => create('Çalışma ' + (students.length + 1), id)}
              />
              {students.map((b) => (
                <Pressable key={b.id} style={[s.card, s.row]} onPress={() => open(b.id)}>
                  <Text style={[s.heading, s.fill]}>{b.title}</Text>
                  <Text style={s.body}>
                    {b.pages.length}/{next} · {b.saved ? 'Bitti' : 'Devam et'} ›
                  </Text>
                </Pressable>
              ))}
            </>
          )}
          {book.saved && template && (
            <View style={s.card}>
              <Text style={s.heading}>Okuma ve puan önerileri</Text>
              <Button label="Yapay zekâ ile değerlendir" disabled={!!progress} onPress={() => askAi(book,template)} />
              {!!progress && <Text style={s.body} accessibilityLiveRegion="polite">{progress}</Text>}
              {Object.values(book.aiResults || {}).filter(result => book.pages.some(
                page => page.crops?.includes(result.source))).map(result => {
                const rubric = template.answerKey?.[result.id];
                const current = rubric && result.rubric &&
                  rubric.max === result.rubric.max && rubric.answer === result.rubric.answer;
                return <View key={result.id} style={{gap:4}}>
                  <Text style={s.heading}>{result.id} · {current && result.score !== null
                    ? `${result.score}/${rubric.max} öneri` : 'İnceleme gerekli'}</Text>
                  {!!result.text && <Text style={s.body}>{result.text}</Text>}
                  {result.model_confidence !== undefined && <Text style={s.tag}>
                    Modelin okuma güveni %{Math.round(result.model_confidence*100)}
                  </Text>}
                  {!!result.doubts?.length && <Text style={s.tag}>
                    {result.doubts.map(doubt => doubt.reason).join(' · ')}
                  </Text>}
                  <Text style={s.tag}>{result.rubric && !current ? 'Cevap anahtarı değişti. Yeniden değerlendirin.' : result.note}</Text>
                </View>;
              })}
            </View>
          )}
          {book.history.length > 0 && <Summary book={book} />}
          {next > 0 && <Text style={s.section}>KAYITLI SAYFALAR</Text>}
          {book.pages.map((a, i) => (
            <View key={a.original} style={[s.card, s.row]}>
              <Image
                source={uri(a.aligned || a.original)}
                resizeMode="contain"
                style={{ width: 78, height: 100, backgroundColor: '#DEE9E6', borderRadius: 8 }}
              />
              <View style={s.fill}>
                <Text style={s.heading}>Sayfa {i + 1}</Text>
                <Text style={s.body}>
                  {a.ms} ms · {a.width} × {a.height}
                </Text>
                {(!book.saved || template) && (
                  <Button
                    muted
                    label="Yeniden çek"
                    onPress={() =>
                      book.saved ? save({ ...book, saved: false }, () => aim(i)) : aim(i)
                    }
                  />
                )}
              </View>
            </View>
          ))}
        </ScrollView>
      </>
    );
  }
  return (
    <View style={s.screen} pointerEvents={saving || !!progress ? 'none' : 'auto'}>
      <StatusBar barStyle="dark-content" backgroundColor="#F3F6F4" />
      {render()}
      {saving && <ActivityIndicator style={StyleSheet.absoluteFill} />}
    </View>
  );
}
