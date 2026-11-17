import { Disclosure } from '@keeco/components/basic/Disclosure';
import { interfaceCopy, useInterfaceLanguage } from '@keeco/shared/interfaceCopy';
import { interfaceLocale } from '@keeco/shared/interfaceLocale';
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent
} from 'react';
import { Button as ControlButton } from '@keeco/components/basic/Controls';
import { Dropdown, KeyboardCapture } from '@keeco/components/basic';
import { MoreHorizontal } from 'lucide-react';
import { BrowserToolbar } from '@keeco/components/advanced/BrowserToolbar';
import { overlayWidth, type OverlaySize } from '@keeco/components/basic/Overlays';
import {
  InteractionLaneClient,
  interactionFrameUrl,
  imageTargetRef,
  interactionsApi,
  type InteractionActionOutcome,
  type InteractionDeliveryRow,
  type InteractionFrameMessage,
  type InteractionObservation,
  type InteractionSemanticAction,
  type InteractionStateFacts,
  type InteractionTakeoverResult,
  type InteractionViewSession
} from '@keeco/shared/api/interactions';
import { ApiError } from '@keeco/shared/api';
import type { SessionTargetAnnotationMark } from './types';
import { InteractionSteps, interactionStatusLabel } from './InteractionSteps';
import { InteractionTargetPicker, type PendingImagePoint } from './InteractionTargetPicker';
import './InteractionView.css';
import { useBrowserViewport } from './useBrowserViewport';

/**
 * 交互控制面（WP06+WP07）：state → 观看协商 → WSS 三 lane → 帧像素渲染。
 *
 * 帧字节经 /frames/:attachmentId 属主端点取（lane 只带 dataRef 元数据）；
 * 观察目标来自 GET /observe 的实时观察（human 控制期间仍只读可用，A07）；
 * 画面点击换算成引用当前 frameRef/transformRevision 的 pointer 语义动作。
 * controllerToken 只存内存，不落任何存储。
 *
 * 目标标注（§12.3 / WP09 步骤 4）：picker 手势 → annotateTargets（服务端
 * 证新鲜度后持久化）→ onAnnotate 上抛宿主，随 Session steer 进入模型。
 */

const actionRefusalText = (error: { code: string; message: string }) =>
  ({
    observation_stale: '画面已发生变化，请重试。',
    transform_stale: '画面尺寸已变化，请重试。',
    target_changed: '应用窗口暂未就绪，请稍后重试。',
    permission_required: '请先开启 KeeComputerUse 的系统权限。',
    authorization_revoked: '此资源的使用权限已撤销。',
    node_offline: '设备已断开，请等待重新连接。',
    handoff_pending: '正在等待先前操作结束，请稍后重试。',
    not_controller: '控制权已改变，请重新接管。',
    fence_stale: '控制权已改变，请重新接管。',
    token_unknown: '控制权已失效，请重新接管。'
  })[error.code] ?? error.message;

const inactivePage = (status?: string) =>
  !!status && ['closed', 'unavailable', 'quarantined', 'draining'].includes(status);
const lostAccess = (cause: unknown) =>
  cause instanceof ApiError && [401, 403, 404].includes(cause.status);

type LaneStatus = 'idle' | 'connecting' | 'watching' | 'closed' | 'unavailable';

export interface InteractionViewProps {
  resourceId: string;
  overlaySize?: OverlaySize;
  layout?: 'panel' | 'workspace';
  active?: boolean;
  resourceKind?: 'browser' | 'computer';
  onTitle?: (title: string) => void;
  initialAddress?: string;
  onLocation?: (url: string) => void;
  onWorkflowHandback?: (continuation: {
    sessionId: string;
    installationId: string;
    controlVersion: number;
  }) => Promise<void>;
  onReopen?: (url: string) => Promise<void>;
  /** 资源被停止（用户 stop/Esc）后的通知；宿主面板借此退出选择态。 */
  onStopped?: () => void;
  /** 标注已记录：上抛宿主（Session 页把它挂到待发列表随 steer 发送）。 */
  onAnnotate?: (mark: SessionTargetAnnotationMark) => void;
}

const frameOutcomeText = (outcome: InteractionActionOutcome): string =>
  'receipt' in outcome
    ? `已执行：${outcome.receipt.execution}`
    : `被拒绝：${outcome.refused.code} ${outcome.refused.message}`;

const actionFailure = (outcome: InteractionActionOutcome): string | null => {
  if ('refused' in outcome) return actionRefusalText(outcome.refused);
  if (outcome.receipt.execution === 'completed') return null;
  return actionRefusalText({
    code: outcome.receipt.errorCode ?? 'action_unconfirmed',
    message: outcome.receipt.errorDetail ?? '操作未确认完成，请检查画面后重试。'
  });
};

