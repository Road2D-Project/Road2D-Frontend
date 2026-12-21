import React from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Defs, LinearGradient, Stop, Rect, Path, Circle } from 'react-native-svg';

/**
 * CardScrimGradient — Smooth transparent-to-espresso scrim over cover photos
 * so photography stays bright at the top while white text stays crisp at the bottom.
 */
export const CardScrimGradient: React.FC<{
  id?: string;
  opacityTop?: number;
  opacityMid?: number;
  opacityBottom?: number;
}> = ({
  id = 'road2dCardScrim',
  opacityTop = 0.24,
  opacityMid = 0.42,
  opacityBottom = 0.84,
}) => (
  <View style={StyleSheet.absoluteFill} pointerEvents="none">
    <Svg width="100%" height="100%" preserveAspectRatio="none">
      <Defs>
        <LinearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <Stop offset="0" stopColor="#1C110A" stopOpacity={opacityTop} />
          <Stop offset="0.48" stopColor="#1C110A" stopOpacity={opacityMid} />
          <Stop offset="1" stopColor="#1C110A" stopOpacity={opacityBottom} />
        </LinearGradient>
      </Defs>
      <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${id})`} />
    </Svg>
  </View>
);

/**
 * TerracottaCoverGradient — Editorial gradient backdrop for hero cards, profile banners,
 * and photo-less Explore route cards, staying strictly inside Road2D's Terracotta-Cream palette.
 */
export const TerracottaCoverGradient: React.FC<{
  variant?: 'hero' | 'profile' | 'route';
  id?: string;
}> = ({ variant = 'hero', id }) => {
  const gradId = id || `road2dTerracotta_${variant}`;

  if (variant === 'route') {
    return (
      <View style={StyleSheet.absoluteFill} pointerEvents="none">
        <Svg width="100%" height="100%" viewBox="0 0 360 110" preserveAspectRatio="none">
          <Defs>
            <LinearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
              <Stop offset="0" stopColor="#F8F1E7" stopOpacity="1" />
              <Stop offset="0.52" stopColor="#EFE0CF" stopOpacity="1" />
              <Stop offset="1" stopColor="#E1C9AF" stopOpacity="1" />
            </LinearGradient>
          </Defs>
          <Rect x="0" y="0" width="360" height="110" fill={`url(#${gradId})`} />
          {/* Layered warm sand mountain ridges */}
          <Path
            d="M0 90 L64 46 L118 76 L186 30 L254 68 L314 38 L360 66 L360 110 L0 110 Z"
            fill="#E3CEB6"
            fillOpacity="0.45"
          />
          <Path
            d="M0 100 L82 64 L152 88 L226 52 L298 84 L360 58 L360 110 L0 110 Z"
            fill="#D4B596"
            fillOpacity="0.3"
          />
          {/* Subtle sun halo */}
          <Circle cx="308" cy="24" r="32" fill="#CD8554" fillOpacity="0.14" />
          {/* Curved dotted terracotta road path */}
          <Path
            d="M-8 84 C 60 28, 128 96, 202 48 S 300 22, 372 62"
            stroke="#A85A32"
            strokeWidth="2.4"
            strokeOpacity="0.42"
            strokeDasharray="5 5"
            fill="none"
          />
          <Circle cx="68" cy="56" r="4.5" fill="#4CAF50" fillOpacity="0.72" />
          <Circle cx="202" cy="48" r="3.5" fill="#CD8554" fillOpacity="0.65" />
          <Circle cx="312" cy="40" r="4.5" fill="#5D3A29" fillOpacity="0.68" />
        </Svg>
      </View>
    );
  }

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <Svg width="100%" height="100%" viewBox="0 0 360 180" preserveAspectRatio="none">
        <Defs>
          <LinearGradient id={gradId} x1="0" y1="0" x2="1" y2="1">
            <Stop offset="0" stopColor={variant === 'profile' ? '#A85A32' : '#9B5630'} stopOpacity="1" />
            <Stop offset="0.52" stopColor="#6D3C24" stopOpacity="1" />
            <Stop offset="1" stopColor="#3E2316" stopOpacity="1" />
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="360" height="180" fill={`url(#${gradId})`} />
        <Circle cx="315" cy="36" r="88" fill="#CD8554" fillOpacity="0.14" />
        <Circle cx="38" cy="164" r="70" fill="#E8D0BC" fillOpacity="0.08" />
        <Path
          d="M-12 132 C 62 66, 138 156, 218 92 S 314 38, 378 86"
          stroke="#FAF5EE"
          strokeWidth="2"
          strokeOpacity="0.16"
          strokeDasharray="6 6"
          fill="none"
        />
        <Path
          d="M-12 156 C 72 106, 152 174, 240 120 S 322 72, 378 118"
          stroke="#FAF5EE"
          strokeWidth="1.2"
          strokeOpacity="0.09"
          fill="none"
        />
      </Svg>
    </View>
  );
};
