import React from 'react';
import { View, StyleSheet, TouchableOpacity } from 'react-native';
import { Feather, Ionicons } from '@expo/vector-icons';
import { Typography } from '../ui/Typography';
import { Button } from '../ui/Button';
import { colors } from '../../theme/colors';
import {
  copyOrShareErrorReport,
  splitDiagnosticMessage,
} from '../../utils/apiError';

interface EmptyStateProps {
  icon?: React.ReactNode | keyof typeof Ionicons.glyphMap;
  title: string;
  message?: string;
  subtitle?: string;
  actionLabel?: string;
  onAction?: () => void;
}

export const EmptyState = ({
  icon,
  title,
  message,
  subtitle,
  actionLabel,
  onAction,
}: EmptyStateProps) => {
  const displayMessage = message ?? subtitle ?? '';
  const { summary, diagnostic } = splitDiagnosticMessage(displayMessage);

  return (
    <View style={styles.container}>
      {icon ? (
        <View style={styles.iconContainer}>
          {typeof icon === 'string' ? (
            <View style={styles.iconCircle}>
              <Ionicons
                name={icon as keyof typeof Ionicons.glyphMap}
                size={32}
                color={colors.primary}
              />
            </View>
          ) : (
            icon
          )}
        </View>
      ) : null}
      <Typography variant="h2" align="center" style={styles.title}>
        {title}
      </Typography>
      {summary ? (
        <Typography
          variant="body"
          color="secondary"
          align="center"
          selectable
          style={diagnostic ? styles.messageCompact : styles.message}
        >
          {summary}
        </Typography>
      ) : null}
      {diagnostic ? (
        <View style={styles.diagnosticBox}>
          <Typography
            variant="caption"
            color="secondary"
            selectable
            style={styles.diagnosticText}
          >
            {diagnostic}
          </Typography>
          <TouchableOpacity
            style={styles.copyDiagBtn}
            activeOpacity={0.75}
            onPress={() => {
              void copyOrShareErrorReport(title, displayMessage);
            }}
          >
            <Feather name="copy" size={12} color={colors.primary} />
            <Typography
              variant="caption"
              color={colors.primary}
              weight="700"
              style={styles.copyDiagBtnText}
              numberOfLines={1}
              adjustsFontSizeToFit
              allowFontScaling={false}
            >
              Sao chép chi tiết lỗi
            </Typography>
          </TouchableOpacity>
        </View>
      ) : null}
      {actionLabel && onAction && (
        <Button title={actionLabel} onPress={onAction} style={styles.button} />
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 32,
  },
  iconContainer: {
    marginBottom: 18,
  },
  iconCircle: {
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  title: {
    fontSize: 17,
    lineHeight: 23,
    marginBottom: 8,
  },
  message: {
    fontSize: 13.5,
    lineHeight: 20,
    marginBottom: 24,
  },
  messageCompact: {
    fontSize: 13.5,
    lineHeight: 20,
    marginBottom: 12,
  },
  diagnosticBox: {
    width: '100%',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    padding: 10,
    marginBottom: 18,
    overflow: 'hidden',
  },
  diagnosticText: {
    fontSize: 11.5,
    lineHeight: 17,
    textAlign: 'left',
  },
  copyDiagBtn: {
    marginTop: 8,
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 8,
    backgroundColor: colors.cardBg,
    overflow: 'hidden',
  },
  copyDiagBtnText: {
    marginLeft: 5,
    fontSize: 11.5,
  },
  button: {
    minWidth: 200,
  },
});
