export type PageStatus = 'queued' | 'rendering' | 'analyzing' | 'ready' | 'error';

export type DocStatus = 'rendering' | 'analyzing' | 'synthesizing' | 'ready' | 'error';

export interface ExtractedTable {
  caption: string;
  headers: string[];
  rows: string[][];
}

export interface PageAnalysis {
  pageNumber: number;
  title: string;
  contentType: string;
  summary: string;
  keyPoints: string[];
  tables: ExtractedTable[];
  rawExtractedText: string;
}

export interface DocPage {
  id: string;
  docId: string;
  pageNumber: number;
  imageDataUrl: string;
  thumbnailDataUrl: string;
  mimeType: string;
  width: number;
  height: number;
  status: PageStatus;
  error?: string;
  analysis?: PageAnalysis;
}

export interface KeyFinding {
  category: string;
  finding: string;
  citations: string[];
}

export interface DocHighlight {
  label: string;
  value: string;
  pageRef: string;
}

export interface DocumentSynthesis {
  executiveSummary: string;
  documentLanguage: string;
  highlights: DocHighlight[];
  keyFindings: KeyFinding[];
  suggestedQuestions: string[];
}

export interface UploadedDocument {
  id: string;
  name: string;
  fileType: 'pdf' | 'image';
  fileSizeBytes: number;
  totalPages: number;
  renderedPages: number;
  analyzedPages: number;
  status: DocStatus;
  statusMessage?: string;
  error?: string;
  pages: DocPage[];
  synthesis?: DocumentSynthesis;
  createdAt: number;
}

export type LanguagePreference = 'auto' | 'en' | 'hi';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  source: 'text' | 'voice';
  timestamp: number;
  isStreaming?: boolean;
  error?: boolean;
}
