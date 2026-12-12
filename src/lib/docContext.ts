import type {
  DocPage,
  ExtractedTable,
  UploadedDocument,
} from '../types/doclens';
import { extractBase64FromDataUrl } from './pdfProcessor';

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function buildDocumentContext(
  documents: UploadedDocument[],
  scope: 'all' | 'active',
  activeDocId: string | null
): string {
  const targetDocs =
    scope === 'active' && activeDocId
      ? documents.filter((d) => d.id === activeDocId)
      : documents;

  if (targetDocs.length === 0) return '';

  return targetDocs
    .map((doc) => {
      const header = `=== DOCUMENT: ${doc.name} (${doc.totalPages} ${
        doc.totalPages === 1 ? 'page' : 'pages'
      }) ===`;
      const summaryBlock = doc.synthesis
        ? `Executive Summary: ${doc.synthesis.executiveSummary}\nLanguage: ${doc.synthesis.documentLanguage}`
        : '';

      const pageBlocks = doc.pages
        .map((page) => {
          if (!page.analysis) {
            return `[Page ${page.pageNumber}] (${page.status})`;
          }
          const a = page.analysis;
          const pointsText = a.keyPoints.length
            ? `Key Points:\n${a.keyPoints.map((kp) => `- ${kp}`).join('\n')}`
            : '';
          const tablesText = a.tables.length
            ? `Tables:\n${a.tables
                .map((t) => {
                  const head = t.headers.join(' | ');
                  const rows = t.rows.map((r) => r.join(' | ')).join('\n');
                  return `${t.caption ? `Table: ${t.caption}\n` : ''}${head}\n${rows}`;
                })
                .join('\n\n')}`
            : '';
          const rawText = a.rawExtractedText
            ? `Extracted Text:\n${a.rawExtractedText}`
            : '';

          return [
            `[Page ${page.pageNumber}] ${a.title} (${a.contentType})`,
            `Summary: ${a.summary}`,
            pointsText,
            tablesText,
            rawText,
          ]
            .filter(Boolean)
            .join('\n');
        })
        .join('\n\n');

      return [header, summaryBlock, pageBlocks].filter(Boolean).join('\n\n');
    })
    .join('\n\n========================================\n\n');
}

export function selectRelevantVisualPages(
  documents: UploadedDocument[],
  question: string,
  activeDocId: string | null,
  activePageNumber: number,
  scope: 'all' | 'active'
): Array<{
  docName: string;
  pageNumber: number;
  mimeType: string;
  base64Data: string;
}> {
  const targetDocs =
    scope === 'active' && activeDocId
      ? documents.filter((d) => d.id === activeDocId)
      : documents;

  const picked: Array<{ docName: string; page: DocPage }> = [];
  const seen = new Set<string>();

  const addPage = (docName: string, page?: DocPage) => {
    if (!page || seen.has(page.id) || picked.length >= 4) return;
    seen.add(page.id);
    picked.push({ docName, page });
  };

  // Check if user mentioned specific page numbers (English "page 3", "p. 3", or Hindi "पेज 3", "पृष्ठ 3")
  const pageMatches = [
    ...question.matchAll(/(?:page|pg\.?|p\.?|पेज|पृष्ठ)\s*#?\s*(\d+)/gi),
  ];
  const requestedPages = pageMatches.map((m) => Number(m[1]));

  for (const num of requestedPages) {
    for (const doc of targetDocs) {
      const found = doc.pages.find((p) => p.pageNumber === num);
      addPage(doc.name, found);
    }
  }

  // Always include currently viewed page if within active scope
  const activeDoc =
    targetDocs.find((d) => d.id === activeDocId) || targetDocs[0];
  if (activeDoc) {
    const activePage = activeDoc.pages.find(
      (p) => p.pageNumber === activePageNumber
    );
    addPage(activeDoc.name, activePage);
  }

  // If total pages across scope is small, include up to 4 pages for rich visual context
  for (const doc of targetDocs) {
    for (const page of doc.pages) {
      if (picked.length >= 4) break;
      addPage(doc.name, page);
    }
  }

  return picked.map(({ docName, page }) => {
    const { mimeType, base64Data } = extractBase64FromDataUrl(
      page.imageDataUrl
    );
    return {
      docName,
      pageNumber: page.pageNumber,
      mimeType,
      base64Data,
    };
  });
}

export function tableToCsv(table: ExtractedTable): string {
  const escapeCell = (val: string) => {
    const str = String(val ?? '');
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  const lines: string[] = [];
  if (table.headers.length > 0) {
    lines.push(table.headers.map(escapeCell).join(','));
  }
  for (const row of table.rows) {
    lines.push(row.map(escapeCell).join(','));
  }
  return lines.join('\n');
}

export function downloadCsv(filename: string, csvContent: string): void {
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
