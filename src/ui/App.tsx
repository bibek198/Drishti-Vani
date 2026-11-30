import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActionBar } from './components/ActionBar';
import { AnswerCard } from './components/AnswerCard';
import { CameraViewport } from './components/CameraViewport';
import { DictationField } from './components/DictationField';
import { EmergencyAlertRegion } from './components/EmergencyAlertRegion';
import { EvaluatorHUD } from './components/EvaluatorHUD';
import { HazardBanner } from './components/HazardBanner';
import { Header } from './components/Header';
import { SettingsSheet } from './components/SettingsSheet';
import { Sheet } from './components/Sheet';
import { StatusBanner } from './components/StatusBanner';
import { TestBench } from './components/TestBench';
import { Toast } from './components/Toast';
import { useDrishtiRuntime } from './hooks/useDrishtiRuntime';
import { usePreferences } from './hooks/usePreferences';
import type { AnswerView, StatusIssue, ToastMessage, ZoneActivity } from './types';

const CAMERA_ERROR_TEXT: Readonly<Record<string, { title: string; detail: string }>> = {
  PERMISSION_DENIED: {
    title: 'Camera blocked',
    detail: 'Allow camera access in the browser, then retry. Voice and the test bench still work.',
  },
  NO_CAMERA: {
    title: 'No camera found',
    detail: 'Normal on some laptops. Plug one in and retry, or continue with the test bench.',
  },
  INSECURE_CONTEXT: {
    title: 'Camera needs HTTPS',
    detail: 'Open the HTTPS link or localhost to use the camera.',
  },
  MODEL_LOAD_FAILED: {
    title: 'Vision model did not load',
    detail: 'Check the internet connection (needed on first load), then retry.',
  },
  UNKNOWN: { title: 'Camera problem', detail: 'Something went wrong starting the camera.' },
};

const MIC_ERROR_TEXT: Readonly<Record<string, { title: string; detail: string }>> = {
  'not-allowed': {
    title: 'Microphone blocked',
    detail: 'Allow the microphone for this site, or dictate with Wispr Flow / type below.',
  },
  'service-not-allowed': {
    title: 'Speech recognition unavailable',
    detail: 'This browser blocked speech recognition. Use Wispr Flow or type your question.',
  },
  'audio-capture': {
    title: 'No microphone found',
    detail: 'Connect a microphone, or dictate with Wispr Flow / type below.',
  },
  network: {
    title: 'Speech service unreachable',
    detail: 'Browser speech needs internet. Wispr Flow dictation still works.',
  },
  'language-not-supported': {
    title: 'Voice language not supported',
    detail: 'Pick another voice language in Settings.',
  },
};

/**
 * Root layout.
 *  - Desktop (≥1024px): 12-column grid, max 1280px, 24px gutters: camera 7 cols, panel 5 cols.
 *  - Tablet: camera on top, panel below.
 *  - Phone: two-tier header, camera ~4:3, answer card directly under it, test tools in a
 *    bottom sheet, sticky bottom action bar (Ask + Parda) inside the safe area.
 */
