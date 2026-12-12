import React, { useEffect, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  AlertCircle,
  Loader2,
  Mic,
  MicOff,
  PhoneOff,
  Send,
  Square,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import type { LiveConnectionState } from '../lib/liveAudio';
import type {
  ChatMessage,
  LanguagePreference,
  UploadedDocument,
} from '../types/doclens';

interface ChatVoicePanelProps {
  documents: UploadedDocument[];
  activeDoc: UploadedDocument | null;
  chatScope: 'all' | 'active';
  onChangeScope: (scope: 'all' | 'active') => void;
  languagePreference: LanguagePreference;
  onChangeLanguage: (lang: LanguagePreference) => void;
  messages: ChatMessage[];
  isSendingText: boolean;
  onSendText: (text: string) => void;
  onClearChat: () => void;
  onJumpToPage: (pageNumber: number) => void;
  // Voice Live controls & transcripts
  mode: 'text' | 'voice';
  onChangeMode: (mode: 'text' | 'voice') => void;
  liveState: LiveConnectionState;
  isMuted: boolean;
  micLevel: number;
  liveInputTranscript: string;
  liveOutputTranscript: string;
  voiceError: string | null;
  onStartVoice: () => void;
  onStopVoice: () => void;
  onToggleMute: () => void;
  // TTS playback for messages
  speakingMessageId: string | null;
  loadingTtsId: string | null;
  autoSpeakTextReplies: boolean;
  onToggleAutoSpeak: () => void;
  onSpeakMessage: (message: ChatMessage) => void;
  onStopSpeaking: () => void;
}

export const ChatVoicePanel: React.FC<ChatVoicePanelProps> = ({
  documents,
  activeDoc,
  chatScope,
  onChangeScope,
  languagePreference,
  onChangeLanguage,
  messages,
  isSendingText,
  onSendText,
  onClearChat,
  onJumpToPage,
  mode,
  onChangeMode,
  liveState,
  isMuted,
  micLevel,
  liveInputTranscript,
  liveOutputTranscript,
  voiceError,
  onStartVoice,
  onStopVoice,
  onToggleMute,
  speakingMessageId,
  loadingTtsId,
  autoSpeakTextReplies,
  onToggleAutoSpeak,
  onSpeakMessage,
  onStopSpeaking,
}) => {
  const [inputValue, setInputValue] = useState('');
  const scrollEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scrollEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, liveInputTranscript, liveOutputTranscript]);

  const hasAnyReadyContent = documents.some((d) => d.analyzedPages > 0);
  const isVoiceConnected =
    liveState === 'connecting' ||
    liveState === 'listening' ||
    liveState === 'speaking';

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = inputValue.trim();
    if (!trimmed || isSendingText) return;
    setInputValue('');
    onSendText(trimmed);
  };

  const renderMessageContent = (text: string) => {
    // Turn "[Page 3]" or "Page 3" into clickable citation links when rendered
    const linked = text.replace(
      /\[?(?:Page|पेज)\s*(\d+)\]?/gi,
      (_match, num) => `[Page ${num}](#cite-page-${num})`
    );
    return (
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{
          a: ({ href, children }) => {
            if (href?.startsWith('#cite-page-')) {
              const pNum = Number(href.replace('#cite-page-', ''));
              return (
                <button
                  type="button"
                  onClick={() => onJumpToPage(pNum)}
                  className="mx-0.5 inline font-mono text-xs font-semibold text-blue-600 underline decoration-blue-300 underline-offset-2 hover:text-blue-800"
                >
                  {children}
                </button>
              );
            }
            return (
              <a
                href={href}
                target="_blank"
                rel="noreferrer"
                className="text-blue-600 underline"
              >
                {children}
              </a>
            );
          },
          p: ({ children }) => <p className="mb-2 last:mb-0">{children}</p>,
          ul: ({ children }) => (
            <ul className="mb-2 list-disc pl-4 space-y-1 last:mb-0">{children}</ul>
          ),
          ol: ({ children }) => (
            <ol className="mb-2 list-decimal pl-4 space-y-1 last:mb-0">{children}</ol>
          ),
          table: ({ children }) => (
            <div className="my-2 overflow-x-auto rounded border border-slate-200">
              <table className="w-full border-collapse text-xs">{children}</table>
            </div>
          ),
          th: ({ children }) => (
            <th className="border-b border-slate-200 bg-slate-50 px-2 py-1 text-left font-semibold">
              {children}
            </th>
          ),
          td: ({ children }) => (
            <td className="border-b border-slate-100 px-2 py-1 tabular-nums">
              {children}
            </td>
          ),
        }}
      >
        {linked}
      </ReactMarkdown>
    );
  };

  return (
    <aside className="flex h-full flex-col border-l border-slate-200 bg-white">
      {/* Panel Header: Mode + Language + Auto-speak */}
      <div className="border-b border-slate-200 px-4 py-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
            <button
              type="button"
              onClick={() => onChangeMode('text')}
              className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                mode === 'text'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Text Chat
            </button>
            <button
              type="button"
              onClick={() => onChangeMode('voice')}
              className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                mode === 'voice'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Mic className="h-3 w-3" />
              Voice Live
            </button>
          </div>

          <div className="flex items-center gap-1.5">
            <select
              aria-label="Conversation language"
              value={languagePreference}
              onChange={(e) =>
                onChangeLanguage(e.target.value as LanguagePreference)
              }
              className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs font-medium text-slate-700 focus:border-blue-600 focus:outline-none"
            >
              <option value="auto">Auto (EN / HI)</option>
              <option value="en">English</option>
              <option value="hi">हिन्दी (Hindi)</option>
            </select>

            {messages.length > 0 && (
              <button
                type="button"
                onClick={onClearChat}
                title="Clear conversation"
                className="rounded-md p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Secondary Scope & Auto-Speak Row */}
        <div className="mt-2.5 flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-2 text-slate-600">
            <span>Scope:</span>
            {documents.length > 1 ? (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => onChangeScope('active')}
                  className={`rounded px-1.5 py-0.5 text-xs font-medium ${
                    chatScope === 'active'
                      ? 'bg-blue-50 text-blue-700'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  Active file
                </button>
                <span aria-hidden="true" className="text-slate-300">
                  /
                </span>
                <button
                  type="button"
                  onClick={() => onChangeScope('all')}
                  className={`rounded px-1.5 py-0.5 text-xs font-medium ${
                    chatScope === 'all'
                      ? 'bg-blue-50 text-blue-700'
                      : 'text-slate-500 hover:text-slate-800'
                  }`}
                >
                  All ({documents.length})
                </button>
              </div>
            ) : (
              <span className="truncate font-medium text-slate-800 max-w-[170px]">
                {activeDoc ? activeDoc.name : 'No file loaded'}
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={onToggleAutoSpeak}
            title="Automatically read text replies aloud"
            className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              autoSpeakTextReplies
                ? 'bg-blue-50 text-blue-700'
                : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800'
            }`}
          >
            {autoSpeakTextReplies ? (
              <Volume2 className="h-3.5 w-3.5" />
            ) : (
              <VolumeX className="h-3.5 w-3.5" />
            )}
            Auto-speak
          </button>
        </div>
      </div>

      {/* Real-time Voice Live Console (shown when in Voice mode or session is active) */}
      {(mode === 'voice' || isVoiceConnected) && (
        <div className="border-b border-slate-200 bg-slate-50/90 px-4 py-3.5">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="text-xs font-semibold text-slate-900">
                  {liveState === 'connecting'
                    ? 'Connecting voice...'
                    : liveState === 'listening'
                    ? isMuted
                      ? 'Microphone muted'
                      : 'Listening — speak in English or Hindi'
                    : liveState === 'speaking'
                    ? 'DocLens is speaking...'
                    : liveState === 'error'
                    ? 'Voice connection issue'
                    : 'Real-time Voice Q&A'}
                </span>
              </div>
              <p className="mt-0.5 text-[11px] text-slate-500">
                {isVoiceConnected
                  ? 'You can interrupt anytime or type below while speaking.'
                  : 'Start a live two-way voice conversation grounded in your document.'}
              </p>
            </div>

            {/* Real-time Audio Level Meter */}
            {isVoiceConnected && (
              <div
                className="flex h-6 items-end gap-0.5 shrink-0"
                aria-label="Microphone level"
              >
                {[0.25, 0.55, 0.9, 0.7, 0.4].map((weight, idx) => {
                  const h = isMuted
                    ? 15
                    : liveState === 'speaking'
                    ? 35 + ((idx * 19) % 50)
                    : Math.max(15, Math.min(100, micLevel * 100 * weight));
                  return (
                    <span
                      key={idx}
                      className={`w-1 rounded-full transition-all duration-75 ${
                        liveState === 'speaking'
                          ? 'bg-emerald-600'
                          : isMuted
                          ? 'bg-slate-300'
                          : 'bg-blue-600'
                      }`}
                      style={{ height: `${h}%` }}
                    />
                  );
                })}
              </div>
            )}
          </div>

          {voiceError && (
            <div className="mt-2.5 flex items-start gap-2 rounded-md border border-red-200 bg-red-50 px-2.5 py-2 text-xs text-red-700">
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{voiceError}</span>
            </div>
          )}

          <div className="mt-3 flex items-center gap-2">
            {!isVoiceConnected ? (
              <button
                type="button"
                disabled={!hasAnyReadyContent}
                onClick={onStartVoice}
                className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-slate-300 whitespace-nowrap shrink-0"
              >
                <Mic className="h-3.5 w-3.5" />
                Start Voice Chat
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={onToggleMute}
                  className={`inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                    isMuted
                      ? 'border-amber-300 bg-amber-50 text-amber-800 hover:bg-amber-100'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {isMuted ? (
                    <>
                      <MicOff className="h-3.5 w-3.5" />
                      Unmute Mic
                    </>
                  ) : (
                    <>
                      <Mic className="h-3.5 w-3.5" />
                      Mute Mic
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={onStopVoice}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-red-600 px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-red-700 whitespace-nowrap shrink-0"
                >
                  <PhoneOff className="h-3.5 w-3.5" />
                  End Voice
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Chat & Live Transcript History */}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 space-y-4">
        {messages.length === 0 && !liveInputTranscript && !liveOutputTranscript ? (
          <div className="flex h-full flex-col justify-center">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
              <h3 className="text-xs font-semibold text-slate-900">
                Document-Grounded Q&A
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-slate-600">
                {hasAnyReadyContent
                  ? 'Ask anything in English or Hindi. Answers cite exact pages and explicitly tell you if something is missing from your files.'
                  : 'Upload a PDF or image on the left to start asking questions via text or voice.'}
              </p>

              {hasAnyReadyContent &&
                activeDoc?.synthesis?.suggestedQuestions &&
                activeDoc.synthesis.suggestedQuestions.length > 0 && (
                  <div className="mt-3 space-y-1.5 border-t border-slate-200 pt-3">
                    <div className="text-[11px] font-medium text-slate-500">
                      Suggested questions
                    </div>
                    {activeDoc.synthesis.suggestedQuestions
                      .slice(0, 3)
                      .map((q, i) => (
                        <button
                          key={i}
                          type="button"
                          onClick={() => onSendText(q)}
                          className="block w-full rounded border border-slate-200 bg-white px-2.5 py-1.5 text-left text-xs text-slate-700 hover:border-blue-300 hover:text-slate-900"
                        >
                          {q}
                        </button>
                      ))}
                  </div>
                )}
            </div>
          </div>
        ) : (
          <>
            {messages.map((msg) => {
              const isUser = msg.role === 'user';
              const isSpeaking = speakingMessageId === msg.id;
              const isLoadingTts = loadingTtsId === msg.id;

              return (
                <div
                  key={msg.id}
                  className={`flex flex-col ${
                    isUser ? 'items-end' : 'items-start'
                  }`}
                >
                  <div className="mb-1 flex items-center gap-1.5 text-[11px] text-slate-400 tabular-nums">
                    <span>{isUser ? 'You' : 'DocLens'}</span>
                    <span aria-hidden="true">·</span>
                    <span>{msg.source === 'voice' ? 'Voice' : 'Text'}</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {new Date(msg.timestamp).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>

                  <div
                    className={`max-w-[92%] rounded-lg px-3.5 py-2.5 text-sm leading-relaxed ${
                      isUser
                        ? 'bg-slate-900 text-white'
                        : msg.error
                        ? 'border border-red-200 bg-red-50 text-red-800'
                        : 'border border-slate-200 bg-slate-50 text-slate-800'
                    }`}
                  >
                    {isUser ? (
                      <p className="whitespace-pre-wrap">{msg.text}</p>
                    ) : msg.text ? (
                      renderMessageContent(msg.text)
                    ) : (
                      <span className="inline-flex items-center gap-1.5 text-xs text-slate-500">
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        Reading document...
                      </span>
                    )}
                  </div>

                  {!isUser && msg.text && !msg.isStreaming && !msg.error && (
                    <div className="mt-1 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          isSpeaking ? onStopSpeaking() : onSpeakMessage(msg)
                        }
                        className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-500 hover:text-blue-600"
                      >
                        {isLoadingTts ? (
                          <>
                            <Loader2 className="h-3 w-3 animate-spin" />
                            Generating audio...
                          </>
                        ) : isSpeaking ? (
                          <>
                            <Square className="h-3 w-3 fill-current text-blue-600" />
                            Stop audio
                          </>
                        ) : (
                          <>
                            <Volume2 className="h-3 w-3" />
                            Listen
                          </>
                        )}
                      </button>
                    </div>
                  )}
                </div>
              );
            })}

            {/* Live In-Progress Voice Transcripts */}
            {liveInputTranscript && (
              <div className="flex flex-col items-end">
                <div className="mb-1 text-[11px] text-blue-600">
                  You · Speaking live
                </div>
                <div className="max-w-[92%] rounded-lg border border-blue-200 bg-blue-50 px-3.5 py-2 text-sm text-slate-900">
                  {liveInputTranscript}
                </div>
              </div>
            )}

            {liveOutputTranscript && (
              <div className="flex flex-col items-start">
                <div className="mb-1 text-[11px] text-emerald-700">
                  DocLens · Speaking live
                </div>
                <div className="max-w-[92%] rounded-lg border border-emerald-200 bg-emerald-50/60 px-3.5 py-2 text-sm text-slate-900">
                  {liveOutputTranscript}
                </div>
              </div>
            )}
          </>
        )}
        <div ref={scrollEndRef} />
      </div>

      {/* Unified Text Input (works in both Text and Active Voice modes) */}
      <form
        onSubmit={handleSubmit}
        className="border-t border-slate-200 bg-white p-3"
      >
        <div className="flex items-end gap-2">
          <textarea
            rows={2}
            value={inputValue}
            disabled={!hasAnyReadyContent || isSendingText}
            onChange={(e) => setInputValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                handleSubmit(e);
              }
            }}
            placeholder={
              !hasAnyReadyContent
                ? 'Upload a document first...'
                : isVoiceConnected
                ? 'Type a question into the live voice session...'
                : 'Ask in English or हिन्दी... (e.g. "Summarize page 2")'
            }
            className="min-h-[44px] flex-1 resize-none rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none disabled:cursor-not-allowed disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={!hasAnyReadyContent || !inputValue.trim() || isSendingText}
            aria-label="Send message"
            className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-blue-600 text-white transition-colors hover:bg-blue-700 disabled:cursor-not-allowed disabled:bg-slate-300"
          >
            {isSendingText ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Send className="h-4 w-4" />
            )}
          </button>
        </div>
      </form>
    </aside>
  );
};
