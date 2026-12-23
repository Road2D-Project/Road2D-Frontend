import React from 'react';
import { View, StyleSheet, ViewProps, StyleProp, ViewStyle } from 'react-native';
import { colors } from '../../theme/colors';

interface CardProps extends ViewProps {
  children: React.ReactNode;
  shadow?: 'none' | 'sm' | 'md' | 'lg';
  radius?: 'sm' | 'md' | 'lg' | 'full';
  padding?: 'none' | 'sm' | 'md' | 'lg';
  bgColor?: string;
  bordered?: boolean;
}

export const Card = ({
  children,
  shadow = 'sm',
  radius = 'md',
  padding = 'md',
  bgColor = colors.card,
  bordered = false,
  style,
  ...props
}: CardProps) => {
  if (shadow !== 'none') {
    const outerStyle: StyleProp<ViewStyle> = [
      { backgroundColor: bgColor },
      styles[`shadow_${shadow}`],
      styles[`radius_${radius}`],
      style,
    ];
    const innerStyle: StyleProp<ViewStyle> = [
      styles.base,
      bordered && styles.bordered,
      styles[`radius_${radius}`],
      styles[`padding_${padding}`],
    ];
    return (
      <View style={outerStyle} {...props}>
        <View style={innerStyle}>{children}</View>
      </View>
    );
  }

  const containerStyle: StyleProp<ViewStyle> = [
    styles.base,
    { backgroundColor: bgColor },
    bordered && styles.bordered,
    styles.shadow_none,
    styles[`radius_${radius}`],
    styles[`padding_${padding}`],
    style,
  ];

  return (
    <View style={containerStyle} {...props}>
      {children}
    </View>
  );
};

const styles = StyleSheet.create({
  base: {
    overflow: 'hidden',
  },
  bordered: {
    borderWidth: 1,
    borderColor: colors.borderLight,
  },
  // Shadows
  shadow_none: {
    elevation: 0,
    shadowColor: 'transparent',
  },
  shadow_sm: {
    elevation: 2,
    shadowColor: colors.heading,
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.06,
    shadowRadius: 4,
  },
  shadow_md: {
    elevation: 4,
    shadowColor: colors.heading,
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 6,
  },
  shadow_lg: {
    elevation: 8,
    shadowColor: colors.heading,
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.14,
    shadowRadius: 10,
  },
  // Radius
  radius_sm: {
    borderRadius: 8,
  },
  radius_md: {
    borderRadius: 12,
  },
  radius_lg: {
    borderRadius: 16,
  },
  radius_full: {
    borderRadius: 9999,
  },
  // Padding
  padding_none: {
    padding: 0,
  },
  padding_sm: {
    padding: 8,
  },
  padding_md: {
    padding: 16,
  },
  padding_lg: {
    padding: 24,
  },
});
