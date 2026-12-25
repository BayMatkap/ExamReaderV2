import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  AppState,
  DeviceEventEmitter,
  Linking,
  NativeModules,
  Platform,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import {
  Camera,
  CameraDevice,
  VisionCameraProxy,
  useCameraDevice,
  useCameraFormat,
  useCameraPermission,
  useFrameProcessor,
} from 'react-native-vision-camera';

import Svg, { Polygon } from 'react-native-svg';
import { Attempt, Probe, Stability, captureTiming, project, visible } from './model';
import { Button, s, hint } from './ui';

declare const performance: { now(): number };

export const mlKitEnabled = NativeModules.Scanner?.scannerEngine !== 'legacy';

type Props = {
  page: number;
  blank?: Attempt;
  cancel: () => void;
  commit: (a: Attempt) => Promise<void>;
};

type SessionProps = {
  targets: number[];
  blanks?: Attempt[];
  cancel: () => void;
  commit: (attempts: Attempt[]) => Promise<void>;
};

type ScannerErrorState = {
  code: string;
  title: string;
  message: string;
  retryable: boolean;
};

function describeScannerError(err: unknown): ScannerErrorState {
  const e = err as { code?: string; message?: string } | undefined;
  const code = e?.code || 'UNKNOWN';
  const rawMessage = e?.message?.trim();

  switch (code) {
    case 'SCANNER_UNSUPPORTED':
      return {
        code,
        title: 'Cihaz desteklenmiyor',
        message:
          rawMessage ||
          "Bu cihaz Google ML Kit Belge Tarayıcı'yı desteklemiyor (en az 1,7 GB RAM ve güncel Google Play Hizmetleri gerekir).",
        retryable: false,
      };
    case 'PLAY_SERVICES_UNAVAILABLE':
    case 'PLAY_SERVICES_ERROR':
      return {
        code,
        title: 'Google Play Hizmetleri gerekli',
        message:
          rawMessage ||
          "Google Play Hizmetleri bu cihazda kullanılamıyor veya güncel değil. Güncelleyip tekrar deneyin.",
        retryable: true,
      };
    case 'SCANNER_UNAVAILABLE':
      return {
        code,
        title: 'Tarayıcı modülü hazır değil',
        message:
          rawMessage ||
          'Tarayıcı modülü indirilemedi. İlk kullanımda internet bağlantınızı kontrol edip tekrar deneyin.',
        retryable: true,
      };
    case 'LOCAL_IO':
      return {
        code,
        title: 'Sayfa kaydedilemedi',
        message:
          rawMessage ||
          'Taranan görüntü telefona kaydedilemedi. Depolama alanını kontrol edip tekrar deneyin.',
        retryable: true,
      };
    default:
      return {
        code,
        title: 'Tarama tamamlanamadı',
        message:
          rawMessage ||
          'Belge tarayıcı başlatılırken bir hata oluştu. Lütfen tekrar deneyin.',
        retryable: true,
      };
  }
}

export function Capture(props: SessionProps) {
  if (mlKitEnabled) {
    return <MlKitCapture {...props} />;
  }
  const page = props.targets[0];
  return <LegacyCapture page={page} blank={props.blanks?.[page]} cancel={props.cancel}
    commit={attempt => props.commit([attempt])} />;
}

