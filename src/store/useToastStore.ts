import { create } from 'zustand';

interface ToastState {
  message: string;
  visible: boolean;
  toastId: number;
  modalHostCount: number;
  showToast: (message: string, durationMs?: number) => void;
  hideToast: () => void;
  registerModalHost: () => void;
  unregisterModalHost: () => void;
}

let hideTimer: ReturnType<typeof setTimeout> | null = null;

export const useToastStore = create<ToastState>((set) => ({
  message: '',
  visible: false,
  toastId: 0,
  modalHostCount: 0,

  showToast: (message: string, durationMs = 2200) => {
    const trimmed = (message || '').trim();
    if (!trimmed) return;
    if (hideTimer) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
    set((state) => ({
      message: trimmed,
      visible: true,
      toastId: state.toastId + 1,
    }));
    hideTimer = setTimeout(() => {
      hideTimer = null;
      set({ visible: false });
    }, durationMs);
  },

  hideToast: () => {
    if (hideTimer) {
      clearTimeout(hideTimer);
      hideTimer = null;
    }
    set({ visible: false });
  },

  registerModalHost: () =>
    set((state) => ({ modalHostCount: state.modalHostCount + 1 })),

  unregisterModalHost: () =>
    set((state) => ({ modalHostCount: Math.max(0, state.modalHostCount - 1) })),
}));

export const showToast = (message: string, durationMs?: number) => {
  useToastStore.getState().showToast(message, durationMs);
};
