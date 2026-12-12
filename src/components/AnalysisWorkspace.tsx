import React, { useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Copy,
  Check,
  Download,
  FileSearch,
  Loader2,
  RefreshCw,
  Table2,
  Upload,
  ZoomIn,
  ZoomOut,
  RotateCcw,
} from 'lucide-react';
import { downloadCsv, tableToCsv } from '../lib/docContext';
import type { ExtractedTable, UploadedDocument } from '../types/doclens';

export type WorkspaceTab = 'summary' | 'inspector' | 'tables';

interface AnalysisWorkspaceProps {
  documents: UploadedDocument[];
  activeDoc: UploadedDocument | null;
  activePageNumber: number;
  activeTab: WorkspaceTab;
  onChangeTab: (tab: WorkspaceTab) => void;
  onSelectPage: (docId: string, pageNumber: number) => void;
  onUploadFiles: (files: FileList | File[]) => void;
  onRetryDoc: (docId: string) => void;
  onAskQuestion: (question: string) => void;
}

export const AnalysisWorkspace: React.FC<AnalysisWorkspaceProps> = ({
  documents,
  activeDoc,
  activePageNumber,
  activeTab,
  onChangeTab,
  onSelectPage,
  onUploadFiles,
  onRetryDoc,
  onAskQuestion,
}) => {
  const dropInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [zoom, setZoom] = useState(1);
  const [copiedTableId, setCopiedTableId] = useState<string | null>(null);
  const [showRawText, setShowRawText] = useState(false);

  const handleEmptyDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      onUploadFiles(e.dataTransfer.files);
    }
  };

  if (!activeDoc) {
    return (
      <section className="flex h-full flex-1 flex-col items-center justify-center overflow-y-auto bg-slate-50 px-6 py-10">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleEmptyDrop}
          className={`w-full max-w-2xl rounded-xl border bg-white p-8 transition-colors ${
            isDragging
              ? 'border-blue-600 bg-blue-50/40'
              : 'border-slate-200'
          }`}
        >
          <input
            ref={dropInputRef}
            type="file"
            accept=".pdf,application/pdf,image/png,image/jpeg,image/webp"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files && e.target.files.length > 0) {
                onUploadFiles(e.target.files);
                e.target.value = '';
              }
            }}
          />

          <div className="flex flex-col items-start">
            <div className="mb-4 flex h-11 w-11 items-center justify-center rounded-lg border border-slate-200 bg-slate-50 text-blue-600">
              <FileSearch className="h-5 w-5" />
            </div>

            <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
              Inspect any PDF or image with visual AI and voice
            </h1>
            <p className="mt-2 max-w-xl text-sm leading-relaxed text-slate-600">
              Upload scanned PDFs, contracts, invoices, charts, or handwritten notes.
              DocLens Voice converts every page into an image for visual inspection,
              extracts structured findings and tables, and answers questions by text or
              live voice in English and Hindi.
            </p>

            <div className="mt-6 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() => dropInputRef.current?.click()}
                className="inline-flex items-center gap-2 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 whitespace-nowrap shrink-0"
              >
                <Upload className="h-4 w-4" />
                Upload PDF or Image
              </button>
              <span className="text-xs text-slate-500">
                Supports PDF, PNG, JPG, and WEBP · Multi-file upload supported
              </span>
            </div>

            <div className="mt-8 grid w-full grid-cols-1 gap-6 border-t border-slate-200 pt-6 sm:grid-cols-3">
              <div>
                <h2 className="text-xs font-semibold text-slate-900">
                  01. Visual Page Conversion
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">
                  PDF pages render as crisp images so tables, diagrams, stamps, and handwriting are read accurately.
                </p>
              </div>
              <div>
                <h2 className="text-xs font-semibold text-slate-900">
                  02. Cited Breakdown
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">
                  Review executive summaries, structured data tables, and exact page-by-page extractions.
                </p>
              </div>
              <div>
                <h2 className="text-xs font-semibold text-slate-900">
                  03. English & Hindi Voice
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-slate-600">
                  Ask follow-ups via typing or real-time two-way voice chat grounded strictly in your files.
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>
    );
  }

  const currentPage =
    activeDoc.pages.find((p) => p.pageNumber === activePageNumber) ||
    activeDoc.pages[0] ||
    null;

  const allDocTables: Array<{ pageNumber: number; table: ExtractedTable }> = [];
  for (const p of activeDoc.pages) {
    if (p.analysis?.tables?.length) {
      for (const t of p.analysis.tables) {
        allDocTables.push({ pageNumber: p.pageNumber, table: t });
      }
    }
  }

  const handleCopyCsv = async (key: string, table: ExtractedTable) => {
    const csv = tableToCsv(table);
    await navigator.clipboard.writeText(csv);
    setCopiedTableId(key);
    setTimeout(() => setCopiedTableId(null), 1800);
  };

  return (
    <section className="flex h-full min-w-0 flex-1 flex-col bg-slate-50">
      {/* Workspace Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 bg-white px-5 py-3">
        <div className="min-w-0">
          <h1 className="truncate text-base font-semibold text-slate-900">
            {activeDoc.name}
          </h1>
          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500 tabular-nums">
            <span>{activeDoc.fileType === 'pdf' ? 'PDF Document' : 'Image'}</span>
            <span aria-hidden="true">·</span>
            <span>
              {activeDoc.totalPages || activeDoc.pages.length}{' '}
              {(activeDoc.totalPages || activeDoc.pages.length) === 1
                ? 'page'
                : 'pages'}
            </span>
            {activeDoc.synthesis?.documentLanguage && (
              <>
                <span aria-hidden="true">·</span>
                <span>{activeDoc.synthesis.documentLanguage}</span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span
              className={
                activeDoc.status === 'ready'
                  ? 'font-medium text-emerald-700'
                  : activeDoc.status === 'error'
                  ? 'font-medium text-red-600'
                  : 'font-medium text-blue-700'
              }
            >
              {activeDoc.status === 'ready'
                ? 'Analysis Ready'
                : activeDoc.status === 'error'
                ? 'Partial / Error'
                : activeDoc.statusMessage || 'Processing...'}
            </span>
          </div>
        </div>

        {/* Segmented View Tabs */}
        <div className="flex items-center gap-1 rounded-lg bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => onChangeTab('summary')}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'summary'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Summary
          </button>
          <button
            type="button"
            onClick={() => onChangeTab('inspector')}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'inspector'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Page Inspector
          </button>
          <button
            type="button"
            onClick={() => onChangeTab('tables')}
            className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              activeTab === 'tables'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Tables ({allDocTables.length})
          </button>
        </div>
      </div>

      {/* Error Banner if document had an error */}
      {activeDoc.error && (
        <div className="flex items-center justify-between gap-4 border-b border-red-200 bg-red-50 px-5 py-2.5 text-xs text-red-800">
          <div className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-red-600" />
            <span>{activeDoc.error}</span>
          </div>
          <button
            type="button"
            onClick={() => onRetryDoc(activeDoc.id)}
            className="inline-flex items-center gap-1.5 rounded border border-red-300 bg-white px-2.5 py-1 text-xs font-medium text-red-700 hover:bg-red-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Retry
          </button>
        </div>
      )}

      {/* Main Scrollable Content */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        {activeTab === 'summary' && (
          <div className="mx-auto max-w-4xl space-y-8 px-6 py-6">
            {/* Executive Summary */}
            <section>
              <h2 className="text-sm font-semibold text-slate-900">
                Executive Summary
              </h2>
              {activeDoc.synthesis ? (
                <p className="mt-2.5 text-sm leading-relaxed text-slate-700 whitespace-pre-line">
                  {activeDoc.synthesis.executiveSummary}
                </p>
              ) : activeDoc.status === 'error' && activeDoc.analyzedPages === 0 ? (
                <p className="mt-2 text-sm text-slate-500">
                  Summary could not be generated because page analysis failed.
                </p>
              ) : (
                <div className="mt-3 space-y-2.5">
                  <div className="flex items-center gap-2 text-xs text-blue-700">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>
                      {activeDoc.statusMessage ||
                        `Analyzing pages (${activeDoc.analyzedPages}/${activeDoc.totalPages}) before synthesizing summary...`}
                    </span>
                  </div>
                  <div className="h-4 w-full animate-pulse rounded bg-slate-200" />
                  <div className="h-4 w-5/6 animate-pulse rounded bg-slate-200" />
                  <div className="h-4 w-4/6 animate-pulse rounded bg-slate-200" />
                </div>
              )}
            </section>

            {/* Key Extracted Highlights Strip (real extracted values only) */}
            {activeDoc.synthesis?.highlights &&
              activeDoc.synthesis.highlights.length > 0 && (
                <section className="border-t border-slate-200 pt-6">
                  <h2 className="mb-3 text-sm font-semibold text-slate-900">
                    Key Extracted Figures & Facts
                  </h2>
                  <div className="grid grid-cols-1 divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white sm:grid-cols-2 sm:divide-x sm:divide-y-0 lg:grid-cols-4">
                    {activeDoc.synthesis.highlights.slice(0, 4).map((item, idx) => (
                      <div key={idx} className="p-4">
                        <div className="text-xs text-slate-500">{item.label}</div>
                        <div className="mt-1 text-sm font-semibold text-slate-900 tabular-nums">
                          {item.value}
                        </div>
                        <div className="mt-1 text-[11px] font-mono text-blue-600">
                          {item.pageRef}
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              )}

            {/* Key Findings with Page Citations */}
            {activeDoc.synthesis?.keyFindings &&
              activeDoc.synthesis.keyFindings.length > 0 && (
                <section className="border-t border-slate-200 pt-6">
                  <h2 className="mb-3 text-sm font-semibold text-slate-900">
                    Structured Findings
                  </h2>
                  <div className="divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
                    {activeDoc.synthesis.keyFindings.map((item, idx) => (
                      <div key={idx} className="p-4">
                        <div className="flex flex-wrap items-baseline justify-between gap-2">
                          <span className="text-xs font-semibold text-slate-800">
                            {item.category}
                          </span>
                          <div className="flex flex-wrap items-center gap-1.5">
                            {item.citations.map((cite, cIdx) => {
                              const match = /(\d+)/.exec(cite);
                              const pageNum = match ? Number(match[1]) : null;
                              return pageNum ? (
                                <button
                                  key={cIdx}
                                  type="button"
                                  onClick={() => {
                                    onSelectPage(activeDoc.id, pageNum);
                                    onChangeTab('inspector');
                                  }}
                                  className="font-mono text-xs font-medium text-blue-600 hover:underline tabular-nums"
                                >
                                  {cite}
                                </button>
                              ) : (
                                <span
                                  key={cIdx}
                                  className="font-mono text-xs text-slate-500"
                                >
                                  {cite}
                                </span>
                              );
                            })}
                          </div>
                        </div>
                        <p className="mt-1.5 text-sm leading-relaxed text-slate-700">
                          {item.finding}
                        </p>
                      </div>
                    ))}
                  </div>
                </section>
              )}

            {/* Suggested Questions */}
            {activeDoc.synthesis?.suggestedQuestions &&
              activeDoc.synthesis.suggestedQuestions.length > 0 && (
                <section className="border-t border-slate-200 pt-6">
                  <h2 className="mb-3 text-sm font-semibold text-slate-900">
                    Ask About This Document
                  </h2>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    {activeDoc.synthesis.suggestedQuestions.map((q, idx) => (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => onAskQuestion(q)}
                        className="rounded-lg border border-slate-200 bg-white px-3.5 py-2.5 text-left text-xs font-medium text-slate-700 transition-colors hover:border-blue-300 hover:bg-blue-50/40 hover:text-slate-900"
                      >
                        {q}
                      </button>
                    ))}
                  </div>
                </section>
              )}

            {/* Page-by-Page Breakdown */}
            <section className="border-t border-slate-200 pt-6">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-slate-900">
                  Page-by-Page Breakdown
                </h2>
                <span className="text-xs text-slate-500">
                  Click any page to open visual inspector
                </span>
              </div>

              <div className="space-y-3">
                {activeDoc.pages.map((page) => (
                  <div
                    key={page.id}
                    className="flex flex-col gap-4 rounded-lg border border-slate-200 bg-white p-4 sm:flex-row"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectPage(activeDoc.id, page.pageNumber);
                        onChangeTab('inspector');
                      }}
                      className="w-24 shrink-0 overflow-hidden rounded border border-slate-200 bg-slate-50 hover:border-blue-400"
                    >
                      {page.thumbnailDataUrl ? (
                        <img
                          src={page.thumbnailDataUrl}
                          alt={`Page ${page.pageNumber}`}
                          className="aspect-[3/4] w-full object-contain bg-white"
                        />
                      ) : (
                        <div className="flex aspect-[3/4] items-center justify-center">
                          <Loader2 className="h-4 w-4 animate-spin text-slate-400" />
                        </div>
                      )}
                    </button>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            onSelectPage(activeDoc.id, page.pageNumber);
                            onChangeTab('inspector');
                          }}
                          className="text-left text-sm font-semibold text-slate-900 hover:text-blue-600"
                        >
                          <span className="mr-2 font-mono text-xs text-slate-500 tabular-nums">
                            Page {page.pageNumber}
                          </span>
                          {page.analysis?.title || 'Processing page...'}
                        </button>
                        {page.analysis?.contentType && (
                          <span className="text-xs text-slate-500">
                            {page.analysis.contentType}
                          </span>
                        )}
                      </div>

                      {page.status === 'ready' && page.analysis ? (
                        <>
                          <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
                            {page.analysis.summary}
                          </p>
                          {page.analysis.keyPoints.length > 0 && (
                            <ul className="mt-2.5 space-y-1 text-xs text-slate-700">
                              {page.analysis.keyPoints.slice(0, 4).map((kp, idx) => (
                                <li key={idx} className="flex items-start gap-2">
                                  <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-slate-400" />
                                  <span>{kp}</span>
                                </li>
                              ))}
                            </ul>
                          )}
                        </>
                      ) : page.status === 'error' ? (
                        <p className="mt-2 text-xs text-red-600">
                          {page.error || 'Failed to analyze this page.'}
                        </p>
                      ) : (
                        <div className="mt-2 flex items-center gap-2 text-xs text-slate-500">
                          <Loader2 className="h-3.5 w-3.5 animate-spin text-blue-600" />
                          <span>
                            {page.status === 'analyzing'
                              ? 'Reading visual content...'
                              : 'Queued for analysis...'}
                          </span>
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}

        {activeTab === 'inspector' && currentPage && (
          <div className="grid h-full min-h-[540px] grid-cols-1 lg:grid-cols-12">
            {/* Visual Page Image Canvas */}
            <div className="flex flex-col border-b border-slate-200 bg-slate-100/70 lg:col-span-7 lg:border-r lg:border-b-0">
              <div className="flex items-center justify-between border-b border-slate-200 bg-white px-4 py-2">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={currentPage.pageNumber <= 1}
                    onClick={() =>
                      onSelectPage(activeDoc.id, currentPage.pageNumber - 1)
                    }
                    className="rounded border border-slate-200 p-1.5 text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                    title="Previous page"
                  >
                    <ChevronLeft className="h-4 w-4" />
                  </button>
                  <span className="px-2 font-mono text-xs font-medium text-slate-700 tabular-nums">
                    Page {currentPage.pageNumber} / {activeDoc.pages.length}
                  </span>
                  <button
                    type="button"
                    disabled={currentPage.pageNumber >= activeDoc.pages.length}
                    onClick={() =>
                      onSelectPage(activeDoc.id, currentPage.pageNumber + 1)
                    }
                    className="rounded border border-slate-200 p-1.5 text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                    title="Next page"
                  >
                    <ChevronRight className="h-4 w-4" />
                  </button>
                </div>

                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))}
                    className="rounded border border-slate-200 p-1.5 text-slate-700 hover:bg-slate-50"
                    title="Zoom out"
                  >
                    <ZoomOut className="h-3.5 w-3.5" />
                  </button>
                  <span className="w-12 text-center font-mono text-xs text-slate-600 tabular-nums">
                    {Math.round(zoom * 100)}%
                  </span>
                  <button
                    type="button"
                    onClick={() => setZoom((z) => Math.min(2.25, z + 0.25))}
                    className="rounded border border-slate-200 p-1.5 text-slate-700 hover:bg-slate-50"
                    title="Zoom in"
                  >
                    <ZoomIn className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setZoom(1)}
                    className="rounded border border-slate-200 p-1.5 text-slate-700 hover:bg-slate-50"
                    title="Reset zoom"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>

              <div className="flex-1 overflow-auto p-4">
                <div className="flex min-h-full items-start justify-center">
                  <img
                    src={currentPage.imageDataUrl}
                    alt={`${activeDoc.name} page ${currentPage.pageNumber}`}
                    style={{
                      width: `${zoom * 100}%`,
                      maxWidth: zoom === 1 ? '100%' : 'none',
                    }}
                    className="rounded border border-slate-300 bg-white shadow-sm transition-transform duration-150"
                  />
                </div>
              </div>
            </div>

            {/* Structured Extraction for Selected Page */}
            <div className="overflow-y-auto bg-white p-5 lg:col-span-5">
              {currentPage.status === 'ready' && currentPage.analysis ? (
                <div className="space-y-6">
                  <div>
                    <div className="flex items-center gap-2 text-xs text-slate-500">
                      <span className="font-mono tabular-nums">
                        Page {currentPage.pageNumber}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{currentPage.analysis.contentType}</span>
                    </div>
                    <h2 className="mt-1 text-base font-semibold text-slate-900">
                      {currentPage.analysis.title}
                    </h2>
                    <p className="mt-2 text-sm leading-relaxed text-slate-700">
                      {currentPage.analysis.summary}
                    </p>
                  </div>

                  {currentPage.analysis.keyPoints.length > 0 && (
                    <div className="border-t border-slate-200 pt-4">
                      <h3 className="mb-2 text-xs font-semibold text-slate-800">
                        Key Points & Observations
                      </h3>
                      <ul className="space-y-2 text-sm text-slate-700">
                        {currentPage.analysis.keyPoints.map((kp, i) => (
                          <li key={i} className="flex items-start gap-2.5">
                            <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-blue-600" />
                            <span className="leading-relaxed">{kp}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {currentPage.analysis.tables.length > 0 && (
                    <div className="border-t border-slate-200 pt-4 space-y-4">
                      <h3 className="text-xs font-semibold text-slate-800">
                        Tables on This Page
                      </h3>
                      {currentPage.analysis.tables.map((t, tIdx) => (
                        <div
                          key={tIdx}
                          className="overflow-x-auto rounded-md border border-slate-200"
                        >
                          {t.caption && (
                            <div className="border-b border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700">
                              {t.caption}
                            </div>
                          )}
                          <table className="w-full border-collapse text-left text-xs">
                            {t.headers.length > 0 && (
                              <thead>
                                <tr className="border-b border-slate-200 bg-slate-50">
                                  {t.headers.map((h, hIdx) => (
                                    <th
                                      key={hIdx}
                                      className="px-3 py-2 font-semibold text-slate-700"
                                    >
                                      {h}
                                    </th>
                                  ))}
                                </tr>
                              </thead>
                            )}
                            <tbody className="divide-y divide-slate-200">
                              {t.rows.map((row, rIdx) => (
                                <tr key={rIdx} className="hover:bg-slate-50/70">
                                  {row.map((cell, cIdx) => (
                                    <td
                                      key={cIdx}
                                      className="px-3 py-2 text-slate-700 tabular-nums"
                                    >
                                      {cell}
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      ))}
                    </div>
                  )}

                  {currentPage.analysis.rawExtractedText && (
                    <div className="border-t border-slate-200 pt-4">
                      <div className="flex items-center justify-between">
                        <h3 className="text-xs font-semibold text-slate-800">
                          Transcribed Page Text
                        </h3>
                        <button
                          type="button"
                          onClick={() => setShowRawText((v) => !v)}
                          className="text-xs font-medium text-blue-600 hover:underline"
                        >
                          {showRawText ? 'Hide text' : 'Show text'}
                        </button>
                      </div>
                      {showRawText && (
                        <pre className="mt-2 max-h-72 overflow-y-auto rounded-md border border-slate-200 bg-slate-50 p-3 text-xs leading-relaxed text-slate-700 whitespace-pre-wrap">
                          {currentPage.analysis.rawExtractedText}
                        </pre>
                      )}
                    </div>
                  )}
                </div>
              ) : currentPage.status === 'error' ? (
                <div className="flex flex-col items-start gap-2 py-8">
                  <AlertTriangle className="h-5 w-5 text-red-600" />
                  <p className="text-sm font-medium text-slate-900">
                    Page analysis failed
                  </p>
                  <p className="text-xs text-slate-600">
                    {currentPage.error || 'Could not extract content for this page.'}
                  </p>
                  <button
                    type="button"
                    onClick={() => onRetryDoc(activeDoc.id)}
                    className="mt-2 inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Retry Document
                  </button>
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center gap-2 py-16 text-center">
                  <Loader2 className="h-6 w-6 animate-spin text-blue-600" />
                  <p className="text-sm font-medium text-slate-800">
                    Inspecting Page {currentPage.pageNumber}...
                  </p>
                  <p className="text-xs text-slate-500">
                    Extracting text, tables, and visual structure.
                  </p>
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === 'tables' && (
          <div className="mx-auto max-w-5xl px-6 py-6">
            {allDocTables.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-lg border border-slate-200 bg-white py-16 text-center">
                <Table2 className="h-8 w-8 text-slate-300" />
                <h2 className="mt-3 text-sm font-semibold text-slate-900">
                  No structured tables detected yet
                </h2>
                <p className="mt-1 max-w-sm text-xs text-slate-500">
                  {activeDoc.status === 'ready'
                    ? 'No tabular grids were found across the analyzed pages of this document.'
                    : 'Tables extracted from pages will appear here as analysis finishes.'}
                </p>
              </div>
            ) : (
              <div className="space-y-6">
                {allDocTables.map(({ pageNumber, table }, idx) => {
                  const key = `${pageNumber}-${idx}`;
                  return (
                    <div
                      key={key}
                      className="overflow-hidden rounded-lg border border-slate-200 bg-white"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-slate-50 px-4 py-2.5">
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              onSelectPage(activeDoc.id, pageNumber);
                              onChangeTab('inspector');
                            }}
                            className="font-mono text-xs font-semibold text-blue-600 hover:underline tabular-nums"
                          >
                            Page {pageNumber}
                          </button>
                          <span aria-hidden="true" className="text-slate-300">
                            ·
                          </span>
                          <span className="text-xs font-semibold text-slate-800">
                            {table.caption || `Extracted Table ${idx + 1}`}
                          </span>
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => handleCopyCsv(key, table)}
                            className="inline-flex items-center gap-1.5 rounded border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                          >
                            {copiedTableId === key ? (
                              <>
                                <Check className="h-3.5 w-3.5 text-emerald-600" />
                                Copied
                              </>
                            ) : (
                              <>
                                <Copy className="h-3.5 w-3.5" />
                                Copy CSV
                              </>
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              downloadCsv(
                                `${activeDoc.name.replace(/\.[^.]+$/, '')}-p${pageNumber}-table${idx + 1}.csv`,
                                tableToCsv(table)
                              )
                            }
                            className="inline-flex items-center gap-1.5 rounded border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                          >
                            <Download className="h-3.5 w-3.5" />
                            Download CSV
                          </button>
                        </div>
                      </div>

                      <div className="overflow-x-auto">
                        <table className="w-full border-collapse text-left text-xs">
                          {table.headers.length > 0 && (
                            <thead>
                              <tr className="border-b border-slate-200 bg-slate-50/70">
                                {table.headers.map((h, hIdx) => (
                                  <th
                                    key={hIdx}
                                    className="px-4 py-2.5 font-semibold text-slate-700"
                                  >
                                    {h}
                                  </th>
                                ))}
                              </tr>
                            </thead>
                          )}
                          <tbody className="divide-y divide-slate-200">
                            {table.rows.map((row, rIdx) => (
                              <tr key={rIdx} className="hover:bg-slate-50/60">
                                {row.map((cell, cIdx) => (
                                  <td
                                    key={cIdx}
                                    className="px-4 py-2.5 text-slate-700 tabular-nums"
                                  >
                                    {cell}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </div>
    </section>
  );
};
