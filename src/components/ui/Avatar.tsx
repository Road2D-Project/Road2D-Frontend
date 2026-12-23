import React, { useState, useEffect } from 'react';
import { View, Image, StyleSheet, ViewStyle, StyleProp } from 'react-native';
import { Typography } from './Typography';
import { colors } from '../../theme/colors';

type AvatarSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

interface AvatarProps {
  uri?: string | null;
  name?: string;
  size?: AvatarSize;
  showOnlineBadge?: boolean;
  isOnline?: boolean;
  style?: StyleProp<ViewStyle>;
}

const sizeMap: Record<AvatarSize, number> = {
  xs: 24,
  sm: 32,
  md: 48,
  lg: 64,
  xl: 96,
};

export const Avatar = ({
  uri,
  name,
  size = 'md',
  showOnlineBadge = false,
  isOnline = false,
  style,
}: AvatarProps) => {
  const sizeValue = sizeMap[size];
  const radius = sizeValue / 2;
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [uri]);

  const outerStyle = [
    styles.outerContainer,
    { width: sizeValue, height: sizeValue, borderRadius: radius },
    style,
  ];

  const innerStyle = [
    styles.innerCircle,
    { borderRadius: radius },
  ];

  const initialsStyle =
    size === 'xs'
      ? styles.initialsXs
      : size === 'sm'
        ? styles.initialsSm
        : size === 'md'
          ? styles.initialsMd
          : size === 'lg'
            ? styles.initialsLg
            : styles.initialsXl;

  const getInitials = (fullName?: string) => {
    if (!fullName) return '?';
    const parts = fullName.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return '?';
    if (parts.length === 1) return parts[0].charAt(0).toUpperCase();
    return (parts[0].charAt(0) + parts[parts.length - 1].charAt(0)).toUpperCase();
  };

  return (
    <View style={outerStyle}>
      <View style={innerStyle}>
        {uri && !imgFailed ? (
          <Image
            source={{ uri }}
            style={styles.image}
            resizeMode="cover"
            onError={() => setImgFailed(true)}
          />
        ) : (
          <View style={styles.placeholder}>
            <Typography
              variant={size === 'xs' || size === 'sm' ? 'caption' : 'h3'}
              color="light"
              weight="600"
              style={initialsStyle}
              numberOfLines={1}
              adjustsFontSizeToFit
              allowFontScaling={false}
            >
              {getInitials(name)}
            </Typography>
          </View>
        )}
      </View>

      {showOnlineBadge && (
        <View
          style={[
            styles.badge,
            {
              backgroundColor: isOnline ? colors.success : colors.textSecondary,
              width: sizeValue * 0.25,
              height: sizeValue * 0.25,
              borderRadius: (sizeValue * 0.25) / 2,
              bottom: 0,
              right: 0,
            },
          ]}
        />
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  outerContainer: {
    justifyContent: 'center',
    alignItems: 'center',
    position: 'relative',
  },
  innerCircle: {
    width: '100%',
    height: '100%',
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: colors.border,
    overflow: 'hidden',
  },
  initialsXs: {
    fontSize: 9.5,
    lineHeight: 15,
    includeFontPadding: false,
  },
  initialsSm: {
    fontSize: 11,
    lineHeight: 16,
    includeFontPadding: false,
  },
  initialsMd: {
    fontSize: 16,
    lineHeight: 22,
    includeFontPadding: false,
  },
  initialsLg: {
    fontSize: 22,
    lineHeight: 28,
    includeFontPadding: false,
  },
  initialsXl: {
    fontSize: 32,
    lineHeight: 38,
    includeFontPadding: false,
  },
  image: {
    width: '100%',
    height: '100%',
  },
  placeholder: {
    width: '100%',
    height: '100%',
    backgroundColor: colors.secondary,
    justifyContent: 'center',
    alignItems: 'center',
  },
  badge: {
    position: 'absolute',
    borderWidth: 2,
    borderColor: colors.textLight,
  },
});