export function App() {
  const { state, videoRef, wisprRef, actions } = useDrishtiRuntime();
  const prefs = usePreferences();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [testsOpen, setTestsOpen] = useState(false);
  const [dismissed, setDismissed] = useState<ReadonlySet<StatusIssue['id']>>(new Set());
  const [dismissedToastAt, setDismissedToastAt] = useState<number | null>(null);

  const emergency = state.systemState === 'STATE_EMERGENCY';
  const hazard = state.vision.emergencyHazard;
  const hazardTrackId = hazard.isHazardActive ? (hazard.loomingVector?.trackId ?? null) : null;
  const { fps } = state.hardware;
  const { lastFrameProcessingMs } = state.telemetry;
  const { tensorCount, visionBackend } = state.ui;
  const telemetry = useMemo(
    () => ({ fps, frameMs: lastFrameProcessingMs, tensors: tensorCount, backend: visionBackend }),
    [fps, lastFrameProcessingMs, tensorCount, visionBackend],
  );

  const zones = useMemo<ZoneActivity>(() => {
    const active = state.vision.activeRingBuffer;
    return {
      LEFT: active.some((r) => r.spatial.sector === 'LEFT'),
      CENTER: active.some((r) => r.spatial.sector === 'CENTER'),
      RIGHT: active.some((r) => r.spatial.sector === 'RIGHT'),
    };
  }, [state.vision.activeRingBuffer]);

  // Hazard check refused → short toast (e.g. "No vehicle in view"), auto-dismissed after 5 s.
  const refused = state.ui.hazardRefused;
  const toast: ToastMessage | null =
    refused && refused.at !== dismissedToastAt
      ? {
          id: refused.at,
          tone: 'warning',
          text:
            refused.reason === 'NO_VEHICLE'
              ? 'No vehicle in view. The hazard check only runs on a detected car, bike, bus or truck.'
              : 'Hazard check unavailable right now (alert cooldown or privacy curtain).',
        }
      : null;
  useEffect(() => {
    if (!refused) return;
    const timer = window.setTimeout(() => {
      setDismissedToastAt(refused.at);
    }, 5000);
    return () => {
      window.clearTimeout(timer);
    };
  }, [refused]);

  const openTests = useCallback(() => {
    setTestsOpen(true);
  }, []);
  const closeTests = useCallback(() => {
    setTestsOpen(false);
  }, []);
  const openSettings = useCallback(() => {
    setSettingsOpen(true);
  }, []);
  const closeSettings = useCallback(() => {
    setSettingsOpen(false);
  }, []);
  const dismissIssue = useCallback((id: StatusIssue['id']) => {
    setDismissed((prev) => new Set(prev).add(id));
  }, []);

  const issues = useMemo<StatusIssue[]>(() => {
    const list: StatusIssue[] = [];
    const camera = state.ui.initError;
    if (camera) {
      const text = CAMERA_ERROR_TEXT[camera] ?? CAMERA_ERROR_TEXT.UNKNOWN;
      list.push({
        id: 'camera',
        tone: 'warning',
        title: text?.title ?? 'Camera problem',
        detail: text?.detail ?? '',
        action: { label: 'Retry camera', onClick: actions.retryCamera },
        secondary: { label: 'Continue with test bench', onClick: openTests },
        dismissible: true,
      });
    }
    const micError = state.ui.mic.error;
    const micText = micError ? MIC_ERROR_TEXT[micError] : undefined;
    if (micText) {
      list.push({
        id: 'mic',
        tone: 'warning',
        title: micText.title,
        detail: micText.detail,
        dismissible: true,
      });
    }
    if (!state.ui.online) {
      list.push({
        id: 'offline',
        tone: 'info',
        title: 'Offline',
        detail: 'Spatial answers and hazard alerts still work on-device. Cloud reading is paused.',
        dismissible: true,
      });
    }
    if (!state.ui.cloudConfigured && state.systemState !== 'STATE_INITIALIZING') {
      list.push({
        id: 'cloud-key',
        tone: 'info',
        title: 'Cloud reading off',
        detail: 'No Gemini key is set, so currency and medicine reading are disabled.',
        dismissible: true,
      });
    }
    return list.filter((issue) => !dismissed.has(issue.id));
  }, [
    state.ui.initError,
    state.ui.mic.error,
    state.ui.online,
    state.ui.cloudConfigured,
    state.systemState,
    dismissed,
    actions.retryCamera,
    openTests,
  ]);

  const answer: AnswerView = {
    systemState: state.systemState,
    query: state.audio.lastTranscript,
    response: state.audio.lastResponse,
    interim: state.ui.interimTranscript,
    rejected: state.ui.lastRejected,
    pendingTranscript: state.ui.pendingTranscript,
    latencyMs: state.telemetry.lastQueryLatencyMs,
    path: state.telemetry.lastResolutionPath,
    cloudError: state.ui.lastCloudError,
    cloudConfigured: state.ui.cloudConfigured,
    online: state.ui.online,
    curtainEnabled: state.hardware.isCurtainEnabled,
    source: state.ui.lastSource,
    inputMethod: state.ui.lastInputMethod,
    speechEngine: state.ui.speechEngine,
    mic: state.ui.mic,
    handsFree: state.ui.handsFree,
    audioUnlocked: state.ui.audioUnlocked,
    initError: state.ui.initError,
    hazardWarning: emergency ? hazard.dispatchedWarning : null,
  };

  const testBenchProps = {
    curtainEnabled: state.hardware.isCurtainEnabled,
    cloudConfigured: state.ui.cloudConfigured,
    online: state.ui.online,
    vehicleInView: state.ui.vehicleInView,
    onTrigger: actions.triggerSimulator,
  };

  return (
    <main
      id="app-root"
      data-state={state.systemState}
      data-vision-backend={state.ui.visionBackend ?? ''}
      className={`bg-bg text-fg min-h-dvh pb-[calc(104px+var(--dv-safe-bottom))] lg:pb-10 ${
        emergency ? 'dv-emergency-frame' : ''
      }`}
    >
      <EmergencyAlertRegion active={emergency} message={hazard.dispatchedWarning} />

      <Header
        curtainEnabled={state.hardware.isCurtainEnabled}
        onToggleCurtain={actions.toggleCurtain}
        onOpenSettings={openSettings}
        speechEngine={state.ui.speechEngine}
        webSpeechSupported={state.ui.webSpeechSupported}
        microphoneActive={state.hardware.microphoneActive}
        onSpeechEngineChange={actions.setSpeechEngine}
      />

      <div className="mx-auto w-full max-w-[1280px] px-4 lg:px-6">
        <HazardBanner
          active={emergency}
          message={hazard.dispatchedWarning}
          hazardClass={hazard.hazardClass}
        />
        <StatusBanner issues={issues} onDismiss={dismissIssue} />

        <div className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-12 lg:gap-6">
          <section aria-label="Camera" className="lg:col-span-7">
            <CameraViewport
              videoRef={videoRef}
              curtainEnabled={state.hardware.isCurtainEnabled}
              cameraActive={state.hardware.cameraActive}
              emergency={emergency}
              initError={state.ui.initError}
              initializing={state.systemState === 'STATE_INITIALIZING' && !state.ui.initError}
              onRetryCamera={actions.retryCamera}
              zones={zones}
            >
              <EvaluatorHUD
                active={state.vision.activeRingBuffer}
                decay={state.vision.decayRingBuffer}
                isCurtainActive={state.hardware.isCurtainEnabled}
                isEmergencyAlertActive={emergency}
                hazardTrackId={hazardTrackId}
                telemetry={telemetry}
              />
            </CameraViewport>
          </section>

          <section aria-label="Answer and tools" className="flex flex-col gap-4 lg:col-span-5">
            <AnswerCard view={answer} />
            <DictationField
              inputRef={wisprRef}
              speechEngine={state.ui.speechEngine}
              interim={state.ui.interimTranscript}
            />
            <div className="hidden lg:block">
              <TestBench {...testBenchProps} variant="inline" />
            </div>
          </section>
        </div>
      </div>

      <ActionBar
        speechEngine={state.ui.speechEngine}
        mic={state.ui.mic}
        handsFree={state.ui.handsFree}
        webSpeechSupported={state.ui.webSpeechSupported}
        speaking={state.systemState === 'STATE_SPEAKING'}
        onAsk={actions.ask}
        curtainEnabled={state.hardware.isCurtainEnabled}
        onToggleCurtain={actions.toggleCurtain}
        onOpenTests={openTests}
      />

      <Sheet
        id="test-bench-sheet"
        open={testsOpen}
        onClose={closeTests}
        title="Test bench"
        description="Run the same pipelines as speech, without talking."
      >
        <TestBench {...testBenchProps} variant="sheet" />
      </Sheet>

      <SettingsSheet
        open={settingsOpen}
        onClose={closeSettings}
        settings={{
          speechEngine: state.ui.speechEngine,
          webSpeechSupported: state.ui.webSpeechSupported,
          voiceLanguage: state.ui.voiceLanguage,
          handsFree: state.ui.handsFree,
          theme: prefs.theme,
          contrast: prefs.contrast,
        }}
        onSpeechEngineChange={actions.setSpeechEngine}
        onVoiceLanguageChange={actions.setVoiceLanguage}
        onHandsFreeChange={actions.setHandsFree}
        onThemeChange={prefs.setTheme}
        onContrastChange={prefs.setContrast}
      />

      <Toast
        toast={toast}
        onDismiss={() => {
          if (refused) setDismissedToastAt(refused.at);
        }}
      />
    </main>
  );
}
