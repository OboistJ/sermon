import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import {
  SafeAreaProvider,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import Slider from '@react-native-community/slider';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  useAudioPlayer,
  useAudioPlayerStatus,
  setAudioModeAsync,
} from 'expo-audio';

// 색상 팔레트 (밝은 화이트 테마)
const C = {
  bg: '#f2f3fb',
  card: '#ffffff',
  accent: '#5b6ef5',
  accent2: '#8b5cf6',
  gold: '#f5a524',
  text: '#1d1d2b',
  sub: '#9aa0b4',
  new: '#ff4d6d',
  chipBlue: '#eef0ff',
  chipGold: '#fff5e6',
  line: '#eceef6',
};
const GRAD = [C.accent, C.accent2];

// 폰의 글자크기 설정과 상관없이 항상 같은 비율로 보이도록 폰트 스케일링 끔
const AppText = (props) => <Text allowFontScaling={false} {...props} />;

// 서버 주소 (앱 안 설정에서도 변경 가능)
const DEFAULT_SERVER_URL = 'https://pub-1065bdacef8f42b6991dac1773981fa5.r2.dev';

const STORAGE_KEY = 'mp3player.serverUrl';
const SEEN_KEY = 'mp3player.seenKeys';

function trackKey(t) {
  return `${t.folder || ''}/${t.file}`;
}

// list.json 형식: [{ folder, title, file }] / ["a.mp3"] / { tracks: [...] }
function parseList(data) {
  let arr = [];
  if (Array.isArray(data)) arr = data;
  else if (data && Array.isArray(data.tracks)) arr = data.tracks;
  else if (data && Array.isArray(data.files)) arr = data.files;

  return arr
    .map((item) => {
      if (typeof item === 'string') {
        return { file: item, title: prettyTitle(item), folder: '' };
      }
      if (item && typeof item === 'object' && item.file) {
        return {
          file: item.file,
          title: item.title || prettyTitle(item.file),
          folder: item.folder || item.group || '',
        };
      }
      return null;
    })
    .filter(Boolean);
}

function prettyTitle(filename) {
  try {
    const base = decodeURIComponent(String(filename).split('/').pop());
    return base.replace(/\.[^.]+$/, '');
  } catch {
    return String(filename);
  }
}

function folderSegments(folder) {
  if (!folder) return [];
  return String(folder)
    .split('/')
    .map((s) => s.trim())
    .filter(Boolean);
}

function startsWithPath(segs, prefix) {
  if (segs.length < prefix.length) return false;
  for (let i = 0; i < prefix.length; i++) {
    if (segs[i] !== prefix[i]) return false;
  }
  return true;
}

