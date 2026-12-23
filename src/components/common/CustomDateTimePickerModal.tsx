/**
 * CustomDateTimePickerModal.tsx
 * Bộ chọn ngày và giờ xuất phát tuỳ biến theo tông màu Road2D (#CD8554, #5D3A29, #FDFBF7).
 */
import React, { useState, useMemo, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  Modal,
  TouchableOpacity,
  ScrollView,
  Alert,
} from 'react-native';
import { Ionicons, Feather } from '@expo/vector-icons';
import { colors } from '../../theme/colors';

const C = {
  primary: colors.primary,
  primaryDark: colors.primaryDark,
  heading: colors.heading,
  text: colors.textPrimary,
  sub: colors.textSecondary,
  bg: colors.background,
  card: colors.card,
  border: colors.border,
  disabled: colors.textMuted,
  todayRing: colors.primary,
};

interface Props {
  visible: boolean;
  initialDate?: Date;
  minDate?: Date;
  onClose: () => void;
  onConfirm: (date: Date) => void;
}

const WEEKDAYS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
const HOURS = Array.from({ length: 24 }, (_, i) => i);
const MINUTES = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55];

export const CustomDateTimePickerModal: React.FC<Props> = ({
  visible,
  initialDate,
  minDate,
  onClose,
  onConfirm,
}) => {
  const baseDate = initialDate || new Date();
  const [selectedYear, setSelectedYear] = useState(baseDate.getFullYear());
  const [selectedMonth, setSelectedMonth] = useState(baseDate.getMonth()); // 0-11
  const [selectedDay, setSelectedDay] = useState(baseDate.getDate());
  const [selectedHour, setSelectedHour] = useState(baseDate.getHours());
  const [selectedMinute, setSelectedMinute] = useState(
    Math.round(baseDate.getMinutes() / 5) * 5 % 60
  );

  const [activeTab, setActiveTab] = useState<'date' | 'time'>('date');
  const wasVisibleRef = React.useRef(false);

  useEffect(() => {
    const justOpened = visible && !wasVisibleRef.current;
    wasVisibleRef.current = visible;
    if (!justOpened) return;
    const raw = initialDate || new Date();
    const d = minDate && raw.getTime() < minDate.getTime() ? new Date(minDate.getTime()) : raw;
    setSelectedYear(d.getFullYear());
    setSelectedMonth(d.getMonth());
    setSelectedDay(d.getDate());
    setSelectedHour(d.getHours());
    const roundedMin = (Math.ceil(d.getMinutes() / 5) * 5) % 60;
    if (minDate && d.getTime() === minDate.getTime() && Math.ceil(d.getMinutes() / 5) * 5 === 60) {
      const bumped = new Date(d.getTime() + 5 * 60 * 1000);
      setSelectedYear(bumped.getFullYear());
      setSelectedMonth(bumped.getMonth());
      setSelectedDay(bumped.getDate());
      setSelectedHour(bumped.getHours());
      setSelectedMinute(roundedMin);
    } else {
      setSelectedMinute(roundedMin);
    }
    setActiveTab('date');
  }, [visible, initialDate, minDate]);

  const minDayStartMs = useMemo(() => {
    if (!minDate) return null;
    return new Date(minDate.getFullYear(), minDate.getMonth(), minDate.getDate()).getTime();
  }, [minDate]);

  const isPrevMonthDisabled = useMemo(() => {
    if (!minDate) return false;
    return (
      selectedYear < minDate.getFullYear() ||
      (selectedYear === minDate.getFullYear() && selectedMonth <= minDate.getMonth())
    );
  }, [minDate, selectedYear, selectedMonth]);

  // Tính toán số ngày trong tháng
  const daysInMonth = useMemo(() => {
    return new Date(selectedYear, selectedMonth + 1, 0).getDate();
  }, [selectedYear, selectedMonth]);

  // Thứ của ngày đầu tháng (0 = Sunday, 1 = Monday,...) -> đổi sang Monday = 0
  const firstDayOfWeek = useMemo(() => {
    const day = new Date(selectedYear, selectedMonth, 1).getDay();
    return day === 0 ? 6 : day - 1;
  }, [selectedYear, selectedMonth]);

  // Tính toán số tuần và các ô ngày (đảm bảo Chủ Nhật không bao giờ bị rớt hàng hay trống)
  const calendarWeeks = useMemo(() => {
    const cells: Array<{ day: number | null }> = [];
    for (let i = 0; i < firstDayOfWeek; i++) {
      cells.push({ day: null });
    }
    for (let d = 1; d <= daysInMonth; d++) {
      cells.push({ day: d });
    }
    while (cells.length % 7 !== 0) {
      cells.push({ day: null });
    }
    const weeks: Array<Array<{ day: number | null }>> = [];
    for (let i = 0; i < cells.length; i += 7) {
      weeks.push(cells.slice(i, i + 7));
    }
    return weeks;
  }, [firstDayOfWeek, daysInMonth]);

  const handlePrevMonth = () => {
    if (isPrevMonthDisabled) return;
    const nextMonth = selectedMonth === 0 ? 11 : selectedMonth - 1;
    const nextYear = selectedMonth === 0 ? selectedYear - 1 : selectedYear;
    const maxDay = new Date(nextYear, nextMonth + 1, 0).getDate();
    setSelectedYear(nextYear);
    setSelectedMonth(nextMonth);
    setSelectedDay((d) => {
      let clamped = Math.min(d, maxDay);
      if (minDate && nextYear === minDate.getFullYear() && nextMonth === minDate.getMonth()) {
        clamped = Math.max(clamped, minDate.getDate());
      }
      return clamped;
    });
  };

  const handleNextMonth = () => {
    const nextMonth = selectedMonth === 11 ? 0 : selectedMonth + 1;
    const nextYear = selectedMonth === 11 ? selectedYear + 1 : selectedYear;
    const maxDay = new Date(nextYear, nextMonth + 1, 0).getDate();
    setSelectedYear(nextYear);
    setSelectedMonth(nextMonth);
    setSelectedDay((d) => Math.min(d, maxDay));
  };

  const handleConfirm = () => {
    const finalDate = new Date(
      selectedYear,
      selectedMonth,
      selectedDay,
      selectedHour,
      selectedMinute,
      0,
      0
    );
    if (minDate && finalDate.getTime() < minDate.getTime() - 60 * 1000) {
      Alert.alert(
        'Thời gian không hợp lệ',
        'Vui lòng chọn thời gian khởi hành từ hiện tại trở đi.'
      );
      return;
    }
    onConfirm(finalDate);
  };

  const pad = (n: number) => (n < 10 ? `0${n}` : `${n}`);

  const formattedPreview = useMemo(() => {
    const d = new Date(
      selectedYear,
      selectedMonth,
      selectedDay,
      selectedHour,
      selectedMinute
    );
    const dayName = ['Chủ Nhật', 'Thứ Hai', 'Thứ Ba', 'Thứ Tư', 'Thứ Năm', 'Thứ Sáu', 'Thứ Bảy'][
      d.getDay()
    ];
    return `${pad(selectedHour)}:${pad(selectedMinute)}, ${dayName}, ${pad(selectedDay)}/${pad(
      selectedMonth + 1
    )}/${selectedYear}`;
  }, [selectedYear, selectedMonth, selectedDay, selectedHour, selectedMinute]);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.overlay}>
        <View style={styles.card}>
          {/* Header */}
          <View style={styles.header}>
            <View>
              <Text style={styles.title}>Chọn thời gian khởi hành</Text>
              <Text style={styles.subTitle}>Dự kiến giờ xuất phát của cả đoàn</Text>
            </View>
            <TouchableOpacity style={styles.closeBtn} onPress={onClose}>
              <Ionicons name="close" size={20} color={C.heading} />
            </TouchableOpacity>
          </View>

          {/* Result preview pill */}
          <View style={styles.previewBox}>
            <Ionicons name="time" size={18} color={C.primary} style={{ marginRight: 8 }} />
            <Text style={styles.previewText} numberOfLines={1}>
              {formattedPreview}
            </Text>
          </View>

          {/* Switch tab Date vs Time */}
          <View style={styles.tabContainer}>
            <TouchableOpacity
              style={[styles.tabBtn, activeTab === 'date' && styles.tabBtnActive]}
              onPress={() => setActiveTab('date')}
            >
              <Feather
                name="calendar"
                size={15}
                color={activeTab === 'date' ? colors.textLight : C.sub}
                style={{ marginRight: 6 }}
              />
              <Text style={[styles.tabBtnText, activeTab === 'date' && styles.tabBtnTextActive]}>
                Ngày {pad(selectedDay)}/{pad(selectedMonth + 1)}
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.tabBtn, activeTab === 'time' && styles.tabBtnActive]}
              onPress={() => setActiveTab('time')}
            >
              <Feather
                name="clock"
                size={15}
                color={activeTab === 'time' ? colors.textLight : C.sub}
                style={{ marginRight: 6 }}
              />
              <Text style={[styles.tabBtnText, activeTab === 'time' && styles.tabBtnTextActive]}>
                Giờ {pad(selectedHour)}:{pad(selectedMinute)}
              </Text>
            </TouchableOpacity>
          </View>

          {/* Tab 1: Calendar */}
          {activeTab === 'date' ? (
            <View style={styles.calendarWrap}>
              {/* Month Navigator */}
              <View style={styles.monthNav}>
                <TouchableOpacity
                  style={[styles.navArrow, isPrevMonthDisabled && { opacity: 0.35 }]}
                  onPress={handlePrevMonth}
                  disabled={isPrevMonthDisabled}
                >
                  <Ionicons name="chevron-back" size={18} color={C.heading} />
                </TouchableOpacity>
                <Text style={styles.monthTitle}>
                  Tháng {selectedMonth + 1}, {selectedYear}
                </Text>
                <TouchableOpacity style={styles.navArrow} onPress={handleNextMonth}>
                  <Ionicons name="chevron-forward" size={18} color={C.heading} />
                </TouchableOpacity>
              </View>

              {/* Weekdays */}
              <View style={styles.weekdayRow}>
                {WEEKDAYS.map((w) => (
                  <View key={w} style={styles.weekdayCol}>
                    <Text
                      style={[
                        styles.weekdayText,
                        w === 'CN' && { color: C.primary, fontWeight: '800' },
                      ]}
                    >
                      {w}
                    </Text>
                  </View>
                ))}
              </View>

              {/* Days Grid - Vẽ từng hàng tuần 7 ngày, đảm bảo Chủ Nhật không bao giờ trống */}
              <View style={styles.daysGrid}>
                {calendarWeeks.map((week, weekIdx) => (
                  <View key={`week-${weekIdx}`} style={styles.weekRow}>
                    {week.map((cell, cellIdx) => {
                      if (cell.day === null) {
                        return <View key={`empty-${weekIdx}-${cellIdx}`} style={styles.dayCell} />;
                      }
                      const isSelected = cell.day === selectedDay;
                      const cellMs = new Date(selectedYear, selectedMonth, cell.day).getTime();
                      const isBeforeMin = minDayStartMs !== null && cellMs < minDayStartMs;

                      return (
                        <TouchableOpacity
                          key={`day-${cell.day}`}
                          style={[
                            styles.dayCell,
                            isSelected && !isBeforeMin && styles.dayCellSelected,
                            isBeforeMin && { opacity: 0.35 },
                          ]}
                          onPress={() => {
                            if (!isBeforeMin) setSelectedDay(cell.day!);
                          }}
                          disabled={isBeforeMin}
                          activeOpacity={0.7}
                        >
                          <Text
                            style={[
                              styles.dayText,
                              isBeforeMin && { color: C.disabled },
                              isSelected && !isBeforeMin && styles.dayTextSelected,
                              cellIdx === 6 && !isSelected && !isBeforeMin && { color: C.primaryDark },
                            ]}
                          >
                            {cell.day}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                ))}
              </View>
            </View>
          ) : (
            /* Tab 2: Time Picker (Hour & Minute - Hệ 24h dạng 2 cột trực quan) */
            <View style={styles.timeWrap}>
              <View style={styles.timeCol}>
                <Text style={styles.timeColLabel}>Giờ</Text>
                <ScrollView
                  style={styles.timeScroll}
                  showsVerticalScrollIndicator={false}
                  nestedScrollEnabled
                  bounces={false}
                  overScrollMode="never"
                >
                  {HOURS.map((h) => {
                    const isSelected = h === selectedHour;
                    return (
                      <TouchableOpacity
                        key={`h-${h}`}
                        style={[styles.timeItem, isSelected && styles.timeItemSelected]}
                        onPress={() => setSelectedHour(h)}
                      >
                        <Text
                          style={[styles.timeItemText, isSelected && styles.timeItemTextSelected]}
                        >
                          {pad(h)}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              </View>

              <View style={styles.timeCenterDivider}>
                <Text style={styles.timeColonText}>:</Text>
              </View>

              <View style={styles.timeCol}>
                <Text style={styles.timeColLabel}>Phút</Text>
                <ScrollView
                  style={styles.timeScroll}
                  showsVerticalScrollIndicator={false}
                  nestedScrollEnabled
                  bounces={false}
                  overScrollMode="never"
                >
                  {MINUTES.map((m) => {
                    const isSelected = m === selectedMinute;
                    return (
                      <TouchableOpacity
                        key={`m-${m}`}
                        style={[styles.timeItem, isSelected && styles.timeItemSelected]}
                        onPress={() => setSelectedMinute(m)}
                      >
                        <Text
                          style={[styles.timeItemText, isSelected && styles.timeItemTextSelected]}
                        >
                          {pad(m)}
                        </Text>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>
              </View>
            </View>
          )}

          {/* Action buttons */}
          <View style={styles.actionRow}>
            <TouchableOpacity style={styles.cancelBtn} onPress={onClose}>
              <Text style={styles.cancelBtnText}>Huỷ</Text>
            </TouchableOpacity>

            <TouchableOpacity style={styles.confirmBtn} onPress={handleConfirm}>
              <Text style={styles.confirmBtnText}>Xác nhận ngày giờ</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.55)',
    justifyContent: 'flex-end',
  },
  card: {
    backgroundColor: C.bg,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 28,
    maxHeight: '85%',
    overflow: 'hidden',
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  title: {
    fontSize: 17,
    fontWeight: '700',
    color: C.heading,
  },
  subTitle: {
    fontSize: 12,
    color: C.sub,
    marginTop: 2,
  },
  closeBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.cardBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 14,
    borderWidth: 1,
    borderColor: C.border,
    overflow: 'hidden',
  },
  previewText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: C.heading,
    flex: 1,
  },
  tabContainer: {
    flexDirection: 'row',
    backgroundColor: colors.cardBg,
    borderRadius: 12,
    padding: 3,
    marginBottom: 14,
    overflow: 'hidden',
  },
  tabBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 9,
    borderRadius: 10,
  },
  tabBtnActive: {
    backgroundColor: C.primary,
    shadowColor: C.primary,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.25,
    shadowRadius: 3,
    elevation: 2,
  },
  tabBtnText: {
    fontSize: 13,
    fontWeight: '600',
    color: C.sub,
  },
  tabBtnTextActive: {
    color: colors.textLight,
    fontWeight: '700',
  },
  calendarWrap: {
    backgroundColor: C.card,
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: C.border,
    minHeight: 280,
    overflow: 'hidden',
  },
  monthNav: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  navArrow: {
    padding: 6,
    borderRadius: 8,
    backgroundColor: colors.surface,
  },
  monthTitle: {
    fontSize: 15,
    fontWeight: '700',
    color: C.heading,
  },
  weekdayRow: {
    flexDirection: 'row',
    width: '100%',
    marginBottom: 8,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
    paddingBottom: 6,
  },
  weekdayCol: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  weekdayText: {
    textAlign: 'center',
    fontSize: 12,
    fontWeight: '700',
    color: C.sub,
  },
  daysGrid: {
    width: '100%',
  },
  weekRow: {
    flexDirection: 'row',
    width: '100%',
    marginVertical: 2,
  },
  dayCell: {
    flex: 1,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 19,
  },
  dayCellSelected: {
    backgroundColor: C.primary,
  },
  dayText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: C.heading,
  },
  dayTextSelected: {
    color: colors.textLight,
    fontWeight: '800',
  },
  timeWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: C.card,
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: C.border,
    height: 280,
    overflow: 'hidden',
  },
  timeCol: {
    flex: 1,
    height: '100%',
  },
  timeColLabel: {
    fontSize: 11,
    fontWeight: '800',
    color: C.sub,
    textAlign: 'center',
    marginBottom: 8,
    letterSpacing: 0.5,
  },
  timeScroll: {
    flex: 1,
  },
  timeItem: {
    paddingVertical: 10,
    alignItems: 'center',
    borderRadius: 10,
    marginVertical: 2,
  },
  timeItemSelected: {
    backgroundColor: C.primary,
  },
  timeItemText: {
    fontSize: 14,
    fontWeight: '600',
    color: C.text,
  },
  timeItemTextSelected: {
    color: colors.textLight,
    fontWeight: '800',
  },
  timeCenterDivider: {
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 8,
  },
  timeColonText: {
    fontSize: 24,
    fontWeight: '800',
    color: C.primary,
    marginTop: 18,
  },
  actionRow: {
    flexDirection: 'row',
    gap: 12,
    marginTop: 18,
  },
  cancelBtn: {
    flex: 1,
    height: 48,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: C.border,
    backgroundColor: C.card,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelBtnText: {
    fontSize: 14.5,
    fontWeight: '600',
    color: C.sub,
  },
  confirmBtn: {
    flex: 2,
    height: 48,
    borderRadius: 14,
    backgroundColor: C.primary,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: C.primary,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.25,
    shadowRadius: 5,
    elevation: 3,
  },
  confirmBtnText: {
    fontSize: 14.5,
    fontWeight: '700',
    color: colors.textLight,
  },
});

export default CustomDateTimePickerModal;