export function InteractionView({
  resourceId,
  overlaySize = 'wide',
  layout = 'panel',
  active = true,
  resourceKind,
  onTitle,
  initialAddress,
  onLocation,
  onWorkflowHandback,
  onReopen,
  onStopped,
  onAnnotate
}: InteractionViewProps) {
  const interfaceLanguage = useInterfaceLanguage();
  void interfaceLanguage;
  const [facts, setFacts] = useState<InteractionStateFacts | null>(null);
  const [takeover, setTakeover] = useState<InteractionTakeoverResult | null>(null);
  const [handback, setHandback] = useState<{ resourceId: string; fence: number } | null>(null);
  const [address, setAddress] = useState(initialAddress ?? '');
  const [history, setHistory] = useState({ canGoBack: false, canGoForward: false });
  const [controllerToken, setControllerToken] = useState<string | null>(null);
  const [laneStatus, setLaneStatus] = useState<LaneStatus>('idle');
  const [laneNotice, setLaneNotice] = useState<string | null>(null);
  const [frame, setFrame] = useState<InteractionFrameMessage | null>(null);
  const [frameFresh, setFrameFresh] = useState(false);
  const frameResource = useRef(resourceId);
  const titleCallback = useRef(onTitle);
  titleCallback.current = onTitle;
  const locationCallback = useRef(onLocation);
  locationCallback.current = onLocation;
  const [frameCount, setFrameCount] = useState(0);
  const [observation, setObservation] = useState<InteractionObservation | null>(null);
  const latestObservation = useRef(observation);
  latestObservation.current = observation;
  const [lastOutcome, setLastOutcome] = useState<string | null>(null);
  const [operationError, setError] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const error = operationError ?? pageError;
  const browserWorkspace = layout === 'workspace' && resourceKind === 'browser';
  const [denied, setDenied] = useState(false);
  const accessExpired = useRef(false);
  const inactive = inactivePage(facts?.status);
  const forgetPage = useCallback(() => {
    if (accessExpired.current) return;
    accessExpired.current = true;
    inputEpoch.current++;
    const lane = laneRef.current;
    laneRef.current = null;
    lane?.close();
    setDenied(true);
    setFrame(null);
    setFrameFresh(false);
    setControllerToken(null);
    setAddress('');
    setObservation(null);
    setHistory({ canGoBack: false, canGoForward: false });
    setPageError(null);
    locationCallback.current?.('');
    titleCallback.current?.(interfaceCopy('浏览器'));
  }, []);
  const [busy, setBusy] = useState(false);
  const [reconnectTick, setReconnectTick] = useState(0);
  const [annotating, setAnnotating] = useState(false);
  const [deliveries, setDeliveries] = useState<InteractionDeliveryRow[] | null>(null);
  /** ④-4 画面位置标注：模式开关 + 已点选待确认的像素位置。 */
  const [imageAnnotateMode, setImageAnnotateMode] = useState(false);
  const [pendingImagePoint, setPendingImagePoint] = useState<PendingImagePoint | null>(null);

  const laneRef = useRef<InteractionLaneClient | null>(null);
  const keyboardInput = useRef<HTMLTextAreaElement>(null);
  const composing = useRef(false);
  const reconnectAttempts = useRef(0);
  const stopRequested = useRef(false);
  const [stopped, setStopped] = useState(false);
  const inputQueue = useRef(Promise.resolve());
  const pendingText = useRef<{ epoch: number; text: string } | null>(null);
  const inputEpoch = useRef(0);
  const transferring = useRef(false);

  useEffect(() => {
    if (!active) return;
    let cancelled = false;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    inputEpoch.current++;
    laneRef.current?.close();
    laneRef.current = null;
    setFacts(null);
    setDenied(false);
    accessExpired.current = false;
    setPageError(null);
    setTakeover(null);
    setControllerToken(null);
    // Retain the last rendered frame while reauthorizing this same resource.
    // It is display-only until the newly negotiated lane supplies a fresh frame.
    if (frameResource.current !== resourceId) {
      frameResource.current = resourceId;
      setFrame(null);
    }
    setFrameFresh(false);
    setFrameCount(0);
    setObservation(null);
    setLastOutcome(null);
    setError(null);
    setLaneNotice(null);
    setLaneStatus('connecting');

    const negotiateLane = async (session: InteractionViewSession): Promise<void> => {
      if (session.transport === 'none') {
        setLaneStatus('unavailable');
        setLaneNotice('当前无可用画面传输（等帧源接入）。');
        return;
      }
      const lane = new InteractionLaneClient(resourceId, {
        onFrame: (incoming) => {
          if (cancelled || accessExpired.current) return;
          reconnectAttempts.current = 0;
          setFrame(incoming);
          setFrameFresh(true);
          setFrameCount((count) => count + 1);
          lane.ack(incoming.frameId);
        },
        onClose: (code, reason) => {
          if (cancelled || accessExpired.current) return;
          inputEpoch.current++;
          setFrameFresh(false);
          if (/revoked|forbidden|unauthorized/i.test(reason)) {
            forgetPage();
          }
          if (layout === 'workspace') {
            if (
              !stopRequested.current &&
              !/revoked|forbidden|unauthorized/i.test(reason) &&
              reconnectAttempts.current < 5
            ) {
              const attempt = reconnectAttempts.current++;
              const delay = /fence moved/i.test(reason) ? 0 : Math.min(1000 * 2 ** attempt, 16000);
              retryTimer = setTimeout(() => {
                if (!cancelled) setReconnectTick((tick) => tick + 1);
              }, delay);
            }
          }
          setLaneStatus('closed');
          setLaneNotice(`画面连接已关闭（${code}${reason ? `：${reason}` : ''}），请重新连接。`);
        }
      });
      laneRef.current = lane;
      try {
        await lane.open(session.ticketRef, null);
        if (!cancelled) setLaneStatus('watching');
      } finally {
        if (cancelled) lane.close();
      }
    };

    (async () => {
      let stateConfirmed = false;
      try {
        const state = await interactionsApi.state(resourceId);
        if (cancelled) return;
        stateConfirmed = true;
        setFacts(state);
        if (browserWorkspace && inactivePage(state.status)) {
          setFrame(null);
          if (state.browserPage?.url) setAddress(state.browserPage.url);
          setLaneStatus('idle');
          return;
        }
        if (state.controlMode === 'human') {
          try {
            const controller = await interactionsApi.controllerToken(resourceId);
            if (cancelled) return;
            setControllerToken(controller.controllerToken);
          } catch {
            if (!cancelled) setControllerToken(null);
          }
        }
        // 实时观察（§12.3）：只读，随资源加载即取一次，供目标选择/点击引用。
        const observed = await interactionsApi.observe(
          resourceId,
          layout === 'workspace' && resourceKind === 'computer' ? ['image'] : ['dom']
        );
        if (cancelled) return;
        setObservation(observed);
        const session = await interactionsApi.view(resourceId, {
          clientKind: 'web',
          presentation: {
            pointer: true,
            keyboard: true,
            touch: false,
            viewport: { width: window.innerWidth, height: window.innerHeight },
            rendersImages: true
          }
        });
        if (cancelled) return;
        await negotiateLane(session);
      } catch (negotiationError) {
        if (cancelled) return;
        let cause = negotiationError;
        // A driver can disappear between the authorized state lookup and
        // view negotiation. Only the owner-scoped state endpoint decides access.
        if (
          browserWorkspace &&
          stateConfirmed &&
          cause instanceof ApiError &&
          cause.status === 404
        ) {
          try {
            const current = await interactionsApi.state(resourceId);
            if (cancelled) return;
            setFacts(current);
            if (inactivePage(current.status)) {
              setFrame(null);
              if (current.browserPage?.url) setAddress(current.browserPage.url);
              setLaneStatus('idle');
            } else {
              setLaneStatus('unavailable');
            }
            return;
          } catch (stateError) {
            if (cancelled) return;
            cause = stateError;
          }
        }
        const accessLost =
          (cause instanceof ApiError && [401, 403, 404].includes(cause.status)) ||
          (cause instanceof Error && /revoked|forbidden|unauthorized/i.test(cause.message));
        if (accessLost) forgetPage();
        const retryable =
          !(cause instanceof ApiError) ||
          [0, 408, 429].includes(cause.status) ||
          cause.status >= 500;
        setLaneStatus(retryable ? 'idle' : 'unavailable');
        setError(cause instanceof Error ? cause.message : String(cause));
        if (
          layout === 'workspace' &&
          !stopRequested.current &&
          !accessLost &&
          reconnectAttempts.current < 5 &&
          retryable
        ) {
          const delay = Math.min(1000 * 2 ** reconnectAttempts.current++, 16000);
          retryTimer = setTimeout(() => {
            if (!cancelled) setReconnectTick((tick) => tick + 1);
          }, delay);
        }
      }
    })();

    return () => {
      cancelled = true;
      inputEpoch.current++;
      clearTimeout(retryTimer);
      laneRef.current?.close();
      laneRef.current = null;
    };
  }, [resourceId, reconnectTick, active, layout, resourceKind, browserWorkspace, forgetPage]);

  // Transfer completion is a server fact. Never leave the initial takeover
  // response frozen while an interrupted provider operation finishes.
  useEffect(() => {
    if (!active || !controllerToken) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const state = await interactionsApi.state(resourceId);
        if (cancelled) return;
        setFacts(state);
        if (state.controlMode !== 'human') {
          inputEpoch.current++;
          setControllerToken(null);
        }
      } catch {
        // Existing control token remains subject to the server boundary.
      } finally {
        if (!cancelled) timer = setTimeout(() => void poll(), 1500);
      }
    };
    timer = setTimeout(() => void poll(), 1500);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [active, controllerToken, resourceId]);

  useEffect(() => {
    if (!active || !controllerToken) return;
    let cancelled = false;
    const timer = window.setInterval(() => {
      void interactionsApi
        .controllerToken(resourceId)
        .then((value) => {
          if (!cancelled) setControllerToken(value.controllerToken);
        })
        .catch(() => {
          if (!cancelled) {
            setControllerToken(null);
            setError('控制权已失效，请重新接管。');
          }
        });
    }, 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [active, controllerToken, resourceId]);

  const editingAddress = useRef(false);
  const canReadPage = browserWorkspace && !!facts && !inactive && !denied && !stopped;
  useEffect(() => {
    if (!active || !canReadPage) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const update = async () => {
      try {
        const info = await interactionsApi.pageInfo(resourceId);
        if (cancelled) return;
        setPageError(null);
        if (!editingAddress.current) setAddress(info.url);
        titleCallback.current?.(info.title.trim() || info.url || interfaceCopy('浏览器'));
        locationCallback.current?.(info.url);
        setHistory({
          canGoBack: info.canGoBack === true,
          canGoForward: info.canGoForward === true
        });
      } catch (cause) {
        if (cancelled) return;
        if (lostAccess(cause)) {
          try {
            const state = await interactionsApi.state(resourceId);
            if (cancelled) return;
            if (
              inactivePage(state.status) ||
              (!state.status && cause instanceof ApiError && cause.status === 404)
            ) {
              setFacts({ ...state, status: state.status ?? 'closed' });
              setControllerToken(null);
              setFrame(null);
              laneRef.current?.close();
              return;
            }
            if (cause instanceof ApiError && cause.status !== 404) {
              forgetPage();
              return;
            }
          } catch (check) {
            if (cancelled) return;
            if (lostAccess(check)) {
              forgetPage();
              return;
            }
          }
        }
        setPageError(interfaceCopy('无法读取网页地址，请稍后重试。'));
      }
      if (!cancelled) timer = setTimeout(() => void update(), 1500);
    };
    void update();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [active, resourceId, canReadPage, forgetPage]);

  const openingReplacement = facts?.browserPage?.recovery === 'opening';
  useEffect(() => {
    if (!active || !openingReplacement || denied) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const read = async () => {
      try {
        const state = await interactionsApi.state(resourceId);
        if (!cancelled) setFacts(state);
      } catch (cause) {
        if (!cancelled && lostAccess(cause)) {
          forgetPage();
          return;
        }
      }
      if (!cancelled) timer = setTimeout(() => void read(), 1500);
    };
    timer = setTimeout(() => void read(), 1500);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [active, resourceId, openingReplacement, denied, forgetPage]);

  const refreshState = useCallback(async () => {
    try {
      setFacts(await interactionsApi.state(resourceId));
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }, [resourceId]);

  /** 重新观察：目标列表与 pointer 引用的 revision 都取最新一次。 */
  const refreshObservation = useCallback(async () => {
    try {
      setObservation(
        await interactionsApi.observe(
          resourceId,
          layout === 'workspace' && resourceKind === 'computer' ? ['image'] : ['dom']
        )
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    }
  }, [resourceId, layout, resourceKind]);

  /** 已交付文件索引（WP09 文件接收）：独立加载，失败不影响控制面。 */
  const refreshDeliveries = useCallback(async () => {
    try {
      const page = await interactionsApi.listDeliveries(resourceId);
      setDeliveries(page.deliveries);
    } catch {
      setDeliveries([]);
    }
  }, [resourceId]);

  useEffect(() => {
    setDeliveries(null);
    void refreshDeliveries();
  }, [refreshDeliveries]);

  const handleTakeover = useCallback(async () => {
    if (transferring.current) return;
    transferring.current = true;
    inputEpoch.current++;
    setBusy(true);
    setError(null);
    try {
      // A reconnect may lose the token response while this account still owns
      // the human lease. Recover its token instead of competing with itself.
      if (facts?.controlMode !== 'human') {
        const result = await interactionsApi.takeover(resourceId);
        setTakeover(result);
        setHandback(null);
      }
      const token = await interactionsApi.controllerToken(resourceId);
      setControllerToken(token.controllerToken);
      await refreshState();
      await refreshObservation();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      transferring.current = false;
      setBusy(false);
    }
  }, [resourceId, refreshState, refreshObservation, facts?.controlMode]);

  const handleResume = useCallback(async () => {
    if (transferring.current) return;
    transferring.current = true;
    inputEpoch.current++;
    setBusy(true);
    setError(null);
    try {
      // Drop unsent input, then let the already submitted human action finish
      // before returning the page to the agent. Never replay unknown effects.
      await inputQueue.current;
      const returned = await interactionsApi.resume(resourceId, !!onWorkflowHandback);
      setHandback({ resourceId, fence: returned.fence });
      setTakeover(null);
      setControllerToken(null);
      setLastOutcome(null);
      await refreshState();
      await refreshObservation();
      if (returned.continuation) await onWorkflowHandback?.(returned.continuation);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      transferring.current = false;
      setBusy(false);
    }
  }, [resourceId, refreshState, refreshObservation, onWorkflowHandback]);

  const handleStop = useCallback(async () => {
    inputEpoch.current++;
    setBusy(true);
    setError(null);
    try {
      stopRequested.current = true;
      const result = await interactionsApi.stop(resourceId, 'client_stop');
      setStopped(true);
      setFrame(null);
      if (!result.stopConfirmed) setError('已停止接收操作，设备仍在清理。');
      setTakeover(null);
      setControllerToken(null);
      setLastOutcome(null);
      laneRef.current?.close();
      laneRef.current = null;
      onStopped?.();
      await refreshState();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally {
      setBusy(false);
    }
  }, [resourceId, refreshState, onStopped]);

  const handleSubmit = useCallback(
    async (action: InteractionSemanticAction) => {
      if (!controllerToken || transferring.current) return;
      const epoch = inputEpoch.current;
      setBusy(true);
      setError(null);
      try {
        const outcome = await interactionsApi.action(resourceId, { action, controllerToken });
        if (epoch !== inputEpoch.current) return;
        setLastOutcome(frameOutcomeText(outcome));
        const failure = actionFailure(outcome);
        if (layout === 'workspace' && failure) {
          inputEpoch.current++;
          setError(failure);
        }
      } catch (cause) {
        if (epoch !== inputEpoch.current) return;
        inputEpoch.current++;
        setError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        setBusy(false);
      }
    },
    [resourceId, controllerToken, layout]
  );

  /**
   * 标注记录的公共路径（§12.3）：绑定当前观察的 observationId/revision
   * （页面变化纪元），服务端对新鲜度拒绝答 409——此时重新观察并提示
   * 重选，绝不静默记录失效引用。观察级字段即可作证——dom 节点不是前提
   * （image 位置标注对没有 dom 部分的画面同样成立）。返回是否已记录。
   */
  const recordAnnotation = useCallback(
    async (mark: {
      targetRef: string;
      targetName: string;
      note: string;
      transformRevision?: number;
    }): Promise<boolean> => {
      const observed = observation;
      if (!observed || !observed.observationId) {
        setLastOutcome('暂不可标注：等待观察就绪。');
        return false;
      }
      setAnnotating(true);
      setError(null);
      try {
        await interactionsApi.annotateTargets(resourceId, [
          {
            targetRef: mark.targetRef,
            observationId: observed.observationId,
            revision: observed.revision,
            note: mark.note,
            ...(mark.transformRevision === undefined
              ? {}
              : { transformRevision: mark.transformRevision })
          }
        ]);
        onAnnotate?.({
          resourceId,
          targetRef: mark.targetRef,
          observationId: observed.observationId,
          revision: observed.revision,
          ...(mark.transformRevision === undefined
            ? {}
            : { transformRevision: mark.transformRevision }),
          ...(mark.note ? { note: mark.note } : {}),
          targetName: mark.targetName
        });
        setLastOutcome(`已记录标注：${mark.targetName || mark.targetRef}`);
        return true;
      } catch (cause) {
        if (cause instanceof ApiError && cause.status === 409) {
          await refreshObservation();
          setLastOutcome('页面已变化，标注未记录——已重新观察，请重新选择目标。');
        } else {
          setError(cause instanceof Error ? cause.message : String(cause));
        }
        return false;
      } finally {
        setAnnotating(false);
      }
    },
    [resourceId, observation, onAnnotate, refreshObservation]
  );

  /** dom 目标标注：有画面帧时同时绑定帧的 transformRevision。 */
  const handleAnnotate = useCallback(
    async (mark: { targetRef: string; targetName: string; note: string }) => {
      const transformRevision = frame?.transformRevision;
      await recordAnnotation({
        ...mark,
        ...(transformRevision === undefined ? {} : { transformRevision })
      });
    },
    [frame, recordAnnotation]
  );

  /**
   * 画面位置标注（④-4）：点选与确认之间帧的几何纪元可能已变——
   * transformRevision 不一致时如实拒绝（拓扑变化即失效，设计 L509），
   * 绝不静默记录错位坐标。成功后退出模式（单次手势语义）；被拒时保持
   * 模式开启，用户直接重新点选。
   */
  const handleAnnotateImage = useCallback(
    async (point: PendingImagePoint, note: string) => {
      const current = frame;
      if (!current) {
        setPendingImagePoint(null);
        setImageAnnotateMode(false);
        setLastOutcome('画面已断开，位置标注未记录——请重新进入位置标注。');
        return;
      }
      if (current.transformRevision !== point.transformRevision) {
        setPendingImagePoint(null);
        setLastOutcome('画面尺寸或拓扑已变化，位置标注未记录——请重新点选位置。');
        return;
      }
      const recorded = await recordAnnotation({
        targetRef: imageTargetRef(point.x, point.y),
        targetName: `画面位置 (${Math.round(point.x)}, ${Math.round(point.y)})`,
        note,
        transformRevision: point.transformRevision
      });
      setPendingImagePoint(null);
      if (recorded) setImageAnnotateMode(false);
    },
    [frame, recordAnnotation]
  );

  /**
   * 画面点击 → pointer 语义动作：显示坐标按帧的捕获/逻辑尺寸换算成逻辑
   * 坐标，引用最新 frameRef/transformRevision（A26 变换纪元）与最新观察
   * 的 revision；无观察/未接管时诚实提示，不伪造引用。位置标注模式
   * （④-4）下改为捕获像素位置——只标注不执行，也无需接管令牌。
   */
  const handleFrameClick = useCallback(
    (event: ReactMouseEvent<HTMLImageElement>) => {
      const current = frame;
      if (imageAnnotateMode) {
        if (!current || !current.logicalWidth || !current.logicalHeight) {
          setLastOutcome('暂不可标注：等待画面帧就绪。');
          return;
        }
        const pickRect = event.currentTarget.getBoundingClientRect();
        setPendingImagePoint({
          x: ((event.clientX - pickRect.left) / pickRect.width) * current.logicalWidth,
          y: ((event.clientY - pickRect.top) / pickRect.height) * current.logicalHeight,
          transformRevision: current.transformRevision
        });
        return;
      }
      if (!controllerToken) {
        setLastOutcome('未接管：点击操作需要先人工接管。');
        if (layout === 'workspace') setError('请先点击“接管”，再操作网页。');
        return;
      }
      if (transferring.current || facts?.waitingOn === 'agent_step') return;
      const observed = observation;
      if (!current || !observed || !current.logicalWidth || !current.logicalHeight) {
        setLastOutcome('暂不可点击：等待画面帧与观察就绪。');
        return;
      }
      const rect = event.currentTarget.getBoundingClientRect();
      const x = ((event.clientX - rect.left) / rect.width) * current.logicalWidth;
      const y = ((event.clientY - rect.top) / rect.height) * current.logicalHeight;
      const action: InteractionSemanticAction = {
        kind: 'pointer',
        target: {
          observationId: observed.observationId,
          targetRef: 'dom:any',
          revision: observed.revision
        },
        frameRef: current.frameRef,
        transformRevision: current.transformRevision,
        x,
        y,
        action: 'click'
      };
      if (layout !== 'workspace') return handleSubmit(action);
      pendingText.current = null;
      const epoch = inputEpoch.current;
      inputQueue.current = inputQueue.current.then(async () => {
        if (inputEpoch.current === epoch) await handleSubmit(action);
      });
      return inputQueue.current;
    },
    [controllerToken, frame, observation, handleSubmit, imageAnnotateMode, layout, facts?.waitingOn]
  );

  const humanMode = facts?.controlMode === 'human' && Boolean(controllerToken);
  const handoffPending = humanMode && facts?.waitingOn === 'agent_step';
  useEffect(() => {
    inputEpoch.current++;
    return () => {
      inputEpoch.current++;
    };
  }, [active, resourceId, controllerToken, frameFresh]);
  const sendFocusedInput = (
    value:
      | { text: string }
      | { keys: string[] }
      | {
          axis: 'x' | 'y';
          delta: number;
          at?: { frameRef: string; transformRevision: number; x: number; y: number };
        }
  ) => {
    if (
      !active ||
      !controllerToken ||
      !frameFresh ||
      imageAnnotateMode ||
      transferring.current ||
      handoffPending
    )
      return;
    if ('text' in value && value.text.length > 20_000) {
      setError('一次输入不能超过 20,000 个字符。');
      return;
    }
    const epoch = inputEpoch.current;
    // Send the first edit immediately. While a request is in flight, merge only
    // consecutive text input; pointer/key events remain ordering boundaries.
    if (
      'text' in value &&
      pendingText.current?.epoch === epoch &&
      pendingText.current.text.length + value.text.length <= 20_000
    ) {
      pendingText.current.text += value.text;
      return;
    }
    const batch = 'text' in value ? { epoch, text: value.text } : null;
    pendingText.current = batch;
    inputQueue.current = inputQueue.current
      .then(async () => {
        if (pendingText.current === batch) pendingText.current = null;
        if (inputEpoch.current !== epoch) return;
        // Browser keyboard input targets the focused surface, not a DOM
        // element. Reuse its observation until the provider rejects it as
        // stale; collecting the entire DOM before every key creates a backlog.
        let fresh = resourceKind === 'browser' ? latestObservation.current : null;
        fresh ??= await interactionsApi.observe(
          resourceId,
          resourceKind === 'computer' ? ['image'] : ['dom']
        );
        if (inputEpoch.current !== epoch || !fresh.targetRef) return;
        const submit = (observed: InteractionObservation) => {
          const target = {
            observationId: observed.observationId,
            targetRef: observed.targetRef!,
            revision: observed.revision
          };
          return interactionsApi.action(resourceId, {
            controllerToken,
            action:
              'text' in value
                ? { kind: 'set_text', target, text: batch!.text, mode: 'append' }
                : 'keys' in value
                  ? { kind: 'key', target, keys: value.keys }
                  : { kind: 'scroll', target, ...value }
          });
        };
        let outcome = await submit(fresh);
        // Retry only a proven no-effect stale observation rejection, never a
        // timeout or an ambiguous result that may already have typed the text.
        if (
          resourceKind === 'browser' &&
          inputEpoch.current === epoch &&
          'receipt' in outcome &&
          outcome.receipt.execution === 'rejected' &&
          outcome.receipt.effect === 'none' &&
          outcome.receipt.errorCode === 'observation_stale'
        ) {
          fresh = await interactionsApi.observe(resourceId, ['dom']);
          if (inputEpoch.current !== epoch || !fresh.targetRef) return;
          outcome = await submit(fresh);
        }
        if (inputEpoch.current === epoch) {
          latestObservation.current = fresh;
          setObservation(fresh);
          setLastOutcome(frameOutcomeText(outcome));
        }
        const failure = actionFailure(outcome);
        if (inputEpoch.current === epoch && failure) {
          inputEpoch.current++;
          setError(failure);
        }
      })
      .catch((cause) => {
        if (inputEpoch.current === epoch) {
          inputEpoch.current++;
          setError(cause instanceof Error ? cause.message : String(cause));
        }
      });
  };

  const surfaceCanvas = useRef<HTMLDivElement>(null);
  useBrowserViewport(
    surfaceCanvas,
    resourceId,
    controllerToken,
    layout === 'workspace' &&
      resourceKind === 'browser' &&
      active &&
      !stopped &&
      !handoffPending &&
      laneStatus === 'watching',
    setError
  );
  const focusedInput = useRef(sendFocusedInput);
  focusedInput.current = sendFocusedInput;
  const liveFrame = useRef(frame);
  liveFrame.current = frame;
  useEffect(() => {
    const element = surfaceCanvas.current;
    if (!element || !active || !controllerToken) return;
    let deltaX = 0,
      deltaY = 0,
      at: { frameRef: string; transformRevision: number; x: number; y: number } | undefined,
      timer: ReturnType<typeof setTimeout> | undefined;
    const wheel = (event: WheelEvent) => {
      const image = element.querySelector('img');
      const current = liveFrame.current;
      if (!image || !current?.logicalWidth || !current.logicalHeight) return;
      const rect = image.getBoundingClientRect();
      if (
        event.clientX < rect.left ||
        event.clientX > rect.right ||
        event.clientY < rect.top ||
        event.clientY > rect.bottom
      )
        return;
      event.preventDefault();
      const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 600 : 1;
      deltaX += event.deltaX * scale;
      deltaY += event.deltaY * scale;
      at = {
        frameRef: current.frameRef,
        transformRevision: current.transformRevision,
        x: ((event.clientX - rect.left) / rect.width) * current.logicalWidth,
        y: ((event.clientY - rect.top) / rect.height) * current.logicalHeight
      };
      if (timer) return;
      timer = setTimeout(() => {
        if (deltaX)
          focusedInput.current({ axis: 'x', delta: Math.max(-5000, Math.min(5000, deltaX)), at });
        if (deltaY)
          focusedInput.current({ axis: 'y', delta: Math.max(-5000, Math.min(5000, deltaY)), at });
        deltaX = deltaY = 0;
        timer = undefined;
      }, 80);
    };
    element.addEventListener('wheel', wheel, { passive: false });
    return () => {
      element.removeEventListener('wheel', wheel);
      clearTimeout(timer);
    };
  }, [active, controllerToken, resourceKind]);

  const navigateBrowser = (command: 'back' | 'forward' | 'reload' | { url: string }) => {
    if (!controllerToken || busy || stopped || transferring.current || handoffPending) return;
    const epoch = ++inputEpoch.current;
    setBusy(true);
    setError(null);
    inputQueue.current = inputQueue.current.then(async () => {
      if (epoch !== inputEpoch.current) return;
      try {
        if (typeof command === 'string')
          await interactionsApi.navigateHistory(resourceId, command, controllerToken);
        else await interactionsApi.navigate(resourceId, command.url, controllerToken);
        if (epoch !== inputEpoch.current) return;
        const info = await interactionsApi.pageInfo(resourceId);
        if (epoch !== inputEpoch.current) return;
        titleCallback.current?.(info.title.trim() || info.url || interfaceCopy('浏览器'));
        locationCallback.current?.(info.url);
        setAddress(info.url);
        setHistory({
          canGoBack: info.canGoBack === true,
          canGoForward: info.canGoForward === true
        });
        await refreshObservation();
      } catch (cause) {
        if (epoch === inputEpoch.current) {
          inputEpoch.current++;
          setError(cause instanceof Error ? cause.message : String(cause));
        }
      } finally {
        setBusy(false);
      }
    });
    return inputQueue.current;
  };

  const statusText = handoffPending
    ? '正在等待先前操作结束，暂不可输入'
    : facts
      ? interactionStatusLabel({
          mode: facts.controlMode,
          waitingOn: facts.waitingOn,
          nodeConfirmed: facts.waitingOn !== 'agent_step' || facts.controlMode !== 'human',
          inFlightCount: takeover ? takeover.inFlightUnknown.length : 0
        })
      : '正在读取交互状态…';

  const pageClosed = stopped || inactive;
  const reconnecting =
    !pageClosed &&
    !denied &&
    !frameFresh &&
    (laneStatus === 'closed' || laneStatus === 'idle' || laneStatus === 'unavailable');
  const manualConnect =
    reconnecting && (laneStatus === 'unavailable' || reconnectAttempts.current >= 5);
  const pageMessage = denied
    ? '无法访问此网页'
    : pageClosed
      ? openingReplacement
        ? '正在重新打开网页'
        : facts?.browserPage?.recovery === 'failed'
          ? '未能重新打开网页'
          : facts?.hostRestarted
            ? '桌面已重启，网页已关闭'
            : '网页已关闭'
      : reconnecting
        ? manualConnect
          ? '画面连接已断开'
          : '画面已暂停，正在重连'
        : '正在打开网页';
  const recoverAction =
    !denied && !openingReplacement && pageClosed && onReopen && /^https?:\/\//i.test(address) ? (
      <ControlButton
        size="small"
        disabled={busy}
        onClick={() => {
          setBusy(true);
          setError(null);
          void onReopen(address)
            .catch((cause) =>
              setError(cause instanceof Error ? cause.message : interfaceCopy('未能重新打开网页'))
            )
            .finally(() => setBusy(false));
        }}
      >
        {interfaceCopy(facts?.browserPage?.recovery === 'failed' ? '重试打开' : '重新打开网页')}
      </ControlButton>
    ) : manualConnect ? (
      <ControlButton
        size="small"
        onClick={() => {
          reconnectAttempts.current = 0;
          setReconnectTick((tick) => tick + 1);
        }}
      >
        {interfaceCopy('重新连接')}
      </ControlButton>
    ) : null;
  const resourceControls = (
    <>
      {!controllerToken && !stopped && facts ? (
        <ControlButton
          variant="text"
          size="small"
          disabled={busy}
          onClick={() => void handleTakeover()}
        >
          {interfaceCopy('接管')}
        </ControlButton>
      ) : null}
      {browserWorkspace && humanMode ? (
        <ControlButton
          size="small"
          variant="text"
          disabled={handoffPending}
          onClick={() => void handleResume()}
        >
          {interfaceCopy('交还给智能体')}
        </ControlButton>
      ) : null}
      {!stopped ? (
        <Dropdown
          trigger={['click']}
          menu={{
            items: [
              ...(humanMode && !browserWorkspace
                ? [{ key: 'release', label: interfaceCopy('结束接管'), disabled: handoffPending }]
                : []),
              {
                key: 'stop',
                label:
                  resourceKind === 'computer'
                    ? interfaceCopy('停止应用')
                    : interfaceCopy('停止浏览器'),
                danger: true
              }
            ],
            onClick: ({ key }) => {
              if (key === 'stop') void handleStop();
              else void handleResume();
            }
          }}
        >
          <ControlButton variant="text" size="small" aria-label={interfaceCopy('更多操作')}>
            <MoreHorizontal size={18} />
          </ControlButton>
        </Dropdown>
      ) : null}
    </>
  );

  if (layout === 'workspace')
    return (
      <section
        className={`sess-interaction-workspace ix-surface ix-surface-${resourceKind ?? 'browser'}`}
        aria-label={
          resourceKind === 'computer' ? interfaceCopy('应用窗口') : interfaceCopy('浏览器窗口')
        }
      >
        {resourceKind === 'browser' ? (
          <BrowserToolbar
            address={address}
            onAddress={setAddress}
            onNavigate={() =>
              void navigateBrowser({
                url: /^https?:\/\//i.test(address.trim())
                  ? address.trim()
                  : `https://${address.trim()}`
              })
            }
            onBack={() => void navigateBrowser('back')}
            onForward={() => void navigateBrowser('forward')}
            onReload={() => void navigateBrowser('reload')}
            canGoBack={history.canGoBack}
            canGoForward={history.canGoForward}
            disabled={busy || stopped}
            readOnly={!controllerToken || handoffPending}
            onEditing={(editing) => {
              editingAddress.current = editing;
            }}
          >
            {!pageClosed && !denied && facts ? resourceControls : null}
          </BrowserToolbar>
        ) : (
          <div className="ix-surface-chrome">{resourceControls}</div>
        )}

        {browserWorkspace && frame && !pageClosed && !denied && (!frameFresh || handoffPending) ? (
          <div className="ix-workspace-status" role="status">
            {handoffPending ? statusText : interfaceCopy(pageMessage)}
            {recoverAction}
          </div>
        ) : null}
        {!browserWorkspace &&
          (!humanMode ||
            handoffPending ||
            !frameFresh ||
            stopped ||
            error ||
            laneStatus !== 'watching') && (
            <div className="ix-workspace-status" role="status">
              <span>{stopped ? interfaceCopy('已停止') : statusText}</span>
              {frame && !frameFresh && !stopped ? (
                <span>{interfaceCopy('正在恢复画面，暂不可操作')}</span>
              ) : null}
              {!stopped &&
              (error || !frameFresh || laneStatus === 'closed' || laneStatus === 'unavailable') ? (
                <ControlButton
                  variant="text"
                  size="small"
                  onClick={() => {
                    reconnectAttempts.current = 0;
                    setReconnectTick((tick) => tick + 1);
                  }}
                >
                  {interfaceCopy('重新连接')}
                </ControlButton>
              ) : null}
              {onReopen &&
                /^https?:\/\//i.test(address) &&
                (stopped || error || laneStatus === 'unavailable') && (
                  <ControlButton
                    disabled={busy}
                    onClick={() => {
                      setBusy(true);
                      void onReopen(address)
                        .catch((cause) =>
                          setError(cause instanceof Error ? cause.message : String(cause))
                        )
                        .finally(() => setBusy(false));
                    }}
                  >
                    {interfaceCopy('重新打开网页')}
                  </ControlButton>
                )}
            </div>
          )}
        <div ref={surfaceCanvas} className="ix-surface-canvas" aria-label={interfaceCopy('画面')}>
          {frame && !stopped && !(browserWorkspace && (inactive || denied)) ? (
            <>
              <img
                className="sess-ix-frame-img"
                src={interactionFrameUrl(resourceId, frame.dataRef)}
                alt={resourceKind === 'computer' ? '应用实时画面' : '网页实时画面'}
                draggable={false}
                tabIndex={active && controllerToken && frameFresh && !handoffPending ? 0 : -1}
                onFocus={() => {
                  if (controllerToken && frameFresh)
                    keyboardInput.current?.focus({ preventScroll: true });
                }}
                onClick={(event) => {
                  if (!active || !frameFresh || handoffPending || transferring.current) return;
                  void handleFrameClick(event);
                  if (controllerToken) keyboardInput.current?.focus({ preventScroll: true });
                }}
              />
              <KeyboardCapture
                ref={keyboardInput}
                className="ix-surface-keyboard"
                aria-label={interfaceCopy('页面键盘输入')}
                autoComplete="off"
                autoCapitalize="off"
                spellCheck={false}
                tabIndex={-1}
                onCompositionStart={() => {
                  composing.current = true;
                }}
                onCompositionEnd={(event) => {
                  composing.current = false;
                  const value = event.currentTarget.value;
                  if (value) sendFocusedInput({ text: value });
                  event.currentTarget.value = '';
                }}
                onChange={(event) => {
                  if (composing.current) return;
                  const value = event.currentTarget.value;
                  if (value) sendFocusedInput({ text: value });
                  event.currentTarget.value = '';
                }}
                onKeyDown={(event) => {
                  if (
                    event.nativeEvent.isComposing ||
                    composing.current ||
                    ['Meta', 'Control', 'Alt', 'Shift', 'Process', 'Dead', 'Unidentified'].includes(
                      event.key
                    )
                  )
                    return;
                  if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'v') return;
                  // Native numeric controls (e.g. Calculator) distinguish a
                  // keystroke from pasting a number. IME composition stays on
                  // the text-input path above.
                  if (
                    resourceKind === 'computer' &&
                    /^[0-9]$/.test(event.key) &&
                    !event.metaKey &&
                    !event.ctrlKey &&
                    !event.altKey &&
                    !event.shiftKey
                  ) {
                    event.preventDefault();
                    event.stopPropagation();
                    sendFocusedInput({ keys: [event.key] });
                    return;
                  }
                  if (event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey)
                    return;
                  if (/^[A-Za-z0-9]+$/.test(event.key)) {
                    event.preventDefault();
                    event.stopPropagation();
                    sendFocusedInput({
                      keys: [
                        [
                          event.metaKey ? 'Meta' : null,
                          event.ctrlKey ? 'Control' : null,
                          event.altKey ? 'Alt' : null,
                          event.shiftKey ? 'Shift' : null,
                          event.key
                        ]
                          .filter(Boolean)
                          .join('+')
                      ]
                    });
                  }
                }}
              />
            </>
          ) : (
            <div className="ix-surface-placeholder" role="status">
              {browserWorkspace ? (
                <>
                  <span>{interfaceCopy(pageMessage)}</span>
                  {recoverAction}
                </>
              ) : stopped ? (
                interfaceCopy('已停止')
              ) : error ? (
                interfaceCopy('暂时无法显示画面')
              ) : laneStatus === 'closed' ? (
                interfaceCopy('正在恢复连接…')
              ) : (
                interfaceCopy('正在打开…')
              )}
            </div>
          )}
        </div>
        {error &&
        (!browserWorkspace || (!denied && (pageClosed ? !!operationError : !!frameFresh))) ? (
          <p className="ix-surface-error" role="alert">
            {error}
          </p>
        ) : null}
      </section>
    );

  return (
    <section
      className="sess-interaction-view"
      style={layout === 'panel' ? { maxWidth: overlayWidth(overlaySize) } : undefined}
      tabIndex={0}
      aria-label={interfaceCopy('交互控制')}
      onKeyDown={(event) => {
        if (layout === 'panel' && event.key === 'Escape' && !busy) void handleStop();
      }}
    >
      <header className="sess-ix-head">
        <p className="sess-ix-status" role="status">
          {statusText}
        </p>
        <span className="sess-ix-lane">{laneStatusText(laneStatus)}</span>
      </header>
      {facts && layout === 'panel' ? (
        <InteractionSteps
          facts={{
            mode: facts.controlMode,
            waitingOn: facts.waitingOn,
            nodeConfirmed: !handoffPending,
            handbackConfirmed:
              !pageClosed &&
              handback?.resourceId === facts.resourceId &&
              handback.fence === facts.fence,
            inFlightCount: takeover ? takeover.inFlightUnknown.length : 0
          }}
        />
      ) : null}
      <div className="sess-ix-frame" aria-label={interfaceCopy('画面')}>
        {frame ? (
          <>
            <img
              className="sess-ix-frame-img"
              src={interactionFrameUrl(resourceId, frame.dataRef)}
              alt={`交互画面第 ${frame.frameId} 帧`}
              tabIndex={controllerToken ? 0 : -1}
              onClick={(event) => {
                event.currentTarget.focus();
                handleFrameClick(event);
              }}
              onCompositionEnd={(event) => {
                if (event.data) sendFocusedInput({ text: event.data });
              }}
              onKeyDown={(event) => {
                if (!controllerToken || event.nativeEvent.isComposing || event.repeat) return;
                if (['Meta', 'Control', 'Alt', 'Shift'].includes(event.key)) return;
                event.preventDefault();
                event.stopPropagation();
                if (event.key.length === 1 && !event.metaKey && !event.ctrlKey && !event.altKey)
                  sendFocusedInput({ text: event.key });
                else if (/^[A-Za-z0-9]+$/.test(event.key))
                  sendFocusedInput({
                    keys: [
                      [
                        event.metaKey ? 'Meta' : null,
                        event.ctrlKey ? 'Control' : null,
                        event.altKey ? 'Alt' : null,
                        event.shiftKey ? 'Shift' : null,
                        event.key
                      ]
                        .filter(Boolean)
                        .join('+')
                    ]
                  });
              }}
            />
            <Disclosure className="sess-ix-diagnostics">
              <Disclosure.Summary>{interfaceCopy('连接详情')}</Disclosure.Summary>
              <dl>
                <dt>{interfaceCopy('最新帧')}</dt>
                <dd>
                  #{frame.frameId}（rev {frame.revision}，{frame.byteSize} B，{frame.mimeType}）
                </dd>
                <dt>{interfaceCopy('帧引用')}</dt>
                <dd>{frame.dataRef}</dd>
                <dt>{interfaceCopy('丢帧标记')}</dt>
                <dd>
                  {frame.missed
                    ? interfaceCopy('{{v0}} 帧', { v0: frame.missed })
                    : interfaceCopy('无')}
                </dd>
                <dt>{interfaceCopy('累计接收')}</dt>
                <dd>
                  {frameCount}
                  {interfaceCopy(' 帧')}
                </dd>
              </dl>
            </Disclosure>
          </>
        ) : (
          <p className="sess-ix-empty">
            {interfaceCopy('正在等待画面；若资源已停止，请从新标签页打开其他页面或桌面。')}
          </p>
        )}
      </div>
      <Disclosure className="sess-ix-tools" open={layout === 'panel'}>
        <Disclosure.Summary>{interfaceCopy('目标操作与标注')}</Disclosure.Summary>
        <InteractionTargetPicker
          dom={observation?.dom ?? null}
          controllerToken={controllerToken ?? ''}
          onSubmit={(action) => void handleSubmit(action)}
          onAnnotate={onAnnotate ? (mark) => void handleAnnotate(mark) : undefined}
          annotating={annotating}
          lastOutcome={lastOutcome ?? undefined}
          imageMode={imageAnnotateMode}
          onImageModeChange={
            onAnnotate
              ? (active) => {
                  setImageAnnotateMode(active);
                  setPendingImagePoint(null);
                }
              : undefined
          }
          frameAvailable={frame !== null && frame.logicalWidth > 0 && frame.logicalHeight > 0}
          pendingImagePoint={pendingImagePoint}
          onAnnotateImage={
            onAnnotate ? (point, note) => void handleAnnotateImage(point, note) : undefined
          }
        />
      </Disclosure>
      <section className="sess-ix-deliveries" aria-label={interfaceCopy('已交付文件')}>
        <p className="sess-ix-status">{interfaceCopy('已交付文件')}</p>
        {deliveries === null ? (
          <p className="sess-ix-empty">{interfaceCopy('正在读取交付记录…')}</p>
        ) : deliveries.length === 0 ? (
          <p className="sess-ix-empty">{interfaceCopy('暂无交付文件。')}</p>
        ) : (
          <ul className="ix-resource-list">
            {deliveries.map((row) => (
              <li key={`${row.deliveryId}:${row.attachmentRef}`}>
                <span>
                  {row.displayName} · {formatBytes(row.byteSize)}
                  <span className="ix-resource-time">
                    {new Date(row.createdAt).toLocaleTimeString(interfaceLocale())}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <footer className="sess-ix-actions">
        {humanMode ? (
          <ControlButton
            variant="text"
            size="small"
            disabled={busy}
            onClick={() => void handleResume()}
          >
            {interfaceCopy('交还代理')}
          </ControlButton>
        ) : (
          <ControlButton
            variant="text"
            size="small"
            disabled={busy}
            onClick={() => void handleTakeover()}
          >
            {interfaceCopy('人工接管')}
          </ControlButton>
        )}
        <ControlButton
          variant="text"
          size="small"
          disabled={busy}
          onClick={() => void handleStop()}
        >
          {interfaceCopy('停止（Esc）')}
        </ControlButton>
        <ControlButton
          variant="text"
          size="small"
          disabled={busy}
          onClick={() => void refreshObservation()}
        >
          {interfaceCopy('重新观察')}
        </ControlButton>
        <ControlButton
          variant="text"
          size="small"
          disabled={laneStatus === 'connecting'}
          onClick={() => setReconnectTick((tick) => tick + 1)}
        >
          {interfaceCopy('重新连接画面')}
        </ControlButton>
      </footer>
      {laneNotice ? <p className="sess-ix-notice">{laneNotice}</p> : null}
      {error ? (
        <p className="sess-ix-error" role="alert">
          {error}
        </p>
      ) : null}
    </section>
  );
}

function laneStatusText(status: LaneStatus): string {
  switch (status) {
    case 'watching':
      return '画面已连接';
    case 'connecting':
      return '画面连接中…';
    case 'closed':
      return '画面已断开';
    case 'unavailable':
      return '无画面传输';
    default:
      return '画面未连接';
  }
}

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${bytes} B`;
}