function resolveUri(base, file) {
  if (/^https?:\/\//i.test(file)) return file;
  const b = base.replace(/\/+$/, '');
  const f = String(file).replace(/^\/+/, '');
  return `${b}/${encodeURI(f)}`;
}

function fmtTime(seconds) {
  if (!seconds || seconds < 0 || Number.isNaN(seconds)) return '0:00';
  const s = Math.floor(seconds % 60);
  const m = Math.floor(seconds / 60);
  return `${m}:${s < 10 ? '0' : ''}${s}`;
}

export default function App() {
  return (
    <SafeAreaProvider>
      <PlayerApp />
    </SafeAreaProvider>
  );
}

function PlayerApp() {
  const insets = useSafeAreaInsets();
  const [serverUrl, setServerUrl] = useState(DEFAULT_SERVER_URL);
  const [tracks, setTracks] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [path, setPath] = useState([]);
  const [queue, setQueue] = useState([]);
  const [queueIndex, setQueueIndex] = useState(-1);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [urlInput, setUrlInput] = useState('');
  const [seeking, setSeeking] = useState(false);
  const [seekValue, setSeekValue] = useState(0);
  const [seen, setSeen] = useState(new Set());
  const [seenBaselined, setSeenBaselined] = useState(false);

  const player = useAudioPlayer();
  const status = useAudioPlayerStatus(player);

  useEffect(() => {
    // 무음 스위치에서도 소리, 화면 꺼도(백그라운드) 계속 재생
    setAudioModeAsync({ playsInSilentMode: true, shouldPlayInBackground: true }).catch(() => {});
  }, []);

  const loadList = useCallback(
    async (baseArg) => {
      const base = (baseArg ?? serverUrl).trim();
      if (!base) {
        setError('서버 주소가 없습니다. 설정에서 주소를 입력하세요.');
        return;
      }
      setLoading(true);
      setError('');
      try {
        const url = `${base.replace(/\/+$/, '')}/list.json?t=${Date.now()}`;
        const res = await fetch(url);
        if (!res.ok) throw new Error(`목록을 불러오지 못했습니다 (HTTP ${res.status})`);
        const data = await res.json();
        const parsed = parseList(data);
        setTracks(parsed);
        setPath([]);
        if (parsed.length === 0) setError('list.json 은 있지만 파일 목록이 비어 있습니다.');
      } catch (e) {
        setTracks([]);
        setError(`불러오기 실패: ${e.message}\n\n주소가 맞는지, ${base}/list.json 파일이 있는지 확인하세요.`);
      } finally {
        setLoading(false);
      }
    },
    [serverUrl]
  );

  useEffect(() => {
    (async () => {
      try {
        const savedSeen = await AsyncStorage.getItem(SEEN_KEY);
        if (savedSeen != null) {
          setSeen(new Set(JSON.parse(savedSeen)));
          setSeenBaselined(true);
        }
      } catch {}
      try {
        const saved = await AsyncStorage.getItem(STORAGE_KEY);
        const url = saved || DEFAULT_SERVER_URL;
        setServerUrl(url);
        setUrlInput(url);
        if (url) loadList(url);
        else setSettingsOpen(true);
      } catch {
        setSettingsOpen(true);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 최초 실행이면 지금 있는 파일 전부를 "본 것"으로 기준선 설정
  useEffect(() => {
    if (!seenBaselined && tracks.length > 0) {
      const s = new Set(tracks.map(trackKey));
      setSeen(s);
      setSeenBaselined(true);
      AsyncStorage.setItem(SEEN_KEY, JSON.stringify([...s])).catch(() => {});
    }
  }, [tracks, seenBaselined]);

  const newSet = useMemo(() => {
    if (!seenBaselined) return new Set();
    const s = new Set();
    for (const t of tracks) {
      const k = trackKey(t);
      if (!seen.has(k)) s.add(k);
    }
    return s;
  }, [tracks, seen, seenBaselined]);

  const markSeen = useCallback((key) => {
    setSeen((prev) => {
      if (prev.has(key)) return prev;
      const s = new Set(prev);
      s.add(key);
      AsyncStorage.setItem(SEEN_KEY, JSON.stringify([...s])).catch(() => {});
      return s;
    });
  }, []);

  const { folders, files } = useMemo(() => {
    const order = [];
    const count = {};
    const hasNew = {};
    const filesHere = [];
    for (const t of tracks) {
      const segs = folderSegments(t.folder);
      if (!startsWithPath(segs, path)) continue;
      if (segs.length === path.length) {
        filesHere.push(t);
      } else {
        const next = segs[path.length];
        if (!(next in count)) {
          count[next] = 0;
          hasNew[next] = false;
          order.push(next);
        }
        count[next] += 1;
        if (newSet.has(trackKey(t))) hasNew[next] = true;
      }
    }
    return {
      folders: order.map((name) => ({ name, count: count[name], isNew: hasNew[name] })),
      files: filesHere,
    };
  }, [tracks, path, newSet]);

  const playFromQueue = useCallback(
    (q, idx) => {
      const t = q[idx];
      if (!t) return;
      setQueue(q);
      setQueueIndex(idx);
      markSeen(trackKey(t));
      const uri = resolveUri(serverUrl, t.file);
      try {
        player.replace({ uri });
        player.play();
        // 잠금화면/알림바 재생 컨트롤 활성화 → 백그라운드 재생 유지(포그라운드 서비스)
        try {
          player.setActiveForLockScreen(true, {
            title: t.title,
            artist: t.folder ? t.folder.replace(/\//g, ' · ') : '말씀보따리',
            albumTitle: '말씀보따리',
          });
        } catch {}
      } catch (e) {
        setError(`재생 실패: ${e.message}`);
      }
    },
    [serverUrl, player, markSeen]
  );

  const playFile = useCallback((track) => playFromQueue(files, files.indexOf(track)), [files, playFromQueue]);

  const togglePlay = useCallback(() => {
    if (queueIndex < 0 || !queue[queueIndex]) {
      if (files.length > 0) playFromQueue(files, 0);
      return;
    }
    if (status.playing) player.pause();
    else player.play();
  }, [queueIndex, queue, files, status.playing, player, playFromQueue]);

  const playNext = useCallback(() => {
    const next = queueIndex + 1;
    if (next < queue.length) playFromQueue(queue, next);
  }, [queueIndex, queue, playFromQueue]);

  const playPrev = useCallback(() => {
    if (status.currentTime > 3) {
      player.seekTo(0);
      return;
    }
    const prev = queueIndex - 1;
    if (prev >= 0) playFromQueue(queue, prev);
    else player.seekTo(0);
  }, [queueIndex, queue, status.currentTime, player, playFromQueue]);

  const finishedRef = useRef(false);
  useEffect(() => {
    if (status.didJustFinish && !finishedRef.current) {
      finishedRef.current = true;
      playNext();
    }
    if (!status.didJustFinish) finishedRef.current = false;
  }, [status.didJustFinish, playNext]);

  const saveServerUrl = useCallback(async () => {
    const url = urlInput.trim();
    setServerUrl(url);
    try {
      await AsyncStorage.setItem(STORAGE_KEY, url);
    } catch {}
    setSettingsOpen(false);
    if (url) loadList(url);
  }, [urlInput, loadList]);

  const current = queueIndex >= 0 ? queue[queueIndex] : null;
  const duration = status.duration || 0;
  const position = seeking ? seekValue : status.currentTime || 0;

  const enterFolder = useCallback((name) => setPath((p) => [...p, name]), []);
  const goUp = useCallback(() => setPath((p) => p.slice(0, -1)), []);

  const listData = useMemo(() => {
    const f = folders.map((x) => ({ type: 'folder', key: `d:${x.name}`, name: x.name, count: x.count, isNew: x.isNew }));
    const a = files.map((t, i) => ({ type: 'file', key: `f:${t.folder}/${t.file}:${i}`, track: t, isNew: newSet.has(trackKey(t)) }));
    return [...f, ...a];
  }, [folders, files, newSet]);

  const renderItem = useCallback(
    ({ item }) => {
      if (item.type === 'folder') {
        return (
          <TouchableOpacity style={styles.card} onPress={() => enterFolder(item.name)} activeOpacity={0.7}>
            <View style={[styles.iconChip, styles.chipGold]}>
              <Ionicons name="folder" size={22} color={C.gold} />
            </View>
            <AppText style={styles.cardTitle} numberOfLines={2}>
              {item.name}
            </AppText>
            {item.isNew && <View style={styles.newDot} />}
            <View style={styles.countPill}>
              <AppText style={styles.countPillText}>{item.count}</AppText>
            </View>
            <Ionicons name="chevron-forward" size={20} color="#c2c6d6" />
          </TouchableOpacity>
        );
      }
      const active = current && item.track.file === current.file && item.track.folder === current.folder;
      const playing = active && status.playing;
      return (
        <TouchableOpacity
          style={[styles.card, active && styles.cardActive]}
          onPress={() => playFile(item.track)}
          activeOpacity={0.7}
        >
          <View style={[styles.iconChip, playing ? styles.chipActive : styles.chipBlue]}>
            <Ionicons
              name={playing ? 'volume-high' : 'book'}
              size={18}
              color={playing ? '#fff' : C.accent}
            />
          </View>
          <AppText style={[styles.cardTitle, active && styles.cardTitleActive]} numberOfLines={2}>
            {item.track.title}
          </AppText>
          {item.isNew && (
            <View style={styles.newBadge}>
              <AppText style={styles.newBadgeText}>NEW</AppText>
            </View>
          )}
        </TouchableOpacity>
      );
    },
    [current, status.playing, playFile, enterFolder]
  );

  const listEmpty = useMemo(() => {
    if (loading) return null;
    return (
      <View style={styles.empty}>
        <Ionicons name="cloud-offline-outline" size={44} color="#c2c6d6" />
        <AppText style={styles.emptyText}>
          {error ? error : '목록이 비어 있습니다.\n당겨서 새로고침하세요.'}
        </AppText>
      </View>
    );
  }, [loading, error]);

  return (
    <View style={styles.safe}>
      <StatusBar style="light" />

      {/* 그라데이션 헤더 */}
      <LinearGradient
        colors={GRAD}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={[styles.header, { paddingTop: insets.top + 14 }]}
      >
        <View style={styles.headerRow}>
          <View style={styles.headerLeft}>
            {path.length > 0 && (
              <TouchableOpacity onPress={goUp} hitSlop={12} style={styles.backBtn}>
                <Ionicons name="chevron-back" size={26} color="#fff" />
              </TouchableOpacity>
            )}
            <AppText style={styles.headerTitle} numberOfLines={1}>
              {path.length === 0 ? '말씀보따리' : path[path.length - 1]}
            </AppText>
          </View>
          <TouchableOpacity
            hitSlop={10}
            style={styles.gearBtn}
            onPress={() => {
              setUrlInput(serverUrl);
              setSettingsOpen(true);
            }}
          >
            <Ionicons name="settings-outline" size={20} color="#fff" />
          </TouchableOpacity>
        </View>
        {path.length > 0 && (
          <AppText style={styles.breadcrumb} numberOfLines={1}>
            {'말씀보따리 › ' + path.join(' › ')}
          </AppText>
        )}
      </LinearGradient>

      {/* 목록 (폴더 + 파일 카드) */}
      <FlatList
        data={listData}
        keyExtractor={(item) => item.key}
        renderItem={renderItem}
        contentContainerStyle={[
          { paddingTop: 10, paddingBottom: current ? 12 : insets.bottom + 12 },
          listData.length === 0 && styles.listEmptyContainer,
        ]}
        ListEmptyComponent={listEmpty}
        refreshControl={
          <RefreshControl refreshing={loading} onRefresh={() => loadList()} tintColor={C.accent} colors={[C.accent]} />
        }
      />

      {/* 하단 플레이어 */}
      {current && (
        <View style={[styles.player, { paddingBottom: insets.bottom + 16 }]}>
          <AppText style={styles.playerTitle} numberOfLines={1}>
            {current.title}
          </AppText>

          <Slider
            style={styles.slider}
            minimumValue={0}
            maximumValue={duration > 0 ? duration : 1}
            value={position}
            minimumTrackTintColor={C.accent}
            maximumTrackTintColor="#e2e4ef"
            thumbTintColor={C.accent}
            onSlidingStart={() => setSeeking(true)}
            onValueChange={(v) => setSeekValue(v)}
            onSlidingComplete={(v) => {
              player.seekTo(v);
              setSeeking(false);
            }}
          />
          <View style={styles.timeRow}>
            <AppText style={styles.time}>{fmtTime(position)}</AppText>
            <AppText style={styles.time}>{fmtTime(duration)}</AppText>
          </View>

          <View style={styles.controls}>
            <TouchableOpacity onPress={playPrev} style={styles.ctrlBtn} hitSlop={10}>
              <Ionicons name="play-skip-back" size={32} color={C.accent} />
            </TouchableOpacity>
            <TouchableOpacity onPress={togglePlay} activeOpacity={0.85} style={styles.playBtnWrap}>
              <LinearGradient colors={GRAD} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.playBtn}>
                {status.playing ? (
                  <View style={styles.pauseIcon}>
                    <View style={styles.pauseBar} />
                    <View style={styles.pauseBar} />
                  </View>
                ) : (
                  <View style={styles.playTriangle} />
                )}
              </LinearGradient>
            </TouchableOpacity>
            <TouchableOpacity onPress={playNext} style={styles.ctrlBtn} hitSlop={10}>
              <Ionicons name="play-skip-forward" size={32} color={C.accent} />
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* 설정 모달 */}
      <Modal visible={settingsOpen} animationType="slide" transparent>
        <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.modalWrap}>
          <View style={[styles.modal, { paddingBottom: insets.bottom + 22 }]}>
            <AppText style={styles.modalTitle}>서버 주소</AppText>
            <AppText style={styles.modalDesc}>
              mp3 파일과 list.json 을 올려둔 폴더 주소를 입력하세요.
            </AppText>
            <TextInput
              style={styles.input}
              allowFontScaling={false}
              value={urlInput}
              onChangeText={setUrlInput}
              placeholder="https://..."
              placeholderTextColor="#b7bccb"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
            />
            <View style={styles.modalBtns}>
              <Pressable style={[styles.modalBtn, styles.modalCancel]} onPress={() => setSettingsOpen(false)}>
                <AppText style={styles.modalCancelText}>취소</AppText>
              </Pressable>
              <Pressable style={styles.modalSaveWrap} onPress={saveServerUrl}>
                <LinearGradient colors={GRAD} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }} style={styles.modalSave}>
                  <AppText style={styles.modalSaveText}>저장</AppText>
                </LinearGradient>
              </Pressable>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </View>
  );
}

const shadow = {
  shadowColor: '#5b6ef5',
  shadowOpacity: 0.1,
  shadowRadius: 8,
  shadowOffset: { width: 0, height: 3 },
  elevation: 2,
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: C.bg },

  header: {
    paddingHorizontal: 18,
    paddingBottom: 16,
    borderBottomLeftRadius: 22,
    borderBottomRightRadius: 22,
  },
  headerRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  headerLeft: { flexDirection: 'row', alignItems: 'center', flex: 1, marginRight: 10 },
  backBtn: { marginRight: 4, marginLeft: -6 },
  headerTitle: { color: '#fff', fontSize: 24, fontWeight: '800', flexShrink: 1 },
  gearBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: 'rgba(255,255,255,0.18)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  breadcrumb: { color: 'rgba(255,255,255,0.85)', fontSize: 13, marginTop: 8 },

  listEmptyContainer: { flexGrow: 1 },
  empty: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 30 },
  emptyText: { color: C.sub, fontSize: 15, textAlign: 'center', lineHeight: 22, marginTop: 12 },

  card: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: C.card,
    marginHorizontal: 14,
    marginVertical: 5,
    paddingVertical: 14,
    paddingHorizontal: 14,
    borderRadius: 16,
    ...shadow,
  },
  cardActive: { backgroundColor: '#eef0ff' },
  iconChip: {
    width: 40,
    height: 40,
    borderRadius: 12,
    justifyContent: 'center',
    alignItems: 'center',
    marginRight: 13,
  },
  chipBlue: { backgroundColor: C.chipBlue },
  chipGold: { backgroundColor: C.chipGold },
  chipActive: { backgroundColor: C.accent },
  cardTitle: { color: C.text, fontSize: 16.5, flex: 1, fontWeight: '500' },
  cardTitleActive: { color: C.accent, fontWeight: '700' },

  countPill: {
    backgroundColor: '#f0f1f7',
    borderRadius: 11,
    minWidth: 24,
    paddingHorizontal: 8,
    paddingVertical: 3,
    marginRight: 6,
    alignItems: 'center',
  },
  countPillText: { color: C.sub, fontSize: 13, fontWeight: '700' },

  newBadge: {
    backgroundColor: C.new,
    borderRadius: 6,
    paddingHorizontal: 7,
    paddingVertical: 3,
    marginLeft: 8,
  },
  newBadgeText: { color: '#fff', fontSize: 11, fontWeight: '900', letterSpacing: 0.5 },
  newDot: { width: 9, height: 9, borderRadius: 5, backgroundColor: C.new, marginRight: 8 },

  player: {
    backgroundColor: C.card,
    paddingHorizontal: 20,
    paddingTop: 14,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    shadowColor: '#000',
    shadowOpacity: 0.08,
    shadowRadius: 12,
    shadowOffset: { width: 0, height: -3 },
    elevation: 12,
  },
  playerTitle: { color: C.text, fontSize: 16, fontWeight: '700', textAlign: 'center' },
  slider: { width: '100%', height: 36, marginTop: 8 },
  timeRow: { flexDirection: 'row', justifyContent: 'space-between', marginTop: -6 },
  time: { color: C.sub, fontSize: 12, fontWeight: '600' },
  controls: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', marginTop: 8 },
  ctrlBtn: { paddingHorizontal: 26, paddingVertical: 6 },
  playBtnWrap: { marginHorizontal: 14 },
  playBtn: {
    borderRadius: 36,
    width: 68,
    height: 68,
    justifyContent: 'center',
    alignItems: 'center',
    ...shadow,
    shadowOpacity: 0.35,
    shadowRadius: 10,
  },
  pauseIcon: { flexDirection: 'row' },
  pauseBar: { width: 7, height: 26, borderRadius: 2, backgroundColor: '#fff', marginHorizontal: 4 },
  playTriangle: {
    width: 0,
    height: 0,
    borderTopWidth: 15,
    borderBottomWidth: 15,
    borderLeftWidth: 26,
    borderTopColor: 'transparent',
    borderBottomColor: 'transparent',
    borderRightColor: 'transparent',
    borderLeftColor: '#fff',
    marginLeft: 6,
  },

  modalWrap: { flex: 1, justifyContent: 'flex-end', backgroundColor: '#00000055' },
  modal: {
    backgroundColor: '#fff',
    padding: 24,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
  },
  modalTitle: { color: C.text, fontSize: 20, fontWeight: '800', marginBottom: 8 },
  modalDesc: { color: C.sub, fontSize: 14, lineHeight: 20, marginBottom: 16 },
  input: {
    backgroundColor: '#f2f3fb',
    color: C.text,
    fontSize: 16,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 13,
    borderWidth: 1,
    borderColor: C.line,
  },
  modalBtns: { flexDirection: 'row', justifyContent: 'flex-end', marginTop: 18, alignItems: 'center' },
  modalBtn: { paddingHorizontal: 22, paddingVertical: 13, borderRadius: 12, marginLeft: 10 },
  modalCancel: { backgroundColor: '#f0f1f7' },
  modalCancelText: { color: C.sub, fontSize: 16, fontWeight: '700' },
  modalSaveWrap: { marginLeft: 10, borderRadius: 12, overflow: 'hidden' },
  modalSave: { paddingHorizontal: 26, paddingVertical: 13, alignItems: 'center' },
  modalSaveText: { color: '#fff', fontSize: 16, fontWeight: '700' },
});
