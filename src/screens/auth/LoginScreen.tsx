/**
 * LoginScreen.tsx
 *
 * Flow xác thực đồng bộ với Road2D-Backend (module/authentication):
 * - [landing]       → Đăng nhập tài khoản hoặc Tạo tài khoản mới
 * - [login-form]    → Đăng nhập bằng Username + Password (POST /v1/auth/user/login)
 * - [register-form] → Tạo tài khoản mới với Username + Email + Password + ConfirmPassword (POST /v1/auth/user/register)
 * - [forgot-form]   → Quên mật khẩu gửi email khôi phục (POST /v1/auth/user/forget-password { mail })
 * - [reset-form]    → Đặt lại mật khẩu bằng mã token trong email (POST /v1/auth/user/reset-password/:resetToken)
 */

import { Ionicons } from '@expo/vector-icons';
import React, { useState, useRef } from 'react';
import {
  Image,
  ImageBackground,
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
import { getApiErrorMessage, getApiFieldErrors, getApiStatus } from '../../utils/apiError';
import type { LoginScreenNavigationProp } from '../../types/navigation';

type ScreenMode =
  | 'landing'
  | 'login-form'
  | 'register-form'
  | 'forgot-form'
  | 'reset-form';

const DEFAULT_AVATAR = 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?q=80&w=200';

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
  const regSourceRef = useRef<'landing' | 'login-form'>('landing');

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
        name: me.username || uname,
        username: me.username || uname,
        phone: me.numberPhone || '',
        numberPhone: me.numberPhone || '',
        email: me.email || '',
        avatar: me.avatarUrl || DEFAULT_AVATAR,
        avatarUrl: me.avatarUrl,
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
        setFormError('Tên đăng nhập hoặc mật khẩu không chính xác.');
      } else if (status === 400 && Object.keys(fieldErrors).length > 0) {
        setLoginFieldErrors(fieldErrors);
        const hasMapped = Boolean(fieldErrors.username || fieldErrors.password);
        if (!hasMapped) {
          setFormError(getApiErrorMessage(err, 'Thông tin đăng nhập không hợp lệ.'));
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
        password: 'Mật khẩu phải từ 8–32 ký tự, gồm chữ hoa, chữ thường, chữ số và ký tự đặc biệt (!@#$%^&*).',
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
      setUsername(cleanUser);
      setPassword('');
      setFormError('');
      setLoginFieldErrors({});
      setMode('login-form');
      Alert.alert(
        'Đăng ký thành công',
        `Tài khoản @${cleanUser} đã được tạo nhưng đăng nhập tự động chưa hoàn tất (${msg}). Vui lòng đăng nhập lại.`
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
        'Liên kết hoặc mã đặt lại mật khẩu đã được gửi tới hộp thư của bạn. Bạn có thể mở liên kết trong email hoặc nhập mã token tại màn hình tiếp theo.',
        [
          {
            text: 'Nhập mã Token',
            onPress: () => setMode('reset-form'),
          },
          {
            text: 'Về đăng nhập',
            onPress: () => setMode('login-form'),
          },
        ]
      );
    } catch (err: unknown) {
      const fieldErrors = getApiFieldErrors(err);
      setForgotError(
        fieldErrors.mail ||
          fieldErrors.email ||
          getApiErrorMessage(err, 'Không thể gửi email khôi phục mật khẩu.')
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
      setResetError('Vui lòng nhập mã Token khôi phục từ email.');
      return;
    }
    if (!isStrongBackendPassword(resetNewPassword)) {
      setResetFieldErrors({
        password: 'Mật khẩu mới phải từ 8–32 ký tự, gồm chữ hoa, chữ thường, chữ số và ký tự đặc biệt (!@#$%^&*).',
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
            setMode('login-form');
          },
        },
      ]);
    } catch (err: unknown) {
      const status = getApiStatus(err);
      const fieldErrors = getApiFieldErrors(err);
      if (status === 400 && Object.keys(fieldErrors).length > 0) {
        setResetFieldErrors(fieldErrors);
        const hasMapped = Boolean(fieldErrors.password || fieldErrors.confirm_password);
        if (!hasMapped) {
          setResetError(getApiErrorMessage(err, 'Mã token không hợp lệ hoặc đã hết hạn.'));
        }
      } else {
        setResetError(getApiErrorMessage(err, 'Mã token không hợp lệ hoặc đã hết hạn.'));
      }
    } finally {
      setIsLoading(false);
    }
  };

  // ─── Shared sub-components ─────────────────────────────────────────────────
  const BackButton = ({ onPress }: { onPress: () => void }) => (
    <TouchableOpacity style={styles.backButton} onPress={onPress}>
      <Ionicons name="arrow-back" size={22} color="#FFFFFF" />
    </TouchableOpacity>
  );

  const SmallLogo = ({ subtitle }: { subtitle: string }) => (
    <View style={styles.formHeaderContainer}>
      <View style={styles.logoContainer}>
        <Image
          source={require('../../assets/images/logoapp.png')}
          style={styles.logoImage}
        />
      </View>
      <Text style={styles.title}>Road2D</Text>
      <Text style={styles.subtitle}>{subtitle}</Text>
    </View>
  );

  const Background = () => (
    <ImageBackground
      source={require('../../assets/images/LoginBackground.png')}
      style={styles.background}
    >
      <View style={styles.overlay} />
    </ImageBackground>
  );

  // ─── LANDING ───────────────────────────────────────────────────────────────
  if (mode === 'landing') {
    return (
      <SafeAreaView style={styles.container} edges={['bottom']}>
        <StatusBar barStyle="light-content" />
        <Background />

        <View style={styles.content}>
          <View style={styles.headerContainer}>
            <View style={styles.logoContainer}>
              <Image
                source={require('../../assets/images/logoapp.png')}
                style={styles.logoImage}
              />
            </View>
            <Text style={styles.title}>Road2D</Text>
            <Text style={styles.subtitle}>"Cùng nhau trên mọi chặng đường"</Text>
          </View>

          <View style={styles.bottomContainer}>
            <Button
              title="Đăng nhập tài khoản"
              size="lg"
              style={{ backgroundColor: colors.authButtonBg }}
              textStyle={{ fontSize: 17 }}
              leftIcon={<Ionicons name="person-outline" size={22} color="#FFF" />}
              onPress={() => {
                setMode('login-form');
                setFormError('');
                setLoginFieldErrors({});
              }}
            />

            <Button
              title="Tạo tài khoản mới"
              variant="outline"
              size="lg"
              textStyle={{ fontSize: 17 }}
              leftIcon={<Ionicons name="person-add-outline" size={20} color={colors.primary} />}
              onPress={() => {
                regSourceRef.current = 'landing';
                setMode('register-form');
                setRegError('');
                setRegFieldErrors({});
              }}
            />

            <Text style={styles.termsText}>
              {'Bằng cách tiếp tục, bạn đồng ý với '}
              <Text style={styles.linkText}>Điều khoản Sử dụng</Text>
              {' và '}
              <Text style={styles.linkText}>Chính sách Quyền riêng tư</Text>
              {' của chúng tôi'}
            </Text>
          </View>
        </View>
      </SafeAreaView>
    );
  }

  // ─── USERNAME / PASSWORD LOGIN FORM ────────────────────────────────────────
  if (mode === 'login-form') {
    return (
      <SafeAreaView style={styles.container} edges={['bottom']}>
        <StatusBar barStyle="light-content" />
        <Background />
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <ScrollView contentContainerStyle={styles.formScrollContent} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            <BackButton onPress={() => setMode('landing')} />
            <SmallLogo subtitle="Đăng nhập tài khoản" />

            <View style={styles.formContainer}>
              <Input
                label="Tên tài khoản"
                placeholder="Nhập tên tài khoản (4-16 ký tự)"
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
                placeholderTextColor="#9E9E9E"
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
                placeholderTextColor="#9E9E9E"
              />

              <TouchableOpacity
                style={styles.forgotPasswordButton}
                onPress={() => {
                  setForgotError('');
                  setMode('forgot-form');
                }}
              >
                <Text style={styles.forgotPasswordText}>Quên mật khẩu?</Text>
              </TouchableOpacity>

              <Button
                title="Đăng nhập"
                size="lg"
                style={{ backgroundColor: colors.authButtonBg }}
                textStyle={{ fontSize: 17 }}
                loading={isLoading}
                disabled={isLoading}
                onPress={handleLogin}
              />

              <TouchableOpacity
                style={styles.registerLinkButton}
                onPress={() => {
                  regSourceRef.current = 'login-form';
                  setRegUsername(username.trim());
                  setRegPassword(password);
                  setRegConfirm(password);
                  setRegError('');
                  setMode('register-form');
                }}
              >
                <Text style={styles.registerLinkText}>Chưa có tài khoản? Bấm để tạo tài khoản mới</Text>
              </TouchableOpacity>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    );
  }

  // ─── REGISTER FORM ─────────────────────────────────────────────────────────
  if (mode === 'register-form') {
    return (
      <SafeAreaView style={styles.container} edges={['bottom']}>
        <StatusBar barStyle="light-content" />
        <Background />
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <ScrollView contentContainerStyle={styles.formScrollContent} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            <BackButton onPress={() => setMode(regSourceRef.current)} />
            <SmallLogo subtitle="Đăng ký tài khoản mới" />

            <View style={styles.formContainer}>
              <Input
                label="Tên tài khoản"
                placeholder="Từ 4-16 ký tự (VD: DatNT)"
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
                placeholderTextColor="#9E9E9E"
              />
              <Input
                label="Địa chỉ Email"
                placeholder="VD: ban@gmail.com"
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
                placeholderTextColor="#9E9E9E"
              />
              <Input
                label="Mật khẩu"
                placeholder="Tối thiểu 8 ký tự (gồm Hoa, thường, số, ký tự ĐB)"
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
                placeholderTextColor="#9E9E9E"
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
                placeholderTextColor="#9E9E9E"
              />
              <Button
                title="Đăng ký & Đăng nhập"
                size="lg"
                style={{ backgroundColor: colors.authButtonBg }}
                textStyle={{ fontSize: 17 }}
                loading={isLoading}
                disabled={isLoading}
                onPress={handleRegisterAccount}
              />
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    );
  }

  // ─── FORGOT PASSWORD FORM ──────────────────────────────────────────────────
  if (mode === 'forgot-form') {
    return (
      <SafeAreaView style={styles.container} edges={['bottom']}>
        <StatusBar barStyle="light-content" />
        <Background />
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <ScrollView contentContainerStyle={styles.formScrollContent} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            <BackButton onPress={() => setMode(regSourceRef.current)} />
            <SmallLogo subtitle="Khôi phục mật khẩu qua Email" />

            <View style={styles.formContainer}>
              <Input
                label="Email đã đăng ký"
                placeholder="Nhập địa chỉ email của bạn"
                value={forgotEmail}
                onChangeText={(t) => { setForgotEmail(t); setForgotError(''); }}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="done"
                onSubmitEditing={handleForgotPassword}
                error={forgotError}
                style={styles.inputDark}
                labelStyle={styles.labelLight}
                inputContainerStyle={styles.inputContainerDark}
                placeholderTextColor="#9E9E9E"
              />
              <Button
                title="Gửi yêu cầu khôi phục"
                size="lg"
                style={{ backgroundColor: colors.authButtonBg }}
                textStyle={{ fontSize: 17 }}
                loading={isLoading}
                disabled={isLoading}
                onPress={handleForgotPassword}
              />
              <TouchableOpacity
                style={styles.registerLinkButton}
                onPress={() => {
                  setResetError('');
                  setMode('reset-form');
                }}
              >
                <Text style={styles.registerLinkText}>Đã nhận được mã Token? Bấm để đặt lại mật khẩu</Text>
              </TouchableOpacity>
            </View>
          </ScrollView>
        </KeyboardAvoidingView>
      </SafeAreaView>
    );
  }

  // ─── RESET PASSWORD FORM ───────────────────────────────────────────────────
  return (
    <SafeAreaView style={styles.container} edges={['bottom']}>
      <StatusBar barStyle="light-content" />
      <Background />
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
        <ScrollView contentContainerStyle={styles.formScrollContent} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
          <BackButton onPress={() => setMode('forgot-form')} />
          <SmallLogo subtitle="Đặt lại mật khẩu mới" />

          <View style={styles.formContainer}>
            <Input
              label="Mã Token khôi phục"
              placeholder="Dán mã token nhận được từ email"
              value={resetToken}
              onChangeText={(t) => { setResetToken(t); setResetError(''); }}
              autoCapitalize="none"
              autoCorrect={false}
              style={styles.inputDark}
              labelStyle={styles.labelLight}
              inputContainerStyle={styles.inputContainerDark}
              placeholderTextColor="#9E9E9E"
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
              placeholderTextColor="#9E9E9E"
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
              placeholderTextColor="#9E9E9E"
            />
            <Button
              title="Cập nhật mật khẩu"
              size="lg"
              style={{ backgroundColor: colors.authButtonBg }}
              textStyle={{ fontSize: 17 }}
              loading={isLoading}
              disabled={isLoading}
              onPress={handleResetPassword}
            />
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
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
    paddingTop: 80,
    paddingBottom: 40,
  },
  headerContainer: {
    alignItems: 'center',
    marginTop: 40,
  },
  logoContainer: {
    width: 180,
    height: 180,
    justifyContent: 'center',
    alignItems: 'center',
    marginTop: 30,
    shadowColor: colors.primary,
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.8,
    shadowRadius: 25,
    elevation: 15,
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
    marginTop: -55,
    textAlign: 'center',
  },
  subtitle: {
    fontSize: 16,
    fontStyle: 'italic',
    color: 'rgba(255,255,255,0.85)',
    marginTop: -4,
    textAlign: 'center',
  },
  bottomContainer: {
    width: '100%',
    gap: 16,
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
    paddingTop: 60,
    paddingBottom: 40,
  },
  backButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.12)',
    justifyContent: 'center',
    alignItems: 'center',
    marginBottom: 24,
  },
  formHeaderContainer: {
    alignItems: 'center',
    marginBottom: 20,
  },
  formContainer: {
    gap: 4,
  },
  inputDark: {
    color: '#1E140F',
    fontSize: 16,
  },
  inputContainerDark: {
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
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
  registerLinkText: {
    color: '#F0C88A',
    fontSize: 14,
    textDecorationLine: 'underline',
  },
});

export default LoginScreen;
