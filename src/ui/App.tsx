import { useMemo } from 'react';
import { CameraViewport } from './components/CameraViewport';
import { EmergencyAlertRegion } from './components/EmergencyAlertRegion';
import { EvaluatorHUD } from './components/EvaluatorHUD';
import { Header } from './components/Header';
import { StatusPill } from './components/StatusPill';
import { QuickTestDrawer } from './components/QuickTestDrawer';
import { TranscriptCard } from './components/TranscriptCard';
import { WisprInput } from './components/WisprInput';
import { useDrishtiRuntime } from './hooks/useDrishtiRuntime';

/**
 * Root layout: single-screen, zero-scroll viewport (UI brief §3).
 * Layout contract for child components: each renders its own outer `px-3 pt-3` on phones and
 * `lg:px-0 lg:pt-0` on desktop; this file owns the desktop grid and gaps.
 */
export function App() {
  const { state, videoRef, wisprRef, actions } = useDrishtiRuntime();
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

  return (
    <main
      id="app-root"
      data-state={state.systemState}
      data-vision-backend={state.ui.visionBackend ?? ''}
      className={`text-text mx-auto flex h-dvh max-w-[1360px] flex-col overflow-hidden pb-3 lg:px-6 lg:pb-6 ${
        emergency ? 'dv-emergency-frame' : ''
      }`}
    >
      <WisprInput inputRef={wisprRef} />
      <Header
        curtainEnabled={state.hardware.isCurtainEnabled}
        onToggleCurtain={actions.toggleCurtain}
        speechEngine={state.ui.speechEngine}
        webSpeechSupported={state.ui.webSpeechSupported}
        microphoneActive={state.hardware.microphoneActive}
        onSpeechEngineChange={actions.setSpeechEngine}
      />
      <EmergencyAlertRegion
        active={emergency}
        message={state.vision.emergencyHazard.dispatchedWarning}
      />

      {/* Phones: one column (pill → camera → transcript → bench).
          ≥1024px: macOS-style two-pane window, camera left, sidebar right. */}
      <div className="flex min-h-0 flex-1 flex-col lg:grid lg:grid-cols-[minmax(0,1fr)_420px] lg:grid-rows-[auto_minmax(0,1fr)] lg:gap-x-5 lg:gap-y-4 lg:pt-4">
        <div className="order-1 shrink-0 lg:col-start-2 lg:row-start-1">
          <StatusPill
            systemState={state.systemState}
            pendingTranscript={state.ui.pendingTranscript}
            initError={state.ui.initError}
            audioUnlocked={state.ui.audioUnlocked}
          />
        </div>

        <div className="order-2 flex min-h-[34dvh] flex-1 basis-0 lg:col-start-1 lg:row-span-2 lg:row-start-1 lg:min-h-0">
          <CameraViewport
            videoRef={videoRef}
            curtainEnabled={state.hardware.isCurtainEnabled}
            cameraActive={state.hardware.cameraActive}
            emergency={emergency}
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
        </div>

        <div className="order-3 flex min-h-0 shrink flex-col lg:col-start-2 lg:row-start-2 lg:gap-4">
          <TranscriptCard
            query={state.audio.lastTranscript}
            response={state.audio.lastResponse}
            latencyMs={state.telemetry.lastQueryLatencyMs}
            path={state.telemetry.lastResolutionPath}
            systemState={state.systemState}
            cloudError={state.ui.lastCloudError}
            cloudConfigured={state.ui.cloudConfigured}
          />
          <QuickTestDrawer
            curtainEnabled={state.hardware.isCurtainEnabled}
            cloudConfigured={state.ui.cloudConfigured}
            onTrigger={actions.triggerSimulator}
          />
        </div>
      </div>
    </main>
  );
}
