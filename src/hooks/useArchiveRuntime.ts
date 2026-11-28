import { useCallback, useEffect, useRef, useState } from "react";

import {
  APP_PORT_NAME,
  sendExtensionMessage,
  type AuthStatusResponse,
} from "../shared/messages";

const PORT_HEARTBEAT_MS = 22_000;
const PORT_RECONNECT_MS = 1_500;

/**
 * 与 service worker 保持一条长连接：定期心跳重置 MV3 的空闲计时器，断开
 * 后短延迟重连。同步进度本身走 IndexedDB + useLiveQuery，这里只负责让
 * 后台别睡着。
 */
export function useArchiveConnection(enabled: boolean): void {
  useEffect(() => {
    if (!enabled) return;

    let disposed = false;
    let port: chrome.runtime.Port | null = null;
    let heartbeatTimer: number | null = null;
    let reconnectTimer: number | null = null;

    const clearHeartbeat = () => {
      if (heartbeatTimer !== null) window.clearInterval(heartbeatTimer);
      heartbeatTimer = null;
    };

    const scheduleReconnect = () => {
      if (disposed || reconnectTimer !== null) return;
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = null;
        connectPort();
      }, PORT_RECONNECT_MS);
    };

    const connectPort = () => {
      if (disposed) return;
      try {
        const nextPort = chrome.runtime.connect({ name: APP_PORT_NAME });
        port = nextPort;
        const progressListener = () => {
          // Progress is persisted in IndexedDB and rendered by useLiveQuery.
        };
        const disconnectListener = () => {
          void chrome.runtime.lastError;
          clearHeartbeat();
          nextPort.onMessage.removeListener(progressListener);
          nextPort.onDisconnect.removeListener(disconnectListener);
          if (port === nextPort) port = null;
          scheduleReconnect();
        };

        nextPort.onMessage.addListener(progressListener);
        nextPort.onDisconnect.addListener(disconnectListener);
        nextPort.postMessage({ type: "x-archive:keepalive" });
        heartbeatTimer = window.setInterval(() => {
          try {
            nextPort.postMessage({ type: "x-archive:keepalive" });
          } catch {
            clearHeartbeat();
            scheduleReconnect();
          }
        }, PORT_HEARTBEAT_MS);
      } catch {
        port = null;
        scheduleReconnect();
      }
    };

    connectPort();

    return () => {
      disposed = true;
      clearHeartbeat();
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (port) {
        try {
          port.disconnect();
        } catch {
          // The service worker may already have closed the port during reload.
        }
      }
    };
  }, [enabled]);
}

/**
 * 确认 X 连接状态：进入页面时一次，之后跟着 focus 与 visibilitychange。
 * 每次请求带自增 id，慢响应回来时若已有更新的请求则丢弃。
 *
 * onError 同时承担清错职责：成功时传 null 让全局错误条消失。
 */
export function useAuthRefresh(
  enabled: boolean,
  onError: (message: string | null) => void,
): {
  authStatus: AuthStatusResponse | null;
  refreshAuth: () => Promise<void>;
} {
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);
  const authRequestRef = useRef(0);

  const refreshAuth = useCallback(async () => {
    if (!enabled) return;
    const requestId = ++authRequestRef.current;
    try {
      const response = await sendExtensionMessage<AuthStatusResponse>({
        type: "auth:get-status",
      });
      if (requestId !== authRequestRef.current) return;
      if (response.ok) {
        setAuthStatus(response.data);
        onError(null);
      } else {
        setAuthStatus(null);
        onError(response.error);
      }
    } catch (error) {
      if (requestId !== authRequestRef.current) return;
      setAuthStatus(null);
      onError(
        error instanceof Error ? error.message : "无法读取 X 连接状态。",
      );
    }
  }, [enabled, onError]);

  useEffect(() => {
    void refreshAuth();
    if (!enabled) return;

    const handleFocus = () => void refreshAuth();
    const handleVisibility = () => {
      if (document.visibilityState === "visible") void refreshAuth();
    };

    window.addEventListener("focus", handleFocus);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      authRequestRef.current += 1;
      window.removeEventListener("focus", handleFocus);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [enabled, refreshAuth]);

  return { authStatus, refreshAuth };
}
