/**
 * LoginScreen.tsx
 *
 * Flow xác thực đồng bộ với Road2D-Backend (module/authentication):
 * - [landing]       → Đăng nhập tài khoản hoặc Tạo tài khoản mới
 * - [login-form]    → Đăng nhập bằng Username + Password (POST /v1/auth/user/login)
 * - [register-form] → Tạo tài khoản mới với Username + Email + Password + ConfirmPassword (POST /v1/auth/user/register)
 * - [forgot-form]   → Quên mật khẩu gửi email khôi phục (POST /v1/auth/user/forget-password { mail })
 * - [reset-form]    → Đặt lại mật khẩu bằng mã khôi phục trong email (POST /v1/auth/user/reset-password/:resetToken)
 */

import { Ionicons } from '@expo/vector-icons';
import React, { useState, useRef, useCallback } from 'react';
import {
  Animated,
  Easing,
  Image,
  ImageBackground,
  Modal,
  StatusBar,
  StyleSheet,
  Text,
  View,
  TouchableOpacity,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  Alert,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors } from '../../theme/colors';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import authService from '../../services/api/authService';
import tokenStorage from '../../services/storage/tokenStorage';
import { useAuthStore } from '../../store/useAuthStore';
import { useKeyboardHeight } from '../../hooks/useKeyboardHeight';
import {
  appendDiagnosticTag,
  copyOrShareErrorReport,
  getApiErrorMessage,
  getApiFieldErrors,
  getApiStatus,
} from '../../utils/apiError';
import type { LoginScreenNavigationProp } from '../../types/navigation';

type ScreenMode =
  | 'landing'
  | 'login-form'
  | 'register-form'
  | 'forgot-form'
  | 'reset-form';

const LOGIN_BG = require('../../assets/images/LoginBackground.png');
const APP_LOGO = require('../../assets/images/logoapp.png');

/**
 * Các component tĩnh được tách ra ngoài LoginScreen (kèm React.memo)
 * để tránh React unmount/remount ImageBackground & Logo gây nhấp nháy mỗi lần gõ phím.
 */
const AuthBackground = React.memo(() => (
  <ImageBackground source={LOGIN_BG} style={styles.background}>
    <View style={styles.overlay} />
  </ImageBackground>
));

const AuthBackButton = React.memo(({ onPress, compact }: { onPress: () => void; compact?: boolean }) => (
  <TouchableOpacity
    style={[styles.backButton, compact && styles.backButtonCompact]}
    onPress={onPress}
    activeOpacity={0.75}
  >
    <Ionicons name="arrow-back" size={22} color="#FFFFFF" />
  </TouchableOpacity>
));

const AuthSmallLogo = React.memo(({ subtitle, compact }: { subtitle: string; compact?: boolean }) => (
  <View style={[styles.formHeaderContainer, compact && styles.formHeaderContainerCompact]}>
    {!compact && (
      <View style={styles.logoContainerSmall}>
        <Image source={APP_LOGO} style={styles.logoImage} />
      </View>
    )}
    <Text style={[styles.titleCompact, compact && { marginTop: 0 }]}>Road2D</Text>
    <Text style={styles.subtitle}>{subtitle}</Text>
  </View>
));

