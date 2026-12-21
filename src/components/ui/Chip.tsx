import React from 'react';
import { TouchableOpacity, StyleSheet, ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Typography } from './Typography';
import { colors } from '../../theme/colors';

interface ChipProps {
  label: string;
  isActive?: boolean;
  onPress?: () => void;
  onDismiss?: () => void;
  style?: ViewStyle;
}

export const Chip = ({
  label,
  isActive = false,
  onPress,
  onDismiss,
  style,
}: ChipProps) => {
  const containerStyle = [
    styles.container,
    isActive ? styles.activeContainer : styles.inactiveContainer,
    style,
  ];

  return (
    <TouchableOpacity
      style={containerStyle}
      onPress={onPress}
      disabled={!onPress}
      activeOpacity={0.7}
    >
      <Typography
        variant="caption"
        weight="600"
        color={isActive ? 'light' : 'primary'}
      >
        {label}
      </Typography>

      {onDismiss && (
        <TouchableOpacity
          onPress={onDismiss}
          style={styles.dismissButton}
          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
        >
          <Ionicons
            name="close"
            size={12}
            color={isActive ? colors.textLight : colors.primary}
          />
        </TouchableOpacity>
      )}
    </TouchableOpacity>
  );
};

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 20,
    borderWidth: 1,
    marginRight: 8,
    marginBottom: 8,
    overflow: 'hidden',
  },
  activeContainer: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
  },
  inactiveContainer: {
    backgroundColor: 'transparent',
    borderColor: colors.border,
  },
  dismissButton: {
    marginLeft: 6,
    justifyContent: 'center',
    alignItems: 'center',
  },
});
