import { CameraViewport } from './components/CameraViewport';
import { EmergencyAlertRegion } from './components/EmergencyAlertRegion';
import { Header } from './components/Header';
import { StatusPill } from './components/StatusPill';
import { TranscriptCard } from './components/TranscriptCard';
import { WisprInput } from './components/WisprInput';
import { useDrishtiRuntime } from './hooks/useDrishtiRuntime';

/** Root layout: single-screen, zero-scroll viewport (UI brief §3). */
export function App() {
  const { state, videoRef, wisprRef, actions } = useDrishtiRuntime();
  const emergency = state.systemState === 'STATE_EMERGENCY';

  return (
    <main
      id="app-root"
      data-state={state.systemState}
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
      />
      <TranscriptCard
        query={state.audio.lastTranscript}
        response={state.audio.lastResponse}
        latencyMs={state.telemetry.lastQueryLatencyMs}
        path={state.telemetry.lastResolutionPath}
        systemState={state.systemState}
        cloudError={state.ui.lastCloudError}
      />
    </main>
  );
}
