/**
 * LoginScreen.tsx
 *
 * Flow xác thực đồng bộ 100% với Road2D-Backend (module/authentication):
 * - [landing]       → Đăng nhập tài khoản hoặc Tiếp tục với Google (Dev bypass)
 * - [login-form]    → Đăng nhập bằng Username + Password (POST /v1/auth/user/login)
 * - [register-form] → Tạo tài khoản mới với Username + Email + Password + ConfirmPassword (POST /v1/auth/user/register)
 * - [forgot-form]   → Quên mật khẩu gửi email khôi phục (POST /v1/auth/user/forget-password { mail })
 * - [reset-form]    → Đặt lại mật khẩu bằng mã token trong email (POST /v1/auth/user/reset-password/:resetToken)
 */

import { Ionicons } from '@expo/vector-icons';
import Svg, { Path } from 'react-native-svg';
import React, { useState } from 'react';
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
import type { LoginScreenNavigationProp } from '../../types/navigation';

type ScreenMode =
  | 'landing'
  | 'login-form'
  | 'register-form'
  | 'forgot-form'
  | 'reset-form';

const DEFAULT_AVATAR = 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?q=80&w=200';

const GoogleGLogo = () => (
  <Svg width="20" height="20" viewBox="0 0 24 24" style={{ marginRight: 8 }}>
    <Path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
    <Path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
    <Path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" />
    <Path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
  </Svg>
);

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

  // Login form state
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [formError, setFormError] = useState('');

  // Register form state
  const [regUsername, setRegUsername] = useState('');
  const [regEmail, setRegEmail] = useState('');
  const [regPassword, setRegPassword] = useState('');
  const [regConfirm, setRegConfirm] = useState('');
  const [regError, setRegError] = useState('');

  // Forgot & Reset Password form state
  const [forgotEmail, setForgotEmail] = useState('');
  const [forgotError, setForgotError] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [resetNewPassword, setResetNewPassword] = useState('');
  const [resetConfirmPassword, setResetConfirmPassword] = useState('');
  const [resetError, setResetError] = useState('');

  const saveAndNavigate = async (accessToken: string, refreshToken: string, fallbackUsername?: string) => {
    await tokenStorage.saveTokens(accessToken, refreshToken);
    const uname = (fallbackUsername || username).trim();
    try {
      const me = await authService.getMe();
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
    } catch {
      useAuthStore.getState().login({
        id: 'user_' + Date.now(),
        name: uname,
        username: uname,
        phone: '',
        avatar: DEFAULT_AVATAR,
      });
    }
  };

  const handleBypassLogin = async () => {
    await tokenStorage.saveTokens('mock-access', 'mock-refresh');
    useAuthStore.getState().login({
      id: 'u_dev',
      name: 'Developer',
      phone: '0900000000',
      numberPhone: '0900000000',
      username: 'dev.r2d',
      email: 'dev@road2d.app',
      avatar: DEFAULT_AVATAR,
    });
  };

  const handleNetworkError = (err: any) => {
    if (!err?.response) {
      Alert.alert(
        'Không kết nối được server',
        'Backend chưa phản hồi. Bạn có muốn vào chế độ xem giao diện không?',
        [
          { text: 'Hủy', style: 'cancel' },
          { text: 'Vào xem UI', onPress: () => handleBypassLogin() },
        ],
      );
      return true;
    }
    return false;
  };

  // ─── Username / Password Login ─────────────────────────────────────────────
  const handleLogin = async () => {
    if (!username.trim()) {
      setFormError('Vui lòng nhập tên đăng nhập');
      return;
    }
    if (!password.trim()) {
      setFormError('Vui lòng nhập mật khẩu');
      return;
    }

    setIsLoading(true);
    setFormError('');
    try {
      const res = await authService.login({ username: username.trim(), password });
      await saveAndNavigate(res.data.access_token, res.data.refresh_token, username.trim());
    } catch (err: any) {
      if (handleNetworkError(err)) return;
      const status = err?.response?.status;
      const rawError = String(err?.response?.data?.error || err?.response?.data?.message || '');
      if (status === 401) {
        setFormError('Tên đăng nhập hoặc mật khẩu không chính xác.');
      } else {
        setFormError(rawError || 'Đăng nhập thất bại. Vui lòng kiểm tra lại thông tin.');
      }
    } finally {
      setIsLoading(false);
    }
  };

  // ─── Register New Account ──────────────────────────────────────────────────
  const handleRegisterAccount = async () => {
    const cleanUser = regUsername.trim();
    const cleanEmail = regEmail.trim();
    if (cleanUser.length < 4 || cleanUser.length > 16) {
      setRegError('Tên tài khoản phải từ 4 đến 16 ký tự.');
      return;
    }
    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setRegError('Vui lòng nhập địa chỉ Email hợp lệ.');
      return;
    }
    if (!isStrongBackendPassword(regPassword)) {
      setRegError('Mật khẩu phải từ 8–32 ký tự, bao gồm chữ hoa, chữ thường, chữ số và ký tự đặc biệt (!@#$%^&*).');
      return;
    }
    if (regPassword !== regConfirm) {
      setRegError('Mật khẩu xác nhận không khớp.');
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
      const res = await authService.login({ username: cleanUser, password: regPassword });
      await saveAndNavigate(res.data.access_token, res.data.refresh_token, cleanUser);
    } catch (err: any) {
      if (handleNetworkError(err)) return;
      const rawMsg =
        err?.response?.data?.error ||
        err?.response?.data?.message ||
        'Không thể tạo tài khoản. Tên đăng nhập hoặc Email có thể đã tồn tại.';
      setRegError(String(rawMsg));
    } finally {
      setIsLoading(false);
    }
  };

  // ─── Forgot Password ───────────────────────────────────────────────────────
  const handleForgotPassword = async () => {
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
    } catch (err: any) {
      if (handleNetworkError(err)) return;
      const msg =
        err?.response?.data?.error ||
        err?.response?.data?.message ||
        'Không thể gửi email khôi phục mật khẩu.';
      setForgotError(String(msg));
    } finally {
      setIsLoading(false);
    }
  };

  // ─── Reset Password with Token ─────────────────────────────────────────────
  const handleResetPassword = async () => {
    if (!resetToken.trim()) {
      setResetError('Vui lòng nhập mã Token khôi phục từ email.');
      return;
    }
    if (!isStrongBackendPassword(resetNewPassword)) {
      setResetError('Mật khẩu mới phải từ 8–32 ký tự, bao gồm chữ hoa, chữ thường, chữ số và ký tự đặc biệt (!@#$%^&*).');
      return;
    }
    if (resetNewPassword !== resetConfirmPassword) {
      setResetError('Mật khẩu xác nhận không khớp.');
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
            setMode('login-form');
          },
        },
      ]);
    } catch (err: any) {
      if (handleNetworkError(err)) return;
      const msg =
        err?.response?.data?.error ||
        err?.response?.data?.message ||
        'Mã token không hợp lệ hoặc đã hết hạn.';
      setResetError(String(msg));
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
        <StatusBar barStyle="light-content" backgroundColor="transparent" translucent />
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
              title="Tiếp tục với Tài khoản"
              size="lg"
              style={{ backgroundColor: colors.authButtonBg }}
              textStyle={{ fontSize: 17 }}
              leftIcon={<Ionicons name="person-outline" size={22} color="#FFF" />}
              onPress={() => {
                setMode('login-form');
                setFormError('');
              }}
            />

            <Button
              title="Tiếp tục với Google"
              variant="outline"
              size="lg"
              textStyle={{ fontSize: 17 }}
              leftIcon={<GoogleGLogo />}
              onPress={handleBypassLogin}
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
        <StatusBar barStyle="light-content" backgroundColor="transparent" translucent />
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
                onChangeText={(t) => { setUsername(t); setFormError(''); }}
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="next"
                style={styles.inputDark}
                labelStyle={styles.labelLight}
                inputContainerStyle={styles.inputContainerDark}
                placeholderTextColor="#9E9E9E"
              />
              <Input
                label="Mật khẩu"
                placeholder="Nhập mật khẩu"
                value={password}
                onChangeText={(t) => { setPassword(t); setFormError(''); }}
                secureTextEntry
                returnKeyType="done"
                onSubmitEditing={handleLogin}
                error={formError}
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
        <StatusBar barStyle="light-content" backgroundColor="transparent" translucent />
        <Background />
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <ScrollView contentContainerStyle={styles.formScrollContent} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            <BackButton onPress={() => setMode('login-form')} />
            <SmallLogo subtitle="Đăng ký tài khoản mới" />

            <View style={styles.formContainer}>
              <Input
                label="Tên tài khoản"
                placeholder="Từ 4-16 ký tự (VD: DatNT)"
                value={regUsername}
                onChangeText={(t) => { setRegUsername(t); setRegError(''); }}
                autoCapitalize="none"
                autoCorrect={false}
                style={styles.inputDark}
                labelStyle={styles.labelLight}
                inputContainerStyle={styles.inputContainerDark}
                placeholderTextColor="#9E9E9E"
              />
              <Input
                label="Địa chỉ Email"
                placeholder="VD: ban@gmail.com"
                value={regEmail}
                onChangeText={(t) => { setRegEmail(t); setRegError(''); }}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                style={styles.inputDark}
                labelStyle={styles.labelLight}
                inputContainerStyle={styles.inputContainerDark}
                placeholderTextColor="#9E9E9E"
              />
              <Input
                label="Mật khẩu"
                placeholder="Tối thiểu 8 ký tự (gồm Hoa, thường, số, ký tự ĐB)"
                value={regPassword}
                onChangeText={(t) => { setRegPassword(t); setRegError(''); }}
                secureTextEntry
                style={styles.inputDark}
                labelStyle={styles.labelLight}
                inputContainerStyle={styles.inputContainerDark}
                placeholderTextColor="#9E9E9E"
              />
              <Input
                label="Xác nhận mật khẩu"
                placeholder="Nhập lại mật khẩu"
                value={regConfirm}
                onChangeText={(t) => { setRegConfirm(t); setRegError(''); }}
                secureTextEntry
                returnKeyType="done"
                onSubmitEditing={handleRegisterAccount}
                error={regError}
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
        <StatusBar barStyle="light-content" backgroundColor="transparent" translucent />
        <Background />
        <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'}>
          <ScrollView contentContainerStyle={styles.formScrollContent} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            <BackButton onPress={() => setMode('login-form')} />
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
      <StatusBar barStyle="light-content" backgroundColor="transparent" translucent />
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
              onChangeText={(t) => { setResetNewPassword(t); setResetError(''); }}
              secureTextEntry
              style={styles.inputDark}
              labelStyle={styles.labelLight}
              inputContainerStyle={styles.inputContainerDark}
              placeholderTextColor="#9E9E9E"
            />
            <Input
              label="Nhập lại mật khẩu mới"
              placeholder="Xác nhận mật khẩu mới"
              value={resetConfirmPassword}
              onChangeText={(t) => { setResetConfirmPassword(t); setResetError(''); }}
              secureTextEntry
              returnKeyType="done"
              onSubmitEditing={handleResetPassword}
              error={resetError}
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
