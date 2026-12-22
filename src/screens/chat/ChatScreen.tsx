import React, { useState, useCallback, useMemo, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  StatusBar,
  RefreshControl,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { colors } from '../../theme/colors';
import { ListLoadingState } from '../../components/common/LoadingScreen';
import { EmptyState } from '../../components/common/EmptyState';
import { Avatar } from '../../components/ui/Avatar';
import chatService, { ConversationSummary, buildChatWsUrl } from '../../services/api/chatService';
import tripService from '../../services/api/tripService';
import tokenStorage from '../../services/storage/tokenStorage';
import { useTripStore } from '../../store/useTripStore';
import { getApiErrorMessage } from '../../utils/apiError';
import { parseLocationMessage } from '../../utils/chatLocation';
import type { ChatScreenNavigationProp } from '../../types/navigation';

const formatConversationTime = (iso?: string): string => {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const isToday =
    date.getDate() === now.getDate() &&
    date.getMonth() === now.getMonth() &&
    date.getFullYear() === now.getFullYear();

  if (isToday) {
    return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  }
  return `${String(date.getDate()).padStart(2, '0')}/${String(date.getMonth() + 1).padStart(2, '0')}`;
};

const getPreviewText = (conv: ConversationSummary): string => {
  const preview = conv.lastMessagePreview;
  if (!preview) {
    if (conv.unreadCount > 0) {
      return `Bạn có ${conv.unreadCount} tin nhắn chưa đọc`;
    }
    return `${conv.activeMemberCount} thành viên trong chuyến đi`;
  }
  if (preview.deleted) {
    return 'Tin nhắn đã bị thu hồi';
  }
  if (preview.kind === 'poll') {
    return preview.text ? `Bình chọn: ${preview.text}` : 'Đã tạo một cuộc bình chọn mới';
  }
  if (preview.kind === 'media') {
    const caption = preview.text?.trim();
    return caption ? `Đã gửi ảnh / video: ${caption}` : 'Đã gửi ảnh / video';
  }
  const sharedLoc = parseLocationMessage(preview.text);
  if (sharedLoc) {
    return `Đã chia sẻ vị trí: ${sharedLoc.name}`;
  }
  return preview.text?.trim() || `${conv.activeMemberCount} thành viên trong chuyến đi`;
};

const ChatScreen = () => {
  const navigation = useNavigation<ChatScreenNavigationProp>();

  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [tripAvatars, setTripAvatars] = useState<Record<string, string | undefined>>({});
  const [searchQuery, setSearchQuery] = useState('');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [nextCursor, setNextCursor] = useState<string | undefined>(undefined);
  const [loadingMore, setLoadingMore] = useState(false);
  const hasLoadedRef = useRef(false);
  const isMountedRef = useRef(true);

  const fetchConversations = useCallback(
    async (mode: 'initial' | 'refresh' | 'silent' = 'initial', appendCursor?: string) => {
      if (appendCursor) {
        setLoadingMore(true);
      } else if (mode === 'refresh') {
        setRefreshing(true);
      } else if (mode === 'initial' && !hasLoadedRef.current) {
        setLoading(true);
      }
      if (!appendCursor && mode !== 'silent') {
        setLoadError(null);
      }

      try {
        const res = await chatService.listConversations(appendCursor, 30);
        if (!isMountedRef.current) return;
        hasLoadedRef.current = true;
        setNextCursor(res.nextCursor);
        setConversations((prev) => {
          if (!appendCursor) return res.conversations;
          const existingIds = new Set(prev.map((c) => c.id));
          return [...prev, ...res.conversations.filter((c) => !existingIds.has(c.id))];
        });

        // Ưu tiên lấy ảnh bìa từ useTripStore để tránh bão N+1 request
        const storeTrips = useTripStore.getState().trips || [];
        const storeCoverMap: Record<string, string> = {};
        storeTrips.forEach((t) => {
          if (t.id && t.coverImage) {
            storeCoverMap[t.id] = t.coverImage;
          }
        });
        if (Object.keys(storeCoverMap).length > 0) {
          setTripAvatars((prev) => ({ ...storeCoverMap, ...prev }));
        }

        const missingTripIds = Array.from(
          new Set(
            res.conversations
              .filter((c) => !c.avt_url && c.tripId && !storeCoverMap[c.tripId])
              .map((c) => c.tripId)
          )
        );
        if (missingTripIds.length > 0) {
          Promise.allSettled(
            missingTripIds.slice(0, 6).map(async (tid) => {
              const trip = await tripService.getTripById(tid);
              return { tid, coverImage: trip?.coverImage };
            })
          ).then((results) => {
            if (!isMountedRef.current) return;
            setTripAvatars((prev) => {
              const next = { ...prev };
              results.forEach((r) => {
                if (r.status === 'fulfilled' && r.value.coverImage) {
                  next[r.value.tid] = r.value.coverImage;
                }
              });
              return next;
            });
          });
        }
      } catch (err: unknown) {
        if (!isMountedRef.current) return;
        if (!appendCursor && mode !== 'silent') {
          setLoadError(getApiErrorMessage(err, 'Không thể tải danh sách cuộc trò chuyện.'));
          if (!hasLoadedRef.current) {
            setConversations([]);
          }
        }
      } finally {
        if (isMountedRef.current) {
          setLoading(false);
          setRefreshing(false);
          setLoadingMore(false);
        }
      }
    },
    []
  );

  useFocusEffect(
    useCallback(() => {
      isMountedRef.current = true;
      let active = true;
      let ws: WebSocket | null = null;

      void fetchConversations(hasLoadedRef.current ? 'silent' : 'initial');

      tokenStorage.getAccessToken().then((token) => {
        if (!active || !token) return;
        try {
          ws = new WebSocket(buildChatWsUrl('/realtime/me', token));
          ws.onmessage = (evt) => {
            try {
              const frame = JSON.parse(evt.data);
              if (
                frame?.type === 'chat.conversationUpdated' ||
                frame?.type === 'chat.conversationRemoved' ||
                frame?.type === 'chat.conversationInfoUpdated' ||
                frame?.type === 'chat.syncRequired'
              ) {
                void fetchConversations('silent');
              }
            } catch {
              // ignore malformed realtime frame
            }
          };
        } catch {
          // ignore ws failure, manual refresh remains active
        }
      });

      return () => {
        active = false;
        isMountedRef.current = false;
        if (ws) {
          ws.close();
          ws = null;
        }
      };
    }, [fetchConversations])
  );

  const filteredConversations = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return conversations.filter((c) => {
      if (unreadOnly && c.unreadCount <= 0) return false;
      if (q && !c.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [conversations, searchQuery, unreadOnly]);

  const openConversation = (conv: ConversationSummary) => {
    navigation.navigate('Conversation', {
      chatId: conv.id,
      chatName: conv.name,
      tripId: conv.tripId,
      isDirect: false,
      memberCount: conv.activeMemberCount,
    });
  };

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <StatusBar barStyle="dark-content" />

      {/* Header */}
      <View style={styles.header}>
        <Text style={styles.headerTitle} numberOfLines={1}>
          Trò chuyện
        </Text>
        {(conversations.length > 0 || searchQuery.trim().length > 0) && (
          <TouchableOpacity
            style={styles.newGroupBtn}
            onPress={() => navigation.navigate('CreateTrip')}
            activeOpacity={0.85}
          >
            <Ionicons name="add-circle-outline" size={17} color={colors.primary} style={{ marginRight: 5 }} />
            <Text style={styles.newGroupBtnText} numberOfLines={1} adjustsFontSizeToFit allowFontScaling={false}>
              Tạo chuyến
            </Text>
          </TouchableOpacity>
        )}
      </View>

      {/* Search bar */}
      <View style={styles.searchWrap}>
        <View style={styles.searchBar}>
          <Ionicons name="search-outline" size={18} color={colors.textSecondary} style={{ marginRight: 8 }} />
          <TextInput
            style={styles.searchInput}
            placeholder="Tìm kiếm cuộc trò chuyện theo tên chuyến đi..."
            placeholderTextColor={colors.textMuted}
            value={searchQuery}
            onChangeText={setSearchQuery}
          />
          {searchQuery.length > 0 && (
            <TouchableOpacity onPress={() => setSearchQuery('')}>
              <Ionicons name="close-circle" size={18} color={colors.textMuted} />
            </TouchableOpacity>
          )}
        </View>
        <TouchableOpacity
          style={[styles.unreadFilterPill, unreadOnly && styles.unreadFilterPillActive]}
          onPress={() => setUnreadOnly((v) => !v)}
          activeOpacity={0.8}
        >
          <Text
            style={[styles.unreadFilterText, unreadOnly && styles.unreadFilterTextActive]}
            numberOfLines={1}
            adjustsFontSizeToFit
            allowFontScaling={false}
          >
            Chưa đọc
          </Text>
        </TouchableOpacity>
      </View>

      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.container}
        keyboardShouldPersistTaps="handled"
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => fetchConversations('refresh')}
            colors={[colors.primary]}
            tintColor={colors.primary}
          />
        }
      >
        <Text style={styles.sectionLabel}>Cuộc trò chuyện đoàn ({filteredConversations.length})</Text>

        {loading ? (
          <ListLoadingState message="Đang tải các cuộc trò chuyện..." count={4} />
        ) : loadError ? (
          <EmptyState
            icon="alert-circle-outline"
            title="Không thể tải trò chuyện"
            subtitle={loadError}
            actionLabel="Thử lại"
            onAction={() => fetchConversations('initial')}
          />
        ) : filteredConversations.length === 0 ? (
          <EmptyState
            icon="chatbubbles-outline"
            title={searchQuery.trim() ? 'Không tìm thấy kết quả' : 'Chưa có cuộc trò chuyện nào'}
            subtitle={
              searchQuery.trim()
                ? 'Không có cuộc trò chuyện nào khớp với từ khoá tìm kiếm.'
                : 'Nhóm trò chuyện sẽ tự động được tạo khi bạn tạo mới hoặc tham gia một chuyến đi.'
            }
            actionLabel={searchQuery.trim() ? undefined : 'Tạo chuyến đi mới'}
            onAction={searchQuery.trim() ? undefined : () => navigation.navigate('CreateTrip')}
          />
        ) : (
          filteredConversations.map((conv) => {
            const avatarUrl = conv.avt_url || tripAvatars[conv.tripId];
            const isMuted = Boolean(
              conv.mutedUntil && new Date(conv.mutedUntil).getTime() > Date.now()
            );

            return (
              <TouchableOpacity
                key={conv.id}
                style={[styles.chatRow, conv.unreadCount > 0 && styles.chatRowUnread]}
                onPress={() => openConversation(conv)}
                activeOpacity={0.78}
              >
                <View style={styles.avatarWrap}>
                  <Avatar
                    uri={avatarUrl || null}
                    name={conv.name || 'R'}
                    size="md"
                    style={styles.chatAvatar}
                  />
                  <View style={styles.groupBadge}>
                    <Ionicons name="people" size={10} color="#FFFFFF" />
                  </View>
                </View>

                <View style={styles.chatInfo}>
                  <View style={styles.chatTop}>
                    <Text
                      style={[
                        styles.chatName,
                        conv.unreadCount > 0 && { color: colors.heading },
                      ]}
                      numberOfLines={1}
                    >
                      {conv.name}
                    </Text>
                    <View style={styles.timeRow}>
                      {isMuted && (
                        <Ionicons
                          name="notifications-off-outline"
                          size={13}
                          color={colors.textMuted}
                          style={{ marginRight: 4 }}
                        />
                      )}
                      {typeof conv.activeMemberCount === 'number' && conv.activeMemberCount > 0 ? (
                        <View style={styles.memberMiniPill}>
                          <Ionicons name="people-outline" size={11} color={colors.textSecondary} />
                          <Text style={styles.memberMiniText}>{conv.activeMemberCount}</Text>
                        </View>
                      ) : null}
                      <Text style={styles.chatTime}>
                        {formatConversationTime(conv.lastActivityAt)}
                      </Text>
                    </View>
                  </View>

                  <View style={styles.chatBottom}>
                    <Text
                      style={[
                        styles.chatLastMsg,
                        conv.unreadCount > 0 && styles.chatLastMsgUnread,
                      ]}
                      numberOfLines={1}
                    >
                      {getPreviewText(conv)}
                    </Text>
                    {conv.unreadCount > 0 && (
                      <View style={styles.unreadBadge}>
                        <Text style={styles.unreadText}>
                          {conv.unreadCount > 99 ? '99+' : conv.unreadCount}
                        </Text>
                      </View>
                    )}
                  </View>
                </View>
              </TouchableOpacity>
            );
          })
        )}

        {nextCursor && filteredConversations.length > 0 ? (
          <TouchableOpacity
            style={styles.loadMoreBtn}
            disabled={loadingMore}
            activeOpacity={0.8}
            onPress={() => void fetchConversations('silent', nextCursor)}
          >
            {loadingMore ? (
              <ActivityIndicator size="small" color={colors.primary} />
            ) : (
              <Text style={styles.loadMoreBtnText} numberOfLines={1} adjustsFontSizeToFit allowFontScaling={false}>
                Tải thêm cuộc trò chuyện
              </Text>
            )}
          </TouchableOpacity>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 10,
  },
  headerTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: colors.heading,
    flex: 1,
    marginRight: 10,
  },
  newGroupBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 18,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  newGroupBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: colors.primary,
  },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 18,
    paddingBottom: 10,
  },
  searchBar: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.card,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.borderLight,
    paddingHorizontal: 12,
    height: 42,
    overflow: 'hidden',
  },
  unreadFilterPill: {
    height: 42,
    paddingHorizontal: 12,
    borderRadius: 14,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
    overflow: 'hidden',
  },
  unreadFilterPillActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  unreadFilterText: {
    fontSize: 12,
    fontWeight: '700',
    color: colors.heading,
  },
  unreadFilterTextActive: {
    color: colors.textLight,
  },
  searchInput: {
    flex: 1,
    fontSize: 13.5,
    color: colors.textPrimary,
    paddingVertical: 0,
  },
  container: {
    paddingHorizontal: 18,
    paddingBottom: 32,
  },
  sectionLabel: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.textSecondary,
    marginBottom: 10,
  },
  chatRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.card,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.borderLight,
    padding: 13,
    marginBottom: 10,
    overflow: 'hidden',
    elevation: 2,
    shadowColor: colors.heading,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.05,
    shadowRadius: 4,
  },
  chatRowUnread: {
    borderLeftWidth: 3.5,
    borderLeftColor: colors.primary,
    backgroundColor: colors.surface,
  },
  memberMiniPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    backgroundColor: colors.cardBg,
    borderRadius: 8,
    paddingHorizontal: 6,
    paddingVertical: 2,
    marginRight: 6,
    overflow: 'hidden',
  },
  memberMiniText: {
    fontSize: 10.5,
    fontWeight: '700',
    color: colors.textSecondary,
  },
  avatarWrap: {
    position: 'relative',
    marginRight: 13,
  },
  chatAvatar: {
    width: 50,
    height: 50,
    borderRadius: 25,
    backgroundColor: colors.surface,
  },
  avatarFallback: {
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarFallbackText: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '800',
  },
  groupBadge: {
    position: 'absolute',
    bottom: 0,
    right: 0,
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1.5,
    borderColor: colors.card,
  },
  chatInfo: { flex: 1 },
  chatTop: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 4,
  },
  chatName: {
    fontSize: 15.5,
    fontWeight: '700',
    color: colors.textPrimary,
    flex: 1,
    marginRight: 8,
  },
  timeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
  },
  chatTime: { fontSize: 12, color: colors.textMuted },
  chatBottom: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  chatLastMsg: {
    fontSize: 13.5,
    color: colors.textSecondary,
    flex: 1,
    marginRight: 8,
  },
  chatLastMsgUnread: {
    color: colors.heading,
    fontWeight: '600',
  },
  unreadBadge: {
    backgroundColor: colors.primary,
    borderRadius: 10,
    minWidth: 20,
    height: 20,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  unreadText: { color: '#FFFFFF', fontSize: 11, fontWeight: '700' },
  loadMoreBtn: {
    marginTop: 6,
    paddingVertical: 11,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  loadMoreBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.primaryDark,
  },
});

export default ChatScreen;
