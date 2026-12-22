import React, { useState } from 'react';
import {
  View,
  TextInput,
  TextInputProps,
  StyleSheet,
  TouchableOpacity,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Typography } from './Typography';
import { colors } from '../../theme/colors';
import {
  copyOrShareErrorReport,
  splitDiagnosticMessage,
} from '../../utils/apiError';

interface InputProps extends TextInputProps {
  label?: string;
  error?: string;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
  showCharacterCount?: boolean;
  labelStyle?: any;
  inputContainerStyle?: any;
}

export const Input = ({
  label,
  error,
  leftIcon,
  rightIcon,
  showCharacterCount,
  maxLength,
  value = '',
  style,
  labelStyle,
  inputContainerStyle,
  secureTextEntry,
  ...props
}: InputProps) => {
  const [isFocused, setIsFocused] = useState(false);
  const [isPasswordVisible, setIsPasswordVisible] = useState(false);

  const hasDiagnostic = Boolean(error && splitDiagnosticMessage(error).diagnostic);

  const containerBorderColor = error
    ? colors.error
    : isFocused
      ? colors.primary
      : colors.border;

  return (
    <View style={styles.container}>
      {label && (
        <Typography variant="label" style={[styles.label, labelStyle]}>
          {label}
        </Typography>
      )}

      <View style={[styles.inputContainer, { borderColor: containerBorderColor }, inputContainerStyle]}>
        {leftIcon && <View style={styles.leftIcon}>{leftIcon}</View>}

        <TextInput
          style={[styles.input, style]}
          onFocus={() => setIsFocused(true)}
          onBlur={() => setIsFocused(false)}
          value={value}
          maxLength={maxLength}
          secureTextEntry={secureTextEntry && !isPasswordVisible}
          placeholderTextColor={colors.textMuted}
          {...props}
        />

        {secureTextEntry ? (
          <TouchableOpacity
            style={styles.rightIcon}
            onPress={() => setIsPasswordVisible(!isPasswordVisible)}
            hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
          >
            <Ionicons
              name={isPasswordVisible ? 'eye-off-outline' : 'eye-outline'}
              size={20}
              color={colors.textSecondary}
            />
          </TouchableOpacity>
        ) : (
          rightIcon && <View style={styles.rightIcon}>{rightIcon}</View>
        )}
      </View>

      <View style={styles.footer}>
        <View style={styles.errorContainer}>
          {error ? (
            <>
              <Typography variant="caption" color="error" selectable>
                {error}
              </Typography>
              {hasDiagnostic ? (
                <TouchableOpacity
                  style={styles.copyErrorBtn}
                  activeOpacity={0.75}
                  onPress={() => {
                    void copyOrShareErrorReport(label || 'Lỗi biểu mẫu', error);
                  }}
                >
                  <Ionicons name="copy-outline" size={12} color={colors.primary} />
                  <Typography
                    variant="caption"
                    color={colors.primary}
                    weight="700"
                    style={styles.copyErrorBtnText}
                  >
                    Sao chép chi tiết lỗi
                  </Typography>
                </TouchableOpacity>
              ) : null}
            </>
          ) : (
            <View /> // Placeholder to push character count to the right
          )}
        </View>

        {showCharacterCount && maxLength && (
          <Typography variant="caption" color="secondary">
            {value.length}/{maxLength}
          </Typography>
        )}
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    marginBottom: 16,
  },
  label: {
    marginBottom: 8,
    color: colors.heading,
  },
  inputContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderRadius: 12,
    backgroundColor: colors.card,
    paddingHorizontal: 12,
    minHeight: 48,
    overflow: 'hidden',
  },
  input: {
    flex: 1,
    color: colors.textPrimary,
    fontSize: 14.5,
    paddingVertical: 12,
  },
  leftIcon: {
    marginRight: 8,
  },
  rightIcon: {
    marginLeft: 8,
  },
  footer: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginTop: 4,
  },
  errorContainer: {
    flex: 1,
    marginRight: 8,
  },
  copyErrorBtn: {
    marginTop: 6,
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 6,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  copyErrorBtnText: {
    marginLeft: 4,
    fontSize: 11,
  },
});
