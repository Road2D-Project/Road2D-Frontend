import React, { useState, useRef, useCallback, useMemo, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  Image,
  TouchableOpacity,
  TextInput,
  KeyboardAvoidingView,
  Keyboard,
  Platform,
  Modal,
  Alert,
  ActivityIndicator,
  StatusBar,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import * as Location from 'expo-location';
import { useNavigation, useRoute, useFocusEffect } from '@react-navigation/native';
import { colors } from '../../theme/colors';
import { ListLoadingState } from '../../components/common/LoadingScreen';
import { EmptyState } from '../../components/common/EmptyState';
import { MediaLightboxModal, LightboxMediaAsset } from '../../components/common/MediaLightboxModal';
import { ResilientImage } from '../../components/common/ResilientImage';
import { Avatar } from '../../components/ui/Avatar';
import { useAuthStore } from '../../store/useAuthStore';
import { useTripStore } from '../../store/useTripStore';
import { showToast } from '../../store/useToastStore';
import { isSameId, isLeaderRole, normalizeTripStatus } from '../../utils/idUtils';
import {
  encodeLocationMessage,
  parseLocationMessage,
  openLocationInMaps,
  SharedLocationPayload,
} from '../../utils/chatLocation';
import { goongMapService, PlacePrediction } from '../../services/api/goongMapService';
import chatService, {
  ChatMessage,
  ChatMessageAsset,
  ConversationSummary,
  PollItem,
  PollOption,
  PollVoter,
  buildChatWsUrl,
} from '../../services/api/chatService';
import tripService from '../../services/api/tripService';
import assetService, {
  inferMimeTypeFromFileName,
  validateAssetAgainstBackendPolicy,
  MAX_CHAT_MEDIA_FILES,
  MAX_CHAT_TOTAL_BYTES,
} from '../../services/api/assetService';
import tokenStorage from '../../services/storage/tokenStorage';
import { getApiErrorMessage, showErrorAlert } from '../../utils/apiError';
import type { TripMember } from '../../types';
import type {
  ConversationRouteProp,
  ConversationScreenNavigationProp,
} from '../../types/navigation';

interface DraftChatMedia {
  key: string;
  uri: string;
  name: string;
  contentType: string;
  sizeBytes?: number;
  uploadedAssetId?: string;
  uploadedSizeBytes?: number;
}

const generateUuidV4 = (): string =>
  'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });

const formatMsgTime = (iso?: string): string => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

const ConversationScreen = () => {
  const navigation = useNavigation<ConversationScreenNavigationProp>();
  const route = useRoute<ConversationRouteProp>();
  const { chatId, chatName, tripId: initialTripId, memberCount: initialMemberCount } = route.params;

  const currentUserId = useAuthStore((s) => s.user?.id || '');
  const currentUser = useAuthStore((s) => s.user);
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const lastTypingEmitRef = useRef(0);

  const [conversation, setConversation] = useState<ConversationSummary | null>(null);
  const [membersByUserId, setMembersByUserId] = useState<Record<string, TripMember>>({});
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [hasMoreHistory, setHasMoreHistory] = useState(false);
  const [nextBeforeSeq, setNextBeforeSeq] = useState<number | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [inputText, setInputText] = useState('');
  const [sending, setSending] = useState(false);
  const [sendingStatus, setSendingStatus] = useState<string | null>(null);
  const [pendingMedia, setPendingMedia] = useState<DraftChatMedia[]>([]);
  const [previewAsset, setPreviewAsset] = useState<LightboxMediaAsset | null>(null);
  const [replyingTo, setReplyingTo] = useState<ChatMessage | null>(null);
  const [editingMsg, setEditingMsg] = useState<ChatMessage | null>(null);
  const [typingUsers, setTypingUsers] = useState<Record<string, boolean>>({});
  const [actionMsg, setActionMsg] = useState<ChatMessage | null>(null);
  const [busyPollId, setBusyPollId] = useState<string | null>(null);
  const draftOpRef = useRef<{ signature: string; clientMessageId: string }>({
    signature: '',
    clientMessageId: generateUuidV4(),
  });
  const locationOpRef = useRef<{ signature: string; clientMessageId: string }>({
    signature: '',
    clientMessageId: generateUuidV4(),
  });
  const pollOpRef = useRef<{ signature: string; clientMessageId: string }>({
    signature: '',
    clientMessageId: generateUuidV4(),
  });

  // Create Poll Modal state
  const [pollModalVisible, setPollModalVisible] = useState(false);
  const [pollQuestion, setPollQuestion] = useState('');
  const [pollOptions, setPollOptions] = useState<string[]>(['', '']);
  const [pollDurationHours, setPollDurationHours] = useState<number>(24);
  const [creatingPoll, setCreatingPoll] = useState(false);
  const [voterModalData, setVoterModalData] = useState<{
    pollQuestion: string;
    option: PollOption;
    voters: PollVoter[];
  } | null>(null);

  // Share Location Modal state
  const [locationModalVisible, setLocationModalVisible] = useState(false);
  const [locationQuery, setLocationQuery] = useState('');
  const [locationPredictions, setLocationPredictions] = useState<PlacePrediction[]>([]);
  const [selectedLocation, setSelectedLocation] = useState<SharedLocationPayload | null>(null);
  const [locLoading, setLocLoading] = useState(false);
  const [sendingLocation, setSendingLocation] = useState(false);
  const locSearchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const handleLocationQueryChange = (text: string) => {
    setLocationQuery(text);
    if (locSearchTimerRef.current) clearTimeout(locSearchTimerRef.current);
    const trimmed = text.trim();
    if (trimmed.length < 2) {
      setLocationPredictions([]);
      return;
    }
    locSearchTimerRef.current = setTimeout(async () => {
      setLocLoading(true);
      try {
        const preds = await goongMapService.searchPlaces(trimmed);
        setLocationPredictions(preds || []);
      } catch {
        setLocationPredictions([]);
      } finally {
        setLocLoading(false);
      }
    }, 350);
  };

  const handleUseCurrentGpsLocation = async () => {
    setLocLoading(true);
    try {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (perm.status !== 'granted') {
        Alert.alert('Thiếu quyền vị trí', 'Vui lòng cấp quyền truy cập vị trí để chia sẻ toạ độ hiện tại.');
        return;
      }
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
      const { latitude, longitude } = pos.coords;
      const rev = await goongMapService.reverseGeocode(latitude, longitude).catch(() => null);
      setSelectedLocation({
        name: rev?.name || 'Vị trí hiện tại',
        address: rev?.address || `${latitude.toFixed(5)}, ${longitude.toFixed(5)}`,
        lat: latitude,
        lng: longitude,
      });
      setLocationPredictions([]);
    } catch (err: unknown) {
      showErrorAlert('Không thể lấy vị trí', err, 'Vui lòng kiểm tra GPS và thử lại.');
    } finally {
      setLocLoading(false);
    }
  };

  const handlePickLocationPrediction = async (pred: PlacePrediction) => {
    setLocLoading(true);
    try {
      const detail = await goongMapService.getPlaceDetail(pred.place_id);
      if (!detail) {
        Alert.alert('Không tìm thấy toạ độ', 'Vui lòng chọn một địa điểm khác.');
        return;
      }
      setSelectedLocation({
        name: detail.name || pred.structured_formatting?.main_text || pred.description,
        address: detail.address || pred.description,
        lat: detail.lat,
        lng: detail.lng,
      });
      setLocationPredictions([]);
      setLocationQuery('');
    } catch (err: unknown) {
      showErrorAlert('Không thể tải địa điểm', err, 'Vui lòng thử lại.');
    } finally {
      setLocLoading(false);
    }
  };

  const handleSendSharedLocation = async () => {
    if (!selectedLocation || sendingLocation) return;
    setSendingLocation(true);
    try {
      const text = encodeLocationMessage(selectedLocation);
      if (locationOpRef.current.signature !== text) {
        locationOpRef.current = { signature: text, clientMessageId: generateUuidV4() };
      }
      const created = await chatService.sendMessage(chatId, {
        clientMessageId: locationOpRef.current.clientMessageId,
        text,
        replyToMessageId: replyingTo?.id,
      });
      locationOpRef.current = { signature: '', clientMessageId: generateUuidV4() };
      setMessages((prev) => (prev.some((m) => m.id === created.id) ? prev : [...prev, created]));
      setReplyingTo(null);
      setLocationModalVisible(false);
      setSelectedLocation(null);
      setLocationQuery('');
      setLocationPredictions([]);
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 120);
    } catch (err: unknown) {
      showErrorAlert('Không thể gửi vị trí', err, 'Vui lòng thử lại sau.');
    } finally {
      setSendingLocation(false);
    }
  };

  const resolvedTripId = conversation?.tripId || initialTripId || '';

  const handleOpenTripMap = useCallback(async () => {
    if (!resolvedTripId) return;
    let tripObj = useTripStore.getState().trips.find((t) => t.id === resolvedTripId);
    if (!tripObj) {
      try {
        tripObj = await tripService.getTripById(resolvedTripId);
      } catch {
        // fallback bên dưới
      }
    }
    const st = normalizeTripStatus(tripObj?.status);
    if (st === 'ACTIVE' || st === 'STAY') {
      navigation.navigate('LiveTracking', { tripId: resolvedTripId });
    } else {
      navigation.navigate('TripDetails', { tripId: resolvedTripId });
    }
  }, [navigation, resolvedTripId]);
  const displayTitle = conversation?.name || chatName || 'Nhóm chuyến đi';
  const displayMemberCount = conversation?.activeMemberCount ?? initialMemberCount ?? Object.keys(membersByUserId).length;
  const isMuted = Boolean(
    conversation?.mutedUntil && new Date(conversation.mutedUntil).getTime() > Date.now()
  );

  const typingTimersRef = useRef<Record<string, ReturnType<typeof setTimeout>>>({});
  const didInitialScrollRef = useRef(false);

  const loadConversationData = useCallback(async (silent = false) => {
    if (!silent) {
      setLoading(true);
    }
    setLoadError(null);

    try {
      const [conv, msgPage] = await Promise.all([
        chatService.getConversation(chatId),
        chatService.getMessages(chatId, { limit: 40 }),
      ]);
      setConversation(conv);
      if (silent) {
        // Merge theo id để không xoá các trang lịch sử cũ người dùng đã tải
        setMessages((prev) => {
          if (prev.length === 0) return msgPage.messages;
          const byId = new Map<string, ChatMessage>();
          prev.forEach((m) => byId.set(m.id, m));
          msgPage.messages.forEach((m) => byId.set(m.id, m));
          return Array.from(byId.values()).sort((a, b) => a.seq - b.seq);
        });
      } else {
        setMessages(msgPage.messages);
        setHasMoreHistory(msgPage.hasMore);
        setNextBeforeSeq(msgPage.nextBeforeSeq);
        if (!didInitialScrollRef.current && msgPage.messages.length > 0) {
          didInitialScrollRef.current = true;
          setTimeout(() => scrollRef.current?.scrollToEnd({ animated: false }), 120);
        }
      }

      const tid = conv?.tripId || initialTripId;
      if (tid) {
        tripService
          .getTripMembers(tid)
          .then((list) => {
            const map: Record<string, TripMember> = {};
            list.forEach((m) => {
              if (m.userId) map[m.userId.toLowerCase()] = m;
            });
            setMembersByUserId(map);
          })
          .catch(() => { });
      }

      const maxSeq =
        msgPage.messages.length > 0
          ? msgPage.messages[msgPage.messages.length - 1].seq
          : conv?.lastMessageSeq ?? 0;
      if (conv && maxSeq > (conv.lastReadSeq || 0)) {
        void chatService.markRead(chatId, maxSeq).catch(() => { });
      }
    } catch (err: unknown) {
      if (!silent) {
        setLoadError(getApiErrorMessage(err, 'Không thể tải nội dung cuộc trò chuyện.'));
      }
    } finally {
      if (!silent) setLoading(false);
    }
  }, [chatId, initialTripId]);

  const wsRef = useRef<WebSocket | null>(null);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      void loadConversationData(false);

      tokenStorage.getAccessToken().then((token) => {
        if (!active || !token) return;
        try {
          const ws = new WebSocket(buildChatWsUrl(`/realtime/conversations/${chatId}`, token));
          wsRef.current = ws;
          ws.onmessage = (evt) => {
            try {
              const frame = JSON.parse(evt.data);
              const t = frame?.type;
              if (t === 'chat.typing' && frame?.payload?.userId && !isSameId(frame.payload.userId, currentUserId)) {
                const uid = String(frame.payload.userId);
                const isTyping = !!frame.payload.typing;
                if (typingTimersRef.current[uid]) {
                  clearTimeout(typingTimersRef.current[uid]);
                  delete typingTimersRef.current[uid];
                }
                setTypingUsers((prev) => ({ ...prev, [uid]: isTyping }));
                if (isTyping) {
                  const rawExp = frame?.payload?.expiresAt
                    ? new Date(frame.payload.expiresAt).getTime() - Date.now()
                    : 5000;
                  const delayMs = Math.max(1500, Math.min(10000, Number.isFinite(rawExp) ? rawExp : 5000));
                  typingTimersRef.current[uid] = setTimeout(() => {
                    setTypingUsers((prev) => ({ ...prev, [uid]: false }));
                    delete typingTimersRef.current[uid];
                  }, delayMs);
                }
              } else if (
                t === 'chat.messageCreated' ||
                t === 'chat.messageUpdated' ||
                t === 'chat.messageDeleted' ||
                t === 'chat.conversationInfoUpdated' ||
                t === 'poll.updated' ||
                t === 'poll.closed' ||
                t === 'poll.cancelled'
              ) {
                void loadConversationData(true);
              }
            } catch {
              // ignore malformed frame
            }
          };
        } catch {
          // ignore ws error
        }
      });

      return () => {
        active = false;
        Object.values(typingTimersRef.current).forEach((timer) => clearTimeout(timer));
        typingTimersRef.current = {};
        if (wsRef.current) {
          wsRef.current.close();
          wsRef.current = null;
        }
      };
    }, [chatId, currentUserId, loadConversationData])
  );

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const sub = Keyboard.addListener(showEvent, () => {
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 80);
    });
    return () => {
      sub.remove();
    };
  }, []);

  const loadOlderMessages = async () => {
    if (!hasMoreHistory || !nextBeforeSeq || loadingOlder) return;
    setLoadingOlder(true);
    try {
      const older = await chatService.getMessages(chatId, {
        beforeSeq: nextBeforeSeq,
        limit: 30,
      });
      setMessages((prev) => [...older.messages, ...prev]);
      setHasMoreHistory(older.hasMore);
      setNextBeforeSeq(older.nextBeforeSeq);
    } catch (err: unknown) {
      showErrorAlert('Không thể tải thêm tin nhắn', err, 'Vui lòng thử lại.');
    } finally {
      setLoadingOlder(false);
    }
  };

  const handleTypingChange = (text: string) => {
    setInputText(text);
    const ws = wsRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return;
    const now = Date.now();
    if (text.trim().length > 0 && now - lastTypingEmitRef.current > 950) {
      lastTypingEmitRef.current = now;
      ws.send(JSON.stringify({ type: 'chat.typing', payload: { typing: true } }));
    } else if (text.trim().length === 0) {
      ws.send(JSON.stringify({ type: 'chat.typing', payload: { typing: false } }));
    }
  };

  const handleSendText = async () => {
    const trimmed = inputText.trim();
    if (sending) return;
    if (editingMsg && !trimmed) {
      Alert.alert('Nội dung trống', 'Vui lòng nhập nội dung tin nhắn cần chỉnh sửa.');
      return;
    }
    if (!editingMsg && !trimmed && pendingMedia.length === 0) return;

    setSending(true);
    try {
      if (editingMsg) {
        const updated = await chatService.editMessage(chatId, editingMsg.id, {
          text: trimmed,
          expectedRevision: editingMsg.revision,
        });
        setMessages((prev) => prev.map((m) => (m.id === updated.id ? updated : m)));
        setEditingMsg(null);
        setInputText('');
        showToast('Đã chỉnh sửa tin nhắn');
      } else {
        const signature = JSON.stringify({
          text: trimmed,
          replyTo: replyingTo?.id || '',
          mediaKeys: pendingMedia.map((m) => m.key),
        });
        if (draftOpRef.current.signature !== signature) {
          draftOpRef.current = {
            signature,
            clientMessageId: generateUuidV4(),
          };
        }

        const uploadedIds: string[] = [];
        let totalBytes = 0;

        for (let i = 0; i < pendingMedia.length; i += 1) {
          const item = pendingMedia[i];
          if (item.uploadedAssetId) {
            uploadedIds.push(item.uploadedAssetId);
            totalBytes += item.uploadedSizeBytes || item.sizeBytes || 0;
            continue;
          }
          setSendingStatus(
            pendingMedia.length > 1
              ? `Đang tải và kiểm duyệt tệp phương tiện (${i + 1}/${pendingMedia.length})...`
              : 'Đang tải và kiểm duyệt ảnh/video...'
          );
          const uploaded = await assetService.uploadAsset(
            {
              uri: item.uri,
              name: item.name,
              contentType: item.contentType,
              sizeBytes: item.sizeBytes,
            },
            'MESSAGE',
            { conversationId: chatId }
          );
          totalBytes += uploaded.sizeBytes || 0;
          if (totalBytes > MAX_CHAT_TOTAL_BYTES) {
            throw new Error('Tổng dung lượng ảnh và video trong một tin nhắn vượt quá 100 MB.');
          }
          uploadedIds.push(uploaded.assetId);
          setPendingMedia((prev) =>
            prev.map((m) =>
              m.key === item.key
                ? {
                  ...m,
                  uploadedAssetId: uploaded.assetId,
                  uploadedSizeBytes: uploaded.sizeBytes,
                }
                : m
            )
          );
        }

        setSendingStatus(null);
        const created = await chatService.sendMessage(chatId, {
          clientMessageId: draftOpRef.current.clientMessageId,
          text: trimmed,
          assetIds: uploadedIds.length > 0 ? uploadedIds : undefined,
          replyToMessageId: replyingTo?.id,
        });
        draftOpRef.current = { signature: '', clientMessageId: generateUuidV4() };
        setMessages((prev) => {
          const exists = prev.some((m) => m.id === created.id);
          return exists ? prev : [...prev, created];
        });
        setPendingMedia([]);
        setReplyingTo(null);
        setInputText('');
        setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 100);
      }

      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'chat.typing', payload: { typing: false } }));
      }
    } catch (err: unknown) {
      showErrorAlert('Không thể gửi tin nhắn', err, 'Vui lòng thử lại sau.');
    } finally {
      setSendingStatus(null);
      setSending(false);
    }
  };

  const handleDeleteMessage = (msg: ChatMessage) => {
    setActionMsg(null);
    Alert.alert('Thu hồi tin nhắn', 'Bạn có chắc chắn muốn thu hồi tin nhắn này không?', [
      { text: 'Huỷ', style: 'cancel' },
      {
        text: 'Thu hồi',
        style: 'destructive',
        onPress: async () => {
          try {
            await chatService.deleteMessage(chatId, msg.id);
            setMessages((prev) =>
              prev.map((m) =>
                m.id === msg.id ? { ...m, text: undefined, assets: [], deletedAt: new Date().toISOString() } : m
              )
            );
            showToast('Đã thu hồi tin nhắn');
          } catch (err: unknown) {
            showErrorAlert('Không thể thu hồi', err, 'Vui lòng thử lại.');
          }
        },
      },
    ]);
  };

  const handleVoteOption = async (poll: PollItem, optionId: string) => {
    if (!poll.canVote || poll.status !== 'open' || poll.isExpired || busyPollId) return;
    setBusyPollId(poll.id);
    try {
      const updated =
        poll.viewerOptionId === optionId
          ? await chatService.unvotePoll(poll.id)
          : await chatService.votePoll(poll.id, optionId);
      setMessages((prev) =>
        prev.map((m) => (m.poll?.id === updated.id ? { ...m, poll: updated } : m))
      );
    } catch (err: unknown) {
      showErrorAlert('Không thể bình chọn', err, 'Vui lòng thử lại.');
    } finally {
      setBusyPollId(null);
    }
  };

  const handleCloseOrCancelPoll = (poll: PollItem, mode: 'close' | 'cancel') => {
    Alert.alert(
      mode === 'close' ? 'Đóng bình chọn' : 'Huỷ bình chọn',
      mode === 'close'
        ? 'Chốt kết quả bình chọn ngay bây giờ? Thành viên sẽ không thể bỏ phiếu thêm.'
        : 'Bạn có chắc chắn muốn huỷ cuộc bình chọn này?',
      [
        { text: 'Không', style: 'cancel' },
        {
          text: 'Xác nhận',
          style: mode === 'cancel' ? 'destructive' : 'default',
          onPress: async () => {
            setBusyPollId(poll.id);
            try {
              const updated =
                mode === 'close'
                  ? await chatService.closePoll(poll.id)
                  : await chatService.cancelPoll(poll.id);
              setMessages((prev) =>
                prev.map((m) => (m.poll?.id === updated.id ? { ...m, poll: updated } : m))
              );
              showToast(mode === 'close' ? 'Đã chốt bình chọn' : 'Đã huỷ bình chọn');
            } catch (err: unknown) {
              showErrorAlert('Lỗi cập nhật bình chọn', err, 'Vui lòng thử lại.');
            } finally {
              setBusyPollId(null);
            }
          },
        },
      ]
    );
  };

  const handleCreatePoll = async () => {
    const q = pollQuestion.trim();
    const rawNonEmpty = pollOptions.map((o) => o.trim().replace(/\s+/g, ' ')).filter(Boolean);
    const seenNormalized = new Set<string>();
    const cleanedOptions: string[] = [];
    for (const opt of rawNonEmpty) {
      const key = opt.toLowerCase();
      if (seenNormalized.has(key)) {
        Alert.alert('Trùng lặp lựa chọn', `Lựa chọn "${opt}" bị trùng lặp. Vui lòng nhập các lựa chọn khác nhau.`);
        return;
      }
      seenNormalized.add(key);
      cleanedOptions.push(opt);
    }
    if (!q) {
      Alert.alert('Thiếu câu hỏi', 'Vui lòng nhập câu hỏi bình chọn.');
      return;
    }
    if (cleanedOptions.length < 2) {
      Alert.alert('Thiếu lựa chọn', 'Vui lòng nhập ít nhất 2 lựa chọn khác nhau.');
      return;
    }

    setCreatingPoll(true);
    try {
      const pollSig = `${q.toLowerCase()}|${cleanedOptions.map((o) => o.toLowerCase()).join('||')}|${pollDurationHours}`;
      if (pollOpRef.current.signature !== pollSig) {
        pollOpRef.current = { signature: pollSig, clientMessageId: generateUuidV4() };
      }
      const endsAt = new Date(Date.now() + pollDurationHours * 3600 * 1000).toISOString();
      await chatService.createPoll(chatId, {
        clientMessageId: pollOpRef.current.clientMessageId,
        question: q,
        endsAt,
        options: cleanedOptions.map((label) => ({ kind: 'text', label })),
      });
      pollOpRef.current = { signature: '', clientMessageId: generateUuidV4() };
      setPollModalVisible(false);
      setPollQuestion('');
      setPollOptions(['', '']);
      await loadConversationData(true);
      setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 120);
      showToast('Đã tạo cuộc bình chọn');
    } catch (err: unknown) {
      showErrorAlert('Không thể tạo bình chọn', err, 'Vui lòng thử lại sau.');
    } finally {
      setCreatingPoll(false);
    }
  };

  const handlePickPhotoOrVideo = async () => {
    if (sending) return;
    if (editingMsg) {
      Alert.alert(
        'Đang sửa chú thích',
        'Khi chỉnh sửa tin nhắn đã gửi chỉ thay đổi được nội dung chữ. Vui lòng hoàn tất hoặc huỷ sửa trước khi đính kèm ảnh/video mới.'
      );
      return;
    }
    const remaining = MAX_CHAT_MEDIA_FILES - pendingMedia.length;
    if (remaining <= 0) {
      Alert.alert('Giới hạn phương tiện', `Mỗi tin nhắn chỉ được gửi tối đa ${MAX_CHAT_MEDIA_FILES} ảnh hoặc video.`);
      return;
    }
    try {
      const picked = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images', 'videos'],
        allowsMultipleSelection: true,
        selectionLimit: remaining,
        quality: 0.72,
      });
      if (picked.canceled || !picked.assets?.length) return;

      const selectedSlice = picked.assets.slice(0, remaining);
      const accepted: DraftChatMedia[] = [];
      let knownTotalBytes = pendingMedia.reduce((sum, item) => sum + (item.sizeBytes || 0), 0);

      for (let i = 0; i < selectedSlice.length; i += 1) {
        const asset = selectedSlice[i];
        const fileName =
          asset.fileName || `chat_${Date.now()}_${i}.${asset.type === 'video' ? 'mp4' : 'jpg'}`;
        const contentType =
          asset.mimeType ||
          inferMimeTypeFromFileName(fileName, asset.type === 'video' ? 'video/mp4' : 'image/jpeg');
        const normalizedMime = contentType.toLowerCase() === 'image/jpg' ? 'image/jpeg' : contentType.toLowerCase();

        if (asset.fileSize && asset.fileSize > 0) {
          validateAssetAgainstBackendPolicy(normalizedMime, asset.fileSize, 'MESSAGE');
          knownTotalBytes += asset.fileSize;
          if (knownTotalBytes > MAX_CHAT_TOTAL_BYTES) {
            Alert.alert('Vượt dung lượng', 'Tổng dung lượng ảnh và video tối đa 100 MB mỗi tin nhắn.');
            break;
          }
        }

        accepted.push({
          key: `${Date.now()}_${i}_${fileName}`,
          uri: asset.uri,
          name: fileName,
          contentType: normalizedMime,
          sizeBytes: asset.fileSize,
        });
      }

      if (accepted.length > 0) {
        setPendingMedia((prev) => [...prev, ...accepted].slice(0, MAX_CHAT_MEDIA_FILES));
      }
    } catch (err: unknown) {
      showErrorAlert(
        'Không thể chọn ảnh hoặc video',
        err,
        'Vui lòng kiểm tra định dạng (PNG/JPG/WebP, MP4/WebM) và quyền thư viện.'
      );
    }
  };

  const openConversationDetails = () => {
    navigation.navigate('ConversationDetails', {
      conversationId: chatId,
      tripId: resolvedTripId,
      conversationName: displayTitle,
      myRole: conversation?.myRole,
    });
  };

  const activeTypingNames = useMemo(() => {
    return Object.entries(typingUsers)
      .filter(([, isTyping]) => isTyping)
      .map(([uid]) => {
        const m = membersByUserId[uid];
        return m?.nickname || m?.name || 'Thành viên';
      });
  }, [typingUsers, membersByUserId]);

  const messagesById = useMemo(() => {
    const map: Record<string, ChatMessage> = {};
    messages.forEach((m) => {
      map[m.id] = m;
    });
    return map;
  }, [messages]);

  const getOptionVoters = useCallback(
    (poll: PollItem, opt: PollOption): PollVoter[] => {
      if (Array.isArray(opt.voters) && opt.voters.length > 0) {
        const sorted = [...opt.voters].sort((a, b) => {
          const ta = a.votedAt ? Date.parse(a.votedAt) : 0;
          const tb = b.votedAt ? Date.parse(b.votedAt) : 0;
          return tb - ta;
        });
        return sorted.map((v) => {
          const member = v.userId ? membersByUserId[v.userId.toLowerCase()] : undefined;
          const isMe = Boolean(v.userId && isSameId(v.userId, currentUserId));
          return {
            userId: v.userId,
            name:
              v.nickname ||
              v.name ||
              member?.nickname ||
              member?.name ||
              (isMe ? currentUser?.name || currentUser?.username : undefined) ||
              v.username ||
              'Thành viên',
            username: v.username || member?.username,
            avatarUrl:
              v.avatarUrl ||
              member?.avatar ||
              (isMe ? currentUser?.avatar : undefined) ||
              null,
            votedAt: v.votedAt,
          };
        });
      }

      if (poll.viewerOptionId === opt.id && currentUserId) {
        const meMember = membersByUserId[currentUserId.toLowerCase()];
        return [
          {
            userId: currentUserId,
            name:
              meMember?.nickname ||
              meMember?.name ||
              currentUser?.name ||
              currentUser?.username ||
              'Bạn',
            username: meMember?.username || currentUser?.username,
            avatarUrl: meMember?.avatar || currentUser?.avatar || null,
          },
        ];
      }

      return [];
    },
    [membersByUserId, currentUserId, currentUser]
  );

  const renderPollCard = (poll: PollItem, senderName: string, createdTime: string) => {
    const isOpen = poll.status === 'open' && !poll.isExpired;
    const statusLabel =
      poll.status === 'cancelled' ? 'Đã huỷ' : isOpen ? 'Đang mở' : 'Đã đóng';

    return (
      <View style={styles.pollOuterWrap}>
        <View style={styles.pollCard}>
          <View style={styles.pollHeaderRow}>
            <View style={styles.pollHeaderLeft}>
              <Ionicons name="stats-chart" size={16} color={colors.primary} style={{ marginRight: 6 }} />
              <Text style={styles.pollStatusBadge}>{statusLabel}</Text>
            </View>
            <Text style={styles.pollHeaderMeta} numberOfLines={1}>
              {senderName}, {formatMsgTime(createdTime)}
            </Text>
          </View>

          <Text style={styles.pollQuestion}>{poll.question}</Text>

          {poll.options.map((opt) => {
            const total = Math.max(1, poll.totalVotes || 0);
            const pct = poll.totalVotes > 0 ? Math.round((opt.voteCount / total) * 100) : 0;
            const isPicked = poll.viewerOptionId === opt.id;
            const resolvedVoters = getOptionVoters(poll, opt);
            const previewVoters = resolvedVoters.slice(0, 4);
            const extraCount = Math.max(0, (opt.voteCount || 0) - previewVoters.length);
            const canVoteOption = isOpen && poll.canVote && busyPollId !== poll.id;

            return (
              <View key={opt.id} style={styles.pollOptionBtn}>
                <View style={[styles.pollProgressFill, { width: `${pct}%` }]} />

                {/* Vùng trái: dấu tròn radio + nội dung phương án để bấm bình chọn */}
                <TouchableOpacity
                  style={styles.pollOptionVoteArea}
                  disabled={!canVoteOption}
                  onPress={() => handleVoteOption(poll, opt.id)}
                  activeOpacity={0.75}
                >
                  <View style={[styles.pollRadioOuter, isPicked && styles.pollRadioOuterPicked]}>
                    {isPicked ? <View style={styles.pollRadioInnerDot} /> : null}
                  </View>
                  <Text
                    style={[styles.pollOptionLabel, isPicked && styles.pollOptionLabelPicked]}
                    numberOfLines={2}
                  >
                    {opt.label}
                  </Text>
                </TouchableOpacity>

                {/* Vùng phải: tối đa 4 avatar người chọn mới nhất + mũi tên xem danh sách (không text) */}
                <TouchableOpacity
                  style={styles.pollOptionVotersArea}
                  activeOpacity={0.7}
                  onPress={() =>
                    setVoterModalData({
                      pollQuestion: poll.question,
                      option: opt,
                      voters: resolvedVoters,
                    })
                  }
                  hitSlop={{ top: 6, bottom: 6, left: 0, right: 6 }}
                  accessibilityLabel={`Xem người đã bình chọn ${opt.label}`}
                >
                  {previewVoters.length > 0 && (
                    <View style={styles.pollAvatarStack}>
                      {previewVoters.map((voter, vIdx) => (
                        <View
                          key={`${opt.id}_${voter.userId}_${vIdx}`}
                          style={[
                            styles.pollVoterAvatarWrap,
                            vIdx > 0 && { marginLeft: -7 },
                          ]}
                        >
                          <Avatar
                            uri={voter.avatarUrl || null}
                            name={voter.name || 'Thành viên'}
                            size="xs"
                          />
                        </View>
                      ))}
                    </View>
                  )}
                  {extraCount > 0 && (
                    <View
                      style={[
                        styles.pollExtraCountPill,
                        previewVoters.length > 0 && { marginLeft: -6 },
                      ]}
                    >
                      <Text style={styles.pollExtraCountText}>
                        {previewVoters.length > 0 ? `+${extraCount}` : `${extraCount}`}
                      </Text>
                    </View>
                  )}
                  <Ionicons
                    name="chevron-forward"
                    size={18}
                    color={colors.textSecondary}
                    style={{ marginLeft: 4 }}
                  />
                </TouchableOpacity>
              </View>
            );
          })}

          <View style={styles.pollFooterRow}>
            <Text style={styles.pollTotalText}>{poll.totalVotes} lượt bình chọn</Text>
            {isOpen && poll.canManage && (
              <View style={{ flexDirection: 'row', gap: 14 }}>
                <TouchableOpacity onPress={() => handleCloseOrCancelPoll(poll, 'close')}>
                  <Text style={styles.pollManageLink}>Chốt</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => handleCloseOrCancelPoll(poll, 'cancel')}>
                  <Text style={[styles.pollManageLink, { color: colors.danger }]}>Huỷ</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        </View>
      </View>
    );
  };

  const renderMessageMedia = (
    assets: ChatMessageAsset[],
    senderName: string,
    createdTime: string,
    isMe: boolean,
    onLongPressMsg: () => void
  ) => {
    if (!assets || assets.length === 0) return null;
    const isSingle = assets.length === 1;
    const subtitle = `${senderName} - ${formatMsgTime(createdTime)}`;

    return (
      <View style={[styles.msgMediaGrid, !isSingle && styles.msgMediaGridMulti]}>
        {assets.map((asset) => {
          const isVideo = asset.contentType?.startsWith('video/');
          const isAudio = asset.contentType?.startsWith('audio/');
          if (isAudio) {
            return (
              <TouchableOpacity
                key={asset.assetId}
                style={[styles.msgAudioPill, isMe && styles.msgAudioPillMe]}
                activeOpacity={0.85}
                onLongPress={onLongPressMsg}
                onPress={() =>
                  setPreviewAsset({
                    url: asset.url,
                    contentType: asset.contentType,
                    subtitle,
                  })
                }
              >
                <Ionicons
                  name="play-circle"
                  size={24}
                  color={isMe ? '#FFFFFF' : colors.primary}
                  style={{ marginRight: 8 }}
                />
                <Text style={[styles.msgAudioLabel, isMe && { color: '#FFFFFF' }]} numberOfLines={1}>
                  Đoạn âm thanh
                </Text>
              </TouchableOpacity>
            );
          }

          return (
            <TouchableOpacity
              key={asset.assetId}
              style={[
                styles.msgMediaTile,
                isSingle ? styles.msgMediaTileSingle : styles.msgMediaTileHalf,
              ]}
              activeOpacity={0.88}
              onLongPress={onLongPressMsg}
              onPress={() =>
                setPreviewAsset({
                  url: asset.url,
                  assetId: asset.assetId,
                  contentType: asset.contentType,
                  subtitle,
                })
              }
            >
              {isVideo ? (
                <View style={styles.msgVideoTile}>
                  <Ionicons name="play-circle" size={34} color="#FFFFFF" />
                  <Text style={styles.msgVideoLabel} numberOfLines={1}>
                    Video
                  </Text>
                </View>
              ) : (
                <ResilientImage
                  uri={asset.url}
                  assetId={asset.assetId}
                  style={styles.msgMediaImage}
                  resizeMode="cover"
                  showRetry
                  compact
                />
              )}
            </TouchableOpacity>
          );
        })}
      </View>
    );
  };

  const renderMessage = (msg: ChatMessage) => {
    const isMe = Boolean(msg.senderId && isSameId(msg.senderId, currentUserId));
    const isDeleted = !!msg.deletedAt;
    const senderInfo = msg.senderId ? membersByUserId[msg.senderId] : undefined;
    const senderAvatarUri = msg.senderAvatarUrl || senderInfo?.avatar || null;
    const senderName = senderInfo?.nickname || senderInfo?.name || 'Thành viên';
    const repliedMsg = msg.replyToMessageId ? messagesById[msg.replyToMessageId] : undefined;
    const hasMedia = !isDeleted && Array.isArray(msg.assets) && msg.assets.length > 0;
    const hasText = !isDeleted && Boolean(msg.text?.trim());
    const openActionSheet = () => {
      if (!isDeleted && (msg.kind === 'text' || msg.kind === 'media')) {
        setActionMsg(msg);
      }
    };

    if (!isDeleted && msg.kind === 'poll' && msg.poll) {
      return (
        <View key={msg.id}>
          {renderPollCard(msg.poll, senderName, msg.createdTime)}
        </View>
      );
    }

    if (hasMedia && msg.kind !== 'poll') {
      return (
        <View
          key={msg.id}
          style={[styles.msgRow, isMe ? styles.msgRowMe : styles.msgRowThem]}
        >
          {!isMe && (
            <Avatar
              uri={senderAvatarUri}
              name={senderName}
              size="sm"
              style={styles.msgAvatar}
            />
          )}

          <View style={[styles.msgContentCol, isMe ? styles.msgContentColMe : styles.msgContentColThem]}>
            {!isMe && (
              <Text style={styles.senderNameOutside} numberOfLines={1}>
                {senderName}
              </Text>
            )}

            {repliedMsg ? (
              <View style={styles.replyPreviewBoxOutside}>
                <Text style={styles.replyPreviewText} numberOfLines={2}>
                  {repliedMsg.deletedAt
                    ? 'Tin nhắn đã thu hồi'
                    : (() => {
                      const loc = parseLocationMessage(repliedMsg.text);
                      if (loc) return `Vị trí: ${loc.name}`;
                      return (
                        repliedMsg.text ||
                        (repliedMsg.poll
                          ? repliedMsg.poll.question
                          : repliedMsg.kind === 'media'
                            ? 'Ảnh / Video'
                            : 'Tin nhắn')
                      );
                    })()}
                </Text>
              </View>
            ) : null}

            {msg.assets
              ? renderMessageMedia(msg.assets, senderName, msg.createdTime, isMe, openActionSheet)
              : null}

            {hasText ? (
              <TouchableOpacity
                activeOpacity={0.88}
                onLongPress={openActionSheet}
                style={[styles.bubble, isMe ? styles.bubbleMe : styles.bubbleThem, styles.detachedTextBubble]}
              >
                <Text style={[styles.msgText, isMe && styles.msgTextMe]}>
                  {msg.text}
                </Text>
              </TouchableOpacity>
            ) : null}

            <Text style={[styles.msgTimeOutside, isMe && styles.msgTimeOutsideMe]}>
              {formatMsgTime(msg.createdTime)}
              {msg.editedAt ? ' (Đã sửa)' : ''}
            </Text>
          </View>
        </View>
      );
    }

    return (
      <View
        key={msg.id}
        style={[styles.msgRow, isMe ? styles.msgRowMe : styles.msgRowThem]}
      >
        {!isMe && (
          <Avatar
            uri={senderAvatarUri}
            name={senderName}
            size="sm"
            style={styles.msgAvatar}
          />
        )}

        <TouchableOpacity
          activeOpacity={0.88}
          onLongPress={openActionSheet}
          style={[styles.bubble, isMe ? styles.bubbleMe : styles.bubbleThem]}
        >
          {!isMe && (
            <Text style={styles.senderName} numberOfLines={1}>
              {senderName}
            </Text>
          )}

          {repliedMsg ? (
            <View style={[styles.replyPreviewBox, isMe && styles.replyPreviewBoxMe]}>
              <Text style={[styles.replyPreviewText, isMe && { color: 'rgba(255,255,255,0.88)' }]} numberOfLines={2}>
                {repliedMsg.deletedAt
                  ? 'Tin nhắn đã thu hồi'
                  : (() => {
                    const loc = parseLocationMessage(repliedMsg.text);
                    if (loc) return `Vị trí: ${loc.name}`;
                    return (
                      repliedMsg.text ||
                      (repliedMsg.poll
                        ? repliedMsg.poll.question
                        : repliedMsg.kind === 'media'
                          ? 'Ảnh / Video'
                          : 'Tin nhắn')
                    );
                  })()}
              </Text>
            </View>
          ) : null}

          {isDeleted ? (
            <Text style={[styles.deletedText, isMe && { color: 'rgba(255,255,255,0.78)' }]}>
              Tin nhắn đã bị thu hồi
            </Text>
          ) : hasText ? (
            (() => {
              const sharedLoc = parseLocationMessage(msg.text);
              if (sharedLoc) {
                return (
                  <TouchableOpacity
                    style={[styles.locationBubbleCard, isMe && styles.locationBubbleCardMe]}
                    activeOpacity={0.85}
                    onPress={() => void openLocationInMaps(sharedLoc.lat, sharedLoc.lng, sharedLoc.name)}
                  >
                    <View style={styles.locationBubbleHeader}>
                      <Ionicons
                        name="location"
                        size={16}
                        color={isMe ? '#FFFFFF' : colors.primary}
                        style={{ marginRight: 6 }}
                      />
                      <Text
                        style={[styles.locationBubbleTitle, isMe && { color: '#FFFFFF' }]}
                        numberOfLines={2}
                      >
                        {sharedLoc.name}
                      </Text>
                    </View>
                    {sharedLoc.address ? (
                      <Text
                        style={[styles.locationBubbleAddr, isMe && { color: 'rgba(255,255,255,0.88)' }]}
                        numberOfLines={2}
                      >
                        {sharedLoc.address}
                      </Text>
                    ) : null}
                    <View style={[styles.locationBubbleBtn, isMe && styles.locationBubbleBtnMe]}>
                      <Ionicons
                        name="map-outline"
                        size={13}
                        color={isMe ? '#FFFFFF' : colors.primaryDark}
                        style={{ marginRight: 5 }}
                      />
                      <Text
                        style={[styles.locationBubbleBtnText, isMe && { color: '#FFFFFF' }]}
                        numberOfLines={1}
                      >
                        Mở trên bản đồ
                      </Text>
                    </View>
                  </TouchableOpacity>
                );
              }
              return (
                <Text style={[styles.msgText, isMe && styles.msgTextMe]}>
                  {msg.text}
                </Text>
              );
            })()
          ) : null}

          <Text style={[styles.msgTime, isMe && styles.msgTimeMe]}>
            {formatMsgTime(msg.createdTime)}
            {msg.editedAt ? ' (Đã sửa)' : ''}
          </Text>
        </TouchableOpacity>
      </View>
    );
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top', 'bottom']}>
      <StatusBar barStyle="dark-content" />

      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity style={styles.backBtn} onPress={() => navigation.goBack()}>
          <Ionicons name="arrow-back" size={22} color={colors.heading} />
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.headerCenterRow}
          onPress={openConversationDetails}
          activeOpacity={0.75}
        >
          <Avatar
            uri={conversation?.avt_url || null}
            name={displayTitle}
            size="sm"
            style={styles.headerAvatar}
          />
          <View style={styles.headerCenter}>
            <Text style={styles.headerTitle} numberOfLines={1} ellipsizeMode="tail">
              {displayTitle}
            </Text>
            <View style={styles.headerSubRow}>
              <Text style={styles.headerSub} numberOfLines={1}>
                {displayMemberCount > 0 ? `${displayMemberCount} thành viên` : 'Nhóm chuyến đi'}
              </Text>
              {isMuted && (
                <Ionicons
                  name="notifications-off-outline"
                  size={12}
                  color={colors.textMuted}
                  style={{ marginLeft: 5 }}
                />
              )}
            </View>
          </View>
        </TouchableOpacity>

        <TouchableOpacity
          style={styles.headerIconBtn}
          onPress={openConversationDetails}
          activeOpacity={0.75}
        >
          <Ionicons name="information-circle-outline" size={22} color={colors.heading} />
        </TouchableOpacity>
      </View>

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        {loading ? (
          <ListLoadingState message="Đang tải tin nhắn..." count={4} />
        ) : loadError ? (
          <View style={{ flex: 1, justifyContent: 'center', paddingHorizontal: 20 }}>
            <EmptyState
              icon="alert-circle-outline"
              title="Không thể mở đoạn chat"
              subtitle={loadError}
              actionLabel="Thử lại"
              onAction={() => loadConversationData(false)}
            />
          </View>
        ) : (
          <ScrollView
            ref={scrollRef}
            style={styles.messageList}
            contentContainerStyle={styles.messageListContent}
            showsVerticalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
          >
            {hasMoreHistory && (
              <TouchableOpacity
                style={styles.loadOlderBtn}
                onPress={loadOlderMessages}
                disabled={loadingOlder}
              >
                {loadingOlder ? (
                  <ActivityIndicator size="small" color={colors.primary} />
                ) : (
                  <Text style={styles.loadOlderText}>Tải tin nhắn cũ hơn</Text>
                )}
              </TouchableOpacity>
            )}

            {messages.length === 0 ? (
              <EmptyState
                icon="chatbubble-ellipses-outline"
                title="Chưa có tin nhắn nào"
                subtitle="Hãy gửi lời chào hoặc tạo bình chọn cho hành trình cùng mọi người."
              />
            ) : (
              messages.map((msg, idx) => {
                const curDate = msg.createdTime ? new Date(msg.createdTime) : null;
                const prevDate = idx > 0 && messages[idx - 1]?.createdTime ? new Date(messages[idx - 1].createdTime) : null;
                const curDayKey =
                  curDate && !Number.isNaN(curDate.getTime())
                    ? `${curDate.getFullYear()}-${curDate.getMonth()}-${curDate.getDate()}`
                    : '';
                const prevDayKey =
                  prevDate && !Number.isNaN(prevDate.getTime())
                    ? `${prevDate.getFullYear()}-${prevDate.getMonth()}-${prevDate.getDate()}`
                    : '';
                const showDatePill = Boolean(curDayKey && curDayKey !== prevDayKey);
                let dateLabel = '';
                if (showDatePill && curDate) {
                  const now = new Date();
                  const isToday =
                    curDate.getFullYear() === now.getFullYear() &&
                    curDate.getMonth() === now.getMonth() &&
                    curDate.getDate() === now.getDate();
                  dateLabel = isToday
                    ? 'Hôm nay'
                    : `${String(curDate.getDate()).padStart(2, '0')}/${String(curDate.getMonth() + 1).padStart(2, '0')}/${curDate.getFullYear()}`;
                }
                return (
                  <React.Fragment key={msg.id}>
                    {showDatePill ? (
                      <View style={styles.dateSeparatorWrap}>
                        <View style={styles.dateSeparatorPill}>
                          <Text style={styles.dateSeparatorText} numberOfLines={1} allowFontScaling={false}>
                            {dateLabel}
                          </Text>
                        </View>
                      </View>
                    ) : null}
                    {renderMessage(msg)}
                  </React.Fragment>
                );
              })
            )}
          </ScrollView>
        )}

        {activeTypingNames.length > 0 && (
          <View style={styles.typingBanner}>
            <Text style={styles.typingBannerText} numberOfLines={1}>
              {activeTypingNames.join(', ')} đang soạn tin...
            </Text>
          </View>
        )}

        {(replyingTo || editingMsg) && (
          <View style={styles.replyBanner}>
            <View style={{ flex: 1, marginRight: 8 }}>
              <Text style={styles.replyBannerLabel}>
                {editingMsg ? 'Đang chỉnh sửa tin nhắn' : 'Đang trả lời tin nhắn'}
              </Text>
              <Text style={styles.replyBannerText} numberOfLines={1}>
                {(() => {
                  const raw =
                    editingMsg?.text ||
                    replyingTo?.text ||
                    replyingTo?.poll?.question ||
                    (replyingTo?.kind === 'media' ? 'Ảnh / Video' : '');
                  const loc = parseLocationMessage(raw);
                  return loc ? `Vị trí: ${loc.name}` : raw;
                })()}
              </Text>
            </View>
            <TouchableOpacity
              onPress={() => {
                const wasEditing = Boolean(editingMsg);
                setReplyingTo(null);
                setEditingMsg(null);
                if (wasEditing) {
                  setInputText('');
                }
              }}
            >
              <Ionicons name="close-circle" size={20} color={colors.textSecondary} />
            </TouchableOpacity>
          </View>
        )}

        {sendingStatus ? (
          <View style={styles.sendingStatusBanner}>
            <ActivityIndicator size="small" color={colors.primary} style={{ marginRight: 8 }} />
            <Text style={styles.sendingStatusText} numberOfLines={1}>
              {sendingStatus}
            </Text>
          </View>
        ) : null}

        {pendingMedia.length > 0 && !editingMsg ? (
          <View style={styles.pendingMediaWrap}>
            <View style={styles.pendingMediaHeader}>
              <Text style={styles.pendingMediaCount}>
                Đã chọn {pendingMedia.length}/{MAX_CHAT_MEDIA_FILES} ảnh hoặc video
              </Text>
              {!sending ? (
                <TouchableOpacity onPress={() => setPendingMedia([])}>
                  <Text style={styles.pendingMediaClear}>Xoá tất cả</Text>
                </TouchableOpacity>
              ) : null}
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false}>
              {pendingMedia.map((m) => (
                <View key={m.key} style={styles.pendingThumbBox}>
                  {m.contentType.startsWith('video/') ? (
                    <View style={styles.pendingVideoThumb}>
                      <Ionicons name="videocam" size={20} color="#FFFFFF" />
                    </View>
                  ) : (
                    <Image source={{ uri: m.uri }} style={styles.pendingThumbImg} />
                  )}
                  {!sending ? (
                    <TouchableOpacity
                      style={styles.pendingThumbRemove}
                      onPress={() => setPendingMedia((prev) => prev.filter((x) => x.key !== m.key))}
                    >
                      <Ionicons name="close" size={12} color="#FFFFFF" />
                    </TouchableOpacity>
                  ) : null}
                </View>
              ))}
            </ScrollView>
          </View>
        ) : null}

        {/* Quick Actions Bar */}
        <View style={styles.quickBar}>
          {resolvedTripId ? (
            <TouchableOpacity
              style={styles.quickBtn}
              onPress={() => void handleOpenTripMap()}
            >
              <Ionicons name="navigate-outline" size={14} color={colors.primary} style={{ marginRight: 4 }} />
              <Text style={styles.quickBtnText} numberOfLines={1} adjustsFontSizeToFit allowFontScaling={false}>
                Bản đồ đoàn
              </Text>
            </TouchableOpacity>
          ) : null}

          <TouchableOpacity style={styles.quickBtn} onPress={() => setPollModalVisible(true)}>
            <Ionicons name="stats-chart-outline" size={14} color={colors.primary} style={{ marginRight: 4 }} />
            <Text style={styles.quickBtnText} numberOfLines={1} adjustsFontSizeToFit allowFontScaling={false}>
              Bình chọn
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={styles.quickBtn}
            onPress={() => {
              setSelectedLocation(null);
              setLocationQuery('');
              setLocationPredictions([]);
              setLocationModalVisible(true);
            }}
            activeOpacity={0.8}
          >
            <Ionicons name="location-outline" size={15} color={colors.primary} style={{ marginRight: 4 }} />
            <Text style={styles.quickBtnText} numberOfLines={1} adjustsFontSizeToFit allowFontScaling={false}>
              Vị trí
            </Text>
          </TouchableOpacity>
        </View>

        {/* Input Row */}
        <View style={styles.inputRow}>
          <TouchableOpacity
            style={[styles.attachCircleBtn, (sending || !!editingMsg) && { opacity: 0.5 }]}
            onPress={handlePickPhotoOrVideo}
            disabled={sending || !!editingMsg}
          >
            <Ionicons name="image-outline" size={20} color={colors.primary} />
          </TouchableOpacity>

          <TextInput
            style={styles.textInput}
            placeholder={
              editingMsg
                ? 'Nhập chú thích / nội dung mới...'
                : pendingMedia.length > 0
                  ? 'Thêm chú thích (tuỳ chọn)...'
                  : 'Nhắn tin với đoàn...'
            }
            placeholderTextColor={colors.textMuted}
            value={inputText}
            onChangeText={handleTypingChange}
            multiline
            maxLength={4000}
          />

          <TouchableOpacity
            style={[
              styles.sendBtn,
              ((editingMsg ? !inputText.trim() : !inputText.trim() && pendingMedia.length === 0) || sending) &&
              styles.sendBtnDisabled,
            ]}
            onPress={handleSendText}
            disabled={(editingMsg ? !inputText.trim() : !inputText.trim() && pendingMedia.length === 0) || sending}
          >
            {sending ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Ionicons name="send" size={18} color="#FFFFFF" />
            )}
          </TouchableOpacity>
        </View>
      </KeyboardAvoidingView>

      {/* Long-press Message Actions */}
      <Modal
        visible={!!actionMsg}
        transparent
        animationType="fade"
        onRequestClose={() => setActionMsg(null)}
      >
        <TouchableOpacity
          style={styles.modalOverlay}
          activeOpacity={1}
          onPress={() => setActionMsg(null)}
        >
          <View style={styles.bottomSheet}>
            <View style={styles.sheetHandle} />
            <Text style={styles.sheetTitle}>Hành động tin nhắn</Text>
            {actionMsg ? (
              <>
                <TouchableOpacity
                  style={styles.menuRow}
                  onPress={() => {
                    setReplyingTo(actionMsg);
                    setEditingMsg(null);
                    setActionMsg(null);
                  }}
                >
                  <Ionicons name="arrow-undo-outline" size={20} color={colors.heading} style={{ marginRight: 12 }} />
                  <Text style={styles.menuRowText}>Trả lời tin nhắn</Text>
                </TouchableOpacity>

                {isSameId(actionMsg.senderId, currentUserId) ? (
                  <TouchableOpacity
                    style={styles.menuRow}
                    onPress={() => {
                      setEditingMsg(actionMsg);
                      setReplyingTo(null);
                      setPendingMedia([]);
                      setInputText(actionMsg.text || '');
                      setActionMsg(null);
                    }}
                  >
                    <Ionicons name="create-outline" size={20} color={colors.primary} style={{ marginRight: 12 }} />
                    <Text style={styles.menuRowText}>
                      {actionMsg.kind === 'media' ? 'Chỉnh sửa chú thích' : 'Chỉnh sửa tin nhắn'}
                    </Text>
                  </TouchableOpacity>
                ) : null}

                {(isSameId(actionMsg.senderId, currentUserId) ||
                  isLeaderRole(conversation?.myRole) ||
                  String(conversation?.myRole || '').toLowerCase() === 'admin') ? (
                  <TouchableOpacity
                    style={styles.menuRow}
                    onPress={() => handleDeleteMessage(actionMsg)}
                  >
                    <Ionicons name="trash-outline" size={20} color={colors.danger} style={{ marginRight: 12 }} />
                    <Text style={[styles.menuRowText, { color: colors.danger }]}>Thu hồi tin nhắn</Text>
                  </TouchableOpacity>
                ) : null}
              </>
            ) : null}
          </View>
        </TouchableOpacity>
      </Modal>

      {/* Create Poll Modal */}
      <Modal
        visible={pollModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => {
          if (!creatingPoll) setPollModalVisible(false);
        }}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={[styles.modalOverlay, { paddingTop: Platform.OS === 'ios' ? 40 : 28 }]}
        >
          <View style={styles.pollModalSheet}>
            <View style={styles.pollModalHeader}>
              <Text style={styles.sheetTitle}>Tạo bình chọn mới</Text>
              <TouchableOpacity
                onPress={() => !creatingPoll && setPollModalVisible(false)}
                disabled={creatingPoll}
              >
                <Ionicons name="close" size={24} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <ScrollView
              bounces={false}
              overScrollMode="never"
              keyboardShouldPersistTaps="handled"
              showsVerticalScrollIndicator={false}
            >
              <Text style={styles.fieldLabel}>Câu hỏi bình chọn</Text>
              <TextInput
                style={styles.modalInput}
                placeholder="Ví dụ: Đoàn mình nghỉ ăn trưa ở đâu?"
                placeholderTextColor={colors.textMuted}
                value={pollQuestion}
                onChangeText={setPollQuestion}
                maxLength={500}
              />

              <Text style={styles.fieldLabel}>Các lựa chọn</Text>
              {pollOptions.map((opt, idx) => (
                <View key={idx} style={styles.pollOptionInputRow}>
                  <TextInput
                    style={[styles.modalInput, { flex: 1, marginBottom: 0 }]}
                    placeholder={`Lựa chọn ${idx + 1}`}
                    placeholderTextColor={colors.textMuted}
                    value={opt}
                    onChangeText={(txt) =>
                      setPollOptions((prev) => prev.map((v, i) => (i === idx ? txt : v)))
                    }
                    maxLength={200}
                  />
                  {pollOptions.length > 2 && (
                    <TouchableOpacity
                      style={{ padding: 6 }}
                      onPress={() => setPollOptions((prev) => prev.filter((_, i) => i !== idx))}
                    >
                      <Ionicons name="remove-circle-outline" size={22} color={colors.danger} />
                    </TouchableOpacity>
                  )}
                </View>
              ))}

              {pollOptions.length < 10 && (
                <TouchableOpacity
                  style={styles.addOptionBtn}
                  onPress={() => setPollOptions((prev) => [...prev, ''])}
                >
                  <Ionicons name="add-circle-outline" size={17} color={colors.primary} style={{ marginRight: 6 }} />
                  <Text style={styles.addOptionBtnText}>Thêm lựa chọn</Text>
                </TouchableOpacity>
              )}

              <Text style={styles.fieldLabel}>Thời hạn đóng bình chọn</Text>
              <View style={styles.durationRow}>
                {[
                  { hours: 1, label: '1 giờ' },
                  { hours: 6, label: '6 giờ' },
                  { hours: 24, label: '24 giờ' },
                ].map((d) => {
                  const active = pollDurationHours === d.hours;
                  return (
                    <TouchableOpacity
                      key={d.hours}
                      style={[styles.durationChip, active && styles.durationChipActive]}
                      onPress={() => setPollDurationHours(d.hours)}
                    >
                      <Text style={[styles.durationChipText, active && styles.durationChipTextActive]}>
                        {d.label}
                      </Text>
                    </TouchableOpacity>
                  );
                })}
              </View>

              <TouchableOpacity
                style={[styles.submitBtn, creatingPoll && { opacity: 0.65 }]}
                onPress={handleCreatePoll}
                disabled={creatingPoll}
              >
                {creatingPoll ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.submitBtnText}>Đăng bình chọn</Text>
                )}
              </TouchableOpacity>
            </ScrollView>
          </View>
        </KeyboardAvoidingView>
      </Modal>

      {/* Modal danh sách người đã bình chọn 1 phương án */}
      <Modal
        visible={Boolean(voterModalData)}
        transparent
        animationType="fade"
        onRequestClose={() => setVoterModalData(null)}
      >
        <View style={styles.voterModalOverlay}>
          <View style={styles.voterModalCard}>
            <View style={styles.pollModalHeader}>
              <View style={{ flex: 1, marginRight: 10 }}>
                <Text style={styles.sheetTitle} numberOfLines={2}>
                  {voterModalData?.option.label || 'Danh sách bình chọn'}
                </Text>
                <Text style={styles.voterModalSubtitle}>
                  {voterModalData?.option.voteCount ?? 0} lượt bình chọn
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setVoterModalData(null)}
                hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
              >
                <Ionicons name="close" size={22} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <ScrollView
              showsVerticalScrollIndicator={false}
              style={{ maxHeight: 340, marginTop: 8 }}
            >
              {voterModalData && voterModalData.voters.length > 0 ? (
                voterModalData.voters.map((voter, idx) => (
                  <View key={`${voter.userId}_${idx}`} style={styles.voterRow}>
                    <Avatar
                      uri={voter.avatarUrl || null}
                      name={voter.name || 'Thành viên'}
                      size="sm"
                    />
                    <View style={styles.voterInfo}>
                      <Text style={styles.voterName} numberOfLines={1}>
                        {voter.name || 'Thành viên'}
                      </Text>
                      {voter.votedAt ? (
                        <Text style={styles.voterTime} numberOfLines={1}>
                          {formatMsgTime(voter.votedAt)}
                        </Text>
                      ) : null}
                    </View>
                  </View>
                ))
              ) : null}

              {voterModalData && (voterModalData.option.voteCount || 0) === 0 ? (
                <View style={styles.voterEmptyWrap}>
                  <Ionicons name="people-outline" size={30} color={colors.textMuted} />
                  <Text style={styles.voterEmptyText}>
                    Chưa có thành viên nào chọn phương án này.
                  </Text>
                </View>
              ) : null}

              {voterModalData &&
                (voterModalData.option.voteCount || 0) > voterModalData.voters.length ? (
                <View style={styles.voterNoticeBox}>
                  <Ionicons
                    name="information-circle-outline"
                    size={16}
                    color={colors.textSecondary}
                    style={{ marginRight: 6 }}
                  />
                  <Text style={styles.voterNoticeText}>
                    Còn {(voterModalData.option.voteCount || 0) - voterModalData.voters.length} lượt bình chọn khác chưa có chi tiết thành viên từ máy chủ.
                  </Text>
                </View>
              ) : null}
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* Modal Chia sẻ vị trí */}
      <Modal
        visible={locationModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setLocationModalVisible(false)}
      >
        <KeyboardAvoidingView
          style={styles.modalOverlay}
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
          <View style={styles.pollModalSheet}>
            <View style={styles.pollModalHeader}>
              <Text style={styles.sheetTitle}>Chia sẻ vị trí</Text>
              <TouchableOpacity onPress={() => setLocationModalVisible(false)}>
                <Ionicons name="close" size={22} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            <TouchableOpacity
              style={styles.gpsShareBtn}
              onPress={() => void handleUseCurrentGpsLocation()}
              disabled={locLoading}
              activeOpacity={0.8}
            >
              {locLoading ? (
                <ActivityIndicator size="small" color={colors.primary} style={{ marginRight: 8 }} />
              ) : (
                <Ionicons name="locate" size={18} color={colors.primary} style={{ marginRight: 8 }} />
              )}
              <Text style={styles.gpsShareBtnText}>Dùng vị trí GPS hiện tại</Text>
            </TouchableOpacity>

            <TextInput
              style={styles.modalInput}
              placeholder="Hoặc tìm địa điểm để gửi..."
              placeholderTextColor={colors.textMuted}
              value={locationQuery}
              onChangeText={handleLocationQueryChange}
            />

            {locationPredictions.length > 0 ? (
              <ScrollView style={{ maxHeight: 170, marginBottom: 10 }} keyboardShouldPersistTaps="handled">
                {locationPredictions.map((pred) => (
                  <TouchableOpacity
                    key={pred.place_id}
                    style={styles.locPredRow}
                    onPress={() => void handlePickLocationPrediction(pred)}
                  >
                    <Ionicons name="location-outline" size={16} color={colors.primary} style={{ marginRight: 8 }} />
                    <View style={{ flex: 1 }}>
                      <Text style={styles.locPredMain} numberOfLines={1}>
                        {pred.structured_formatting?.main_text || pred.description}
                      </Text>
                      <Text style={styles.locPredSub} numberOfLines={1}>
                        {pred.structured_formatting?.secondary_text || pred.description}
                      </Text>
                    </View>
                  </TouchableOpacity>
                ))}
              </ScrollView>
            ) : null}

            {selectedLocation ? (
              <View style={styles.locPreviewCard}>
                <Text style={styles.locPreviewTitle} numberOfLines={1}>
                  {selectedLocation.name}
                </Text>
                {selectedLocation.address ? (
                  <Text style={styles.locPreviewAddr} numberOfLines={2}>
                    {selectedLocation.address}
                  </Text>
                ) : null}
                <Text style={styles.locPreviewCoord}>
                  {`${selectedLocation.lat.toFixed(5)}, ${selectedLocation.lng.toFixed(5)}`}
                </Text>
              </View>
            ) : null}

            {selectedLocation ? (
              <TouchableOpacity
                style={[styles.submitBtn, sendingLocation && { opacity: 0.65 }]}
                onPress={() => void handleSendSharedLocation()}
                disabled={sendingLocation}
              >
                {sendingLocation ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.submitBtnText}>Gửi vị trí này</Text>
                )}
              </TouchableOpacity>
            ) : null}
          </View>
        </KeyboardAvoidingView>
      </Modal>

      <MediaLightboxModal
        asset={previewAsset}
        onClose={() => setPreviewAsset(null)}
      />
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: colors.card,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  backBtn: { padding: 6, marginRight: 6 },
  headerCenterRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    marginRight: 8,
  },
  headerAvatar: {
    width: 34,
    height: 34,
    borderRadius: 17,
    marginRight: 10,
    backgroundColor: colors.surface,
    overflow: 'hidden',
  },
  headerAvatarFallback: {
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerAvatarText: {
    color: '#FFFFFF',
    fontSize: 13.5,
    fontWeight: '800',
  },
  headerCenter: {
    flex: 1,
  },
  headerTitle: { fontSize: 16, fontWeight: '800', color: colors.heading },
  headerSubRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 1,
  },
  headerSub: { fontSize: 12, color: colors.textSecondary },
  headerIconBtn: {
    padding: 6,
    marginLeft: 2,
  },
  messageList: { flex: 1 },
  messageListContent: {
    paddingHorizontal: 14,
    paddingVertical: 14,
    paddingBottom: 16,
  },
  dateSeparatorWrap: {
    alignItems: 'center',
    marginVertical: 10,
  },
  dateSeparatorPill: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderLight,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 4,
    overflow: 'hidden',
  },
  dateSeparatorText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  loadOlderBtn: {
    alignSelf: 'center',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 14,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderLight,
    marginBottom: 14,
  },
  loadOlderText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.primary,
  },
  msgRow: {
    flexDirection: 'row',
    marginBottom: 10,
    maxWidth: '88%',
  },
  msgRowMe: { alignSelf: 'flex-end', justifyContent: 'flex-end' },
  msgRowThem: { alignSelf: 'flex-start' },
  msgAvatar: {
    width: 30,
    height: 30,
    borderRadius: 15,
    marginRight: 8,
    alignSelf: 'flex-end',
    backgroundColor: colors.surface,
  },
  msgAvatarFallback: {
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  msgAvatarFallbackText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '800',
  },
  bubble: {
    borderRadius: 16,
    paddingHorizontal: 13,
    paddingVertical: 9,
    flexShrink: 1,
    maxWidth: '100%',
    overflow: 'hidden',
  },
  bubbleMe: {
    backgroundColor: colors.primary,
    borderBottomRightRadius: 4,
  },
  bubbleThem: {
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.borderLight,
    borderBottomLeftRadius: 4,
  },
  senderName: {
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.primary,
    marginBottom: 3,
  },
  replyPreviewBox: {
    backgroundColor: colors.surface,
    borderLeftWidth: 3,
    borderLeftColor: colors.primary,
    borderRadius: 6,
    paddingHorizontal: 8,
    paddingVertical: 5,
    marginBottom: 6,
  },
  replyPreviewBoxMe: {
    backgroundColor: 'rgba(255,255,255,0.18)',
    borderLeftColor: '#FFFFFF',
  },
  replyPreviewText: {
    fontSize: 12,
    color: colors.textSecondary,
  },
  msgText: { fontSize: 14.5, color: colors.textPrimary, lineHeight: 20 },
  msgTextMe: { color: '#FFFFFF' },
  msgContentCol: {
    flexShrink: 1,
    maxWidth: '100%',
  },
  msgContentColMe: {
    alignItems: 'flex-end',
  },
  msgContentColThem: {
    alignItems: 'flex-start',
  },
  senderNameOutside: {
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.primary,
    marginBottom: 4,
    marginLeft: 2,
  },
  replyPreviewBoxOutside: {
    backgroundColor: colors.card,
    borderLeftWidth: 3,
    borderLeftColor: colors.primary,
    borderRadius: 8,
    paddingHorizontal: 9,
    paddingVertical: 5,
    marginBottom: 5,
    overflow: 'hidden',
  },
  detachedTextBubble: {
    marginTop: 5,
  },
  msgTimeOutside: {
    fontSize: 10.5,
    color: colors.textMuted,
    marginTop: 4,
    alignSelf: 'flex-start',
  },
  msgTimeOutsideMe: {
    alignSelf: 'flex-end',
  },
  msgMediaGrid: {
    marginTop: 0,
  },
  msgMediaGridMulti: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 5,
    maxWidth: 224,
  },
  msgMediaTile: {
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: '#2A1D15',
  },
  msgMediaTileSingle: {
    width: 216,
    height: 168,
  },
  msgMediaTileHalf: {
    width: 106,
    height: 102,
  },
  msgMediaImage: {
    width: '100%',
    height: '100%',
  },
  msgVideoTile: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 8,
    backgroundColor: '#2A1D15',
  },
  msgVideoLabel: {
    marginTop: 4,
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '600',
  },
  msgAudioPill: {
    flexDirection: 'row',
    alignItems: 'center',
    width: 210,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: colors.surface,
    overflow: 'hidden',
  },
  msgAudioPillMe: {
    backgroundColor: 'rgba(255,255,255,0.18)',
  },
  msgAudioLabel: {
    flex: 1,
    fontSize: 13,
    fontWeight: '600',
    color: colors.heading,
  },
  sendingStatusBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 7,
    backgroundColor: colors.surface,
    borderTopWidth: 1,
    borderTopColor: colors.borderLight,
  },
  sendingStatusText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    color: colors.primaryDark,
  },
  pendingMediaWrap: {
    backgroundColor: colors.card,
    borderTopWidth: 1,
    borderTopColor: colors.borderLight,
    paddingHorizontal: 14,
    paddingTop: 8,
    paddingBottom: 6,
  },
  pendingMediaHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 6,
  },
  pendingMediaCount: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.heading,
  },
  pendingMediaClear: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.danger,
  },
  pendingThumbBox: {
    width: 56,
    height: 56,
    borderRadius: 10,
    marginRight: 8,
    overflow: 'hidden',
    position: 'relative',
    backgroundColor: colors.surface,
  },
  pendingThumbImg: {
    width: '100%',
    height: '100%',
  },
  pendingVideoThumb: {
    flex: 1,
    backgroundColor: '#2A1D15',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pendingThumbRemove: {
    position: 'absolute',
    top: 3,
    right: 3,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: 'rgba(0,0,0,0.68)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  deletedText: {
    fontSize: 13.5,
    fontStyle: 'italic',
    color: colors.textMuted,
  },
  msgTime: {
    fontSize: 10.5,
    color: colors.textMuted,
    marginTop: 4,
    alignSelf: 'flex-end',
  },
  msgTimeMe: { color: 'rgba(255,255,255,0.78)' },
  pollOuterWrap: {
    width: '100%',
    alignItems: 'center',
    marginVertical: 12,
    paddingHorizontal: 6,
  },
  pollCard: {
    width: '96%',
    maxWidth: 420,
    backgroundColor: colors.card,
    borderRadius: 18,
    padding: 16,
    shadowColor: '#3E2723',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.1,
    shadowRadius: 10,
    elevation: 3,
  },
  pollHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  pollHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  pollHeaderMeta: {
    fontSize: 11.5,
    color: colors.textMuted,
    marginLeft: 8,
    flexShrink: 1,
  },
  pollStatusBadge: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.primary,
  },
  pollQuestion: {
    fontSize: 16,
    fontWeight: '700',
    lineHeight: 22,
    color: colors.heading,
    marginBottom: 12,
  },
  pollOptionBtn: {
    position: 'relative',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.surface,
    borderRadius: 12,
    minHeight: 48,
    paddingHorizontal: 0,
    paddingVertical: 0,
    marginBottom: 8,
    overflow: 'hidden',
  },
  pollProgressFill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    backgroundColor: 'rgba(205, 133, 84, 0.16)',
  },
  pollOptionVoteArea: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 12,
    paddingRight: 8,
    paddingVertical: 12,
  },
  pollRadioOuter: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: colors.border,
    backgroundColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  pollRadioOuterPicked: {
    borderColor: colors.primary,
    backgroundColor: colors.primary,
  },
  pollRadioInnerDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#FFFFFF',
  },
  pollOptionLabel: {
    fontSize: 14.5,
    color: colors.textPrimary,
    fontWeight: '500',
    flex: 1,
  },
  pollOptionLabelPicked: {
    fontWeight: '700',
    color: colors.heading,
  },
  pollOptionVotersArea: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 8,
    paddingRight: 10,
    paddingVertical: 12,
  },
  pollAvatarStack: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  pollVoterAvatarWrap: {
    width: 27,
    height: 27,
    borderRadius: 13.5,
    borderWidth: 1.5,
    borderColor: colors.card,
    backgroundColor: colors.card,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  pollExtraCountPill: {
    minWidth: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: colors.borderLight,
    borderWidth: 1.5,
    borderColor: colors.card,
    paddingHorizontal: 5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pollExtraCountText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: colors.heading,
  },
  pollFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 6,
  },
  pollTotalText: {
    fontSize: 12.5,
    color: colors.textSecondary,
    fontWeight: '500',
  },
  pollManageLink: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.primary,
  },
  voterModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 20,
  },
  voterModalCard: {
    width: '100%',
    maxWidth: 400,
    backgroundColor: colors.card,
    borderRadius: 20,
    padding: 18,
    overflow: 'hidden',
  },
  voterModalSubtitle: {
    fontSize: 12.5,
    color: colors.textSecondary,
    marginTop: 2,
  },
  voterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 9,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  voterInfo: {
    flex: 1,
    marginLeft: 10,
  },
  voterName: {
    fontSize: 14.5,
    fontWeight: '600',
    color: colors.heading,
  },
  voterTime: {
    fontSize: 12,
    color: colors.textMuted,
    marginTop: 1,
  },
  voterEmptyWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 24,
    gap: 8,
  },
  voterEmptyText: {
    fontSize: 13.5,
    color: colors.textSecondary,
    textAlign: 'center',
  },
  voterNoticeBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: colors.surface,
    borderRadius: 10,
    padding: 10,
    marginTop: 10,
  },
  voterNoticeText: {
    flex: 1,
    fontSize: 12.5,
    lineHeight: 18,
    color: colors.textSecondary,
  },
  typingBanner: {
    paddingHorizontal: 16,
    paddingVertical: 4,
    backgroundColor: colors.background,
  },
  typingBannerText: {
    fontSize: 12,
    fontStyle: 'italic',
    color: colors.textSecondary,
  },
  replyBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: colors.borderLight,
  },
  replyBannerLabel: {
    fontSize: 11.5,
    fontWeight: '700',
    color: colors.primary,
  },
  replyBannerText: {
    fontSize: 12.5,
    color: colors.textSecondary,
  },
  quickBar: {
    flexDirection: 'row',
    paddingHorizontal: 14,
    paddingVertical: 8,
    gap: 8,
    backgroundColor: colors.card,
    borderTopWidth: 1,
    borderTopColor: colors.borderLight,
  },
  quickBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
    paddingVertical: 7,
    paddingHorizontal: 6,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.borderLight,
    overflow: 'hidden',
  },
  quickBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: colors.heading,
  },
  inputRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    paddingHorizontal: 12,
    paddingTop: 8,
    paddingBottom: 10,
    backgroundColor: colors.card,
    gap: 8,
  },
  attachCircleBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textInput: {
    flex: 1,
    backgroundColor: colors.surface,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 14,
    paddingVertical: 9,
    fontSize: 14.5,
    color: colors.textPrimary,
    maxHeight: 100,
  },
  sendBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: colors.heading,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.16,
    shadowRadius: 4,
    elevation: 3,
    overflow: 'hidden',
  },
  sendBtnDisabled: { opacity: 0.45 },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.5)',
    justifyContent: 'flex-end',
  },
  bottomSheet: {
    backgroundColor: colors.card,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 20,
    paddingTop: 12,
    paddingBottom: Platform.OS === 'ios' ? 32 : 20,
    overflow: 'hidden',
  },
  sheetHandle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: colors.border,
    alignSelf: 'center',
    marginBottom: 14,
  },
  sheetTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: colors.heading,
    marginBottom: 10,
  },
  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 14,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  menuRowText: {
    fontSize: 15,
    fontWeight: '600',
    color: colors.heading,
  },
  pollModalSheet: {
    backgroundColor: colors.card,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    padding: 20,
    paddingBottom: Platform.OS === 'ios' ? 34 : 20,
    maxHeight: '88%',
    overflow: 'hidden',
  },
  pollModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
  },
  fieldLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.heading,
    marginTop: 8,
    marginBottom: 6,
  },
  modalInput: {
    backgroundColor: colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: colors.textPrimary,
    marginBottom: 8,
  },
  pollOptionInputRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 8,
  },
  addOptionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    paddingVertical: 6,
    marginBottom: 6,
  },
  addOptionBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.primary,
  },
  durationRow: {
    flexDirection: 'row',
    gap: 8,
    marginBottom: 14,
  },
  durationChip: {
    flex: 1,
    paddingVertical: 8,
    borderRadius: 10,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.borderLight,
    alignItems: 'center',
    overflow: 'hidden',
  },
  durationChipActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  durationChipText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  durationChipTextActive: {
    color: '#FFFFFF',
  },
  submitBtn: {
    backgroundColor: colors.primary,
    borderRadius: 14,
    paddingVertical: 14,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  submitBtnText: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '700',
  },
  locationBubbleCard: {
    backgroundColor: colors.surface,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.borderLight,
    padding: 10,
    minWidth: 195,
    overflow: 'hidden',
  },
  locationBubbleCardMe: {
    backgroundColor: 'rgba(255,255,255,0.16)',
    borderColor: 'rgba(255,255,255,0.28)',
  },
  locationBubbleHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 4,
  },
  locationBubbleTitle: {
    flex: 1,
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.heading,
  },
  locationBubbleAddr: {
    fontSize: 12,
    color: colors.textSecondary,
    marginBottom: 8,
    lineHeight: 16,
  },
  locationBubbleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.cardBg,
    borderRadius: 8,
    paddingVertical: 6,
    paddingHorizontal: 10,
    overflow: 'hidden',
  },
  locationBubbleBtnMe: {
    backgroundColor: 'rgba(255,255,255,0.24)',
  },
  locationBubbleBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  gpsShareBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.cardBg,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    paddingVertical: 11,
    marginBottom: 10,
    overflow: 'hidden',
  },
  gpsShareBtnText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.primaryDark,
  },
  locPredRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 9,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  locPredMain: {
    fontSize: 13.5,
    fontWeight: '700',
    color: colors.heading,
  },
  locPredSub: {
    fontSize: 11.5,
    color: colors.textSecondary,
  },
  locPreviewCard: {
    backgroundColor: colors.cardBg,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 12,
    marginBottom: 12,
    overflow: 'hidden',
  },
  locPreviewTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: colors.heading,
    marginBottom: 2,
  },
  locPreviewAddr: {
    fontSize: 12,
    color: colors.textSecondary,
    marginBottom: 4,
  },
  locPreviewCoord: {
    fontSize: 11.5,
    fontWeight: '600',
    color: colors.primary,
  },
});

export default ConversationScreen;