const isStrongBackendPassword = (pw: string): boolean => {
  if (pw.length < 8 || pw.length > 32) return false;
  return (
    /[A-Z]/.test(pw) &&
    /[a-z]/.test(pw) &&
    /[0-9]/.test(pw) &&
    /[!@#$%^&*]/.test(pw)
  );
};

const LoginScreen = (_props: { navigation: LoginScreenNavigationProp }) => {
  const [mode, setMode] = useState<ScreenMode>('landing');
  const [isLoading, setIsLoading] = useState(false);
  const [legalModal, setLegalModal] = useState<'terms' | 'privacy' | null>(null);
  const { isKeyboardVisible } = useKeyboardHeight();
  const regSourceRef = useRef<'landing' | 'login-form'>('landing');
  const modeOpacity = useRef(new Animated.Value(1)).current;
  const modeTranslateX = useRef(new Animated.Value(0)).current;

  const switchMode = useCallback(
    (nextMode: ScreenMode, direction: 'forward' | 'back' = 'forward') => {
      setMode(nextMode);
      modeOpacity.setValue(0);
      modeTranslateX.setValue(direction === 'forward' ? 18 : -18);
      Animated.parallel([
        Animated.timing(modeOpacity, {
          toValue: 1,
          duration: 220,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
        Animated.timing(modeTranslateX, {
          toValue: 0,
          duration: 220,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: true,
        }),
      ]).start();
    },
    [modeOpacity, modeTranslateX]
  );

  // Login form state
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [formError, setFormError] = useState('');
  const [loginFieldErrors, setLoginFieldErrors] = useState<Record<string, string>>({});

  // Register form state
  const [regUsername, setRegUsername] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regConfirm, setRegConfirm] = useState('');
  const [regError, setRegError] = useState('');
  const [regFieldErrors, setRegFieldErrors] = useState<Record<string, string>>({});

  // Forgot & Reset Password form state
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotError, setForgotError] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [resetConfirmPassword, setResetConfirmPassword] = useState('');
  const [resetError, setResetError] = useState('');
  const [resetFieldErrors, setResetFieldErrors] = useState<Record<string, string>>({});

  const saveAndNavigate = async (accessToken: string, refreshToken: string, fallbackUsername?: string) => {
    await tokenStorage.saveTokens(accessToken, refreshToken);
    const uname = (fallbackUsername || username).trim();
    try {
      const me = await authService.getMe();
      if (!me?.id) {
        throw new Error('Không thể xác thực thông tin tài khoản. Vui lòng thử lại.');
      }
      useAuthStore.getState().login({
        id: me.id,
        name: me.displayName || me.username || uname,
        displayName: me.displayName,
        nickname: me.displayName || me.username || uname,
        username: me.username || uname,
        bio: me.bio,
        vehicleName: me.vehicleName,
        vehicle: me.vehicleName,
        vehicleNote: me.vehicleNote ?? '',
        vehicleId: me.vehicleNote ?? '',
        phone: me.numberPhone || '',
        numberPhone: me.numberPhone || '',
        email: me.email || '',
        avatar: me.avatarUrl || '',
        avatarUrl: me.avatarUrl,
        coverUrl: me.coverUrl,
        followerCount: me.followerCount,
        followingCount: me.followingCount,
        createdTime: me.created_at,
        updatedTime: me.updated_at,
      });
    } catch (err) {
      await tokenStorage.clearTokens();
      throw err;
    }
  };

  // ─── Username / Password Login ─────────────────────────────────────────────
  const handleLogin = async () => {
    if (isLoading) return;
    if (!username.trim()) {
      setLoginFieldErrors({ username: 'Vui lòng nhập tên đăng nhập.' });
      setFormError('');
      return;
    }
    if (!password.trim()) {
      setLoginFieldErrors({ password: 'Vui lòng nhập mật khẩu.' });
      setFormError('');
      return;
    }

    setIsLoading(true);
    setFormError('');
    setLoginFieldErrors({});
    try {
      const res = await authService.login({ username: username.trim(), password });
      await saveAndNavigate(res.data.access_token, res.data.refresh_token, username.trim());
    } catch (err: unknown) {
      const status = getApiStatus(err);
      const fieldErrors = getApiFieldErrors(err);
      if (status === 401) {
        setFormError(appendDiagnosticTag('Tên đăng nhập hoặc mật khẩu không chính xác.', err));
      } else if (status === 400 && Object.keys(fieldErrors).length > 0) {
        setLoginFieldErrors(fieldErrors);
        const hasMapped = Boolean(fieldErrors.username || fieldErrors.password);
        if (!hasMapped) {
          setFormError(getApiErrorMessage(err, 'Thông tin đăng nhập không hợp lệ.'));
        } else {
          setFormError(appendDiagnosticTag('Vui lòng kiểm tra lại thông tin đăng nhập.', err));
        }
      } else {
        setFormError(getApiErrorMessage(err, 'Đăng nhập thất bại. Vui lòng thử lại.'));
      }
    } finally {
      setIsLoading(false);
    }
  };

  // ─── Register New Account ──────────────────────────────────────────────────
  const handleRegisterAccount = async () => {
    if (isLoading) return;
    const cleanUser = regUsername.trim();
    const cleanEmail = regEmail.trim();
    setRegFieldErrors({});
    if (cleanUser.length < 4 || cleanUser.length > 16) {
      setRegFieldErrors({ username: 'Tên tài khoản phải từ 4 đến 16 ký tự.' });
      setRegError('');
      return;
    }
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setRegFieldErrors({ email: 'Vui lòng nhập địa chỉ Email hợp lệ.' });
      setRegError('');
      return;
    }
    if (!isStrongBackendPassword(regPassword)) {
      setRegFieldErrors({
        password: 'Mật khẩu phải từ 8 đến 32 ký tự, gồm chữ hoa, chữ thường, chữ số và ký tự đặc biệt (!@#$%^&*).',
      });
      setRegError('');
      return;
    }
    if (regPassword !== regConfirm) {
      setRegFieldErrors({ confirmPassword: 'Mật khẩu xác nhận không khớp.' });
      setRegError('');
      return;
    }

    setIsLoading(true);
    setRegError('');
    try {
      await authService.register({
        username: cleanUser,
        email: cleanEmail,
        password: regPassword,
        confirmPassword: regConfirm,
      });
    } catch (err: unknown) {
      const status = getApiStatus(err);
      const fieldErrors = getApiFieldErrors(err);
      if (status === 400 && Object.keys(fieldErrors).length > 0) {
        setRegFieldErrors(fieldErrors);
        const hasMapped = Boolean(
          fieldErrors.username ||
          fieldErrors.email ||
          fieldErrors.password ||
          fieldErrors.confirmPassword
        );
        if (!hasMapped) {
          setRegError(getApiErrorMessage(err, 'Thông tin đăng ký không hợp lệ.'));
        } else {
          setRegError(appendDiagnosticTag('Vui lòng kiểm tra các trường báo lỗi bên trên.', err));
        }
      } else {
        setRegError(
          getApiErrorMessage(
            err,
            'Không thể tạo tài khoản. Tên đăng nhập hoặc Email có thể đã tồn tại.'
          )
        );
      }
      setIsLoading(false);
      return;
    }

    // Đăng ký đã thành công (200/201) — tách riêng lỗi đăng nhập tự động để tránh bấm đăng ký lại gây trùng.
    try {
      const res = await authService.login({ username: cleanUser, password: regPassword });
      await saveAndNavigate(res.data.access_token, res.data.refresh_token, cleanUser);
    } catch (loginErr: unknown) {
      const msg = getApiErrorMessage(loginErr, 'Không thể đăng nhập tự động lúc này.');
      const alertBody = `Tài khoản @${cleanUser} đã được tạo nhưng đăng nhập tự động chưa hoàn tất.\n\n${msg}`;
      setUsername(cleanUser);
      setPassword('');
      setFormError('');
      setLoginFieldErrors({});
      switchMode('login-form', 'back');
      Alert.alert(
        'Đăng ký thành công',
        alertBody,
        [
          {
            text: 'Sao chép / Gửi lỗi',
            onPress: () => {
              void copyOrShareErrorReport('Lỗi đăng nhập tự động sau đăng ký', alertBody);
            },
          },
          { text: 'Đóng', style: 'cancel' },
        ]
      );
    } finally {
      setIsLoading(false);
    }
  };

  // ─── Forgot Password ───────────────────────────────────────────────────────
  const handleForgotPassword = async () => {
    if (isLoading) return;
    const cleanMail = forgotEmail.trim();
    if (!cleanMail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanMail)) {
      setForgotError('Vui lòng nhập địa chỉ Email đã đăng ký.');
      return;
    }

    setIsLoading(true);
    setForgotError('');
    try {
      await authService.forgetPassword(cleanMail);
      Alert.alert(
        'Đã gửi yêu cầu',
        'Liên kết hoặc mã đặt lại mật khẩu đã được gửi tới hộp thư của bạn. Bạn có thể mở liên kết trong email hoặc nhập mã khôi phục tại màn hình tiếp theo.',
        [
          {
            text: 'Nhập mã khôi phục',
            onPress: () => switchMode('reset-form', 'forward'),
          },
          {
            text: 'Về đăng nhập',
            onPress: () => switchMode('login-form', 'back'),
          },
        ]
      );
    } catch (err: unknown) {
      const fieldErrors = getApiFieldErrors(err);
      const mappedMailErr = fieldErrors.mail || fieldErrors.email;
      setForgotError(
        mappedMailErr
          ? appendDiagnosticTag(mappedMailErr, err)
          : getApiErrorMessage(err, 'Không thể gửi email khôi phục mật khẩu.')
      );
    } finally {
      setIsLoading(false);
    }
  };

  // ─── Reset Password with Token ─────────────────────────────────────────────
  const handleResetPassword = async () => {
    if (isLoading) return;
    setResetFieldErrors({});
    if (!resetToken.trim()) {
      setResetError('Vui lòng nhập mã khôi phục từ email.');
      setResetFieldErrors({ token: 'Vui lòng nhập mã khôi phục từ email.' });
      return;
    }
    const hasResetStrength =
      resetNewPassword.length >= 8 &&
      /[A-Z]/.test(resetNewPassword) &&
      /[a-z]/.test(resetNewPassword) &&
      /\d/.test(resetNewPassword) &&
      /[^A-Za-z0-9]/.test(resetNewPassword);
    if (!hasResetStrength) {
      setResetFieldErrors({
        password: 'Mật khẩu mới phải từ 8 ký tự trở lên, gồm chữ hoa, chữ thường, chữ số và ký tự đặc biệt.',
      });
      setResetError('');
      return;
    }
    if (resetNewPassword !== resetConfirmPassword) {
      setResetFieldErrors({ confirm_password: 'Mật khẩu xác nhận không khớp.' });
      setResetError('');
      return;
    }

    setIsLoading(true);
    setResetError('');
    try {
      await authService.resetPassword(resetToken.trim(), resetNewPassword, resetConfirmPassword);
      Alert.alert('Thành công', 'Mật khẩu của bạn đã được cập nhật. Vui lòng đăng nhập lại.', [
        {
          text: 'Đăng nhập ngay',
          onPress: () => {
            setPassword(resetNewPassword);
            setFormError('');
            setLoginFieldErrors({});
            switchMode('login-form', 'back');
          },
        },
      ]);
    } catch (err: unknown) {
      const status = getApiStatus(err);
      const fieldErrors = getApiFieldErrors(err);
      if (status === 400 && Object.keys(fieldErrors).length > 0) {
        setResetFieldErrors(fieldErrors);
        const hasMapped = Boolean(fieldErrors.token || fieldErrors.password || fieldErrors.confirm_password);
        if (!hasMapped) {
          setResetError(getApiErrorMessage(err, 'Mã khôi phục không hợp lệ hoặc đã hết hạn.'));
        } else {
          setResetError(appendDiagnosticTag('Vui lòng kiểm tra lại mật khẩu đặt lại.', err));
        }
      } else {
        setResetError(getApiErrorMessage(err, 'Mã khôi phục không hợp lệ hoặc đã hết hạn.'));
      }
    } finally {
      setIsLoading(false);
    }
  };

  const renderModeBody = () => {
    if (mode === 'landing') {
      return (
        <View style={styles.content}>
          <View style={styles.headerContainer}>
            <View style={styles.logoContainer}>
              <Image source={APP_LOGO} style={styles.logoImage} />
            </View>
            <Text style={styles.title}>Road2D</Text>
            <Text style={styles.subtitle}>Cùng nhau trên mọi chặng đường</Text>
          </View>

          <View style={styles.bottomContainer}>
            <Button
              title="Đăng nhập tài khoản"
              size="lg"
              style={styles.darkPrimaryBtn}
              textStyle={styles.authBtnText}
              leftIcon={<Ionicons name="person-outline" size={22} color="#FFF" />}
              onPress={() => {
                setFormError('');
                setLoginFieldErrors({});
                switchMode('login-form', 'forward');
              }}
            />

            <Button
              title="Tạo tài khoản mới"
              variant="outline"
              size="lg"
              textStyle={styles.authBtnText}
              leftIcon={<Ionicons name="person-add-outline" size={20} color={colors.primary} />}
              onPress={() => {
                regSourceRef.current = 'landing';
                setRegError('');
                setRegFieldErrors({});
                switchMode('register-form', 'forward');
              }}
            />

            <Text style={styles.termsText}>
              {'Bằng cách tiếp tục, bạn đồng ý với '}
              <Text style={styles.linkText} onPress={() => setLegalModal('terms')}>
                Điều khoản Sử dụng
              </Text>
              {' và '}
              <Text style={styles.linkText} onPress={() => setLegalModal('privacy')}>
                Chính sách Quyền riêng tư
              </Text>
              {' của chúng tôi.'}
            </Text>
          </View>
        </View>
      );
    }

    if (mode === 'login-form') {
      return (
        <ScrollView
          contentContainerStyle={[
            styles.formScrollContent,
            isKeyboardVisible && styles.formScrollContentCompact,
          ]}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}
        >
          <AuthBackButton compact={isKeyboardVisible} onPress={() => switchMode('landing', 'back')} />
          <AuthSmallLogo compact={isKeyboardVisible} subtitle="Đăng nhập tài khoản" />

          <View style={styles.formContainer}>
            <Input
              label="Tên tài khoản"
              placeholder="Nhập tên tài khoản"
              value={username}
              onChangeText={(t) => {
                setUsername(t);
                setFormError('');
                setLoginFieldErrors((prev) => ({ ...prev, username: '' }));
              }}
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="next"
              error={loginFieldErrors.username}
              style={styles.inputDark}
              labelStyle={styles.labelLight}
              inputContainerStyle={styles.inputContainerDark}
              placeholderTextColor={colors.textMuted}
            />
            <Input
              label="Mật khẩu"
              placeholder="Nhập mật khẩu"
              value={password}
              onChangeText={(t) => {
                setPassword(t);
                setFormError('');
                setLoginFieldErrors((prev) => ({ ...prev, password: '' }));
              }}
              secureTextEntry
              returnKeyType="done"
              onSubmitEditing={handleLogin}
              error={loginFieldErrors.password || formError}
              style={styles.inputDark}
              labelStyle={styles.labelLight}
              inputContainerStyle={styles.inputContainerDark}
              placeholderTextColor={colors.textMuted}
            />

            <TouchableOpacity
              style={styles.forgotPasswordButton}
              onPress={() => {
                setForgotError('');
                switchMode('forgot-form', 'forward');
              }}
            >
              <Text style={styles.forgotPasswordText}>Quên mật khẩu?</Text>
            </TouchableOpacity>

            <Button
              title="Đăng nhập"
              size="lg"
              style={styles.darkPrimaryBtn}
              textStyle={styles.authBtnText}
              loading={isLoading}
              disabled={isLoading}
              onPress={handleLogin}
            />

            <TouchableOpacity
              style={styles.registerLinkButton}
              onPress={() => {
                regSourceRef.current = 'login-form';
                setRegUsername(username.trim());
                setRegPassword('');
                setRegConfirm('');
                setRegError('');
                setRegFieldErrors({});
                switchMode('register-form', 'forward');
              }}
            >
              <Text style={styles.registerLinkText}>Chưa có tài khoản? Bấm để tạo tài khoản mới</Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      );
    }

    if (mode === 'register-form') {
      return (
        <ScrollView
          contentContainerStyle={[
            styles.formScrollContent,
            isKeyboardVisible && styles.formScrollContentCompact,
          ]}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}
        >
          <AuthBackButton compact={isKeyboardVisible} onPress={() => switchMode(regSourceRef.current, 'back')} />
          <AuthSmallLogo compact={isKeyboardVisible} subtitle="Đăng ký tài khoản mới" />

          <View style={styles.formContainer}>
            <Input
              label="Tên tài khoản"
              placeholder="Từ 4 đến 16 ký tự (ví dụ: MinhNguyen)"
              value={regUsername}
              onChangeText={(t) => {
                setRegUsername(t);
                setRegError('');
                setRegFieldErrors((prev) => ({ ...prev, username: '' }));
              }}
              autoCapitalize="none"
              autoCorrect={false}
              error={regFieldErrors.username}
              style={styles.inputDark}
              labelStyle={styles.labelLight}
              inputContainerStyle={styles.inputContainerDark}
              placeholderTextColor={colors.textMuted}
            />
            <Input
              label="Địa chỉ Email"
              placeholder="Ví dụ: ban@gmail.com"
              value={regEmail}
              onChangeText={(t) => {
                setRegEmail(t);
                setRegError('');
                setRegFieldErrors((prev) => ({ ...prev, email: '' }));
              }}
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              error={regFieldErrors.email}
              style={styles.inputDark}
              labelStyle={styles.labelLight}
              inputContainerStyle={styles.inputContainerDark}
              placeholderTextColor={colors.textMuted}
            />
            <Input
              label="Mật khẩu"
              placeholder="Tối thiểu 8 ký tự"
              value={regPassword}
              onChangeText={(t) => {
                setRegPassword(t);
                setRegError('');
                setRegFieldErrors((prev) => ({ ...prev, password: '' }));
              }}
              secureTextEntry
              error={regFieldErrors.password}
              style={styles.inputDark}
              labelStyle={styles.labelLight}
              inputContainerStyle={styles.inputContainerDark}
              placeholderTextColor={colors.textMuted}
            />
            <Input
              label="Xác nhận mật khẩu"
              placeholder="Nhập lại mật khẩu"
              value={regConfirm}
              onChangeText={(t) => {
                setRegConfirm(t);
                setRegError('');
                setRegFieldErrors((prev) => ({ ...prev, confirmPassword: '' }));
              }}
              secureTextEntry
              returnKeyType="done"
              onSubmitEditing={handleRegisterAccount}
              error={regFieldErrors.confirmPassword || regError}
              style={styles.inputDark}
              labelStyle={styles.labelLight}
              inputContainerStyle={styles.inputContainerDark}
              placeholderTextColor={colors.textMuted}
            />
            <Button
              title="Đăng ký & Đăng nhập"
              size="lg"
              style={styles.darkPrimaryBtn}
              textStyle={styles.authBtnText}
              loading={isLoading}
              disabled={isLoading}
              onPress={handleRegisterAccount}
            />
          </View>
        </ScrollView>
      );
    }

    if (mode === 'forgot-form') {
      return (
        <ScrollView
          contentContainerStyle={[
            styles.formScrollContent,
            isKeyboardVisible && styles.formScrollContentCompact,
          ]}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          showsVerticalScrollIndicator={false}
        >
          <AuthBackButton compact={isKeyboardVisible} onPress={() => switchMode('login-form', 'back')} />
          <AuthSmallLogo compact={isKeyboardVisible} subtitle="Khôi phục mật khẩu qua Email" />

          <View style={styles.formContainer}>
            <Input
              label="Email đã đăng ký"
              placeholder="Nhập địa chỉ email của bạn"
              value={forgotEmail}
              onChangeText={(t) => {
                setForgotEmail(t);
                setForgotError('');
              }}
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              returnKeyType="done"
              onSubmitEditing={handleForgotPassword}
              error={forgotError}
              style={styles.inputDark}
              labelStyle={styles.labelLight}
              inputContainerStyle={styles.inputContainerDark}
              placeholderTextColor={colors.textMuted}
            />
            <Button
              title="Gửi yêu cầu khôi phục"
              size="lg"
              style={styles.darkPrimaryBtn}
              textStyle={styles.authBtnText}
              loading={isLoading}
              disabled={isLoading}
              onPress={handleForgotPassword}
            />
            <TouchableOpacity
              style={styles.registerLinkButton}
              onPress={() => {
                setResetError('');
                switchMode('reset-form', 'forward');
              }}
            >
              <Text style={styles.registerLinkText}>Đã nhận được mã khôi phục? Bấm để đặt lại mật khẩu</Text>
            </TouchableOpacity>
          </View>
        </ScrollView>
      );
    }

    return (
      <ScrollView
        contentContainerStyle={[
          styles.formScrollContent,
          isKeyboardVisible && styles.formScrollContentCompact,
        ]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
      >
        <AuthBackButton compact={isKeyboardVisible} onPress={() => switchMode('forgot-form', 'back')} />
        <AuthSmallLogo compact={isKeyboardVisible} subtitle="Đặt lại mật khẩu mới" />

        <View style={styles.formContainer}>
          <Input
            label="Mã khôi phục"
            placeholder="Dán mã khôi phục nhận được từ email"
            value={resetToken}
            onChangeText={(t) => {
              setResetToken(t);
              setResetError('');
              setResetFieldErrors((prev) => ({ ...prev, token: '' }));
            }}
            error={resetFieldErrors.token}
            autoCapitalize="none"
            autoCorrect={false}
            style={styles.inputDark}
            labelStyle={styles.labelLight}
            inputContainerStyle={styles.inputContainerDark}
            placeholderTextColor={colors.textMuted}
          />
          <Input
            label="Mật khẩu mới"
            placeholder="Tối thiểu 8 ký tự"
            value={resetNewPassword}
            onChangeText={(t) => {
              setResetNewPassword(t);
              setResetError('');
              setResetFieldErrors((prev) => ({ ...prev, password: '' }));
            }}
            secureTextEntry
            error={resetFieldErrors.password}
            style={styles.inputDark}
            labelStyle={styles.labelLight}
            inputContainerStyle={styles.inputContainerDark}
            placeholderTextColor={colors.textMuted}
          />
          <Input
            label="Nhập lại mật khẩu mới"
            placeholder="Xác nhận mật khẩu mới"
            value={resetConfirmPassword}
            onChangeText={(t) => {
              setResetConfirmPassword(t);
              setResetError('');
              setResetFieldErrors((prev) => ({ ...prev, confirm_password: '' }));
            }}
            secureTextEntry
            returnKeyType="done"
            onSubmitEditing={handleResetPassword}
            error={resetFieldErrors.confirm_password || resetError}
            style={styles.inputDark}
            labelStyle={styles.labelLight}
            inputContainerStyle={styles.inputContainerDark}
            placeholderTextColor={colors.textMuted}
          />
          <Button
            title="Cập nhật mật khẩu"
            size="lg"
            style={styles.darkPrimaryBtn}
            textStyle={styles.authBtnText}
            loading={isLoading}
            disabled={isLoading}
            onPress={handleResetPassword}
          />
        </View>
      </ScrollView>
    );
  };

  // Shell giữ nguyên ổn định không bao giờ remount khi nhập liệu hoặc chuyển mode
  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <StatusBar barStyle="light-content" />
      <AuthBackground />

      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      >
        <Animated.View
          style={{
            flex: 1,
            opacity: modeOpacity,
            transform: [{ translateX: modeTranslateX }],
          }}
        >
          {renderModeBody()}
        </Animated.View>
      </KeyboardAvoidingView>

      <Modal
        visible={!!legalModal}
        transparent
        animationType="fade"
        onRequestClose={() => setLegalModal(null)}
      >
        <View style={styles.legalModalOverlay}>
          <View style={styles.legalModalBox}>
            <Text style={styles.legalModalTitle}>
              {legalModal === 'terms' ? 'Điều khoản Sử dụng' : 'Chính sách Quyền riêng tư'}
            </Text>
            <ScrollView style={styles.legalModalScroll} showsVerticalScrollIndicator={false}>
              <Text style={styles.legalModalBody}>
                {legalModal === 'terms'
                  ? 'Khi sử dụng ứng dụng Road2D, bạn cam kết tuân thủ quy định an toàn giao thông, cung cấp thông tin chính xác khi tham gia chuyến đi cùng đoàn và tôn trọng các thành viên khác trong cộng đồng.'
                  : 'Road2D chỉ thu thập thông tin tài khoản và vị trí GPS trong thời gian bạn tham gia hành trình để phục vụ dẫn đường và đảm bảo an toàn đội hình. Dữ liệu vị trí không chia sẻ ra ngoài phạm vi chuyến đi.'}
              </Text>
            </ScrollView>
            <Button title="Đóng" size="md" onPress={() => setLegalModal(null)} />
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
};

