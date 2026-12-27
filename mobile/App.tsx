import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { useFonts } from 'expo-font';
import * as ImagePicker from 'expo-image-picker';
import * as Clipboard from 'expo-clipboard';
import * as Sharing from 'expo-sharing';
import * as FileSystem from 'expo-file-system/legacy';

import { analyze, ApiError, getHealth } from './src/api';
import {
  HISTORY_MAX,
  clearHistory,
  loadHistory,
  loadServerUrl,
  saveHistory,
  saveServerUrl,
} from './src/storage';
import { colors, radius, spacing, typeColor, rarityColor, statColor, readableOn } from './src/theme';
import type { AnalyzeMeta, HistoryItem, PetDexResult, ServerInfo } from './src/types';
import { DEFAULT_SERVER_URL } from './src/config';

interface SelectedImage {
  uri: string;
  dataUrl: string;
  name: string;
  size: number;
}

interface ResultState {
  data: PetDexResult;
  meta: AnalyzeMeta;
  imageUri: string | null;
}

interface ErrorState {
  message: string;
  details: string[];
}

const SAMPLES = [
  { name: 'dog_golden.jpg', label: 'Golden retriever' },
  { name: 'cat_ginger.jpg', label: 'Ginger cat' },
  { name: 'nepet_ui.png', label: 'Not a pet' },
];

const STATS = [
  { key: 'energy' as const, label: 'Energy' },
  { key: 'friendliness' as const, label: 'Friendliness' },
  { key: 'grooming' as const, label: 'Grooming' },
  { key: 'trainability' as const, label: 'Trainability' },
];

const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function bytesToBase64(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b1 = bytes[i];
    const b2 = bytes[i + 1];
    const b3 = bytes[i + 2];
    const triple = (b1 << 16) | ((b2 ?? 0) << 8) | (b3 ?? 0);
    out += BASE64_CHARS[(triple >> 18) & 63];
    out += BASE64_CHARS[(triple >> 12) & 63];
    out += b2 === undefined ? '=' : BASE64_CHARS[(triple >> 6) & 63];
    out += b3 === undefined ? '=' : BASE64_CHARS[triple & 63];
  }
  return out;
}

function mimeFor(name: string): string {
  const lower = name.toLowerCase();
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  return 'image/jpeg';
}

