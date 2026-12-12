import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { DocPage } from '../types/doclens';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

const MAX_FULL_EDGE = 1650;
const THUMB_WIDTH = 260;

function createThumbnailFromCanvas(sourceCanvas: HTMLCanvasElement): string {
  const scale = Math.min(1, THUMB_WIDTH / sourceCanvas.width);
  const thumbCanvas = document.createElement('canvas');
  thumbCanvas.width = Math.max(1, Math.round(sourceCanvas.width * scale));
  thumbCanvas.height = Math.max(1, Math.round(sourceCanvas.height * scale));
  const ctx = thumbCanvas.getContext('2d');
  if (!ctx) return '';
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, thumbCanvas.width, thumbCanvas.height);
  ctx.drawImage(sourceCanvas, 0, 0, thumbCanvas.width, thumbCanvas.height);
  return thumbCanvas.toDataURL('image/jpeg', 0.72);
}

export function extractBase64FromDataUrl(dataUrl: string): {
  mimeType: string;
  base64Data: string;
} {
  const match = /^data:([^;]+);base64,(.+)$/.exec(dataUrl);
  if (!match) {
    return { mimeType: 'image/jpeg', base64Data: dataUrl };
  }
  return { mimeType: match[1], base64Data: match[2] };
}

export async function renderPdfToPages(
  file: File,
  docId: string,
  callbacks: {
    onTotalPages: (total: number) => void;
    onPageRendered: (page: DocPage, renderedCount: number, total: number) => void;
  }
): Promise<DocPage[]> {
  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer });
  const pdf = await loadingTask.promise;
  const total = pdf.numPages;
  callbacks.onTotalPages(total);

  const pages: DocPage[] = [];

  for (let pageNum = 1; pageNum <= total; pageNum++) {
    const pdfPage = await pdf.getPage(pageNum);
    const baseViewport = pdfPage.getViewport({ scale: 1 });
    const maxDim = Math.max(baseViewport.width, baseViewport.height);
    const targetScale = Math.min(2.2, Math.max(1.25, MAX_FULL_EDGE / maxDim));
    const viewport = pdfPage.getViewport({ scale: targetScale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext('2d');

    if (!ctx) {
      throw new Error(`Could not initialize canvas context for page ${pageNum}.`);
    }

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await pdfPage.render({
      canvas,
      canvasContext: ctx,
      viewport,
    }).promise;

    const imageDataUrl = canvas.toDataURL('image/jpeg', 0.86);
    const thumbnailDataUrl = createThumbnailFromCanvas(canvas);

    // Release canvas backing memory promptly on large PDFs
    canvas.width = 0;
    canvas.height = 0;
    pdfPage.cleanup();

    const docPage: DocPage = {
      id: `${docId}-p${pageNum}`,
      docId,
      pageNumber: pageNum,
      imageDataUrl,
      thumbnailDataUrl,
      mimeType: 'image/jpeg',
      width: Math.round(viewport.width),
      height: Math.round(viewport.height),
      status: 'queued',
    };

    pages.push(docPage);
    callbacks.onPageRendered(docPage, pageNum, total);

    // Yield to UI thread so progress indicators & thumbnails paint smoothly
    await new Promise((resolve) => setTimeout(resolve, 12));
  }

  await pdf.cleanup();
  await loadingTask.destroy();
  return pages;
}

export async function processImageFile(file: File, docId: string): Promise<DocPage> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Invalid or unsupported image format.'));
    el.src = dataUrl;
  });

  const maxDim = Math.max(img.naturalWidth, img.naturalHeight);
  const scale = maxDim > 1850 ? 1850 / maxDim : 1;

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
  canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize canvas for image processing.');
  }
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

  const isPng = file.type === 'image/png';
  const outMime = isPng ? 'image/png' : 'image/jpeg';
  const imageDataUrl = isPng
    ? canvas.toDataURL('image/png')
    : canvas.toDataURL('image/jpeg', 0.9);
  const thumbnailDataUrl = createThumbnailFromCanvas(canvas);

  return {
    id: `${docId}-p1`,
    docId,
    pageNumber: 1,
    imageDataUrl,
    thumbnailDataUrl,
    mimeType: outMime,
    width: canvas.width,
    height: canvas.height,
    status: 'queued',
  };
}