function MlKitCapture(props: SessionProps) {
  const { targets, blanks } = props;
  const propsRef = useRef(props);
  propsRef.current = props;

  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<ScannerErrorState | null>(null);
  const mounted = useRef(true);
  const activeRun = useRef(false);

  const launchScanner = useCallback(async () => {
    if (activeRun.current) return;
    if (Platform.OS !== 'android') {
      setBusy(false);
      setError({
        code: 'PLATFORM_UNSUPPORTED',
        title: 'Platform desteklenmiyor',
        message:
          'Google ML Kit Belge Tarayıcı yalnızca Android cihazlarda çalışır. iOS için VNDocumentCameraViewController (VisionKit) fallback entegrasyonu gerekir.',
        retryable: false,
      });
      return;
    }

    activeRun.current = true;
    setBusy(true);
    setError(null);
    const at = Date.now();
    const current = propsRef.current;

    try {
      const raw: string = await NativeModules.Scanner.scanDocument(
        current.targets.map(page => ({ page, starts: current.blanks?.[page].starts ?? [] })),
        current.blanks?.map(blank => blank.aligned || blank.original) ?? [],
      );
      if (!mounted.current) return;
      const parsed = JSON.parse(raw);
      if (parsed.cancelled || parsed.status === 'cancelled') {
        propsRef.current.cancel();
        return;
      }
      if (!Array.isArray(parsed.pages) || !parsed.pages.length || parsed.pages.length > current.targets.length ||
          parsed.pages.some((item: Attempt, i: number) => item?.page !== current.targets[i] || !item.original)) {
        throw new Error('Tarama sayfaları sınav şablonuyla uyuşmuyor.');
      }
      const results: Attempt[] = parsed.pages.map((item: Attempt) => ({
        ...item,
        mode: 'auto',
        preview: 'mlkit',
        at,
        width: item.width || item.imageWidth || 0,
        height: item.height || item.imageHeight || 0,
      }));
      await propsRef.current.commit(results);
    } catch (err) {
      if (!mounted.current) return;
      setError(describeScannerError(err));
    } finally {
      activeRun.current = false;
      if (mounted.current) setBusy(false);
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    void launchScanner();
    return () => {
      mounted.current = false;
    };
  }, [launchScanner]);

  const title = blanks && targets.length > 1
    ? `${targets.length} sayfayı sırayla tarayın`
    : `${targets[0] + 1}. sayfayı tarayın`;

  if (error) {
    return (
      <View style={s.center}>
        <Text style={s.title}>{error.title}</Text>
        <Text style={s.body}>{error.message}</Text>
        {error.retryable && <Button label="Tekrar dene" onPress={() => void launchScanner()} />}
        <Button muted label="Sayfalara dön" onPress={props.cancel} />
      </View>
    );
  }

  return (
    <View style={s.center}>
      <Text style={s.title}>{title}</Text>
      <Text style={s.body}>
        {blanks ? 'Tarama bitince sayfalar şablonla karşılaştırılır.'
          : 'Kamerayla çekin veya tarayıcıdan bir galeri fotoğrafı seçin.'}
      </Text>
      <ActivityIndicator size="large" color="#12635F" />
      {!busy && <Button label="Tarayıcıyı aç" onPress={() => void launchScanner()} />}
      <Button muted label="İptal" disabled={busy} onPress={props.cancel} />
    </View>
  );
}

// --- ESKİ TARAYICI (DEVRE DIŞI — YALNIZCA GERİ DÖNÜŞ İÇİN KORUNUYOR) ---

function LegacyCapture(props: Props) {
  const { hasPermission, requestPermission } = useCameraPermission();
  const device = useCameraDevice('back');
  useEffect(() => {
    if (!hasPermission || device) return;
    const timer = setInterval(() => NativeModules.Scanner.refreshCameras(), 1000);
    return () => clearInterval(timer);
  }, [device, hasPermission]);
  if (!hasPermission || !device)
    return (
      <View style={s.center}>
        <Text style={s.title}>
          {hasPermission ? 'Arka kamera bekleniyor' : 'Kamera izni gerekli'}
        </Text>
        <Text style={s.body}>Fotoğraflar ve sonuçlar bu telefonda saklanır.</Text>
        {!hasPermission && <Button label="Kamera izni ver" onPress={() => requestPermission()} />}
        <Button muted label="Ayarları aç" onPress={() => Linking.openSettings()} />
        <Button muted label="Geri dön" onPress={props.cancel} />
      </View>
    );
  return <Finder {...props} device={device} />;
}

function Finder({ device, page, blank, commit, cancel }: Props & { device: CameraDevice }) {
  const camera = useRef<Camera>(null);
  const format = useCameraFormat(device, [
    { photoResolution: 'max' },
    { videoAspectRatio: 4 / 3 },
    { videoResolution: { width: 1280, height: 960 } },
  ]);
  const session = useRef(String(Date.now())).current;
  const plugin = useMemo(
    () => VisionCameraProxy.initFrameProcessorPlugin('paper', {
      id: device.id, session, reference: blank?.aligned || '',
    }),
    [blank?.aligned, device.id, session]
  );
  const [active, setActive] = useState(AppState.currentState === 'active');
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [auto, setAuto] = useState(true);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const fit = size.w > size.h;
  const [points, setPoints] = useState<number[]>([]);
  const [status, setStatus] = useState('starting');
  const [failed, setFailed] = useState(false);
  const drawn = useRef<number[]>([]);
  const cameraStartedAt = useRef<number | undefined>(undefined);
  const firstFrameMs = useRef<number | undefined>(undefined);
  const frameLosses = useRef(0);
  const mounted = useRef(true);
  const lock = useRef(false);
  const live = useRef(active);
  const gate = useRef(new Stability());
  const rotation = useRef(-1);
  const latest = useRef('starting');
  const lastFrame = useRef(Date.now());
  const acceptAfter = useRef(Date.now());
  function clearFrame(countLoss = false) {
    if (countLoss && drawn.current.length) frameLosses.current++;
    drawn.current = [];
    setPoints([]);
  }
  function reset() {
    gate.current = new Stability();
    clearFrame();
    acceptAfter.current = Date.now();
    lastFrame.current = Date.now();
    latest.current = 'starting';
    setStatus('starting');
  }
  useEffect(() => {
    mounted.current = true;
    const listener = AppState.addEventListener('change', (state) => {
      live.current = state === 'active';
      setActive(live.current);
      reset();
    });
    return () => {
      mounted.current = false;
      listener.remove();
    };
  }, []);
  useEffect(() => {
    if (!active || busy) return;
    const timer = setInterval(() => {
      const age = Date.now() - lastFrame.current;
      if (age < captureTiming.maxFrameAgeMs) return;
      if (drawn.current.length && age < captureTiming.maxOverlayAgeMs) {
        setStatus('holding');
        return;
      }
      gate.current = new Stability();
      latest.current = 'camera';
      clearFrame(true);
      setStatus('camera');
    }, 125);
    return () => clearInterval(timer);
  }, [active, busy]);

  async function shoot(mode: Attempt['mode']) {
    if (lock.current || !camera.current || !ready || !live.current || !mounted.current) return;
    lock.current = true;
    setBusy(true);
    const at = Date.now(),
      start = performance.now(),
      preview = latest.current;
    try {
      const photo = await camera.current.takePhoto({ flash: 'off' });
      setProcessing(true);
      const data = await NativeModules.Scanner.process(
        photo.path, blank?.original || '', blank?.starts || []
      );
      const result = {
        ...JSON.parse(data),
        page,
        mode,
        preview,
        at,
        width: photo.width,
        height: photo.height,
        ms: Math.round(performance.now() - start),
        firstFrameMs: firstFrameMs.current,
        frameLosses: frameLosses.current,
      };
      await commit(result);
    } catch {
      if (!mounted.current) return;
      lock.current = false;
      setBusy(false);
      setProcessing(false);
      setAuto(false);
      reset();
      setStatus('captureFailed');
    }
  }

  function analyze(frame: Probe & { sent: number; sampledAt: number; orientation: number }) {
    if (
      !mounted.current ||
      !live.current ||
      lock.current ||
      !ready ||
      !size.w ||
      !size.h ||
      frame.sent < acceptAfter.current ||
      Date.now() - frame.sent > captureTiming.maxFrameAgeMs
    )
      return;

    if (rotation.current !== frame.orientation) {
      gate.current = new Stability();
      drawn.current = [];
      rotation.current = frame.orientation;
    }
    lastFrame.current = Date.now();
    const p = project(frame, size.w, size.h, true);
    const ok = visible(p, size.w, size.h);
    const quality = p.length === 8 && !ok ? 'cropped' : frame.status;
    latest.current = quality;
    const fire = gate.current.update(
      quality === 'ok' ? p : [],
      frame.sampledAt,
      captureTiming.toleranceRatio * Math.min(size.w, size.h)
    );
    // Never draw a one-frame jump from the page onto a question.
    const confirming = quality === 'ok' && gate.current.count < 2;
    if (!ok) clearFrame(true);
    else if (!confirming && quality !== 'holding') {
      const jump = p.some((value, i) => Math.abs(value-(drawn.current[i] ?? value)) > .08*Math.min(size.w,size.h));
      drawn.current = p.map((value, i) =>
        jump ? value : .65 * value + .35 * (drawn.current[i] ?? value));
      if (quality === 'ok' && firstFrameMs.current === undefined && cameraStartedAt.current !== undefined)
        firstFrameMs.current = Math.max(0, Date.now()-cameraStartedAt.current);
    }
    setPoints(confirming ? [] : drawn.current);
    setStatus(confirming ? 'checking' : quality === 'ok' && auto ? 'still' : quality);
    if (auto && fire) void shoot('auto');
  }
  const callback = useRef(analyze);
  callback.current = analyze;
  useEffect(() => {
    const subscription = DeviceEventEmitter.addListener('paper:' + session, (raw: string) => {
      callback.current(JSON.parse(raw));
    });
    return () => subscription.remove();
  }, [session]);
  const processor = useFrameProcessor(
    (frame) => {
      'worklet';
      if (plugin) plugin.call(frame);
    },
    [plugin]
  );
  if (failed || !plugin)
    return (
      <View style={s.center}>
        <Text style={s.title}>Çekim tamamlanamadı</Text>
        <Text style={s.body}>
          Kamerayı ve boş alanı kontrol edin. Kaydedilen sayfalar korunuyor.
        </Text>
        <Button label="Sayfalara dön" onPress={cancel} />
      </View>
    );
  const good = status === 'ok' || status === 'still';
  const color = good ? '#59F1B1' : '#FFC065';
  return (
    <View style={{ flex: 1, backgroundColor: '#102D2D' }}>
      <View style={[s.row, { paddingHorizontal: 16, paddingVertical: 8 }]}>
        <Text style={[s.fill, { color: 'white', fontSize: 18, fontWeight: '700' }]}>
          {blank ? 'Öğrenci' : 'Şablon'} · Sayfa {page + 1}
        </Text>
        <Text style={{ color: '#D7F5ED' }}>Otomatik</Text>
        <Switch
          value={auto}
          disabled={busy}
          trackColor={{ true: '#27987B' }}
          onValueChange={(v) => {
            reset();
            setAuto(v);
          }}
        />
      </View>
      <View
        style={{ flex: 1, overflow: 'hidden' }}
        onLayout={({ nativeEvent: { layout } }) => {
          setSize({ w: layout.width, h: layout.height });
          reset();
        }}
      >
        <Camera
          ref={camera}
          device={device}
          format={format}
          style={StyleSheet.absoluteFill}
          isActive={active && !processing}
          photo
          photoQualityBalance="quality"
          outputOrientation="preview"
          pixelFormat="yuv"
          frameProcessor={processor}
          resizeMode="contain"
          androidPreviewViewType="texture-view"
          onInitialized={() => {
            cameraStartedAt.current ??= Date.now();
            setReady(true);
          }}
          onError={() => {
            if (!lock.current) setFailed(true);
          }}
        />
        <Svg style={StyleSheet.absoluteFill} width="100%" height="100%" pointerEvents="none">
          {points.length === 8 && (
            <Polygon
              points={points.join(' ')}
              stroke={color}
              strokeWidth={3}
              fill={color}
              fillOpacity={0.09}
              strokeLinejoin="round"
            />
          )}
        </Svg>
        <View
          style={{
            position: 'absolute',
            bottom: 10,
            alignSelf: fit ? 'flex-start' : 'center',
            maxWidth: fit ? '27%' : '96%',
            padding: 10,
            borderRadius: 14,
            backgroundColor: '#082321E6',
          }}
        >
          <Text style={{ color: 'white', fontWeight: '600' }}>
            {hint[busy ? 'saving' : status]}
          </Text>
        </View>
      </View>
      <View style={[s.row, { padding: 12 }]}>
        <View style={s.fill}>
          <Button label="İptal" muted disabled={busy} onPress={cancel} />
        </View>
        <Pressable
          disabled={!ready || busy}
          onPress={() => shoot('manual')}
          accessibilityRole="button"
          accessibilityLabel="Manuel çek"
          style={{
            width: 66,
            height: 66,
            borderRadius: 33,
            borderWidth: 4,
            borderColor: '#82CDBD',
            backgroundColor: busy ? '#597475' : 'white',
          }}
        />
        <Text style={[s.fill, { color: 'white', textAlign: 'center' }]}>Manuel çek</Text>
      </View>
    </View>
  );
}
