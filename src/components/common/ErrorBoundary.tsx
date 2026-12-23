import React, { Component, ReactNode } from 'react';
import { View, StyleSheet, TouchableOpacity } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Feather } from '@expo/vector-icons';
import { Typography } from '../ui/Typography';
import { Button } from '../ui/Button';
import { colors } from '../../theme/colors';
import { copyOrShareErrorReport } from '../../utils/apiError';

interface Props {
  children?: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    error: null,
  };

  public static getDerivedStateFromError(error: Error): State {
    return { hasError: true, error };
  }

  public componentDidCatch(_error: Error, _errorInfo: unknown) {
    // Error captured in state for fallback rendering
  }

  private handleReset = () => {
    this.setState({ hasError: false, error: null });
  };

  public render(): ReactNode {
    if (this.state.hasError) {
      const errName = this.state.error?.name || 'Error';
      const errMsg = (this.state.error?.message || 'unknown').replace(/\s+/g, ' ').slice(0, 220);
      const diagMessage = `Ứng dụng gặp lỗi hiển thị không mong muốn.\n\n[Chẩn đoán: UI_CRASH | ${errName}: "${errMsg}"]`;

      return (
        <SafeAreaView style={styles.container}>
          <View style={styles.content}>
            <Typography variant="h1" color="error" align="center" style={styles.title}>
              Đã xảy ra sự cố
            </Typography>
            <Typography variant="body" color="primary" align="center" style={styles.message}>
              Đã có lỗi hiển thị xảy ra. Đừng lo, dữ liệu hành trình của bạn vẫn an toàn.
            </Typography>

            {this.state.error && (
              <View style={styles.errorBox}>
                <Typography variant="caption" color="secondary" selectable style={styles.errorText}>
                  {`[Chẩn đoán: UI_CRASH | ${errName}: "${errMsg}"]`}
                </Typography>
                <TouchableOpacity
                  style={styles.copyBtn}
                  activeOpacity={0.75}
                  onPress={() => {
                    void copyOrShareErrorReport('Sự cố giao diện Road2D', diagMessage);
                  }}
                >
                  <Feather name="copy" size={13} color={colors.primary} />
                  <Typography
                    variant="caption"
                    color={colors.primary}
                    weight="700"
                    style={styles.copyBtnText}
                    numberOfLines={1}
                    adjustsFontSizeToFit
                    allowFontScaling={false}
                  >
                    Sao chép chi tiết lỗi
                  </Typography>
                </TouchableOpacity>
              </View>
            )}

            <Button
              title="Thử lại"
              onPress={this.handleReset}
              size="lg"
              style={styles.button}
            />
          </View>
        </SafeAreaView>
      );
    }

    return this.props.children;
  }
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  content: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 24,
  },
  title: {
    marginBottom: 12,
  },
  message: {
    marginBottom: 20,
  },
  errorBox: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 12,
    borderRadius: 10,
    width: '100%',
    marginBottom: 24,
    overflow: 'hidden',
  },
  errorText: {
    fontSize: 11.5,
    lineHeight: 17.5,
  },
  copyBtn: {
    marginTop: 10,
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 5,
    paddingHorizontal: 10,
    borderRadius: 8,
    backgroundColor: colors.cardBg,
    overflow: 'hidden',
  },
  copyBtnText: {
    marginLeft: 6,
    fontSize: 12,
  },
  button: {
    width: '100%',
  },
});