function cap(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function hashIndex(text: string): number {
  let h = 0;
  for (let i = 0; i < text.length; i += 1) h = (h * 31 + text.charCodeAt(i)) >>> 0;
  return (h % 999) + 1;
}

function indexLabel(result: PetDexResult): string {
  if (!result.is_pet_detected) return 'No. ---';
  return `No. ${String(hashIndex(result.primary_breed)).padStart(3, '0')}`;
}

async function uriToDataUrl(uri: string, mimeType?: string | null): Promise<string> {
  const base64 = await FileSystem.readAsStringAsync(uri, FileSystem.EncodingType.Base64);
  return `data:${mimeType || 'image/jpeg'};base64,${base64}`;
}

async function fetchDataUrl(url: string, mime: string): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Sample not found (${res.status})`);
  const bytes = new Uint8Array(await res.arrayBuffer());
  return `data:${mime};base64,${bytesToBase64(bytes)}`;
}

function formatDate(ts: number): string {
  try {
    return new Date(ts).toLocaleString();
  } catch {
    return new Date(ts).toISOString();
  }
}

function Pokeball({ size = 44 }: { size?: number }) {
  return (
    <View style={[styles.pokeball, { width: size, height: size, borderRadius: size / 2 }]}>
      <View style={[styles.pokeballBottom, { height: size / 2 }]} />
      <View
        style={[
          styles.pokeballButton,
          { width: size * 0.3, height: size * 0.3, borderRadius: size * 0.15 },
        ]}
      />
    </View>
  );
}

function StatBar({ label, value, color }: { label: string; value: number; color: string }) {
  const pct = Math.max(0, Math.min(100, value * 10));
  return (
    <View style={styles.stat}>
      <View style={styles.statTop}>
        <Text style={styles.statLabel}>{label}</Text>
        <Text style={styles.statValue}>{value}</Text>
      </View>
      <View style={styles.statTrack}>
        <View style={[styles.statFill, { width: `${pct}%`, backgroundColor: color }]} />
      </View>
    </View>
  );
}

function MatchRow({ breed, confidence }: { breed: string; confidence: number }) {
  return (
    <View style={styles.match}>
      <View style={styles.matchTop}>
        <Text style={styles.matchBreed}>{breed}</Text>
        <Text style={styles.matchConf}>{confidence}%</Text>
      </View>
      <View style={styles.matchTrack}>
        <View style={[styles.matchFill, { width: `${Math.max(0, Math.min(100, confidence))}%` }]} />
      </View>
    </View>
  );
}

function DexCard({
  result,
  meta,
  imageUri,
  onCopy,
  onShare,
  thumbSize = 112,
  wide = false,
}: {
  result: PetDexResult;
  meta: AnalyzeMeta;
  imageUri: string | null;
  onCopy: () => void;
  onShare: () => void;
  thumbSize?: number;
  wide?: boolean;
}) {
  const [rawOpen, setRawOpen] = useState(false);
  const isPet = result.is_pet_detected;
  const species = result.species;
  const type = typeColor(species);
  const rarity = rarityColor(result.rarity);
  const json = JSON.stringify(result, null, 2);

  return (
    <Sticker cardStyle={[styles.card, { borderTopWidth: 10, borderTopColor: type }]} radius={24} offset={8}>
      <View style={styles.dexTop}>
        <View style={[styles.thumb, { width: thumbSize, height: thumbSize }]}>
          {imageUri ? (
            <Image source={{ uri: imageUri }} style={styles.thumbImage} resizeMode="cover" />
          ) : (
            <Text style={[styles.thumbEmoji, { fontSize: Math.round(thumbSize * 0.3) }]}>🐾</Text>
          )}
        </View>
        <View style={styles.dexId}>
          <Text style={styles.dexNo}>{indexLabel(result)}</Text>
          <Text style={[styles.dexBreed, { fontSize: wide ? 30 : 26 }]}>{isPet ? result.primary_breed : 'No cat or dog detected'}</Text>
          <Text style={styles.dexSub}>
            {isPet ? `${cap(species)} · ${result.confidence}% confidence` : 'Outside scope · needs a retake'}
          </Text>
          <View style={styles.badges}>
            <Text style={[styles.badge, { backgroundColor: type, color: readableOn(type) }]}>{cap(species)}</Text>
            <Text style={[styles.badge, { backgroundColor: rarity, color: readableOn(rarity) }]}>{result.rarity}</Text>
            {isPet && result.is_pinoy_breed ? (
              <Text style={[styles.badge, { backgroundColor: colors.accentSoft, color: '#8a6d00' }]}>Pinoy breed</Text>
            ) : null}
            {isPet && result.is_mixed_breed ? (
              <Text style={[styles.badge, { backgroundColor: colors.goodSoft, color: '#14532d' }]}>Mixed breed</Text>
            ) : null}
            {!isPet ? (
              <Text style={[styles.badge, { backgroundColor: colors.badSoft, color: '#7f1d1d' }]}>needs a retake</Text>
            ) : null}
          </View>
        </View>
      </View>

      {isPet ? (
        <>
          <View style={styles.metaGrid}>
            <View style={styles.metaCell}>
              <Text style={styles.metaLabel}>Local name</Text>
              <Text style={[styles.metaValue, { fontSize: wide ? 16 : 15 }]}>{result.local_name || '—'}</Text>
            </View>
            <View style={styles.metaCell}>
              <Text style={styles.metaLabel}>Coat</Text>
              <Text style={[styles.metaValue, { fontSize: wide ? 16 : 15 }]}>{result.coat_type || '—'}</Text>
            </View>
            <View style={styles.metaCell}>
              <Text style={styles.metaLabel}>Breed mix</Text>
              <Text style={[styles.metaValue, { fontSize: wide ? 16 : 15 }]}>{result.is_mixed_breed ? 'Mixed' : 'Single breed'}</Text>
            </View>
            <View style={styles.metaCell}>
              <Text style={styles.metaLabel}>Species</Text>
              <Text style={[styles.metaValue, { fontSize: wide ? 16 : 15 }]}>{cap(species)}</Text>
            </View>
          </View>

          <View style={styles.confWrap}>
            <View style={styles.confLabel}>
              <Text style={styles.confTitle}>Breed confidence</Text>
              <Text style={styles.confValue}>{result.confidence}%</Text>
            </View>
            <View style={styles.confTrack}>
              <View
                style={[
                  styles.confFill,
                  {
                    width: `${Math.max(0, Math.min(100, result.confidence))}%`,
                    backgroundColor:
                      result.confidence < 50 ? colors.primary : result.confidence < 75 ? '#f2b705' : colors.good,
                  },
                ]}
              />
            </View>
          </View>

          <Text style={[styles.sectionTitle, { fontSize: wide ? 16 : 14 }]}>Base stats</Text>
          <View style={styles.statsGrid}>
            {STATS.map((s) => (
              <StatBar key={s.key} label={s.label} value={result.stats[s.key]} color={statColor(s.key)} />
            ))}
          </View>

          <Text style={[styles.sectionTitle, { fontSize: wide ? 16 : 14 }]}>Dex entry</Text>
          <Text style={[styles.dexEntry, { fontSize: wide ? 16 : 15 }]}>{result.dex_entry}</Text>

          <Text style={[styles.sectionTitle, { fontSize: wide ? 16 : 14 }]}>Quick care</Text>
          <View style={styles.care}>
            {result.quick_care.map((tip, i) => (
              <View key={i} style={styles.careItem}>
                <Text style={styles.careNum}>✓</Text>
                <Text style={[styles.careText, { fontSize: wide ? 15 : 14 }]}>{tip}</Text>
              </View>
            ))}
          </View>

          {result.matches.length > 0 ? (
            <>
              <Text style={[styles.sectionTitle, { fontSize: wide ? 16 : 14 }]}>Possible breeds</Text>
              <View style={styles.matchesBox}>
                {result.matches.map((m, i) => (
                  <MatchRow key={i} breed={m.breed} confidence={m.confidence} />
                ))}
              </View>
            </>
          ) : null}
        </>
      ) : (
        <View style={styles.retake}>
          <Text style={styles.retakeTitle}>Retake needed. </Text>
          <Text style={[styles.retakeText, { fontSize: wide ? 16 : 15 }]}>{result.retake_tip || 'Upload a clearer, brighter photo of the animal.'}</Text>
        </View>
      )}

      <Text style={styles.disclaimer}>{result.disclaimer || meta.disclaimer}</Text>

      <View style={styles.rawWrap}>
        <Pressable onPress={() => setRawOpen((v) => !v)} style={styles.rawSummary}>
          <Text style={styles.rawSummaryText}>Raw JSON (schema-validated)</Text>
          <Text style={styles.rawChevron}>{rawOpen ? '▴' : '▾'}</Text>
        </Pressable>
        {rawOpen ? (
          <View>
            <ScrollView style={styles.rawScroll} nestedScrollEnabled>
              <Text selectable style={styles.rawJson}>
                {json}
              </Text>
            </ScrollView>
            <View style={styles.rawActions}>
              <Pressable style={styles.actionBtn} onPress={onCopy}>
                <Text style={styles.actionText}>Copy JSON</Text>
              </Pressable>
              <Pressable style={styles.actionBtn} onPress={onShare}>
                <Text style={styles.actionText}>Share / Save .json</Text>
              </Pressable>
            </View>
          </View>
        ) : null}
      </View>

      <Text style={styles.statusLine}>
        analyzed in {(meta.ms / 1000).toFixed(1)}s · {meta.model} · {meta.attempts} attempt(s)
      </Text>
    </Sticker>
  );
}

function Sticker({ children, cardStyle, radius = 24, offset = 6 }: { children: ReactNode; cardStyle: StyleProp<ViewStyle>; radius?: number; offset?: number }) {
  return (
    <View style={styles.stickerWrap}>
      <View style={[StyleSheet.absoluteFill, styles.stickerShadow, { top: offset, left: offset, borderRadius: radius, backgroundColor: colors.ink }]} />
      <View style={cardStyle}>{children}</View>
    </View>
  );
}

function StickerButton({ children, onPress, disabled, style }: { children: ReactNode; onPress: () => void; disabled?: boolean; style?: StyleProp<ViewStyle> }) {
  const [pressed, setPressed] = useState(false);
  const offset = pressed ? 2 : 6;
  return (
    <View style={styles.stickerBtnWrap}>
      <View style={[StyleSheet.absoluteFill, styles.stickerBtnShadow, { top: offset, left: offset, borderRadius: 18, backgroundColor: colors.ink }]} />
      <Pressable
        onPressIn={() => setPressed(true)}
        onPressOut={() => setPressed(false)}
        disabled={disabled}
        onPress={onPress}
        style={({ pressed: isPressed }) => [style, isPressed && styles.btnPressed]}
      >
        {children}
      </Pressable>
    </View>
  );
}

function makeHistoryItem(data: PetDexResult, meta: AnalyzeMeta): HistoryItem {
  return { ts: Date.now(), data, meta };
}

export default function App() {
  const [serverUrl, setServerUrl] = useState(DEFAULT_SERVER_URL);
  const [serverDraft, setServerDraft] = useState(DEFAULT_SERVER_URL);
  const [image, setImage] = useState<SelectedImage | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ResultState | null>(null);
  const [error, setError] = useState<ErrorState | null>(null);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [health, setHealth] = useState<ServerInfo | null>(null);
  const [status, setStatus] = useState<{ text: string; kind: 'ok' | 'bad' | 'busy' } | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const mounted = useRef(true);
  const serverUrlRef = useRef(serverUrl);
  const [fontsLoaded, fontError] = useFonts({ Baloo_2: require('./assets/fonts/Baloo2.ttf') });
  useEffect(() => {
    serverUrlRef.current = serverUrl;
  }, [serverUrl]);
  const { width } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const isTablet = width >= 600;
  const isWide = width >= 768;
  const titleSize = isTablet ? 40 : 34;
  const previewHeight = isTablet ? 320 : 260;

  async function refreshHealth(url: string) {
    const info = await getHealth(url);
    if (!mounted.current) return;
    setHealth(info);
  }

  useEffect(() => {
    mounted.current = true;
    void (async () => {
      const [savedHistory, savedUrl] = await Promise.all([loadHistory(), loadServerUrl()]);
      if (!mounted.current) return;
      setHistory(savedHistory);
      setServerUrl(savedUrl);
      setServerDraft(savedUrl);
      void refreshHealth(savedUrl);
    })();
    const interval = setInterval(() => void refreshHealth(serverUrlRef.current), 30000);
    return () => {
      mounted.current = false;
      clearInterval(interval);
    };
  }, []);

  function showError(message: string, details: string[] = []) {
    setError({ message, details: details.filter((d) => d && d.length > 0) });
  }

  function clearSelection() {
    setImage(null);
    setResult(null);
    setError(null);
    setStatus(null);
  }

  async function setSelected(uri: string, mimeType: string | null | undefined, name: string, size: number) {
    try {
      const dataUrl = await uriToDataUrl(uri, mimeType);
      setImage({ uri, dataUrl, name, size });
      setResult(null);
      setError(null);
      setStatus(null);
    } catch (err) {
      showError('Could not read that image.', [String(err)]);
    }
  }

  async function pickFromLibrary() {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      showError('Photo library permission is needed to choose a pet photo.');
      return;
    }
    const picked = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      allowsEditing: false,
      quality: 1,
    });
    if (picked.canceled) return;
    const asset = picked.assets?.[0];
    if (!asset) return;
    await setSelected(asset.uri, asset.mimeType, asset.fileName ?? 'photo', asset.fileSize ?? 0);
  }

  async function pickFromCamera() {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      showError('Camera permission is needed to take a pet photo.');
      return;
    }
    const picked = await ImagePicker.launchCameraAsync({ quality: 1 });
    if (picked.canceled) return;
    const asset = picked.assets?.[0];
    if (!asset) return;
    await setSelected(asset.uri, asset.mimeType, asset.fileName ?? 'photo', asset.fileSize ?? 0);
  }

  async function loadSample(name: string, label: string) {
    setBusy(true);
    setError(null);
    setStatus({ text: `loading sample: ${label}…`, kind: 'busy' });
    try {
      const dataUrl = await fetchDataUrl(`${serverUrlRef.current}/samples/${name}`, mimeFor(name));
      setImage({ uri: dataUrl, dataUrl, name, size: 0 });
      await runAnalysis(dataUrl, name, dataUrl);
    } catch (err) {
      const apiErr = err instanceof ApiError ? err : new ApiError('Could not load that sample.', [String(err)]);
      showError(apiErr.message, apiErr.details);
      setStatus({ text: 'sample failed', kind: 'bad' });
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  async function handleAnalyze() {
    if (!image?.dataUrl || busy) return;
    await runAnalysis(image.dataUrl, image.name, image.uri);
  }

  async function runAnalysis(dataUrl: string, name: string, imageUriOverride?: string) {
    setBusy(true);
    setError(null);
    setStatus({ text: 'reading the photo with the local vision model…', kind: 'busy' });
    try {
      const res = await analyze(serverUrlRef.current, dataUrl);
      const item = makeHistoryItem(res.data, res.meta);
      const next = [item, ...history].slice(0, HISTORY_MAX);
      setHistory(next);
      await saveHistory(next);
      setResult({ data: res.data, meta: res.meta, imageUri: imageUriOverride ?? image?.uri ?? null });
      setStatus({
        text: `analyzed in ${(res.meta.ms / 1000).toFixed(1)}s · ${res.meta.model} · ${res.meta.attempts} attempt(s)`,
        kind: 'ok',
      });
    } catch (err) {
      const apiErr = err instanceof ApiError ? err : new ApiError('Analysis failed.', [String(err)]);
      showError(apiErr.message, apiErr.details);
      setStatus({ text: 'analysis failed', kind: 'bad' });
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  async function copyJson() {
    if (!result) return;
    try {
      await Clipboard.setStringAsync(JSON.stringify(result.data, null, 2));
      setStatus({ text: 'JSON copied to clipboard', kind: 'ok' });
    } catch {
      setStatus({ text: 'Copy failed', kind: 'bad' });
    }
  }

  async function shareJson() {
    if (!result) return;
    try {
      const uri = `${FileSystem.cacheDirectory}petdex-${Date.now()}.json`;
      await FileSystem.writeAsStringAsync(uri, JSON.stringify(result.data, null, 2));
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(uri, { mimeType: 'application/json', dialogTitle: 'Share PetDex JSON' });
      } else {
        await Clipboard.setStringAsync(JSON.stringify(result.data, null, 2));
        Alert.alert('Sharing is unavailable', 'The JSON was copied to the clipboard instead.');
      }
    } catch (err) {
      Alert.alert('Could not share', String(err));
    }
  }

  async function saveServer() {
    const url = serverDraft.trim().replace(/\/+$/, '');
    if (!url) {
      showError('Enter a server URL.');
      return;
    }
    await saveServerUrl(url);
    setServerUrl(url);
    setServerDraft(url);
    setSettingsOpen(false);
    setStatus({ text: `server set to ${url}`, kind: 'ok' });
    await refreshHealth(url);
  }

  async function testServer() {
    const url = serverDraft.trim().replace(/\/+$/, '');
    setStatus({ text: `checking ${url}…`, kind: 'busy' });
    const info = await getHealth(url);
    if (!info) {
      setStatus({ text: `${url} unreachable`, kind: 'bad' });
      showError("Can't reach the PetDex server at that URL.", [
        'Start it with npm start on your PC and check the IP/port.',
      ]);
      return;
    }
    setStatus({ text: `${url} OK · ${info.model}`, kind: 'ok' });
  }

  function healthText(): { text: string; style: 'ok' | 'warn' | 'bad' } {
    if (!health) return { text: 'server unreachable', style: 'bad' };
    if (!health.ollama) return { text: 'vision engine offline — start Ollama', style: 'bad' };
    if (!health.modelInstalled) return { text: `model "${health.model}" not installed`, style: 'warn' };
    return { text: `local vision · ${health.model}`, style: 'ok' };
  }

  const pill = healthText();

  if (!fontsLoaded && !fontError) {
    return (
      <View style={styles.loading}>
        <Pokeball size={72} />
        <Text style={styles.loadingText}>Loading PetDex…</Text>
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <StatusBar style="dark" />
      <ScrollView
        contentContainerStyle={{
          paddingTop: insets.top + 12,
          paddingBottom: insets.bottom + 32,
          paddingHorizontal: isTablet ? 24 : 16,
        }}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        <View style={[styles.content, { maxWidth: isTablet ? 1100 : 560 }]}>
        <Sticker cardStyle={styles.headerCard} radius={26} offset={6}>
          <View style={styles.headerRow}>
            <Pokeball size={isTablet ? 72 : 64} />
            <View style={styles.headerText}>
              <Text style={[styles.title, { fontSize: titleSize, lineHeight: titleSize + 6 }]}>
                Pet<Text style={[styles.titleDex, { fontSize: titleSize, lineHeight: titleSize + 6 }]}>Dex</Text>
              </Text>
              <Text style={styles.tagline}>PetDex · identify the pet</Text>
            </View>
          </View>
          <View style={[styles.pill, pillStyle(pill.style)]}>
            <Text style={styles.pillText}>{pill.text}</Text>
          </View>
        </Sticker>

        {status ? (
          <View style={[styles.statusBar, statusKind(status.kind)]}>
            <Text style={styles.statusText}>{status.text}</Text>
          </View>
        ) : null}

        {error ? (
          <View style={styles.errorCard}>
            <Text style={styles.errorTitle}>{error.message}</Text>
            {error.details.length > 0 ? (
              <View style={styles.errorList}>
                {error.details.map((d, i) => (
                  <Text key={i} style={styles.errorDetail}>
                    • {d}
                  </Text>
                ))}
              </View>
            ) : null}
          </View>
        ) : null}

        <View style={[styles.mainRow, isWide && styles.mainRowWide]}>
          <View style={[styles.section, isWide && styles.sectionFlex]}>
            <Text style={[styles.step, { fontSize: isTablet ? 16 : 14 }]}>1. Add a photo</Text>
          <View style={styles.dropzone}>
            {image ? (
              <Image source={{ uri: image.uri }} style={[styles.preview, { height: previewHeight }]} resizeMode="cover" />
            ) : (
              <View style={styles.dzEmpty}>
                <Text style={styles.dzIcon}>🐾</Text>
                <Text style={[styles.dzTitle, { fontSize: isTablet ? 24 : 20 }]}>Drop a photo here</Text>
                <Text style={styles.dzSub}>or use the buttons below · from your library or camera</Text>
              </View>
            )}
          </View>
          <View style={styles.row}>
            <StickerButton
              style={[styles.btn, styles.secondary, (!image || busy) && styles.disabled]}
              onPress={pickFromLibrary}
              disabled={!image || busy}
            >
              <Text style={styles.btnText}>{image ? 'Change photo' : 'Choose photo'}</Text>
            </StickerButton>
            <StickerButton
              style={[styles.btn, styles.ghost, (!image || busy) && styles.disabled]}
              onPress={pickFromCamera}
              disabled={!image || busy}
            >
              <Text style={styles.ghostText}>Camera</Text>
            </StickerButton>
          </View>
          <View style={styles.row}>
            <StickerButton
              style={[styles.btn, styles.primary, (!image || busy) && styles.disabled]}
              onPress={handleAnalyze}
              disabled={!image || busy}
            >
              {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>{busy ? 'Analyzing…' : 'Analyze with PetDex'}</Text>}
            </StickerButton>
            <StickerButton
              style={[styles.btn, styles.ghost, (!image || busy) && styles.disabled]}
              onPress={clearSelection}
              disabled={!image || busy}
            >
              <Text style={styles.ghostText}>Clear</Text>
            </StickerButton>
          </View>

          <View style={styles.samples}>
            <Text style={styles.mutedSmall}>Try a sample:</Text>
            {SAMPLES.map((s) => (
              <Pressable
                key={s.name}
                style={[styles.chip, busy && styles.disabled]}
                disabled={busy}
                onPress={() => void loadSample(s.name, s.label)}
              >
                <Text style={styles.chipText}>{s.label}</Text>
              </Pressable>
            ))}
          </View>

          <Text style={styles.hint}>
            {image
              ? `${image.name} · ${Math.round(image.size / 1024)} KB · ready to analyze`
              : 'JPG, PNG, WEBP or GIF · up to 12 MB. Analysis runs on your PC.'}
          </Text>
        </View>

        <View style={[styles.section, isWide && styles.sectionFlex]}>
          <View style={styles.resultHead}>
            <Text style={[styles.step, { fontSize: isTablet ? 16 : 14 }]}>2. The dex entry</Text>
          </View>
          {!result ? (
            <View style={styles.empty}>
              <Pokeball size={64} />
              <Text style={[styles.emptyTitle, { fontSize: isTablet ? 24 : 20 }]}>No photo yet.</Text>
              <Text style={styles.mutedSmall}>
                Your breed estimate, care tips and PetDex-style entry will appear here.
              </Text>
            </View>
          ) : (
            <DexCard
              result={result.data}
              meta={result.meta}
              imageUri={result.imageUri}
              onCopy={() => void copyJson()}
              onShare={() => void shareJson()}
              thumbSize={isTablet ? 136 : 112}
              wide={isTablet}
            />
          )}
        </View>
        </View>

        <View style={styles.section}>
          <View style={styles.historyHead}>
            <Text style={[styles.h3, { fontSize: isTablet ? 24 : 20 }]}>Recent analyses</Text>
            {history.length > 0 ? (
              <Pressable
                style={styles.tinyBtn}
                onPress={async () => {
                  await clearHistory();
                  setHistory([]);
                }}
              >
                <Text style={styles.tinyText}>Clear</Text>
              </Pressable>
            ) : null}
          </View>
          {history.length === 0 ? (
            <Text style={styles.mutedSmall}>No analyses yet.</Text>
          ) : (
            <View style={styles.historyList}>
              {history.map((item) => (
                <Pressable
                  key={`${item.ts}-${item.data.primary_breed}`}
                  style={[styles.historyItem, { borderLeftColor: typeColor(item.data.species) }]}
                  onPress={() => {
                    setResult({ data: item.data, meta: item.meta, imageUri: null });
                    setError(null);
                    setStatus({ text: 'restored from history', kind: 'ok' });
                  }}
                >
                  <View style={styles.historyTop}>
                    <Text style={styles.historyBreed}>{item.data.primary_breed || 'Unknown'}</Text>
                    <Text style={[styles.historyMeta, { color: typeColor(item.data.species) }]}>
                      {cap(item.data.species)} · {item.data.confidence ?? 0}%
                    </Text>
                  </View>
                  <View style={styles.historySub}>
                    <Text style={styles.historyDate}>{formatDate(item.ts)}</Text>
                    {item.data.is_pet_detected === false ? (
                      <Text style={styles.historyRetake}>retake needed</Text>
                    ) : null}
                  </View>
                </Pressable>
              ))}
            </View>
          )}
        </View>

        <View style={styles.section}>
          <Pressable style={styles.settingsHead} onPress={() => setSettingsOpen((v) => !v)}>
            <Text style={[styles.h3, { fontSize: isTablet ? 24 : 20 }]}>Server</Text>
            <Text style={styles.mutedSmall}>{settingsOpen ? 'hide' : 'change'}</Text>
          </Pressable>
          {settingsOpen ? (
            <View style={styles.settingsBody}>
              <TextInput
                style={styles.input}
                value={serverDraft}
                onChangeText={setServerDraft}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="url"
                placeholder="http://192.168.1.17:8099"
              />
              <View style={styles.row}>
                <StickerButton style={[styles.btn, styles.primary]} onPress={() => void saveServer()}>
                  <Text style={styles.btnText}>Save</Text>
                </StickerButton>
                <StickerButton style={[styles.btn, styles.ghost]} onPress={() => void testServer()}>
                  <Text style={styles.ghostText}>Test</Text>
                </StickerButton>
              </View>
              <Text style={styles.mutedSmall}>
                Use your PC&apos;s LAN IPv4 (not the VirtualBox 192.168.56.1) and keep the phone on the same Wi-Fi.
                The server must listen on 0.0.0.0:8099.
              </Text>
            </View>
          ) : null}
        </View>

        <View style={styles.section}>
          <Text style={[styles.h3, { fontSize: isTablet ? 24 : 20 }]}>How it works</Text>
          <View style={styles.tightList}>
            <Text style={styles.tightItem}>
              • The model is forced to emit JSON (format=json), then a local schema validator re-checks every
              field — types, enums, 0–100 confidence, 1–10 stats, exactly 3 care tips, ≤3 matches.
            </Text>
            <Text style={styles.tightItem}>
              • Invalid output is retried once with the validator&apos;s errors fed back; if it still fails, the
              app shows the error instead of inventing an entry.
            </Text>
            <Text style={styles.tightItem}>
              • Filipino breeds are named explicitly (Aspin, Puspin, Aso ng Gubat) with is_pinoy_breed and a coat
              nickname in coat_type.
            </Text>
            <Text style={styles.tightItem}>
              • Model text is rendered as plain text only — never as markup — so output can&apos;t inject UI.
            </Text>
          </View>
        </View>

        <Text style={styles.footerDisclaimer}>
          AI breed identification is a visual estimate for fun and reference, not a DNA test or veterinary advice.
        </Text>
        <Text style={styles.mutedSmall}>
          PetDex AI · local-first · the photo is sent to your PC&apos;s server, which calls the local Ollama model.
        </Text>
        </View>
      </ScrollView>
    </View>
  );
}

function pillStyle(style: 'ok' | 'warn' | 'bad') {
  if (style === 'ok') return styles.pillOk;
  if (style === 'warn') return styles.pillWarn;
  return styles.pillBad;
}

function statusKind(kind: 'ok' | 'bad' | 'busy') {
  if (kind === 'ok') return styles.statusOk;
  if (kind === 'bad') return styles.statusBad;
  return styles.statusBusy;
}

const styles = StyleSheet.create({
  root: { flex: 1, width: '100%', alignSelf: 'center', backgroundColor: colors.bg },
  content: { width: '100%', alignSelf: 'center', gap: spacing.md },
  mainRow: { flexDirection: 'column', gap: spacing.md },
  mainRowWide: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.md },
  sectionFlex: { flex: 1, minWidth: 0 },
  loading: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg, gap: 12 },
  loadingText: { fontFamily: 'Baloo_2', fontSize: 20, fontWeight: '800', color: colors.text },

  stickerWrap: { position: 'relative' },
  stickerShadow: { position: 'absolute', right: 0, bottom: 0 },
  stickerBtnWrap: { position: 'relative', flex: 1 },
  stickerBtnShadow: { position: 'absolute', right: 0, bottom: 0 },
  btnPressed: { transform: [{ scale: 0.98 }] },

  headerCard: {
    backgroundColor: colors.card,
    borderWidth: 4,
    borderColor: colors.ink,
    borderRadius: 26,
    padding: 20,
    gap: 12,
  },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  headerText: { flex: 1 },
  title: { fontFamily: 'Baloo_2', fontSize: 34, fontWeight: '800', letterSpacing: -0.5, color: colors.text, lineHeight: 40 },
  titleDex: {
    fontFamily: 'Baloo_2',
    fontSize: 34,
    fontWeight: '800',
    lineHeight: 40,
    color: colors.text,
    backgroundColor: colors.yellow,
    borderWidth: 3,
    borderColor: colors.ink,
    borderRadius: 10,
    paddingHorizontal: 8,
  },
  tagline: { fontFamily: 'Baloo_2', fontSize: 14, color: colors.muted, marginTop: 2 },
  pill: {
    alignSelf: 'flex-start',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radius.pill,
    overflow: 'hidden',
    borderWidth: 3,
    borderColor: colors.ink,
    backgroundColor: colors.card,
  },
  pillOk: { backgroundColor: colors.goodSoft },
  pillWarn: { backgroundColor: colors.accentSoft },
  pillBad: { backgroundColor: colors.badSoft },
  pillText: { fontFamily: 'Baloo_2', fontSize: 13, fontWeight: '900', color: colors.text },

  section: {
    gap: spacing.sm,
    backgroundColor: colors.card,
    padding: 20,
    borderRadius: 26,
    borderWidth: 4,
    borderColor: colors.ink,
    shadowColor: colors.shadow,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.9,
    shadowRadius: 6,
    elevation: 5,
  },
  step: {
    fontFamily: 'Baloo_2',
    alignSelf: 'flex-start',
    backgroundColor: colors.yellow,
    color: colors.text,
    borderWidth: 3,
    borderColor: colors.ink,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 8,
    fontSize: 14,
    fontWeight: '900',
    letterSpacing: 1,
    textTransform: 'uppercase',
    overflow: 'hidden',
  },
  h3: { fontFamily: 'Baloo_2', fontSize: 20, fontWeight: '900', color: colors.text },

  dropzone: {
    borderRadius: 22,
    backgroundColor: colors.yellowSoft,
    borderWidth: 4,
    borderColor: colors.ink,
    overflow: 'hidden',
    minHeight: 200,
    alignItems: 'center',
    justifyContent: 'center',
  },
  dzEmpty: { alignItems: 'center', gap: spacing.xs, padding: spacing.lg },
  dzIcon: { fontFamily: 'Baloo_2', fontSize: 48 },
  dzTitle: { fontFamily: 'Baloo_2', fontSize: 20, fontWeight: '900', color: colors.text },
  dzSub: { fontFamily: 'Baloo_2', fontSize: 13, color: colors.muted, textAlign: 'center' },
  preview: { width: '100%', height: 260, backgroundColor: '#ffffff', borderWidth: 4, borderColor: colors.ink, borderRadius: 20, overflow: 'hidden' },

  row: { flexDirection: 'row', gap: spacing.sm },
  btn: {
    flex: 1,
    paddingVertical: 15,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 52,
    borderWidth: 4,
    borderColor: colors.ink,
  },
  primary: { backgroundColor: colors.primary },
  secondary: { backgroundColor: colors.secondary },
  ghost: { backgroundColor: colors.card },
  disabled: { opacity: 0.5 },
  btnText: { fontFamily: 'Baloo_2', color: '#ffffff', fontWeight: '900', fontSize: 15 },
  ghostText: { fontFamily: 'Baloo_2', color: colors.text, fontWeight: '900', fontSize: 15 },

  samples: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: radius.pill,
    backgroundColor: colors.card,
    borderWidth: 3,
    borderColor: colors.ink,
    elevation: 3,
    shadowColor: colors.shadow,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.8,
    shadowRadius: 3,
  },
  chipText: { fontFamily: 'Baloo_2', fontSize: 13, fontWeight: '900', color: colors.text },
  hint: { fontFamily: 'Baloo_2', fontSize: 12.5, color: colors.muted },

  statusBar: { paddingHorizontal: spacing.md, paddingVertical: 12, borderRadius: 16, borderWidth: 3, borderColor: colors.ink },
  statusOk: { backgroundColor: colors.goodSoft, borderColor: colors.good },
  statusBad: { backgroundColor: colors.badSoft, borderColor: colors.primary },
  statusBusy: { backgroundColor: colors.accentSoft, borderColor: colors.accent },
  statusText: { fontFamily: 'Baloo_2', fontSize: 13.5, fontWeight: '900', color: colors.text },
  errorCard: {
    backgroundColor: colors.badSoft,
    borderWidth: 4,
    borderColor: colors.primary,
    padding: spacing.md,
    borderRadius: 18,
    gap: spacing.xs,
  },
  errorTitle: { fontFamily: 'Baloo_2', fontSize: 16, fontWeight: '900', color: '#7f1d1d' },
  errorList: { gap: 2 },
  errorDetail: { fontFamily: 'Baloo_2', fontSize: 12.5, color: colors.text },

  resultHead: { gap: spacing.xs },
  empty: {
    alignItems: 'center',
    gap: spacing.xs,
    padding: 28,
    backgroundColor: colors.yellowSoft,
    borderRadius: 22,
    borderWidth: 4,
    borderColor: colors.ink,
  },
  emptyTitle: { fontFamily: 'Baloo_2', fontSize: 20, fontWeight: '900', color: colors.text },
  mutedSmall: { fontFamily: 'Baloo_2', fontSize: 13, color: colors.muted, lineHeight: 19 },

  card: {
    gap: spacing.md,
    backgroundColor: colors.card,
    borderWidth: 4,
    borderColor: colors.ink,
    borderRadius: 24,
    padding: 20,
  },
  dexTop: { flexDirection: 'row', gap: spacing.md },
  thumb: {
    width: 112,
    height: 112,
    borderRadius: 18,
    backgroundColor: '#ffffff',
    borderWidth: 4,
    borderColor: colors.ink,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  thumbImage: { width: '100%', height: '100%' },
  thumbEmoji: { fontFamily: 'Baloo_2', fontSize: 34 },
  dexId: { flex: 1, gap: spacing.xs },
  dexNo: {
    fontFamily: 'Baloo_2',
    alignSelf: 'flex-start',
    backgroundColor: colors.yellow,
    color: colors.text,
    borderWidth: 3,
    borderColor: colors.ink,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 4,
    fontSize: 12,
    fontWeight: '900',
    letterSpacing: 1,
    overflow: 'hidden',
  },
  dexBreed: { fontFamily: 'Baloo_2', fontSize: 26, fontWeight: '900', color: colors.text },
  dexSub: { fontFamily: 'Baloo_2', fontSize: 13, color: colors.muted, fontWeight: '600' },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
  badge: {
    fontFamily: 'Baloo_2',
    fontSize: 12,
    fontWeight: '900',
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.pill,
    overflow: 'hidden',
    borderWidth: 3,
    borderColor: colors.ink,
    color: '#ffffff',
  },
  metaGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  metaCell: {
    width: '48%',
    backgroundColor: '#ffffff',
    borderRadius: 16,
    padding: 14,
    gap: 4,
    borderWidth: 4,
    borderColor: colors.ink,
  },
  metaLabel: { fontFamily: 'Baloo_2', fontSize: 10, color: colors.muted, fontWeight: '900', textTransform: 'uppercase', letterSpacing: 0.5 },
  metaValue: { fontFamily: 'Baloo_2', fontSize: 15, fontWeight: '900', color: colors.text },
  confWrap: { gap: spacing.xs },
  confLabel: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  confTitle: { fontFamily: 'Baloo_2', fontSize: 15, fontWeight: '900', color: colors.text },
  confValue: { fontFamily: 'Baloo_2', fontSize: 16, fontWeight: '900', color: colors.text },
  confTrack: { height: 18, borderRadius: radius.pill, backgroundColor: colors.track, overflow: 'hidden', borderWidth: 4, borderColor: colors.ink },
  confFill: { height: '100%', borderRadius: radius.pill },
  statsGrid: { gap: spacing.sm },
  stat: { gap: 6 },
  statTop: { flexDirection: 'row', justifyContent: 'space-between' },
  statLabel: { fontFamily: 'Baloo_2', fontSize: 13, color: colors.muted, fontWeight: '800' },
  statValue: { fontFamily: 'Baloo_2', fontSize: 13, color: colors.text, fontWeight: '900' },
  statTrack: { height: 18, borderRadius: radius.pill, backgroundColor: colors.track, overflow: 'hidden', borderWidth: 4, borderColor: colors.ink },
  statFill: { height: '100%', borderRadius: radius.pill },
  sectionTitle: {
    fontFamily: 'Baloo_2',
    alignSelf: 'flex-start',
    backgroundColor: colors.yellow,
    color: colors.text,
    borderWidth: 3,
    borderColor: colors.ink,
    borderRadius: 10,
    paddingHorizontal: 10,
    paddingVertical: 2,
    fontSize: 14,
    fontWeight: '900',
    letterSpacing: 0.5,
    textTransform: 'uppercase',
    overflow: 'hidden',
  },
  dexEntry: {
    fontFamily: 'Baloo_2',
    fontSize: 15,
    lineHeight: 22,
    color: colors.ink2,
    backgroundColor: '#fffbea',
    borderWidth: 3,
    borderColor: '#fde68a',
    borderRadius: 16,
    padding: 14,
  },
  care: {
    gap: spacing.sm,
    backgroundColor: '#f0fdf4',
    borderWidth: 3,
    borderColor: '#86efac',
    borderRadius: 18,
    padding: 14,
  },
  careItem: { flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-start' },
  careNum: {
    fontFamily: 'Baloo_2',
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: colors.good,
    color: '#ffffff',
    textAlign: 'center',
    lineHeight: 26,
    fontSize: 15,
    fontWeight: '900',
    borderWidth: 3,
    borderColor: colors.ink,
  },
  careText: { fontFamily: 'Baloo_2', flex: 1, fontSize: 14, lineHeight: 20, color: colors.text },
  match: { gap: 8 },
  matchTop: { flexDirection: 'row', justifyContent: 'space-between' },
  matchBreed: { fontFamily: 'Baloo_2', fontSize: 14, fontWeight: '900', color: colors.text },
  matchConf: { fontFamily: 'Baloo_2', fontSize: 13, color: colors.muted, fontWeight: '900' },
  matchTrack: { height: 18, borderRadius: radius.pill, backgroundColor: colors.track, overflow: 'hidden', borderWidth: 4, borderColor: colors.ink },
  matchFill: { height: '100%', backgroundColor: colors.secondary, borderRadius: radius.pill },
  matchesBox: {
    backgroundColor: '#eff6ff',
    borderWidth: 3,
    borderColor: '#93c5fd',
    borderRadius: 18,
    padding: 14,
    gap: 14,
  },
  retake: {
    backgroundColor: colors.accentSoft,
    borderRadius: 18,
    padding: spacing.md,
    gap: spacing.xs,
    borderWidth: 4,
    borderColor: '#f59e0b',
    borderLeftWidth: 10,
  },
  retakeTitle: { fontFamily: 'Baloo_2', fontSize: 16, fontWeight: '900', color: '#92400e' },
  retakeText: { fontFamily: 'Baloo_2', fontSize: 15, lineHeight: 22, color: colors.text },
  disclaimer: {
    fontFamily: 'Baloo_2',
    fontSize: 11.5,
    lineHeight: 17,
    color: colors.muted,
    borderTopWidth: 4,
    borderTopColor: '#cbd5e1',
    paddingTop: spacing.sm,
  },
  rawWrap: { gap: spacing.sm, borderTopWidth: 4, borderTopColor: colors.borderSoft, paddingTop: spacing.sm },
  rawSummary: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#eef2ff',
    borderWidth: 3,
    borderColor: colors.ink,
    borderRadius: 12,
    paddingVertical: 10,
    paddingHorizontal: 12,
  },
  rawSummaryText: { fontFamily: 'Baloo_2', fontSize: 13.5, fontWeight: '900', color: colors.secondaryDark },
  rawChevron: { fontFamily: 'Baloo_2', fontSize: 16, fontWeight: '900', color: colors.muted },
  rawScroll: { maxHeight: 240, backgroundColor: '#0f172a', borderRadius: 12, padding: 12 },
  rawJson: { fontSize: 11.5, lineHeight: 17, color: '#e2e8f0', fontFamily: 'monospace' },
  rawActions: { flexDirection: 'row', gap: spacing.sm },
  actionBtn: {
    flex: 1,
    paddingVertical: 12,
    borderRadius: 12,
    backgroundColor: colors.card,
    borderWidth: 3,
    borderColor: colors.ink,
    alignItems: 'center',
  },
  actionText: { fontFamily: 'Baloo_2', fontSize: 13, fontWeight: '900', color: colors.text },
  statusLine: { fontFamily: 'Baloo_2', fontSize: 11.5, color: colors.muted },

  historyHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  tinyBtn: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: radius.pill,
    backgroundColor: colors.card,
    borderWidth: 3,
    borderColor: colors.ink,
  },
  tinyText: { fontFamily: 'Baloo_2', fontSize: 13, fontWeight: '900', color: colors.text },
  historyList: { gap: spacing.sm },
  historyItem: {
    padding: 14,
    borderRadius: 18,
    backgroundColor: '#ffffff',
    borderWidth: 4,
    borderColor: colors.ink,
    borderLeftWidth: 12,
    gap: 4,
    elevation: 3,
    shadowColor: colors.shadow,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.8,
    shadowRadius: 3,
  },
  historyTop: { flexDirection: 'row', justifyContent: 'space-between' },
  historyBreed: { fontFamily: 'Baloo_2', fontSize: 16, fontWeight: '900', color: colors.text },
  historyMeta: { fontFamily: 'Baloo_2', fontSize: 13, color: colors.muted, fontWeight: '800' },
  historySub: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm },
  historyDate: { fontFamily: 'Baloo_2', fontSize: 12, color: colors.muted },
  historyRetake: { fontFamily: 'Baloo_2', fontSize: 12, color: '#8a6d00', fontWeight: '900' },
  settingsHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  settingsBody: { gap: spacing.sm },
  input: {
    fontFamily: 'Baloo_2',
    borderWidth: 3,
    borderColor: colors.ink,
    borderRadius: 12,
    paddingHorizontal: spacing.sm,
    paddingVertical: 12,
    fontSize: 15,
    color: colors.text,
    backgroundColor: colors.card,
  },
  tightList: { gap: spacing.xs },
  tightItem: { fontFamily: 'Baloo_2', fontSize: 13, lineHeight: 20, color: colors.text },
  footerDisclaimer: {
    fontFamily: 'Baloo_2',
    fontSize: 12,
    lineHeight: 18,
    color: colors.muted,
    textAlign: 'center',
    marginTop: spacing.sm,
  },
  pokeball: {
    backgroundColor: colors.primary,
    borderWidth: 4,
    borderColor: colors.ink,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pokeballBottom: { position: 'absolute', bottom: 0, left: 0, right: 0, backgroundColor: '#ffffff' },
  pokeballButton: {
    position: 'absolute',
    backgroundColor: '#ffffff',
    borderWidth: 4,
    borderColor: colors.ink,
  },
});