// ─── Styles ──────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: '#1E140F',
  },
  background: {
    ...StyleSheet.absoluteFill,
  },
  overlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: 'rgba(0,0,0,0.55)',
  },

  // ── Landing ──
  content: {
    flex: 1,
    justifyContent: 'space-between',
    paddingHorizontal: 24,
    paddingTop: 28,
    paddingBottom: 32,
  },
  headerContainer: {
    alignItems: 'center',
    marginTop: 20,
  },
  logoContainer: {
    width: 164,
    height: 164,
    justifyContent: 'center',
    alignItems: 'center',
    shadowColor: colors.primary,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.8,
    shadowRadius: 25,
    elevation: 15,
  },
  logoContainerSmall: {
    width: 112,
    height: 112,
    justifyContent: 'center',
    alignItems: 'center',
  },
  logoImage: {
    width: '100%',
    height: '100%',
    resizeMode: 'contain',
  },
  title: {
    fontSize: 38,
    fontFamily: 'UTM Facebook',
    color: '#FFFFFF',
    marginBottom: 8,
    marginTop: -24,
    textAlign: 'center',
  },
  titleCompact: {
    fontSize: 32,
    fontFamily: 'UTM Facebook',
    color: '#FFFFFF',
    marginBottom: 4,
    marginTop: -12,
    textAlign: 'center',
  },
  subtitle: {
    fontSize: 15,
    lineHeight: 21,
    fontStyle: 'italic',
    color: 'rgba(255,255,255,0.88)',
    textAlign: 'center',
  },
  bottomContainer: {
    width: '100%',
    gap: 14,
  },
  termsText: {
    marginTop: 8,
    lineHeight: 22,
    color: '#D4A96A',
    fontSize: 13,
    textAlign: 'center',
  },
  linkText: {
    textDecorationLine: 'underline',
    color: '#F0C88A',
    fontWeight: '700',
    fontSize: 13,
  },

  // ── Forms (shared) ──
  formScrollContent: {
    flexGrow: 1,
    paddingHorizontal: 24,
    paddingTop: 12,
    paddingBottom: 36,
  },
  formScrollContentCompact: {
    paddingTop: 6,
    paddingBottom: 20,
  },
  backButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.14)',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 12,
    overflow: 'hidden',
  },
  backButtonCompact: {
    marginBottom: 4,
  },
  formHeaderContainer: {
    alignItems: 'center',
    marginBottom: 18,
  },
  formHeaderContainerCompact: {
    marginBottom: 8,
  },
  formContainer: {
    gap: 4,
  },
  inputDark: {
    color: '#1E140F',
    fontSize: 14.5,
  },
  inputContainerDark: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    overflow: 'hidden',
  },
  legalModalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  legalModalBox: {
    width: '100%',
    maxWidth: 380,
    backgroundColor: colors.card,
    borderRadius: 20,
    padding: 20,
    overflow: 'hidden',
  },
  legalModalTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: colors.heading,
    marginBottom: 10,
  },
  legalModalScroll: {
    maxHeight: 240,
    marginBottom: 16,
  },
  legalModalBody: {
    fontSize: 14,
    lineHeight: 21,
    color: colors.textSecondary,
  },
  labelLight: {
    color: '#F0C88A',
    fontWeight: '600',
    fontSize: 14,
    marginBottom: 6,
  },
  forgotPasswordButton: {
    alignSelf: 'flex-end',
    paddingVertical: 6,
    marginBottom: 6,
  },
  forgotPasswordText: {
    color: '#F0C88A',
    fontSize: 14,
    textDecorationLine: 'underline',
  },
  registerLinkButton: {
    marginTop: 12,
    alignItems: 'center',
    paddingVertical: 8,
  },
  authBtnText: {
    fontSize: 15.5,
  },
  darkPrimaryBtn: {
    backgroundColor: colors.authButtonBg,
    borderWidth: 1,
    borderColor: 'rgba(240, 200, 138, 0.35)',
  },
  registerLinkText: {
    color: '#F0C88A',
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
    textDecorationLine: 'underline',
  },
});

export default LoginScreen;
