import type { LanguagePreference } from '../types/doclens';

export type LiveConnectionState =
  | 'idle'
  | 'connecting'
  | 'listening'
  | 'speaking'
  | 'error';

export interface LiveVoiceCallbacks {
  onStateChange: (state: LiveConnectionState) => void;
  onInputTranscript: (delta: string) => void;
  onOutputTranscript: (delta: string) => void;
  onTurnComplete: () => void;
  onInterrupted: () => void;
  onMicLevel: (level: number) => void;
  onError: (message: string) => void;
}

function float32ToInt16Base64(float32: Float32Array): string {
  const int16 = new Int16Array(float32.length);
  for (let i = 0; i < float32.length; i++) {
    const s = Math.max(-1, Math.min(1, float32[i]));
    int16[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  const bytes = new Uint8Array(int16.buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64Int16ToFloat32(base64: string): Float32Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  const int16 = new Int16Array(bytes.buffer);
  const float32 = new Float32Array(int16.length);
  for (let i = 0; i < int16.length; i++) {
    float32[i] = int16[i] / 0x8000;
  }
  return float32;
}

async function blobToBase64(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

export class LiveVoiceController {
  private ws: WebSocket | null = null;
  private inputCtx: AudioContext | null = null;
  private outputCtx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private processorNode: ScriptProcessorNode | null = null;
  private silentGainNode: GainNode | null = null;
  private activeSources: Set<AudioBufferSourceNode> = new Set();
  private nextStartTime = 0;
  private muted = false;
  private ready = false;
  private stopped = false;

  // Turn-based HTTP fallback state (activates automatically if WebSocket /live is unavailable)
  private fallbackMode = false;
  private mediaRecorder: MediaRecorder | null = null;
  private recordedChunks: BlobPart[] = [];
  private speechDetected = false;
  private lastSpeechAt = 0;
  private turnBusy = false;
  private currentContext = '';
  private currentLang: LanguagePreference = 'auto';
  private currentVoice = 'Kore';

  private callbacks: LiveVoiceCallbacks;

  constructor(callbacks: LiveVoiceCallbacks) {
    this.callbacks = callbacks;
  }

  async start(options: {
    documentContext: string;
    languagePreference: LanguagePreference;
    voiceName?: string;
    activePageImage?: { data: string; mimeType: string };
  }): Promise<void> {
    this.stop();
    this.stopped = false;
    this.fallbackMode = false;
    this.currentContext = options.documentContext;
    this.currentLang = options.languagePreference;
    this.currentVoice = options.voiceName || 'Kore';
    this.callbacks.onStateChange('connecting');

    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: 1,
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
    } catch {
      this.callbacks.onStateChange('error');
      this.callbacks.onError(
        'Microphone access is required for Voice Chat. Allow microphone permission in your browser and try again.'
      );
      return;
    }

    const InputAudioCtx = window.AudioContext;
    this.inputCtx = new InputAudioCtx({ sampleRate: 16000 });
    this.outputCtx = new InputAudioCtx({ sampleRate: 24000 });

    if (this.inputCtx.state === 'suspended') {
      await this.inputCtx.resume();
    }
    if (this.outputCtx.state === 'suspended') {
      await this.outputCtx.resume();
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const wsUrl = `${protocol}//${window.location.host}/live`;
    this.ws = new WebSocket(wsUrl);

    const connectTimeout = window.setTimeout(() => {
      if (!this.ready && !this.stopped && !this.fallbackMode) {
        this.activateTurnFallback();
      }
    }, 3500);

    this.ws.onopen = () => {
      this.ws?.send(
        JSON.stringify({
          type: 'init',
          documentContext: options.documentContext,
          languagePreference: options.languagePreference,
          voiceName: this.currentVoice,
          ...(options.activePageImage
            ? {
                data: options.activePageImage.data,
                mimeType: options.activePageImage.mimeType,
              }
            : {}),
        })
      );
    };

    this.ws.onmessage = (event) => {
      try {
        const msg = JSON.parse(event.data) as {
          type: string;
          text?: string;
          data?: string;
          message?: string;
        };

        if (msg.type === 'ready') {
          window.clearTimeout(connectTimeout);
          this.ready = true;
          this.startMicStreaming();
          this.callbacks.onStateChange('listening');
        } else if (msg.type === 'inputTranscript' && msg.text) {
          this.callbacks.onInputTranscript(msg.text);
        } else if (msg.type === 'outputTranscript' && msg.text) {
          this.callbacks.onOutputTranscript(msg.text);
        } else if (msg.type === 'audio' && msg.data) {
          this.callbacks.onStateChange('speaking');
          this.scheduleAudioChunk(msg.data);
        } else if (msg.type === 'interrupted') {
          this.clearPlaybackQueue();
          this.callbacks.onInterrupted();
          this.callbacks.onStateChange('listening');
        } else if (msg.type === 'turnComplete') {
          this.callbacks.onTurnComplete();
          if (this.activeSources.size === 0) {
            this.callbacks.onStateChange('listening');
          }
        } else if (msg.type === 'error') {
          window.clearTimeout(connectTimeout);
          this.callbacks.onStateChange('error');
          this.callbacks.onError(msg.message || 'Voice session error.');
          this.stopCleanupOnly();
        } else if (msg.type === 'closed') {
          this.stop();
        }
      } catch {
        // ignore malformed message
      }
    };

    this.ws.onerror = () => {
      window.clearTimeout(connectTimeout);
      if (!this.ready && !this.stopped && !this.fallbackMode) {
        this.activateTurnFallback();
      } else if (this.ready) {
        this.callbacks.onStateChange('error');
        this.callbacks.onError('WebSocket connection to Live Voice failed.');
        this.stopCleanupOnly();
      }
    };

    this.ws.onclose = () => {
      window.clearTimeout(connectTimeout);
      if (!this.ready && !this.stopped && !this.fallbackMode) {
        this.activateTurnFallback();
      } else if (this.ready && !this.fallbackMode) {
        this.stop();
      }
    };
  }

  private activateTurnFallback(): void {
    if (this.stopped || this.fallbackMode) return;
    this.fallbackMode = true;
    this.ready = true;

    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }

    this.startFallbackVadAndRecorder();
    this.callbacks.onStateChange('listening');
  }

  private startFallbackVadAndRecorder(): void {
    if (!this.inputCtx || !this.stream) return;

    this.sourceNode = this.inputCtx.createMediaStreamSource(this.stream);
    this.processorNode = this.inputCtx.createScriptProcessor(4096, 1, 1);
    this.silentGainNode = this.inputCtx.createGain();
    this.silentGainNode.gain.value = 0;

    this.sourceNode.connect(this.processorNode);
    this.processorNode.connect(this.silentGainNode);
    this.silentGainNode.connect(this.inputCtx.destination);

    const startRecorder = () => {
      if (!this.stream || this.stopped || !this.fallbackMode) return;
      this.recordedChunks = [];
      this.speechDetected = false;
      this.lastSpeechAt = 0;

      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : '';

      const rec = mimeType
        ? new MediaRecorder(this.stream, { mimeType })
        : new MediaRecorder(this.stream);
      this.mediaRecorder = rec;

      rec.ondataavailable = (ev) => {
        if (ev.data.size > 0) {
          this.recordedChunks.push(ev.data);
        }
      };

      rec.onstop = async () => {
        if (this.stopped || !this.fallbackMode) return;
        const chunks = this.recordedChunks;
        this.recordedChunks = [];
        if (chunks.length === 0 || !this.speechDetected) {
          if (!this.turnBusy && !this.stopped) startRecorder();
          return;
        }
        await this.processFallbackTurn(
          new Blob(chunks, { type: rec.mimeType || 'audio/webm' }),
          rec.mimeType || 'audio/webm',
          startRecorder
        );
      };

      rec.start(250);
    };

    startRecorder();

    this.processorNode.onaudioprocess = (e) => {
      if (this.stopped || !this.fallbackMode) return;
      if (this.muted || this.turnBusy) {
        this.callbacks.onMicLevel(0);
        return;
      }

      const channelData = e.inputBuffer.getChannelData(0);
      let sum = 0;
      for (let i = 0; i < channelData.length; i++) {
        sum += channelData[i] * channelData[i];
      }
      const rms = Math.sqrt(sum / channelData.length);
      this.callbacks.onMicLevel(Math.min(1, rms * 5.5));

      const now = Date.now();
      if (rms > 0.022) {
        this.speechDetected = true;
        this.lastSpeechAt = now;
      } else if (
        this.speechDetected &&
        this.lastSpeechAt > 0 &&
        now - this.lastSpeechAt > 1500 &&
        this.mediaRecorder &&
        this.mediaRecorder.state === 'recording'
      ) {
        this.turnBusy = true;
        this.mediaRecorder.stop();
      }
    };
  }

  private async processFallbackTurn(
    blob: Blob,
    mimeType: string,
    restartRecorder: () => void
  ): Promise<void> {
    try {
      const audioBase64 = await blobToBase64(blob);
      const res = await fetch('/api/voice-turn', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          audioBase64,
          mimeType,
          documentContext: this.currentContext,
          languagePreference: this.currentLang,
          voiceName: this.currentVoice,
        }),
      });
      const text = await res.text();
      let data: {
        userTranscript?: string;
        assistantText?: string;
        audioBase64?: string | null;
        error?: string;
      };
      try {
        data = JSON.parse(text);
      } catch {
        const preview = text.replace(/<[^>]+>/g, ' ').trim().slice(0, 140);
        throw new Error(
          preview
            ? `Unexpected server response (HTTP ${res.status}): ${preview}`
            : `Empty server response (HTTP ${res.status})`
        );
      }

      if (!res.ok) {
        throw new Error(data.error || `Voice request failed (HTTP ${res.status})`);
      }

      if (data.userTranscript) {
        this.callbacks.onInputTranscript(data.userTranscript);
      }
      if (data.assistantText) {
        this.callbacks.onOutputTranscript(data.assistantText);
      }
      this.callbacks.onTurnComplete();

      if (data.audioBase64 && !this.stopped) {
        this.callbacks.onStateChange('speaking');
        await new Promise<void>((resolve) => {
          playWavBase64(data.audioBase64!, () => resolve());
        });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Voice turn failed.';
      this.callbacks.onError(msg);
    } finally {
      this.turnBusy = false;
      if (!this.stopped && this.fallbackMode) {
        this.callbacks.onStateChange('listening');
        restartRecorder();
      }
    }
  }

  private startMicStreaming(): void {
    if (!this.inputCtx || !this.stream) return;

    this.sourceNode = this.inputCtx.createMediaStreamSource(this.stream);
    this.processorNode = this.inputCtx.createScriptProcessor(4096, 1, 1);
    this.silentGainNode = this.inputCtx.createGain();
    this.silentGainNode.gain.value = 0;

    this.sourceNode.connect(this.processorNode);
    this.processorNode.connect(this.silentGainNode);
    this.silentGainNode.connect(this.inputCtx.destination);

    this.processorNode.onaudioprocess = (e) => {
      if (!this.ready || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
        return;
      }
      if (this.muted) {
        this.callbacks.onMicLevel(0);
        return;
      }
      const channelData = e.inputBuffer.getChannelData(0);
      let sum = 0;
      for (let i = 0; i < channelData.length; i++) {
        sum += channelData[i] * channelData[i];
      }
      const rms = Math.sqrt(sum / channelData.length);
      this.callbacks.onMicLevel(Math.min(1, rms * 5.5));

      const base64 = float32ToInt16Base64(channelData);
      this.ws.send(JSON.stringify({ type: 'audio', data: base64 }));
    };
  }

  private scheduleAudioChunk(base64Pcm: string): void {
    if (!this.outputCtx) return;
    const float32 = base64Int16ToFloat32(base64Pcm);
    if (float32.length === 0) return;

    const audioBuffer = this.outputCtx.createBuffer(1, float32.length, 24000);
    audioBuffer.copyToChannel(new Float32Array(float32), 0);

    const source = this.outputCtx.createBufferSource();
    source.buffer = audioBuffer;
    source.connect(this.outputCtx.destination);

    const now = this.outputCtx.currentTime;
    if (this.nextStartTime < now) {
      this.nextStartTime = now + 0.02;
    }

    source.start(this.nextStartTime);
    this.nextStartTime += audioBuffer.duration;
    this.activeSources.add(source);

    source.onended = () => {
      this.activeSources.delete(source);
      if (this.activeSources.size === 0 && this.ready) {
        this.callbacks.onStateChange('listening');
      }
    };
  }

  private clearPlaybackQueue(): void {
    for (const src of this.activeSources) {
      try {
        src.stop();
      } catch {
        // ignore
      }
    }
    this.activeSources.clear();
    if (this.outputCtx) {
      this.nextStartTime = this.outputCtx.currentTime;
    } else {
      this.nextStartTime = 0;
    }
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (muted) {
      this.callbacks.onMicLevel(0);
    }
  }

  sendText(text: string): boolean {
    if (this.fallbackMode) {
      return false; // Let App.tsx handle typed messages via /api/chat in fallback mode
    }
    if (!this.ready || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    this.ws.send(JSON.stringify({ type: 'text', text }));
    return true;
  }

  sendPageImage(data: string, mimeType: string): void {
    if (!this.ready || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return;
    }
    this.ws.send(JSON.stringify({ type: 'image', data, mimeType }));
  }

  updateContext(
    documentContext: string,
    languagePreference: LanguagePreference
  ): void {
    this.currentContext = documentContext;
    this.currentLang = languagePreference;
    if (!this.ready || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return;
    }
    this.ws.send(
      JSON.stringify({
        type: 'contextUpdate',
        documentContext,
        languagePreference,
      })
    );
  }

  private stopCleanupOnly(): void {
    this.ready = false;
    this.stopped = true;
    this.fallbackMode = false;
    this.turnBusy = false;
    this.clearPlaybackQueue();
    stopWavPlayback();

    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      try {
        this.mediaRecorder.stop();
      } catch {
        // ignore
      }
    }
    this.mediaRecorder = null;
    this.recordedChunks = [];

    if (this.processorNode) {
      this.processorNode.onaudioprocess = null;
      this.processorNode.disconnect();
      this.processorNode = null;
    }
    if (this.sourceNode) {
      this.sourceNode.disconnect();
      this.sourceNode = null;
    }
    if (this.silentGainNode) {
      this.silentGainNode.disconnect();
      this.silentGainNode = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.inputCtx) {
      this.inputCtx.close().catch(() => {});
      this.inputCtx = null;
    }
    if (this.outputCtx) {
      this.outputCtx.close().catch(() => {});
      this.outputCtx = null;
    }
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // ignore
      }
      this.ws = null;
    }
    this.callbacks.onMicLevel(0);
  }

  stop(): void {
    this.stopCleanupOnly();
    this.callbacks.onStateChange('idle');
  }
}

let activeAudioEl: HTMLAudioElement | null = null;

export function stopWavPlayback(): void {
  if (activeAudioEl) {
    activeAudioEl.pause();
    activeAudioEl.currentTime = 0;
    activeAudioEl = null;
  }
}

export function playWavBase64(
  base64Wav: string,
  onEnd?: () => void
): HTMLAudioElement {
  stopWavPlayback();
  const audio = new Audio(`data:audio/wav;base64,${base64Wav}`);
  activeAudioEl = audio;
  audio.onended = () => {
    if (activeAudioEl === audio) activeAudioEl = null;
    onEnd?.();
  };
  audio.onerror = () => {
    if (activeAudioEl === audio) activeAudioEl = null;
    onEnd?.();
  };
  audio.play().catch(() => {
    onEnd?.();
  });
  return audio;
}
