import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  FileText,
  MessageSquare,
  Mic,
  Upload,
  X,
} from 'lucide-react';
import { AnalysisWorkspace, type WorkspaceTab } from './components/AnalysisWorkspace';
import { ChatVoicePanel } from './components/ChatVoicePanel';
import { DocumentSidebar } from './components/DocumentSidebar';
import {
  buildDocumentContext,
  selectRelevantVisualPages,
} from './lib/docContext';
import {
  LiveVoiceController,
  playWavBase64,
  stopWavPlayback,
  type LiveConnectionState,
} from './lib/liveAudio';
import {
  extractBase64FromDataUrl,
  processImageFile,
  renderPdfToPages,
} from './lib/pdfProcessor';
import type {
  ChatMessage,
  DocPage,
  LanguagePreference,
  PageAnalysis,
  UploadedDocument,
} from './types/doclens';

const BATCH_SIZE = 2;

async function readJsonSafe<T>(res: Response): Promise<T> {
  const text = await res.text();
  try {
    return JSON.parse(text) as T;
  } catch {
    const clean = text.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const preview = clean.slice(0, 140);
    throw new Error(
      preview
        ? `Unexpected server response (HTTP ${res.status}): ${preview}`
        : `Empty server response (HTTP ${res.status})`
    );
  }
}

