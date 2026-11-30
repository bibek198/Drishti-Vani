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

/** Root layout: single-screen, zero-scroll viewport (UI brief §3). */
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
      className={`bg-surface text-text mx-auto flex h-dvh max-w-2xl flex-col overflow-hidden pb-3 ${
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
      <StatusPill
        systemState={state.systemState}
        pendingTranscript={state.ui.pendingTranscript}
        initError={state.ui.initError}
        audioUnlocked={state.ui.audioUnlocked}
      />
      <EmergencyAlertRegion
        active={emergency}
        message={state.vision.emergencyHazard.dispatchedWarning}
      />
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
    </main>
  );
}
