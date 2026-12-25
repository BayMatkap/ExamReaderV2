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
  View,
  useWindowDimensions,
} from 'react-native';
import { Capture, mlKitEnabled } from './Capture';
import { Attempt, Book, addAttempt, addStudentScan, canReviewScan, cropsMatch, decide, effectiveStarts, manualCropsVerified, markRow, reviewExistingScan, stats, studentPages, studentReady, updateManualCrops } from './model';
import { Button, Header, hint, s } from './ui';
import Svg, { Polygon, Rect } from 'react-native-svg';
import { AiSettings, AnswerKey, errorMessage, gateway } from './AiScreens';
import { normalizeReading, normalizeRubricDraft, questionId, questionsFor, rubricText, sameRubric, scoreProposal } from './ai';
import type { QuestionResult, Reading, RubricDraft } from './ai';
import { ExamDetail, ExamEditor, ExamSetup, Shelf, photoUri } from './ExamScreens';

const local = NativeModules.Scanner;

function Review({
  event,
  blank,
  busy,
  editing = false,
  cropCheck = false,
  resolve,
}: {
  event: Attempt;
  blank?: Attempt;
  busy: boolean;
  editing?: boolean;
  cropCheck?: boolean;
  resolve: (decision: 'accepted' | 'incorrect' | 'retry', starts?: number[], crops?: string[]) => void;
}) {
  const manual = event.status === 'review';
  const expectedCount = blank?.starts?.length ?? 0;
  const manualCropMode = !!blank && manual && expectedCount > 0;
  const [layer, setLayer] = useState(blank && !manual ? 1 : 0);
  const { height: h, width: w } = useWindowDimensions();
  const [starts, setStarts] = useState<number[]>(
    !blank
      ? (event.starts ?? [])
      : manualCropMode
      ? (event.starts?.length
          ? event.starts
          : event.cropStarts?.length
          ? event.cropStarts
          : (blank.starts ?? []))
      : []
  );
  const [previewCrops, setPreviewCrops] = useState<{ key: string; paths: string[] } | null>(
    manualCropMode && event.crops?.length === expectedCount && event.cropStarts?.length === expectedCount
      ? { key: JSON.stringify(event.cropStarts), paths: event.crops }
      : null
  );
  const [cropping, setCropping] = useState(false);
  const reference = event.reference || blank?.aligned || blank?.original;
  const marking = (!blank || manualCropMode) && layer === 0;
  const aspect = (!blank || manual) && event.preview === 'mlkit' && event.width > 0 && event.height > 0
    ? event.width / event.height : 2048 / 2896;
  const width = Math.min(w - 48, h * 0.69 * aspect);
  const height = width / aspect;
  const tabs = blank
    ? [
        manual ? (manualCropMode ? 'Kırpım yerleri' : 'Tarama') : 'Hizalı',
        manual ? '' : 'Üst üste',
        'Şablon',
        'Orijinal',
        ...(manualCropMode ? ['Kırpım önizleme'] : event.reading ? ['Okuma'] : []),
      ]
    : ['Düz sayfa', '', '', 'Orijinal'];
  if (__DEV__ && event.corners?.length === 8) tabs[5] = 'Kenarlar';
  if (__DEV__ && event.regions?.length) tabs[6] = 'Soru kutuları';
  const path =
    layer === 2 && reference
      ? reference
      : layer === 4 && !manualCropMode && event.reading
      ? event.reading
      : layer === 3 || layer === 5
      ? event.original
      : event.aligned || event.original;
  const sourceWidth = layer === 5 ? (event.imageWidth || event.width) : 2048;
  const sourceHeight = layer === 5 ? (event.imageHeight || event.height) : 2896;
  const countMismatch = manualCropMode && starts.length !== expectedCount;

  async function ensureCrops(rows: number[]) {
    const key = JSON.stringify(rows);
    if (previewCrops?.key === key && previewCrops.paths.length === rows.length) {
      return previewCrops.paths;
    }
    setCropping(true);
    try {
      const paths: string[] = JSON.parse(await local.cropQuestions(event.aligned || event.original, rows));
      setPreviewCrops({ key, paths });
      return paths;
    } finally {
      setCropping(false);
    }
  }

  async function selectLayer(i: number) {
    setLayer(i);
    if (i === 4 && manualCropMode && starts.length === expectedCount) {
      try {
        await ensureCrops(starts);
      } catch {
        Alert.alert('Kırpım oluşturulamadı', 'Soru başlangıçlarını kontrol edip tekrar deneyin.');
      }
    }
  }

  async function approve() {
    if (manualCropMode) {
      if (starts.length !== expectedCount) return;
      try {
        const crops = await ensureCrops(starts);
        resolve('accepted', starts, crops);
      } catch {
        Alert.alert('Kırpım oluşturulamadı', 'Soru kırpımları hazırlanamadı. Lütfen tekrar deneyin.');
      }
      return;
    }
    resolve('accepted', starts);
  }

  const cropList = manualCropMode
    ? (previewCrops?.key === JSON.stringify(starts) ? previewCrops.paths : undefined)
    : event.crops;

  return (
    <ScrollView contentContainerStyle={s.content}>
      <Text style={s.heading}>
        {event.page + 1}. sayfa · {cropCheck ? 'Soru kırpımlarını kontrol edin' : blank ? 'Sayfayı kontrol edin' : 'Soru başlangıçlarını işaretleyin'}
      </Text>
      {!blank && <Text style={s.body}>
        Fotoğrafta her sorunun başladığı satıra bir kez dokunun. Numaralı çizgiye tekrar dokunarak kaldırabilirsiniz.
        {' '}{starts.length} soru işaretli.
      </Text>}
      {manual && !cropCheck && <Text style={s.warn}>
        Otomatik hizalama doğrulanamadı. Şablona bakıp doğru sayfa olduğunu, metnin okunabildiğini
        {manualCropMode ? ' ve soru kırpımlarının yerini' : ''} kontrol edin.
      </Text>}
      {manualCropMode && <Text style={s.body}>
        Yeşil çizgiler soru kırpımlarının başlangıcını gösterir. Gerekirse çizgiye dokunup kaldırarak yeni satıra dokunun
        ve Kırpım önizleme sekmesinden kontrol edin. ({starts.length}/{expectedCount} soru)
      </Text>}
      {countMismatch && <Text style={s.warn}>
        Şablonda {expectedCount} soru var. Onaylamadan önce {expectedCount} soru başlangıcı işaretli olmalıdır.
      </Text>}
      {!(layer === 4 && manualCropMode) && (
        <Pressable
          disabled={!marking}
          onPress={(e) => {
            const y = e.nativeEvent.locationY / height;
            setStarts((rows) => markRow(rows, y));
          }}
          style={{ width, height, alignSelf: 'center' }}>
          <Image resizeMode="contain" source={photoUri(path)} style={StyleSheet.absoluteFill} />
          {layer === 1 && reference && (
            <Image
              resizeMode="contain"
              source={photoUri(reference)}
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
          {marking && starts.map((y, index) => (
            <View key={y} pointerEvents="none" style={{
              position: 'absolute', left: 0, right: 0, top: y * height,
              borderTopColor: '#07866D', borderTopWidth: 2
            }}><Text style={{ alignSelf: 'flex-start', backgroundColor: '#12635F', color: '#fff' }}> {index + 1} </Text></View>
          ))}
        </Pressable>
      )}
      {event.aligned && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {tabs.map((title, i) => title ? (
            <Pressable
              key={title}
              onPress={() => void selectLayer(i)}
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
      {manualCropMode && blank?.starts && JSON.stringify(starts) !== JSON.stringify(blank.starts) && (
        <Button muted label="Şablon kırpım yerlerine dön" disabled={busy || cropping}
          onPress={() => setStarts([...blank.starts!])} />
      )}
      {layer === 4 && manualCropMode && cropping && <ActivityIndicator color="#12635F" />}
      {layer === 4 && manualCropMode && countMismatch && (
        <Text style={s.warn}>Kırpımları önizlemek için {expectedCount} soru başlangıcı işaretli olmalıdır.</Text>
      )}
      {layer === 4 && cropList?.map((crop, i) => (
        <View key={crop}>
          <Text style={s.tag}>Sayfa içi kırpım {i + 1}</Text>
          <Image resizeMode="contain" source={photoUri(crop)} style={{ height: 186 }} />
        </View>
      ))}
      {blank && !manual && <Text style={s.body}>Sayfa sırasını ve baskıların çakıştığını doğrulayın.</Text>}
      <Button
        label={cropCheck ? 'Kırpımları kaydet' : blank ? 'Doğru sayfa · Onayla' : editing ? 'İşaretleri kaydet' : 'Sayfayı kaydet'}
        disabled={busy || cropping || countMismatch}
        onPress={() => void approve()}
      />
      {blank && !cropCheck && (
        <Button
          muted
          label="Yanlış eşleşme bildir"
          disabled={busy || cropping}
          onPress={() => resolve('incorrect')}
        />
      )}
      {!editing && !cropCheck && <Button muted label={blank ? 'Yeniden çekilecek' : 'Yeniden çek'} disabled={busy || cropping}
        onPress={() => resolve('retry')} />}
    </ScrollView>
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
          <Text style={s.body} key={i}>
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
  const [targets, aim] = useState<number[]>();
  const [error, setError] = useState(false);
  const [saving, setSaving] = useState(false);
  const [panel, setPanel] = useState<'ai' | 'key' | 'edit'>();
  const [markPage, setMarkPage] = useState<number>();
  const [cropPage, setCropPage] = useState<number>();
  const [keyScanMode, setKeyScanMode] = useState<'fill-empty' | 'overwrite'>();
  const [keyDrafts, setKeyDrafts] = useState<{ mode: 'fill-empty' | 'overwrite'; items: Record<string, RubricDraft> }>();
  const [keyNotes, setKeyNotes] = useState<Record<string, string>>({});
  const [keyProgress, setKeyProgress] = useState('');
  const [keyStatus, setKeyStatus] = useState('');
  const [keyBusy, setKeyBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [processing, setProcessing] = useState<string>();
  const runningAi = useRef(false);
  const writing = useRef(false);
  const book = books?.find((b) => b.id === id);
  const template = books?.find((b) => b.id === book?.template);
  const pending = book?.history.find(attempt => attempt.decision === 'pending');
  function load() {
    setError(false);
    local
      .load()
      .then((raw: string) => setBooks(raw ? JSON.parse(raw) : []))
      .catch(() => setError(true));
  }
  useEffect(load, []);
  function resetKeyScan() {
    setKeyScanMode(undefined);
    setKeyDrafts(undefined);
    setKeyNotes({});
    setKeyProgress('');
    setKeyStatus('');
  }
  function back() {
    setCropPage(undefined);
    resetKeyScan();
    open(book?.template);
  }
  function closePanel() {
    if (keyBusy) return;
    if (keyScanMode) { setKeyScanMode(undefined); return; }
    if (markPage !== undefined) setMarkPage(undefined);
    else {
      if (panel === 'key') resetKeyScan();
      setPanel(panel === 'key' && book?.saved ? 'edit' : undefined);
    }
  }
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (keyBusy) return true;
      if (keyScanMode) { setKeyScanMode(undefined); return true; }
      if (cropPage !== undefined) { setCropPage(undefined); return true; }
      if (panel) { closePanel(); return true; }
      if (!book) return false;
      if (!writing.current && !targets) back();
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
  function capture(pages: number[]) {
    if (pages.length && !runningAi.current) aim(mlKitEnabled ? pages : pages.slice(0, 1));
  }

  function create(title: string, exam?: Book) {
    void save({
      id: String(Date.now()),
      template: exam?.id,
      title,
      saved: false,
      pages: [],
      history: [],
    }, exam ? () => capture(exam.pages.map((_, page) => page)) : undefined);
  }

  async function runAi(work: Book, blank: Book) {
    if (!books || runningAi.current || writing.current) return;
    const currentWork = books.find(item => item.id === work.id);
    const currentBlank = books.find(item => item.id === blank.id);
    if (!currentWork || !currentBlank || !studentReady(currentWork, currentBlank)) return;
    runningAi.current = true;
    setProcessing(work.id);
    setProgress('Onaylı soru kırpımları denetleniyor…');
    let current = currentWork;
    let archive = books;
    async function checkpoint(next: Book) {
      const updated = archive.map(item => item.id === next.id ? next : item);
      await local.save(JSON.stringify(updated));
      archive = updated;
      current = next;
      setBooks(updated);
    }
    try {
      const settings = JSON.parse(await gateway.load());
      if (!settings.url || !settings.hasKey) throw new Error('Ana menüden yapay zekâ bağlantısını ayarlayın.');
      const pages = [];
      for (const [i, page] of currentWork.pages.entries()) {
        const starts = effectiveStarts(page, currentBlank.pages[i]);
        if (!starts.length) throw new Error(`${i + 1}. sayfada soru başlangıçlarını işaretleyin.`);
        if (cropsMatch(page, starts)) pages.push(page);
        else {
          const aligned = page.aligned || page.original;
          const crops: string[] = JSON.parse(await local.cropQuestions(aligned, starts));
          pages.push({ ...page, aligned, crops, cropStarts: starts });
        }
      }
      const jobs = questionsFor(pages,currentBlank.pages);
      const readProfile = JSON.stringify([3,settings.url,settings.readProvider,settings.readModel,settings.readEffort]);
      const gradeProfile = JSON.stringify([3,settings.url,settings.gradeProvider,settings.gradeModel,settings.gradeEffort]);
      await checkpoint({ ...current, pages, saved: true, aiStarted: true });
      for (const [index,job] of jobs.entries()) {
        setProgress(`${index+1}/${jobs.length} · ${job.id}`);
        const rubric = currentBlank.answerKey?.[job.id];
        const previous = current.aiResults?.[job.id];
        const sameSource = previous?.source === job.source && previous.readProfile === readProfile;
        if (sameSource && previous.gradeProfile === gradeProfile && previous.score !== null && rubric &&
            sameRubric(previous.rubric, rubric)) continue;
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
            : JSON.parse(await gateway.request('grade',JSON.stringify({
                max: rubric.max,
                answer: rubricText(rubric),
                text: reading.gradingText,
                status: reading.status,
              }), ''));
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
      setProcessing(undefined);
      runningAi.current = false;
    }
  }

  async function startKeyScan(exam: Book, mode: 'fill-empty' | 'overwrite') {
    if (keyBusy || runningAi.current || writing.current) return;
    if (!exam.pages.some(page => page.starts?.length)) return;
    try {
      const settings = JSON.parse(await gateway.load());
      if (!settings.url || !settings.hasKey) {
        Alert.alert('Yapay zekâ bağlantısı gerekli', 'Ana menüdeki ayarlardan yapay zekâ sunucusunu ve erişim anahtarını kaydedin.');
        return;
      }
      setKeyStatus('');
      setKeyScanMode(mode);
    } catch (err) {
      Alert.alert('Yapay zekâ ayarları açılamadı', errorMessage(err));
    }
  }

  async function extractAnswerKey(exam: Book, attempts: Attempt[], mode: 'fill-empty' | 'overwrite') {
    setKeyScanMode(undefined);
    if (keyBusy || !attempts.length) return;
    setKeyBusy(true);
    setKeyProgress('Cevap anahtarı kırpımları hazırlanıyor…');
    setKeyStatus('');
    const items: Record<string, RubricDraft> = {};
    const notes: Record<string, string> = {};
    try {
      const seenIds = new Set<string>();
      const jobs: { id: string; source: string }[] = [];
      const fallbackPages: number[] = [];
      for (const attempt of attempts) {
        if (attempt.reason === 'wrongPage') {
          throw new Error(`${attempt.page + 1}. sayfa başka bir şablon sayfasıyla eşleşiyor. Cevap anahtarı sayfalarını şablon sırasıyla tarayın.`);
        }
        if (attempt.contentId && seenIds.has(attempt.contentId)) {
          throw new Error('Aynı görüntü birden fazla sayfada kullanıldı. Cevap anahtarı sayfalarını sırayla tarayın.');
        }
        if (attempt.contentId) seenIds.add(attempt.contentId);
        const starts = exam.pages[attempt.page]?.starts ?? [];
        if (!starts.length) continue;
        let crops: string[];
        if (attempt.status === 'ok' && attempt.crops?.length === starts.length) {
          crops = attempt.crops;
        } else {
          crops = JSON.parse(await local.cropQuestions(attempt.aligned || attempt.original, starts));
          fallbackPages.push(attempt.page + 1);
        }
        crops.forEach((source, q) => jobs.push({ id: questionId(attempt.page, q), source }));
      }
      if (!jobs.length) throw new Error('Taranan sayfalarda işaretli soru bulunamadı.');
      for (const [index, job] of jobs.entries()) {
        setKeyProgress(`${index + 1}/${jobs.length} · ${job.id} rubrik çıkarılıyor…`);
        const raw = JSON.parse(await gateway.request('rubric', '{}', job.source));
        const draft = normalizeRubricDraft(raw);
        items[job.id] = draft;
        if (draft.note) notes[job.id] = draft.note;
      }
      setKeyDrafts({ mode, items });
      setKeyNotes(previous => ({ ...previous, ...notes }));
      const filled = Object.values(items).filter(item => !!item.answer || item.max !== null || item.criteria.length > 0).length;
      const totalWithQuestions = exam.pages.filter(page => page.starts?.length).length;
      const scannedWithQuestions = attempts.filter(attempt => exam.pages[attempt.page]?.starts?.length).length;
      const details = [
        `${filled}/${jobs.length} soru için rubrik taslağı dolduruldu. Kaydetmeden önce inceleyin.`,
        ...(scannedWithQuestions < totalWithQuestions ? [`${scannedWithQuestions}/${totalWithQuestions} sayfa tarandı.`] : []),
        ...(fallbackPages.length ? [`${fallbackPages.join(', ')}. sayfa ham taramadan kırpıldı; dikkatle kontrol edin.`] : []),
      ];
      setKeyStatus(details.join(' '));
    } catch (err) {
      if (Object.keys(items).length) {
        setKeyDrafts({ mode, items });
        setKeyNotes(previous => ({ ...previous, ...notes }));
      }
      Alert.alert('Cevap anahtarı çıkarılamadı', errorMessage(err));
    } finally {
      setKeyProgress('');
      setKeyBusy(false);
    }
  }

  function askAi(work: Book, blank: Book) {
    if (!studentReady(work, blank)) return;
    const unmarked = blank.pages.findIndex(page => !page.starts?.length);
    if (unmarked >= 0) {
      Alert.alert('Soru başlangıçlarını işaretleyin',
        `${unmarked + 1}. boş sayfanın fotoğrafında her sorunun başladığı satıra dokunun.`,
        [{text:'Vazgeç',style:'cancel'}, {text:'Soruları işaretle',onPress:() => {
          open(blank.id);
          setPanel('edit');
          setMarkPage(unmarked);
        }}]);
      return;
    }
    const unchecked = work.pages.findIndex((page, i) => !manualCropsVerified(page, blank.pages[i]));
    if (unchecked >= 0) {
      Alert.alert('Soru kırpımlarını kontrol edin',
        `${unchecked + 1}. sayfa otomatik hizalanamadığı için göndermeden önce soru kırpımlarının yerini doğrulayın.`,
        [{text:'Vazgeç',style:'cancel'}, {text:'Kırpımları kontrol et',onPress:() => setCropPage(unchecked)}]);
      return;
    }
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
    if (panel === 'edit' && book) {
      if (markPage !== undefined) {
        const event = book.pages[markPage];
        return <>
          <Header title="Soruları İşaretle" back={closePanel} />
          <Review key={event.original} event={event} editing busy={!!processing}
            resolve={(_, rows = []) => {
              const answerKey = { ...book.answerKey };
              event.starts?.forEach((_, i) => { delete answerKey[questionId(markPage, i)]; });
              rows.forEach((row, i) => {
                const oldIndex = event.starts?.indexOf(row) ?? -1;
                const rubric = oldIndex >= 0 ? book.answerKey?.[questionId(markPage, oldIndex)] : undefined;
                if (rubric) answerKey[questionId(markPage, i)] = rubric;
              });
              const pages = book.pages.map((page, i) => i === markPage ? { ...page, starts: rows } : page);
              void save({ ...book, pages, answerKey }, () => setMarkPage(undefined));
            }} />
        </>;
      }
      return <ExamEditor exam={book} back={closePanel} mark={setMarkPage}
        answerKey={() => setPanel('key')} />;
    }
    if (panel === 'key' && book) {
      if (keyScanMode) {
        const keyTargets = book.pages.map((_, page) => page);
        return (
          <Capture
            targets={keyTargets}
            blanks={book.pages}
            cancel={() => setKeyScanMode(undefined)}
            commit={attempts => extractAnswerKey(book, attempts, keyScanMode)}
          />
        );
      }
      return (
        <AnswerKey
          book={book}
          back={closePanel}
          mark={() => setPanel('edit')}
          scanKey={mode => void startKeyScan(book, mode)}
          drafts={keyDrafts}
          draftNotes={keyNotes}
          scanProgress={keyProgress}
          scanStatus={keyStatus}
          scanBusy={keyBusy}
          clearDrafts={() => setKeyDrafts(undefined)}
          save={answerKey => { void save({ ...book, answerKey, saved: true }, closePanel); }}
        />
      );
    }
    if (!book) return (
      <Shelf books={books} open={open} settings={() => setPanel('ai')} busy={!!processing}
        create={() => create('Sınav ' + (books.filter(item => !item.template).length + 1))} />
    );
    if (book.template && !template) return (
      <>
        <Header title={book.title} back={() => open(undefined)} />
        <Text style={[s.warn, s.content]}>Bu sınavın şablonu açılamadı.</Text>
      </>
    );
    if (targets) return (
      <Capture targets={targets} blanks={template?.pages} cancel={() => aim(undefined)}
        commit={attempts => save(template
          ? addStudentScan(book, attempts, targets, template)
          : addAttempt(book, attempts[0]), () => aim(undefined))} />
    );
    if (pending) return (
      <>
        <Header back={back} tag={template?.title} title={template ? book.title : 'Boş Sayfalar'}
          step={template ? undefined : '1 / 2'} />
        <Review key={pending.original} event={pending} blank={template?.pages[pending.page]} busy={!!processing}
          resolve={(decision, starts, crops) => void save(decide(book, decision, starts, crops), () => {
            if (!template && decision !== 'accepted') capture([pending.page]);
          })} />
      </>
    );
    if (cropPage !== undefined && template) {
      const targetPage = book.pages.find(page => page.page === cropPage);
      if (targetPage) return (
        <>
          <Header back={() => setCropPage(undefined)} tag={template.title} title={book.title} />
          <Review key={`${targetPage.original}-crop`} event={targetPage} blank={template.pages[cropPage]}
            cropCheck busy={!!processing}
            resolve={(_, starts = [], crops = []) => void save(
              updateManualCrops(book, cropPage, starts, crops),
              () => setCropPage(undefined),
            )} />
        </>
      );
    }
    if (!template) {
      if (!book.saved) return (
        <ExamSetup key={book.id} exam={book} back={back} busy={!!processing} gallery={mlKitEnabled}
          capture={(title, page) => {
            if (title === book.title) capture([page]);
            else void save({ ...book, title }, () => capture([page]));
          }}
          next={title => {
            if (title === book.title) setPanel('key');
            else void save({ ...book, title }, () => setPanel('key'));
          }} />
      );
      const students = books.filter(work => work.template === book.id);
      return <ExamDetail exam={book} students={students} open={open} back={back} processing={processing}
        edit={() => setPanel('edit')}
        add={() => create('Öğrenci ' + String(students.length + 1).padStart(2, '0'), book)} />;
    }

    const pages = studentPages(book, template);
    const missing = pages.filter(page => !page.ready).map(page => page.page);
    const ready = studentReady(book, template);
    const received = pages.filter(page => page.latest || page.approved).length;
    return (
      <>
        <Header back={back} tag={template.title} title={book.title} />
        <ScrollView contentContainerStyle={s.content}>
          {missing.length > 0 && (
            <View style={s.card}>
              <Text style={s.heading}>{received}/{pages.length} sayfa alındı</Text>
              <Text style={s.body}>Beklenen sıra · {missing.map(page => page + 1).join(', ')}</Text>
              <Button label={missing.length === pages.length && mlKitEnabled
                ? 'Öğrenci kâğıdını tara'
                : mlKitEnabled && missing.length > 1 ? 'Eksik sayfaları tara' : 'Sayfayı tara'}
                disabled={!!processing} onPress={() => capture(missing)} />
            </View>
          )}
          {ready && !book.saved && (
            <>
              <Button label="Çalışmayı tamamla" disabled={!!processing}
                onPress={() => void save({ ...book, saved: true })} />
              <Button muted label="Tamamla ve yapay zekâ ile değerlendir" disabled={!!processing}
                onPress={() => askAi(book, template)} />
            </>
          )}
          {ready && book.saved && (
            <View style={s.card}>
              <Text style={s.heading}>Okuma ve puan önerileri</Text>
              <Button label="Yapay zekâ ile değerlendir" disabled={!!processing} onPress={() => askAi(book, template)} />
              {processing === book.id && <Text style={s.body} accessibilityLiveRegion="polite">{progress}</Text>}
              {Object.values(book.aiResults || {}).filter(result => book.pages.some((page, i) =>
                cropsMatch(page, effectiveStarts(page, template.pages[i])) && page.crops?.includes(result.source))).map(result => {
                const rubric = template.answerKey?.[result.id];
                const current = !!rubric && sameRubric(result.rubric, rubric);
                return <View key={result.id} style={{ gap: 4 }}>
                  <Text style={s.heading}>{result.id} · {current && rubric && result.score !== null
                    ? `${result.score}/${rubric.max} öneri` : 'İnceleme gerekli'}</Text>
                  {!!result.text && <Text style={s.body}>{result.text}</Text>}
                  {result.model_confidence !== undefined && <Text style={s.tag}>
                    Modelin okuma güveni %{Math.round(result.model_confidence * 100)}
                  </Text>}
                  {!!result.doubts?.length && <Text style={s.tag}>
                    {result.doubts.map(doubt => doubt.reason).join(' · ')}
                  </Text>}
                  <Text style={s.tag}>{result.rubric && !current ? 'Cevap anahtarı değişti. Yeniden değerlendirin.' : result.note}</Text>
                </View>;
              })}
            </View>
          )}
          <Text style={s.heading}>Sayfalar</Text>
          {pages.map(({ page, approved, latest, ready: accepted }) => {
            const image = approved || latest;
            const issue = !latest ? 'Eksik sayfa'
              : latest.decision === 'rejected' ? hint[latest.reason || latest.status] || 'Yeniden çekim gerekli'
              : 'Yeniden çekim gerekli';
            return (
              <View key={page} style={[s.listRow, s.row]}>
                {image && <Image source={photoUri(image.aligned || image.original)} resizeMode="contain"
                  style={{ width: 72, height: 96, backgroundColor: '#E8F0ED', borderRadius: 8 }} />}
                <View style={s.fill}>
                  <Text style={s.heading}>{page + 1}. sayfa</Text>
                  <Text style={accepted ? s.body : s.warn}>{accepted ? 'Onaylandı' : issue}</Text>
                  {approved && !accepted && <Text style={s.body}>Önceki çekim kayıtlı.</Text>}
                  {latest?.decision === 'rejected' && canReviewScan(latest) && (
                    <Button muted label="Çekimi incele" disabled={!!processing}
                      onPress={() => void save(addStudentScan(book, [reviewExistingScan(latest, template.pages[page])], [page], template))} />
                  )}
                  {accepted && approved?.status === 'review' && (template.pages[page].starts?.length ?? 0) > 0 && (
                    <>
                      {!manualCropsVerified(approved, template.pages[page]) && (
                        <Text style={s.warn}>Göndermeden önce soru kırpımlarını kontrol edin.</Text>
                      )}
                      <Button muted label="Kırpımları kontrol et" disabled={!!processing}
                        onPress={() => setCropPage(page)} />
                    </>
                  )}
                </View>
                <Button muted label={latest ? 'Yeniden çek' : 'Sayfayı çek'} disabled={!!processing}
                  onPress={() => capture([page])} />
              </View>
            );
          })}
          {book.history.length > 0 && <Summary book={book} />}
        </ScrollView>
      </>
    );
  }
  return (
    <View style={s.screen} pointerEvents={saving ? 'none' : 'auto'}>
      <StatusBar barStyle="dark-content" backgroundColor="#F3F6F4" />
      {render()}
      {saving && <ActivityIndicator style={StyleSheet.absoluteFill} />}
    </View>
  );
}
