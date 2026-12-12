import React, { useRef, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  FileImage,
  FileText,
  Loader2,
  RefreshCw,
  Trash2,
  Upload,
} from 'lucide-react';
import { formatBytes } from '../lib/docContext';
import type { UploadedDocument } from '../types/doclens';

interface DocumentSidebarProps {
  documents: UploadedDocument[];
  activeDocId: string | null;
  activePageNumber: number;
  onSelectDoc: (docId: string) => void;
  onSelectPage: (docId: string, pageNumber: number) => void;
  onUploadFiles: (files: FileList | File[]) => void;
  onRemoveDoc: (docId: string) => void;
  onRetryDoc: (docId: string) => void;
}

export const DocumentSidebar: React.FC<DocumentSidebarProps> = ({
  documents,
  activeDocId,
  activePageNumber,
  onSelectDoc,
  onSelectPage,
  onUploadFiles,
  onRemoveDoc,
  onRetryDoc,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);

  const activeDoc =
    documents.find((d) => d.id === activeDocId) || documents[0] || null;

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      onUploadFiles(e.dataTransfer.files);
    }
  };

  return (
    <aside className="flex h-full flex-col border-r border-slate-200 bg-white">
      {/* Compact Upload Target */}
      <div className="border-b border-slate-200 p-4">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setIsDragging(true);
          }}
          onDragLeave={() => setIsDragging(false)}
          onDrop={handleDrop}
          className={`rounded-lg border border-dashed p-3.5 transition-colors ${
            isDragging
              ? 'border-blue-600 bg-blue-50/70'
              : 'border-slate-300 bg-slate-50/70 hover:border-slate-400'
          }`}
        >
          <input
            ref={fileInputRef}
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
          <div className="flex flex-col items-start gap-2">
            <div className="flex w-full items-center justify-between gap-2">
              <span className="text-sm font-semibold text-slate-900">
                Add files
              </span>
              <span className="text-xs text-slate-500">PDF · PNG · JPG · WEBP</span>
            </div>
            <p className="text-xs leading-relaxed text-slate-600">
              Drop scanned PDFs, charts, or photos here to convert pages and extract insights.
            </p>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="mt-1 inline-flex w-full items-center justify-center gap-2 rounded-md bg-slate-900 px-3 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 whitespace-nowrap shrink-0"
            >
              <Upload className="h-3.5 w-3.5" />
              Select PDF or Images
            </button>
          </div>
        </div>
      </div>

      {/* Uploaded Documents List */}
      <div className="border-b border-slate-200 px-4 py-3">
        <div className="mb-2 flex items-center justify-between">
          <h2 className="text-xs font-semibold text-slate-700">
            Uploaded Files
          </h2>
          <span className="font-mono text-xs text-slate-500 tabular-nums">
            {documents.length}
          </span>
        </div>

        {documents.length === 0 ? (
          <p className="py-2 text-xs text-slate-500">
            No files uploaded yet.
          </p>
        ) : (
          <ul className="space-y-1.5 max-h-52 overflow-y-auto pr-0.5">
            {documents.map((doc) => {
              const isSelected = activeDoc?.id === doc.id;
              const progressPct =
                doc.totalPages > 0
                  ? Math.round(
                      (doc.status === 'rendering'
                        ? (doc.renderedPages / doc.totalPages) * 40
                        : doc.status === 'analyzing'
                        ? 40 + (doc.analyzedPages / doc.totalPages) * 52
                        : doc.status === 'synthesizing'
                        ? 94
                        : doc.status === 'ready'
                        ? 100
                        : 100)
                    )
                  : 10;

              return (
                <li key={doc.id}>
                  <div
                    className={`group rounded-md border px-2.5 py-2 transition-colors ${
                      isSelected
                        ? 'border-blue-200 bg-blue-50/60'
                        : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => onSelectDoc(doc.id)}
                        className="flex min-w-0 flex-1 items-start gap-2 text-left focus-visible:outline-2 focus-visible:outline-blue-600"
                      >
                        {doc.fileType === 'pdf' ? (
                          <FileText className="mt-0.5 h-4 w-4 shrink-0 text-blue-600" />
                        ) : (
                          <FileImage className="mt-0.5 h-4 w-4 shrink-0 text-blue-600" />
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-xs font-medium text-slate-900">
                            {doc.name}
                          </div>
                          <div className="mt-0.5 flex items-center gap-1.5 text-[11px] text-slate-500 tabular-nums">
                            <span>{doc.fileType === 'pdf' ? 'PDF' : 'Image'}</span>
                            <span aria-hidden="true">·</span>
                            <span>
                              {doc.totalPages > 0
                                ? `${doc.totalPages} ${
                                    doc.totalPages === 1 ? 'page' : 'pages'
                                  }`
                                : 'Reading...'}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{formatBytes(doc.fileSizeBytes)}</span>
                          </div>
                        </div>
                      </button>

                      <div className="flex items-center gap-1 shrink-0">
                        {doc.status === 'error' && (
                          <button
                            type="button"
                            onClick={() => onRetryDoc(doc.id)}
                            title="Retry analysis"
                            className="rounded p-1 text-amber-700 hover:bg-amber-50"
                          >
                            <RefreshCw className="h-3.5 w-3.5" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onRemoveDoc(doc.id)}
                          title="Remove file"
                          className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-red-600"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {/* Real Processing Progress & Status */}
                    {doc.status !== 'ready' && (
                      <div className="mt-2">
                        <div className="mb-1 flex items-center justify-between gap-2 text-[11px]">
                          <span
                            className={`flex items-center gap-1 font-medium ${
                              doc.status === 'error'
                                ? 'text-red-600'
                                : 'text-blue-700'
                            }`}
                          >
                            {doc.status === 'error' ? (
                              <AlertCircle className="h-3 w-3 shrink-0" />
                            ) : (
                              <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
                            )}
                            <span className="truncate">
                              {doc.statusMessage ||
                                (doc.status === 'rendering'
                                  ? `Rendering ${doc.renderedPages}/${doc.totalPages}`
                                  : doc.status === 'analyzing'
                                  ? `Analyzing ${doc.analyzedPages}/${doc.totalPages}`
                                  : doc.status === 'synthesizing'
                                  ? 'Building summary...'
                                  : 'Processing failed')}
                            </span>
                          </span>
                          {doc.status !== 'error' && (
                            <span className="font-mono text-slate-500 tabular-nums">
                              {progressPct}%
                            </span>
                          )}
                        </div>
                        {doc.status !== 'error' && (
                          <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
                            <div
                              className="h-full bg-blue-600 transition-all duration-200"
                              style={{ width: `${progressPct}%` }}
                            />
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Rendered Page Thumbnails for Active Document */}
      <div className="flex min-h-0 flex-1 flex-col px-4 py-3">
        <div className="mb-2.5 flex items-center justify-between">
          <h2 className="text-xs font-semibold text-slate-700">
            Document Pages
          </h2>
          {activeDoc && (
            <span className="font-mono text-xs text-slate-500 tabular-nums">
              {activeDoc.analyzedPages}/{activeDoc.totalPages || activeDoc.pages.length} ready
            </span>
          )}
        </div>

        {!activeDoc ? (
          <div className="flex flex-1 items-center justify-center text-center">
            <p className="max-w-[180px] text-xs leading-relaxed text-slate-400">
              Page thumbnails will appear here once a PDF or image is loaded.
            </p>
          </div>
        ) : activeDoc.pages.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 text-center">
            <Loader2 className="h-5 w-5 animate-spin text-blue-600" />
            <p className="text-xs text-slate-500">Rendering PDF pages to images...</p>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2.5 overflow-y-auto pr-1">
            {activeDoc.pages.map((page) => {
              const isActive = page.pageNumber === activePageNumber;
              return (
                <button
                  key={page.id}
                  type="button"
                  onClick={() => onSelectPage(activeDoc.id, page.pageNumber)}
                  className={`group flex flex-col overflow-hidden rounded-md border text-left transition-colors focus-visible:outline-2 focus-visible:outline-blue-600 ${
                    isActive
                      ? 'border-blue-600 bg-blue-50/40 ring-1 ring-blue-600'
                      : 'border-slate-200 bg-white hover:border-slate-300'
                  }`}
                >
                  <div className="relative aspect-[3/4] w-full overflow-hidden bg-slate-100 border-b border-slate-200">
                    {page.thumbnailDataUrl ? (
                      <img
                        src={page.thumbnailDataUrl}
                        alt={`${activeDoc.name} page ${page.pageNumber}`}
                        className="h-full w-full object-contain bg-white"
                      />
                    ) : (
                      <div className="flex h-full items-center justify-center">
                        <Loader2 className="h-4 w-4 animate-spin text-slate-400" />
                      </div>
                    )}
                    <span className="absolute bottom-1.5 left-1.5 rounded bg-slate-900/80 px-1.5 py-0.5 font-mono text-[10px] font-medium text-white tabular-nums">
                      {String(page.pageNumber).padStart(2, '0')}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-1 px-2 py-1.5">
                    <span className="truncate text-[11px] font-medium text-slate-700">
                      {page.analysis?.title || `Page ${page.pageNumber}`}
                    </span>
                    {page.status === 'ready' ? (
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                    ) : page.status === 'error' ? (
                      <AlertCircle className="h-3.5 w-3.5 shrink-0 text-red-600" />
                    ) : page.status === 'analyzing' ? (
                      <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin text-blue-600" />
                    ) : (
                      <span className="h-2 w-2 shrink-0 rounded-full bg-slate-300" />
                    )}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </aside>
  );
};
