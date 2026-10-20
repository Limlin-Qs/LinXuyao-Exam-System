/**
 * 扫描入库 OCR 工具（需求1）：浏览器侧完成 PDF/图片渲染与文字识别，识别结果交后端结构化解析。
 * - pdfjs-dist（Apache-2.0）：把扫描版 PDF 逐页渲染为 canvas
 * - tesseract.js（Apache-2.0）：chi_sim+eng 中英文识别，输出文本与词级坐标
 * - 红笔圈题号检测：canvas 像素级红色掩码连通域 → 候选圈形区域（非圈形红笔痕迹由 ring=false 排除）
 * 低置信度/灰度扫描件不做静默过滤，由预览页提示人工校对（「请用彩色扫描」等）。
 */
import { createWorker } from 'tesseract.js';
import * as pdfjs from 'pdfjs-dist';

// Vite 下显式指定 pdf.js worker 资源
pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();

export interface OcrWord { pageNo: number; text: string; x: number; y: number; w: number; h: number; confidence?: number }
export interface RedRegion { pageNo: number; x: number; y: number; w: number; h: number; ring?: boolean }
export interface OcrPage {
  pageNo: number;
  text: string;
  confidence: number;
  colorMode: 'color' | 'grayscale' | 'unknown';
  words: OcrWord[];
  redRegions: RedRegion[];
}

export type OcrProgress = (info: { done: number; total: number; stage: 'render' | 'ocr' | 'red' }) => void;

/** 红色像素掩码 + 连通域 → 红笔痕迹区域；中空、近似方形的判为“圈”（圈题号），细长/实心判为划线批注 */
export function detectRedRegions(canvas: HTMLCanvasElement, pageNo: number): RedRegion[] {
  const ctx = canvas.getContext('2d');
  if (!ctx) return [];
  const { width: w, height: h } = canvas;
  const data = ctx.getImageData(0, 0, w, h).data;
  const mask = new Uint8Array(w * h);
  for (let i = 0, p = 0; i < mask.length; i++, p += 4) {
    const r = data[p], g = data[p + 1], b = data[p + 2], a = data[p + 3];
    if (a > 40 && r > 90 && r > g * 1.35 && r > b * 1.35 && (r - Math.max(g, b)) > 35) mask[i] = 1;
  }
  // BFS 连通域（4 邻接）
  const regions: RedRegion[] = [];
  const stack: number[] = [];
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    mask[i] = 0;
    stack.length = 0;
    stack.push(i);
    let minX = w, minY = h, maxX = 0, maxY = 0, count = 0;
    while (stack.length) {
      const cur = stack.pop()!;
      const x = cur % w, y = (cur / w) | 0;
      count++;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (x > 0 && mask[cur - 1]) { mask[cur - 1] = 0; stack.push(cur - 1); }
      if (x < w - 1 && mask[cur + 1]) { mask[cur + 1] = 0; stack.push(cur + 1); }
      if (y > 0 && mask[cur - w]) { mask[cur - w] = 0; stack.push(cur - w); }
      if (y < h - 1 && mask[cur + w]) { mask[cur + w] = 0; stack.push(cur + w); }
    }
    const rw = maxX - minX + 1, rh = maxY - minY + 1;
    if (rw < 8 || rh < 8 || count < 30) continue; // 过小噪点
    const fill = count / (rw * rh);
    const aspect = rw / rh;
    // 圈：中空（填充率低）、近似方形；划线/涂写：细长或接近实心 → ring=false 不映射题号
    const ring = fill < 0.72 && fill > 0.05 && aspect > 0.3 && aspect < 3 && Math.min(rw, rh) >= 12;
    regions.push({ pageNo, x: minX, y: minY, w: rw, h: rh, ring });
  }
  return regions;
}

/** 彩色/灰度判定：抽样像素平均饱和度低 → 灰度扫描件（红笔标记不可信） */
export function detectColorMode(canvas: HTMLCanvasElement): 'color' | 'grayscale' {
  const ctx = canvas.getContext('2d');
  if (!ctx) return 'grayscale';
  const { width: w, height: h } = canvas;
  const step = Math.max(1, Math.floor(Math.sqrt((w * h) / 4000)));
  const data = ctx.getImageData(0, 0, w, h).data;
  let satSum = 0, n = 0;
  for (let y = 0; y < h; y += step) {
    for (let x = 0; x < w; x += step) {
      const p = (y * w + x) * 4;
      const r = data[p], g = data[p + 1], b = data[p + 2];
      satSum += Math.max(r, g, b) - Math.min(r, g, b);
      n++;
    }
  }
  return n && satSum / n < 12 ? 'grayscale' : 'color';
}

