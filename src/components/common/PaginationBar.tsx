import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '../../theme/colors';

export const DEFAULT_PAGE_SIZE = 6;

interface PaginationBarProps {
  currentPage: number;
  totalItems: number;
  pageSize?: number;
  onPageChange: (page: number) => void;
}

const PaginationBar: React.FC<PaginationBarProps> = ({
  currentPage,
  totalItems,
  pageSize = DEFAULT_PAGE_SIZE,
  onPageChange,
}) => {
  if (totalItems <= pageSize) {
    return null;
  }

  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize));
  const safePage = Math.min(Math.max(1, currentPage), totalPages);
  const canPrev = safePage > 1;
  const canNext = safePage < totalPages;

  return (
    <View style={styles.container}>
      <TouchableOpacity
        style={[styles.navBtn, !canPrev && styles.navBtnDisabled]}
        onPress={() => canPrev && onPageChange(safePage - 1)}
        disabled={!canPrev}
        activeOpacity={0.75}
        accessibilityRole="button"
        accessibilityLabel="Trang trước"
      >
        <Ionicons
          name="chevron-back"
          size={16}
          color={canPrev ? colors.primary : colors.textMuted}
        />
        <Text
          style={[styles.navText, !canPrev && styles.navTextDisabled]}
          numberOfLines={1}
          adjustsFontSizeToFit
          allowFontScaling={false}
        >
          Trước
        </Text>
      </TouchableOpacity>

      <View style={styles.pagePill}>
        <Text
          style={styles.pageText}
          numberOfLines={1}
          adjustsFontSizeToFit
          allowFontScaling={false}
        >
          Trang {safePage} / {totalPages}
        </Text>
      </View>

      <TouchableOpacity
        style={[styles.navBtn, !canNext && styles.navBtnDisabled]}
        onPress={() => canNext && onPageChange(safePage + 1)}
        disabled={!canNext}
        activeOpacity={0.75}
        accessibilityRole="button"
        accessibilityLabel="Trang sau"
      >
        <Text
          style={[styles.navText, !canNext && styles.navTextDisabled]}
          numberOfLines={1}
          adjustsFontSizeToFit
          allowFontScaling={false}
        >
          Sau
        </Text>
        <Ionicons
          name="chevron-forward"
          size={16}
          color={canNext ? colors.primary : colors.textMuted}
        />
      </TouchableOpacity>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 12,
    marginBottom: 8,
    paddingHorizontal: 10,
    paddingVertical: 8,
    borderRadius: 14,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  navBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    minWidth: 78,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: 10,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  navBtnDisabled: {
    opacity: 0.48,
    backgroundColor: colors.surface,
  },
  navText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.primary,
  },
  navTextDisabled: {
    color: colors.textMuted,
  },
  pagePill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 10,
    backgroundColor: colors.cardBg,
    flexShrink: 1,
    overflow: 'hidden',
  },
  pageText: {
    fontSize: 13,
    fontWeight: '700',
    color: colors.heading,
  },
});

export default PaginationBar;
