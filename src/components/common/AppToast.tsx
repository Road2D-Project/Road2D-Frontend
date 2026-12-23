import React, { useEffect, useRef, useState } from 'react';
import { Animated, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '../../theme/colors';
import { useToastStore } from '../../store/useToastStore';

interface AppToastProps {
  inModal?: boolean;
  active?: boolean;
  bottomOffset?: number;
}

export const AppToast: React.FC<AppToastProps> = ({
  inModal = false,
  active = true,
  bottomOffset,
}) => {
  const insets = useSafeAreaInsets();
  const message = useToastStore((s) => s.message);
  const visible = useToastStore((s) => s.visible);
  const toastId = useToastStore((s) => s.toastId);
  const modalHostCount = useToastStore((s) => s.modalHostCount);
  const registerModalHost = useToastStore((s) => s.registerModalHost);
  const unregisterModalHost = useToastStore((s) => s.unregisterModalHost);

  const [mounted, setMounted] = useState(false);
  const [displayText, setDisplayText] = useState('');
  const opacity = useRef(new Animated.Value(0)).current;
  const translateY = useRef(new Animated.Value(12)).current;
  const shouldShowRef = useRef(false);

  useEffect(() => {
    if (!inModal || !active) return;
    registerModalHost();
    return () => {
      unregisterModalHost();
    };
  }, [inModal, active, registerModalHost, unregisterModalHost]);

  const shouldShow = inModal ? active && visible : visible && modalHostCount === 0;
  shouldShowRef.current = shouldShow;

  useEffect(() => {
    if (shouldShow && message) {
      setDisplayText(message);
      setMounted(true);
      opacity.stopAnimation();
      translateY.stopAnimation();
      Animated.parallel([
        Animated.timing(opacity, {
          toValue: 1,
          duration: 180,
          useNativeDriver: true,
        }),
        Animated.timing(translateY, {
          toValue: 0,
          duration: 180,
          useNativeDriver: true,
        }),
      ]).start();
      return;
    }

    if (!shouldShow && mounted) {
      opacity.stopAnimation();
      translateY.stopAnimation();
      Animated.parallel([
        Animated.timing(opacity, {
          toValue: 0,
          duration: 180,
          useNativeDriver: true,
        }),
        Animated.timing(translateY, {
          toValue: 12,
          duration: 180,
          useNativeDriver: true,
        }),
      ]).start(({ finished }) => {
        if (finished && !shouldShowRef.current) {
          setMounted(false);
        }
      });
    }
  }, [shouldShow, message, toastId, mounted, opacity, translateY]);

  if (!mounted || !displayText) {
    return null;
  }

  const bottom =
    bottomOffset !== undefined
      ? insets.bottom + bottomOffset
      : inModal
        ? Math.max(insets.bottom, 16) + 20
        : Math.max(insets.bottom, 12) + 78;

  return (
    <View style={[styles.container, { bottom }]} pointerEvents="none">
      <Animated.View
        style={[
          styles.pill,
          {
            opacity,
            transform: [{ translateY }],
          },
        ]}
      >
        <Ionicons
          name="checkmark-circle"
          size={16}
          color={colors.primaryDark}
          style={styles.icon}
        />
        <Text style={styles.text} numberOfLines={2}>
          {displayText}
        </Text>
      </Animated.View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    position: 'absolute',
    left: 20,
    right: 20,
    alignItems: 'center',
    zIndex: 9999,
    elevation: 20,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    maxWidth: '88%',
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 999,
    backgroundColor: colors.border,
    borderWidth: 1,
    borderColor: 'rgba(168, 90, 50, 0.28)',
    shadowColor: colors.heading,
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.16,
    shadowRadius: 8,
    elevation: 6,
  },
  icon: {
    marginRight: 7,
  },
  text: {
    fontSize: 12.5,
    lineHeight: 17.5,
    fontWeight: '600',
    color: colors.heading,
    flexShrink: 1,
  },
});

export default AppToast;