/** 单个 canvas 识别：文本 + 词级坐标 + 置信度 */
async function ocrCanvas(worker: any, canvas: HTMLCanvasElement, pageNo: number): Promise<OcrPage> {
  const { data } = await worker.recognize(canvas);
  const words: OcrWord[] = (data.words || [])
    .filter((wd: any) => String(wd.text || '').trim())
    .map((wd: any) => ({
      pageNo,
      text: String(wd.text).trim(),
      x: Math.round(wd.bbox.x0), y: Math.round(wd.bbox.y0),
      w: Math.round(wd.bbox.x1 - wd.bbox.x0), h: Math.round(wd.bbox.y1 - wd.bbox.y0),
      confidence: Math.round(wd.confidence ?? 0),
    }));
  return {
    pageNo,
    text: data.text || '',
    confidence: Math.round(data.confidence ?? 0),
    colorMode: detectColorMode(canvas),
    words,
    redRegions: detectRedRegions(canvas, pageNo),
  };
}

/** 图片文件识别（照片/单页扫描件） */
export async function ocrImageFile(file: File, onProgress?: OcrProgress): Promise<OcrPage[]> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error('图片加载失败')); img.src = url; });
    const canvas = document.createElement('canvas');
    canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
    canvas.getContext('2d')!.drawImage(img, 0, 0);
    onProgress?.({ done: 0, total: 1, stage: 'ocr' });
    const worker = await createWorker('chi_sim+eng');
    try {
      const page = await ocrCanvas(worker, canvas, 1);
      onProgress?.({ done: 1, total: 1, stage: 'ocr' });
      return [page];
    } finally { await worker.terminate(); }
  } finally { URL.revokeObjectURL(url); }
}

/** PDF 逐页渲染 + 识别（扫描版 PDF 是整页图片，渲染后按图像 OCR） */
export async function ocrPdfFile(file: File, onProgress?: OcrProgress, scale = 2): Promise<OcrPage[]> {
  const buf = await file.arrayBuffer();
  const doc = await pdfjs.getDocument({ data: buf }).promise;
  const total = Math.min(doc.numPages, 100); // 上限保护，与后端页数上限一致
  const pages: OcrPage[] = [];
  const worker = await createWorker('chi_sim+eng');
  try {
    for (let i = 1; i <= total; i++) {
      onProgress?.({ done: i - 1, total, stage: 'render' });
      const page = await doc.getPage(i);
      const viewport = page.getViewport({ scale });
      const canvas = document.createElement('canvas');
      canvas.width = Math.ceil(viewport.width);
      canvas.height = Math.ceil(viewport.height);
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport } as any).promise;
      onProgress?.({ done: i - 1, total, stage: 'ocr' });
      pages.push(await ocrCanvas(worker, canvas, i));
      onProgress?.({ done: i, total, stage: 'red' });
    }
  } finally {
    await worker.terminate();
    await doc.destroy();
  }
  return pages;
}

/** 统一入口：按文件类型分派 */
export async function ocrFile(file: File, onProgress?: OcrProgress): Promise<OcrPage[]> {
  const isPdf = /\.pdf$/i.test(file.name) || file.type === 'application/pdf';
  return isPdf ? ocrPdfFile(file, onProgress) : ocrImageFile(file, onProgress);
}

/** 粘贴识别文本兜底通道：按分页符（单独一行 ---）切成页，kind 由调用方指定 */
export function pagesFromPastedText(text: string, kind: 'questions' | 'analysis' | 'auto'): OcrPage[] {
  return (text || '')
    .split(/\r?\n\s*---\s*\r?\n/)
    .map((t, i) => t.trim())
    .filter(Boolean)
    .map((t, i) => ({
      pageNo: i + 1,
      text: t,
      confidence: 85, // 粘贴文本视为高置信（人工已过目），仍走同一结构化解析
      colorMode: 'unknown' as const,
      words: [],
      redRegions: [],
      ...(kind === 'auto' ? {} : { kind }),
    })) as OcrPage[];
}