export default function App() {
  const [documents, setDocuments] = useState<UploadedDocument[]>([]);
  const [activeDocId, setActiveDocId] = useState<string | null>(null);
  const [activePageNumber, setActivePageNumber] = useState<number>(1);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('summary');
  const [mobilePane, setMobilePane] = useState<'files' | 'analysis' | 'chat'>('analysis');

  const [chatScope, setChatScope] = useState<'all' | 'active'>('all');
  const [languagePreference, setLanguagePreference] =
    useState<LanguagePreference>('auto');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [isSendingText, setIsSendingText] = useState(false);

  // Voice & TTS state
  const [chatMode, setChatMode] = useState<'text' | 'voice'>('text');
  const [liveState, setLiveState] = useState<LiveConnectionState>('idle');
  const [isMuted, setIsMuted] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [liveInputTranscript, setLiveInputTranscript] = useState('');
  const [liveOutputTranscript, setLiveOutputTranscript] = useState('');
  const [voiceError, setVoiceError] = useState<string | null>(null);

  const [autoSpeakTextReplies, setAutoSpeakTextReplies] = useState(false);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [loadingTtsId, setLoadingTtsId] = useState<string | null>(null);
  const [missingKeyNotice, setMissingKeyNotice] = useState(false);

  const checkServerKeyHealth = useCallback(async () => {
    try {
      const res = await fetch('/api/health');
      const data = await readJsonSafe<{ ok?: boolean; hasApiKey?: boolean }>(res);
      setMissingKeyNotice(res.ok && data.hasApiKey === false);
    } catch {
      // ignore transient startup checks
    }
  }, []);

  useEffect(() => {
    checkServerKeyHealth();
  }, [checkServerKeyHealth]);

  const headerFileInputRef = useRef<HTMLInputElement>(null);
  const documentsRef = useRef<UploadedDocument[]>([]);
  documentsRef.current = documents;

  const liveInputRef = useRef('');
  const liveOutputRef = useRef('');
  const liveControllerRef = useRef<LiveVoiceController | null>(null);

  const activeDoc =
    documents.find((d) => d.id === activeDocId) || documents[0] || null;

  const updateDoc = useCallback(
    (docId: string, updater: (doc: UploadedDocument) => UploadedDocument) => {
      setDocuments((prev) =>
        prev.map((doc) => (doc.id === docId ? updater(doc) : doc))
      );
    },
    []
  );

  // Analyze pages in batches of BATCH_SIZE and then synthesize document executive summary
  const analyzeDocumentPages = useCallback(
    async (docId: string, docName: string, pagesToAnalyze: DocPage[]) => {
      if (pagesToAnalyze.length === 0) return;

      for (let i = 0; i < pagesToAnalyze.length; i += BATCH_SIZE) {
        // Check if document was removed while processing
        const stillExists = documentsRef.current.some((d) => d.id === docId);
        if (!stillExists) return;

        const batch = pagesToAnalyze.slice(i, i + BATCH_SIZE);
        const batchNums = new Set(batch.map((p) => p.pageNumber));
        const endNum = Math.min(i + BATCH_SIZE, pagesToAnalyze.length);

        updateDoc(docId, (doc) => ({
          ...doc,
          status: 'analyzing',
          statusMessage: `Analyzing pages ${i + 1}–${endNum} of ${doc.totalPages}`,
          pages: doc.pages.map((p) =>
            batchNums.has(p.pageNumber) ? { ...p, status: 'analyzing', error: undefined } : p
          ),
        }));

        const analyzeBatchRequest = async (pagesChunk: DocPage[]) => {
          const payloadPages = pagesChunk.map((p) => {
            const { mimeType, base64Data } = extractBase64FromDataUrl(
              p.imageDataUrl
            );
            return {
              pageNumber: p.pageNumber,
              mimeType,
              base64Data,
            };
          });

          const res = await fetch('/api/analyze-batch', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ docName, pages: payloadPages }),
          });

          const data = await readJsonSafe<{ pages?: PageAnalysis[]; error?: string }>(res);
          if (!res.ok) {
            throw new Error(data.error || `Analysis failed (HTTP ${res.status})`);
          }
          return (data.pages || []) as PageAnalysis[];
        };

        const applyPageAnalyses = (
          targetNums: Set<number>,
          analyses: PageAnalysis[]
        ) => {
          const analysisByPage = new Map<number, PageAnalysis>();
          for (const a of analyses) {
            analysisByPage.set(a.pageNumber, a);
          }

          updateDoc(docId, (doc) => {
            const updatedPages = doc.pages.map((p) => {
              if (!targetNums.has(p.pageNumber)) return p;
              const found = analysisByPage.get(p.pageNumber);
              if (found) {
                return { ...p, status: 'ready' as const, analysis: found };
              }
              return {
                ...p,
                status: 'error' as const,
                error: 'Model omitted this page from batch response.',
              };
            });
            const readyCount = updatedPages.filter(
              (p) => p.status === 'ready'
            ).length;
            return {
              ...doc,
              analyzedPages: readyCount,
              pages: updatedPages,
            };
          });
        };

        try {
          const analyses = await analyzeBatchRequest(batch);
          applyPageAnalyses(batchNums, analyses);
        } catch (batchErr) {
          // If multi-page batch failed, retry each page individually for resilience
          if (batch.length > 1) {
            for (const singlePage of batch) {
              const singleSet = new Set([singlePage.pageNumber]);
              try {
                const singleRes = await analyzeBatchRequest([singlePage]);
                applyPageAnalyses(singleSet, singleRes);
              } catch (singleErr) {
                const errMsg =
                  singleErr instanceof Error
                    ? singleErr.message
                    : 'Page analysis failed.';
                updateDoc(docId, (doc) => ({
                  ...doc,
                  error: errMsg,
                  pages: doc.pages.map((p) =>
                    p.pageNumber === singlePage.pageNumber
                      ? { ...p, status: 'error', error: errMsg }
                      : p
                  ),
                }));
              }
            }
          } else {
            const errMsg =
              batchErr instanceof Error
                ? batchErr.message
                : 'Batch analysis failed.';
            updateDoc(docId, (doc) => ({
              ...doc,
              error: errMsg,
              pages: doc.pages.map((p) =>
                batchNums.has(p.pageNumber)
                  ? { ...p, status: 'error', error: errMsg }
                  : p
              ),
            }));
          }
        }
      }

      // Synthesize overall executive summary from all ready pages
      const currentDoc = documentsRef.current.find((d) => d.id === docId);
      if (!currentDoc) return;

      const readyPages = currentDoc.pages.filter(
        (p) => p.status === 'ready' && p.analysis
      );

      if (readyPages.length === 0) {
        updateDoc(docId, (doc) => ({
          ...doc,
          status: 'error',
          statusMessage: 'Analysis failed',
          error: doc.error || 'No pages could be analyzed.',
        }));
        return;
      }

      updateDoc(docId, (doc) => ({
        ...doc,
        status: 'synthesizing',
        statusMessage: 'Synthesizing executive summary...',
      }));

      try {
        const res = await fetch('/api/synthesize-doc', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            docName: currentDoc.name,
            totalPages: currentDoc.totalPages,
            pages: readyPages.map((p) => ({
              pageNumber: p.pageNumber,
              title: p.analysis!.title,
              contentType: p.analysis!.contentType,
              summary: p.analysis!.summary,
              keyPoints: p.analysis!.keyPoints,
            })),
          }),
        });
        const data = await readJsonSafe<{ synthesis?: UploadedDocument['synthesis']; error?: string }>(res);
        if (!res.ok) {
          throw new Error(data.error || 'Synthesis failed.');
        }

        const hasFailedPages = currentDoc.pages.some((p) => p.status === 'error');
        updateDoc(docId, (doc) => ({
          ...doc,
          status: hasFailedPages ? 'error' : 'ready',
          statusMessage: hasFailedPages ? 'Completed with some page errors' : 'Ready',
          synthesis: data.synthesis,
        }));
      } catch (err) {
        const errMsg =
          err instanceof Error ? err.message : 'Could not synthesize summary.';
        updateDoc(docId, (doc) => ({
          ...doc,
          status: 'error',
          statusMessage: 'Summary synthesis failed',
          error: errMsg,
        }));
      }
    },
    [updateDoc]
  );

  const handleUploadFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const files = Array.from(fileList).filter((f) => {
        const type = f.type.toLowerCase();
        const name = f.name.toLowerCase();
        return (
          type === 'application/pdf' ||
          name.endsWith('.pdf') ||
          type === 'image/png' ||
          type === 'image/jpeg' ||
          type === 'image/webp'
        );
      });

      if (files.length === 0) return;

      for (const file of files) {
        const isPdf =
          file.type === 'application/pdf' ||
          file.name.toLowerCase().endsWith('.pdf');
        const docId = `doc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

        const initialDoc: UploadedDocument = {
          id: docId,
          name: file.name,
          fileType: isPdf ? 'pdf' : 'image',
          fileSizeBytes: file.size,
          totalPages: isPdf ? 0 : 1,
          renderedPages: 0,
          analyzedPages: 0,
          status: 'rendering',
          statusMessage: isPdf ? 'Opening PDF...' : 'Preparing image...',
          pages: [],
          createdAt: Date.now(),
        };

        setDocuments((prev) => [...prev, initialDoc]);
        setActiveDocId(docId);
        setActivePageNumber(1);
        setActiveTab('summary');
        setMobilePane('analysis');

        try {
          if (isPdf) {
            const renderedPages = await renderPdfToPages(file, docId, {
              onTotalPages: (total) => {
                updateDoc(docId, (d) => ({
                  ...d,
                  totalPages: total,
                  statusMessage: `Rendering 0/${total} pages`,
                }));
              },
              onPageRendered: (page, renderedCount, total) => {
                updateDoc(docId, (d) => ({
                  ...d,
                  renderedPages: renderedCount,
                  statusMessage: `Rendering ${renderedCount}/${total} pages`,
                  pages: [...d.pages, page],
                }));
              },
            });
            await analyzeDocumentPages(docId, file.name, renderedPages);
          } else {
            const page = await processImageFile(file, docId);
            updateDoc(docId, (d) => ({
              ...d,
              totalPages: 1,
              renderedPages: 1,
              pages: [page],
            }));
            await analyzeDocumentPages(docId, file.name, [page]);
          }
        } catch (err) {
          const msg =
            err instanceof Error
              ? err.message
              : 'Failed to process uploaded file.';
          updateDoc(docId, (d) => ({
            ...d,
            status: 'error',
            statusMessage: 'Processing failed',
            error: msg,
          }));
        }
      }
    },
    [analyzeDocumentPages, updateDoc]
  );

  const handleRetryDoc = useCallback(
    async (docId: string) => {
      const doc = documentsRef.current.find((d) => d.id === docId);
      if (!doc) return;
      const failedOrPending = doc.pages.filter((p) => p.status !== 'ready');
      const targetPages =
        failedOrPending.length > 0 ? failedOrPending : doc.pages;
      updateDoc(docId, (d) => ({ ...d, error: undefined }));
      await analyzeDocumentPages(docId, doc.name, targetPages);
    },
    [analyzeDocumentPages, updateDoc]
  );

  const handleRemoveDoc = useCallback(
    (docId: string) => {
      setDocuments((prev) => {
        const next = prev.filter((d) => d.id !== docId);
        if (activeDocId === docId) {
          setActiveDocId(next[0]?.id || null);
          setActivePageNumber(1);
        }
        return next;
      });
    },
    [activeDocId]
  );

  const handleSelectDoc = useCallback((docId: string) => {
    setActiveDocId(docId);
    setActivePageNumber(1);
  }, []);

  const handleSelectPage = useCallback((docId: string, pageNumber: number) => {
    setActiveDocId(docId);
    setActivePageNumber(pageNumber);

    // If Live Voice session is active, share the newly inspected page image visually!
    if (liveControllerRef.current) {
      const targetDoc = documentsRef.current.find((d) => d.id === docId);
      const targetPage = targetDoc?.pages.find(
        (p) => p.pageNumber === pageNumber
      );
      if (targetPage?.imageDataUrl) {
        const { mimeType, base64Data } = extractBase64FromDataUrl(
          targetPage.imageDataUrl
        );
        liveControllerRef.current.sendPageImage(base64Data, mimeType);
      }
    }
  }, []);

  const handleJumpToPageFromChat = useCallback(
    (pageNumber: number) => {
      if (!activeDoc) return;
      const clamped = Math.max(
        1,
        Math.min(activeDoc.pages.length || 1, pageNumber)
      );
      setActivePageNumber(clamped);
      setActiveTab('inspector');
      setMobilePane('analysis');
    },
    [activeDoc]
  );

  // Sync updated document context into active Live Voice session automatically
  useEffect(() => {
    if (
      liveControllerRef.current &&
      (liveState === 'listening' || liveState === 'speaking')
    ) {
      const ctx = buildDocumentContext(documents, chatScope, activeDocId);
      liveControllerRef.current.updateContext(ctx, languagePreference);
    }
  }, [documents, chatScope, activeDocId, languagePreference, liveState]);

  const speakTextViaTts = useCallback(async (message: ChatMessage) => {
    if (!message.text) return;
    stopWavPlayback();
    setLoadingTtsId(message.id);
    try {
      const res = await fetch('/api/tts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: message.text, voiceName: 'Kore' }),
      });
      const data = await readJsonSafe<{ audioBase64?: string; error?: string }>(res);
      if (!res.ok || !data.audioBase64) {
        throw new Error(data.error || 'TTS failed');
      }
      setLoadingTtsId(null);
      setSpeakingMessageId(message.id);
      playWavBase64(data.audioBase64, () => {
        setSpeakingMessageId((curr) => (curr === message.id ? null : curr));
      });
    } catch (err) {
      setLoadingTtsId(null);
      setSpeakingMessageId(null);
      const msg = err instanceof Error ? err.message : 'Speech playback failed.';
      setVoiceError(msg);
    }
  }, []);

  const handleStopSpeaking = useCallback(() => {
    stopWavPlayback();
    setSpeakingMessageId(null);
  }, []);

  const handleSendText = useCallback(
    async (question: string) => {
      const trimmed = question.trim();
      if (!trimmed) return;

      // If Live Voice session is connected, send typed text directly into the live conversation!
      const isVoiceActive =
        liveState === 'listening' || liveState === 'speaking';
      if (isVoiceActive && liveControllerRef.current) {
        const sent = liveControllerRef.current.sendText(trimmed);
        if (sent) {
          setMessages((prev) => [
            ...prev,
            {
              id: `msg-${Date.now()}-u`,
              role: 'user',
              text: trimmed,
              source: 'text',
              timestamp: Date.now(),
            },
          ]);
          return;
        }
      }

      const userMsgId = `msg-${Date.now()}-u`;
      const assistantMsgId = `msg-${Date.now()}-a`;

      const historySnapshot = messages
        .filter((m) => !m.error && m.text.trim())
        .map((m) => ({ role: m.role, text: m.text }));

      setMessages((prev) => [
        ...prev,
        {
          id: userMsgId,
          role: 'user',
          text: trimmed,
          source: 'text',
          timestamp: Date.now(),
        },
        {
          id: assistantMsgId,
          role: 'assistant',
          text: '',
          source: 'text',
          timestamp: Date.now(),
          isStreaming: true,
        },
      ]);

      setIsSendingText(true);
      setMobilePane('chat');

      try {
        const documentContext = buildDocumentContext(
          documentsRef.current,
          chatScope,
          activeDocId
        );
        const visualPages = selectRelevantVisualPages(
          documentsRef.current,
          trimmed,
          activeDocId,
          activePageNumber,
          chatScope
        );

        const res = await fetch('/api/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            question: trimmed,
            languagePreference,
            history: historySnapshot,
            documentContext,
            visualPages,
          }),
        });

        if (!res.ok) {
          const errData = await readJsonSafe<{ error?: string }>(res).catch(() => ({
            error: `Chat error (HTTP ${res.status})`,
          }));
          throw new Error(errData.error || `Chat error (HTTP ${res.status})`);
        }

        const reader = res.body?.getReader();
        if (!reader) throw new Error('Streaming response unavailable.');

        const decoder = new TextDecoder();
        let buffer = '';
        let fullText = '';

        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });

          const lines = buffer.split('\n');
          buffer = lines.pop() || '';

          for (const line of lines) {
            if (!line.startsWith('data: ')) continue;
            let payload: { delta?: string; done?: boolean; error?: string };
            try {
              payload = JSON.parse(line.slice(6));
            } catch {
              continue;
            }
            if (payload.error) {
              throw new Error(payload.error);
            }
            if (payload.delta) {
              fullText += payload.delta;
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId ? { ...m, text: fullText } : m
                )
              );
            }
          }
        }

        const completedMsg: ChatMessage = {
          id: assistantMsgId,
          role: 'assistant',
          text: fullText,
          source: 'text',
          timestamp: Date.now(),
          isStreaming: false,
        };

        setMessages((prev) =>
          prev.map((m) => (m.id === assistantMsgId ? completedMsg : m))
        );

        if (autoSpeakTextReplies && fullText.trim()) {
          speakTextViaTts(completedMsg);
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Failed to get answer.';
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantMsgId
              ? { ...m, text: msg, isStreaming: false, error: true }
              : m
          )
        );
      } finally {
        setIsSendingText(false);
      }
    },
    [
      activeDocId,
      activePageNumber,
      autoSpeakTextReplies,
      chatScope,
      languagePreference,
      liveState,
      messages,
      speakTextViaTts,
    ]
  );

  // Flush any partial live transcripts into the unified chat history
  const commitLiveTranscripts = useCallback(() => {
    const userTxt = liveInputRef.current.trim();
    const modelTxt = liveOutputRef.current.trim();
    if (!userTxt && !modelTxt) return;

    const additions: ChatMessage[] = [];
    if (userTxt) {
      additions.push({
        id: `voice-u-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        role: 'user',
        text: userTxt,
        source: 'voice',
        timestamp: Date.now(),
      });
    }
    if (modelTxt) {
      additions.push({
        id: `voice-a-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        role: 'assistant',
        text: modelTxt,
        source: 'voice',
        timestamp: Date.now(),
      });
    }

    liveInputRef.current = '';
    liveOutputRef.current = '';
    setLiveInputTranscript('');
    setLiveOutputTranscript('');

    if (additions.length > 0) {
      setMessages((prev) => [...prev, ...additions]);
    }
  }, []);

  const handleStartVoice = useCallback(async () => {
    stopWavPlayback();
    setSpeakingMessageId(null);
    setVoiceError(null);
    setIsMuted(false);

    const controller = new LiveVoiceController({
      onStateChange: (state) => {
        setLiveState(state);
        if (state === 'idle') {
          commitLiveTranscripts();
        }
      },
      onInputTranscript: (delta) => {
        // When user starts speaking a new turn after model spoke, commit previous model text if pending
        if (liveOutputRef.current.trim()) {
          const modelTxt = liveOutputRef.current.trim();
          liveOutputRef.current = '';
          setLiveOutputTranscript('');
          setMessages((prev) => [
            ...prev,
            {
              id: `voice-a-${Date.now()}`,
              role: 'assistant',
              text: modelTxt,
              source: 'voice',
              timestamp: Date.now(),
            },
          ]);
        }
        liveInputRef.current += delta;
        setLiveInputTranscript(liveInputRef.current);
      },
      onOutputTranscript: (delta) => {
        // Commit user's spoken question as soon as AI begins responding
        if (liveInputRef.current.trim()) {
          const userTxt = liveInputRef.current.trim();
          liveInputRef.current = '';
          setLiveInputTranscript('');
          setMessages((prev) => [
            ...prev,
            {
              id: `voice-u-${Date.now()}`,
              role: 'user',
              text: userTxt,
              source: 'voice',
              timestamp: Date.now(),
            },
          ]);
        }
        liveOutputRef.current += delta;
        setLiveOutputTranscript(liveOutputRef.current);
      },
      onTurnComplete: () => {
        commitLiveTranscripts();
      },
      onInterrupted: () => {
        commitLiveTranscripts();
      },
      onMicLevel: (lvl) => {
        setMicLevel(lvl);
      },
      onError: (msg) => {
        setVoiceError(msg);
      },
    });

    liveControllerRef.current = controller;

    const documentContext = buildDocumentContext(
      documentsRef.current,
      chatScope,
      activeDocId
    );
    const currentDoc =
      documentsRef.current.find((d) => d.id === activeDocId) ||
      documentsRef.current[0];
    const currentPage = currentDoc?.pages.find(
      (p) => p.pageNumber === activePageNumber
    );
    const activePageImage = currentPage?.imageDataUrl
      ? (() => {
          const { mimeType, base64Data } = extractBase64FromDataUrl(
            currentPage.imageDataUrl
          );
          return { data: base64Data, mimeType };
        })()
      : undefined;

    await controller.start({
      documentContext,
      languagePreference,
      voiceName: 'Kore',
      activePageImage,
    });
  }, [
    activeDocId,
    activePageNumber,
    chatScope,
    commitLiveTranscripts,
    languagePreference,
  ]);

  const handleStopVoice = useCallback(() => {
    liveControllerRef.current?.stop();
    liveControllerRef.current = null;
    commitLiveTranscripts();
    setLiveState('idle');
    setMicLevel(0);
    setIsMuted(false);
  }, [commitLiveTranscripts]);

  const handleToggleMute = useCallback(() => {
    setIsMuted((prev) => {
      const next = !prev;
      liveControllerRef.current?.setMuted(next);
      return next;
    });
  }, []);

  // Cleanup voice session on unmount
  useEffect(() => {
    return () => {
      liveControllerRef.current?.stop();
      stopWavPlayback();
    };
  }, []);

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-slate-50 text-slate-900">
      {/* Clean Workspace Top Header */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-8 border-b border-slate-200 bg-white px-5">
        <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
          DocLens Voice
        </span>

        {/* Mobile Pane Switcher (hidden on desktop lg+) */}
        <nav className="flex items-center gap-1 rounded-lg bg-slate-100 p-1 lg:hidden">
          <button
            type="button"
            onClick={() => setMobilePane('files')}
            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 ${
              mobilePane === 'files'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600'
            }`}
          >
            <FileText className="h-3.5 w-3.5" />
            Files
          </button>
          <button
            type="button"
            onClick={() => setMobilePane('analysis')}
            className={`rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 ${
              mobilePane === 'analysis'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600'
            }`}
          >
            Analysis
          </button>
          <button
            type="button"
            onClick={() => setMobilePane('chat')}
            className={`inline-flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium whitespace-nowrap shrink-0 ${
              mobilePane === 'chat'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600'
            }`}
          >
            {liveState === 'listening' || liveState === 'speaking' ? (
              <Mic className="h-3.5 w-3.5 text-blue-600" />
            ) : (
              <MessageSquare className="h-3.5 w-3.5" />
            )}
            Ask
          </button>
        </nav>

        <div className="flex items-center gap-3 shrink-0">
          <input
            ref={headerFileInputRef}
            type="file"
            accept=".pdf,application/pdf,image/png,image/jpeg,image/webp"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                handleUploadFiles(e.target.files);
                e.target.value = '';
              }
            }}
          />
          <button
            type="button"
            onClick={() => headerFileInputRef.current?.click()}
            className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 whitespace-nowrap shrink-0"
          >
            <Upload className="h-3.5 w-3.5" />
            Upload File
          </button>
        </div>
      </header>

      {missingKeyNotice && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-amber-200 bg-amber-50 px-5 py-2.5 text-xs text-amber-900">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
            <span>
              <strong>GEMINI_API_KEY is not configured.</strong> Add it in Google AI Studio (<strong>Settings &gt; Secrets</strong>) or your hosting provider&apos;s <strong>Environment Variables</strong>, then redeploy or restart.
            </span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={checkServerKeyHealth}
              className="rounded border border-amber-300 bg-white px-2.5 py-1 text-xs font-medium text-amber-900 hover:bg-amber-100 whitespace-nowrap"
            >
              Recheck
            </button>
            <button
              type="button"
              onClick={() => setMissingKeyNotice(false)}
              aria-label="Dismiss notice"
              className="rounded p-1 text-amber-700 hover:bg-amber-100"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Main 3-Pane Workspace */}
      <main className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left Sidebar: Files & Page Thumbnails */}
        <div
          className={`${
            mobilePane === 'files' ? 'flex w-full' : 'hidden'
          } lg:flex lg:w-72 lg:shrink-0 flex-col h-full`}
        >
          <DocumentSidebar
            documents={documents}
            activeDocId={activeDocId}
            activePageNumber={activePageNumber}
            onSelectDoc={handleSelectDoc}
            onSelectPage={(docId, pageNum) => {
              handleSelectPage(docId, pageNum);
              setActiveTab('inspector');
              setMobilePane('analysis');
            }}
            onUploadFiles={handleUploadFiles}
            onRemoveDoc={handleRemoveDoc}
            onRetryDoc={handleRetryDoc}
          />
        </div>

        {/* Center Workspace: Summary, Visual Inspector & Tables */}
        <div
          className={`${
            mobilePane === 'analysis' ? 'flex' : 'hidden'
          } min-w-0 flex-1 flex-col lg:flex h-full`}
        >
          <AnalysisWorkspace
            documents={documents}
            activeDoc={activeDoc}
            activePageNumber={activePageNumber}
            activeTab={activeTab}
            onChangeTab={setActiveTab}
            onSelectPage={handleSelectPage}
            onUploadFiles={handleUploadFiles}
            onRetryDoc={handleRetryDoc}
            onAskQuestion={(q) => {
              setChatMode('text');
              handleSendText(q);
            }}
          />
        </div>

        {/* Right Panel: Text & Real-Time Voice Q&A */}
        <div
          className={`${
            mobilePane === 'chat' ? 'flex w-full' : 'hidden'
          } lg:flex lg:w-[390px] xl:w-[420px] lg:shrink-0 flex-col h-full`}
        >
          <ChatVoicePanel
            documents={documents}
            activeDoc={activeDoc}
            chatScope={chatScope}
            onChangeScope={setChatScope}
            languagePreference={languagePreference}
            onChangeLanguage={setLanguagePreference}
            messages={messages}
            isSendingText={isSendingText}
            onSendText={handleSendText}
            onClearChat={() => setMessages([])}
            onJumpToPage={handleJumpToPageFromChat}
            mode={chatMode}
            onChangeMode={setChatMode}
            liveState={liveState}
            isMuted={isMuted}
            micLevel={micLevel}
            liveInputTranscript={liveInputTranscript}
            liveOutputTranscript={liveOutputTranscript}
            voiceError={voiceError}
            onStartVoice={handleStartVoice}
            onStopVoice={handleStopVoice}
            onToggleMute={handleToggleMute}
            speakingMessageId={speakingMessageId}
            loadingTtsId={loadingTtsId}
            autoSpeakTextReplies={autoSpeakTextReplies}
            onToggleAutoSpeak={() => setAutoSpeakTextReplies((v) => !v)}
            onSpeakMessage={speakTextViaTts}
            onStopSpeaking={handleStopSpeaking}
          />
        </div>
      </main>
    </div>
  );
}
