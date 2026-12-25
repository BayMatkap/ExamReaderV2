import React, { useState } from 'react';
import { Image, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { Book, cropsMatch, effectiveStarts, studentPages, studentReady } from './model';
import { Button, Header, hint, s } from './ui';
import { questionId } from './ai';

export const photoUri = (path: string) => ({ uri: 'file://' + path });

export function Shelf({ books, open, create, settings, busy }: {
  books: Book[]; open: (id: string) => void; create: () => void; settings: () => void; busy: boolean;
}) {
  const exams = books.filter(book => !book.template);
  return <>
    <Header title="Sınavlar" settings={busy ? undefined : settings} />
    <ScrollView contentContainerStyle={s.content}>
      {!exams.length && <Text style={[s.body, s.empty]}>Henüz sınav eklenmedi.</Text>}
      {exams.map(exam => (
        <Pressable key={exam.id} accessibilityRole="button" style={[s.listRow, s.row]} onPress={() => open(exam.id)}>
          <View style={s.fill}>
            <Text style={s.heading}>{exam.title}</Text>
            <Text style={s.body}>{exam.saved
              ? `${exam.pages.length} sayfa · ${books.filter(work => work.template === exam.id).length} öğrenci`
              : 'Taslak'}</Text>
          </View>
          <Text style={s.icon}>›</Text>
        </Pressable>
      ))}
    </ScrollView>
    <View style={s.footer}>
      <Button label="+ Yeni Sınav Oluştur" onPress={create} disabled={busy} />
    </View>
  </>;
}

export function ExamSetup({ exam, back, capture, next, busy, gallery }: {
  exam: Book; back: () => void; capture: (title: string, page: number) => void;
  next: (title: string) => void; busy: boolean; gallery: boolean;
}) {
  const [title, setTitle] = useState(exam.title);
  const cleanTitle = title.trim();
  const last = exam.history[exam.history.length - 1];
  const failed = last?.decision === 'rejected' || last?.decision === 'incorrect' || last?.decision === 'retry';
  return <>
    <Header title="Boş Sayfalar" step="1 / 2" back={back} />
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={s.content}>
      <Text style={s.heading}>Sınav adı</Text>
      <TextInput value={title} onChangeText={setTitle} style={s.field} maxLength={60}
        accessibilityLabel="Sınav adı" editable={!busy} />
      {exam.pages.length > 0 && (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
          {exam.pages.map((page, index) => (
            <Pressable key={page.original} disabled={busy || !cleanTitle} accessibilityRole="button"
              accessibilityLabel={`${index + 1}. boş sayfayı yeniden çek`}
              onPress={() => capture(cleanTitle, index)} style={{ width: '46%', gap: 6 }}>
              <Image source={photoUri(page.aligned || page.original)} resizeMode="contain"
                style={{ height: 154, backgroundColor: '#E8F0ED', borderRadius: 10 }} />
              <Text style={s.body}>{index + 1}. sayfa · {page.starts?.length ?? 0} soru</Text>
            </Pressable>
          ))}
        </View>
      )}
      {failed && <Text style={s.warn}>
        {last.page + 1}. sayfa · {hint[last.reason || last.status] || 'Tekrar çekin'}
      </Text>}
      <Button muted label={gallery ? 'Fotoğraf çek veya galeriden ekle' : 'Fotoğraf çek'}
        disabled={busy || !cleanTitle} onPress={() => capture(cleanTitle, exam.pages.length)} />
    </ScrollView>
    <View style={s.footer}>
      <Button label="Devam" disabled={busy || !cleanTitle || !exam.pages.length}
        onPress={() => next(cleanTitle)} />
    </View>
  </>;
}

function workStatus(work: Book, exam: Book, received: number, processing: boolean) {
  if (processing) return 'İşleniyor';
  if (received < exam.pages.length) return 'Eksik sayfa';
  if (work.history.some(attempt => attempt.decision === 'pending')) return 'İnceleme bekliyor';
  if (!studentReady(work, exam)) return 'Yeniden çekim gerekli';
  if (!work.saved) return 'İnceleme bekliyor';
  if ((work.aiStarted || work.aiResults) && exam.pages.some((page, i) => page.starts?.some((_, q) => {
    const id = questionId(i, q);
    const result = work.aiResults?.[id];
    const rubric = exam.answerKey?.[id];
    return !result || !cropsMatch(work.pages[i], effectiveStarts(work.pages[i], page)) ||
      result.source !== work.pages[i].crops?.[q] || result.score === null ||
      rubric?.max !== result.rubric?.max || rubric?.answer !== result.rubric?.answer;
  }))) return 'İnceleme bekliyor';
  return 'Tamamlandı';
}

export function ExamEditor({ exam, back, mark, answerKey }: {
  exam: Book; back: () => void; mark: (page: number) => void; answerKey: () => void;
}) {
  return <>
    <Header title={exam.title} tag="SINAVI DÜZENLE" back={back} />
    <ScrollView contentContainerStyle={s.content}>
      <Text style={s.heading}>Boş Sayfalar ve Soru Alanları</Text>
      {exam.pages.map((page, i) => (
        <Pressable key={page.original} accessibilityRole="button"
          style={[s.listRow, s.row]} onPress={() => mark(i)}>
          <Image source={photoUri(page.aligned || page.original)} resizeMode="contain"
            style={{ width: 68, height: 90, borderRadius: 8, backgroundColor: '#E8F0ED' }} />
          <View style={s.fill}>
            <Text style={s.heading}>{i + 1}. boş sayfa</Text>
            <Text style={s.body}>{page.starts?.length
              ? `${page.starts.length} soru işaretli` : 'Soru alanlarını işaretle'}</Text>
          </View>
          <Text style={s.icon}>›</Text>
        </Pressable>
      ))}
    </ScrollView>
    <View style={s.footer}>
      <Button label="Cevap Anahtarı" onPress={answerKey} />
    </View>
  </>;
}

export function ExamDetail({ exam, students, back, edit, add, open, processing }: {
  exam: Book; students: Book[]; back: () => void; edit: () => void;
  add: () => void; open: (id: string) => void; processing?: string;
}) {
  return <>
    <Header title={exam.title} back={back}
      action={<Button muted label="Düzenle" onPress={edit} disabled={!!processing} />} />
    <ScrollView contentContainerStyle={s.content}>
      <Text style={s.heading}>Öğrenci Kâğıtları</Text>
      {!students.length && <Text style={[s.body, s.empty]}>Henüz öğrenci kâğıdı eklenmedi.</Text>}
      {students.map(work => {
        const received = studentPages(work, exam).filter(page => page.latest || page.approved).length;
        return <Pressable key={work.id} accessibilityRole="button" style={[s.listRow, s.row]} onPress={() => open(work.id)}>
          <View style={s.fill}>
            <Text style={s.heading}>{work.title}</Text>
            <Text style={s.body}>{workStatus(work, exam, received, processing === work.id)}</Text>
          </View>
          <Text style={s.body}>{received}/{exam.pages.length}</Text>
          <Text style={s.icon}>›</Text>
        </Pressable>;
      })}
    </ScrollView>
    <View style={s.footer}>
      <Button label="+ Öğrenci Kâğıdı Ekle" onPress={add} disabled={!!processing} />
    </View>
  </>;
}
