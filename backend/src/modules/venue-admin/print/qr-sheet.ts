// Printable QR codes of a venue's tables, with an optional floor plan (BACKEND_TASKS №27):
// A4 PDF (pdfkit, vector QR codes, DejaVu Sans for Cyrillic and Romanian) or an HTML page to print.
import { readFileSync } from 'node:fs';
import type PDFDocumentType from 'pdfkit';
import QRCode from 'qrcode';
import type { FloorLayout, FloorRect } from '../../../database/schema/index.js';

export type SheetLang = 'ru' | 'en' | 'ro';
export type SheetTable = { number: number; seats: number; zone: string; x: number; y: number; rotation: 0 | 90; payload: string };
export type SheetInput = { venueName: string; tables: SheetTable[]; layout: FloorLayout | null; lang: SheetLang; plan: boolean };

const LABELS: Record<SheetLang, { table: string; seats: string; scan: string; plan: string; bar: string; kitchen: string; entrance: string; zones: Record<string, string> }> = {
  ru: {
    table: 'Стол',
    seats: 'мест',
    scan: 'Наведите камеру, чтобы открыть меню и позвать официанта',
    plan: 'Схема зала',
    bar: 'Бар',
    kitchen: 'Кухня',
    entrance: 'Вход',
    zones: { hall: 'Зал', terrace: 'Терраса', street: 'Улица' },
  },
  en: {
    table: 'Table',
    seats: 'seats',
    scan: 'Point your camera here to open the menu and call a waiter',
    plan: 'Floor plan',
    bar: 'Bar',
    kitchen: 'Kitchen',
    entrance: 'Entrance',
    zones: { hall: 'Hall', terrace: 'Terrace', street: 'Street' },
  },
  ro: {
    table: 'Masa',
    seats: 'locuri',
    scan: 'Îndreptați camera aici pentru meniu și pentru a chema ospătarul',
    plan: 'Planul sălii',
    bar: 'Bar',
    kitchen: 'Bucătărie',
    entrance: 'Intrare',
    zones: { hall: 'Sala', terrace: 'Terasa', street: 'Strada' },
  },
};

const zoneLabel = (lang: SheetLang, zone: string) => LABELS[lang].zones[zone] ?? zone;

/** Where the editor puts bar, kitchen and entrance when the owner did not move them (lib/floor-layout.ts). */
function zoneFixtures(layout: FloorLayout | null, zone: string): { bar: FloorRect | null; kitchen: FloorRect | null; entrance: { side: string; at: number } } {
  const saved = layout?.zones[zone];
  if (saved) return saved;
  if (zone === 'hall') return { bar: { x: 0.025, y: 0.32, w: 0.1, h: 0.36 }, kitchen: { x: 0.8, y: 0.04, w: 0.175, h: 0.2 }, entrance: { side: 'bottom', at: 0.85 } };
  return { bar: null, kitchen: null, entrance: { side: 'bottom', at: 0.85 } };
}

/** Table size on a 16:10 hall, as fractions (the editor's tableSize at 800×500). */
function tableBox(t: SheetTable): { w: number; h: number } {
  const w = t.seats <= 2 ? 60 : t.seats <= 4 ? 80 : t.seats <= 6 ? 110 : 140;
  const h = t.seats <= 2 ? 60 : 70;
  return t.rotation === 90 ? { w: h / 800, h: w / 500 } : { w: w / 800, h: h / 500 };
}

let font: Buffer | undefined;
function dejaVu(): Buffer {
  if (font) return font;
  try {
    // Local nest / Docker: the TTF lives in node_modules.
    font = readFileSync(require.resolve('dejavu-fonts-ttf/ttf/DejaVuSans.ttf'));
  } catch {
    // Vercel: scripts/vercel-bundle.cjs inlines the TTF (no node_modules next to dist/main.js).
    const b64 = (globalThis as { __SEATIKO_DEJAVU_B64__?: string }).__SEATIKO_DEJAVU_B64__;
    if (!b64) throw new Error('DejaVuSans.ttf is not available');
    font = Buffer.from(b64, 'base64');
  }
  return font;
}

/** Draws a QR code as filled squares (sharp at any print size). */
function drawQr(doc: PDFKit.PDFDocument, payload: string, x: number, y: number, size: number) {
  const qr = QRCode.create(payload, { errorCorrectionLevel: 'M' });
  const n = qr.modules.size;
  const quiet = 2;
  const cell = size / (n + quiet * 2);
  doc.save().fillColor('#000000');
  for (let r = 0; r < n; r += 1) {
    for (let c = 0; c < n; c += 1) {
      if (qr.modules.get(r, c)) doc.rect(x + (c + quiet) * cell, y + (r + quiet) * cell, cell + 0.05, cell + 0.05);
    }
  }
  doc.fill().restore();
}

const MM = 72 / 25.4;
const PAGE = { w: 210 * MM, h: 297 * MM, margin: 12 * MM };

function drawPlan(doc: PDFKit.PDFDocument, input: SheetInput) {
  const l = LABELS[input.lang];
  const zones = [...new Set(input.tables.map((t) => t.zone))].sort((a, b) => (a === 'hall' ? -1 : b === 'hall' ? 1 : a.localeCompare(b)));
  doc.fontSize(18).fillColor('#111111').text(`${input.venueName} · ${l.plan}`, PAGE.margin, PAGE.margin, { width: PAGE.w - 2 * PAGE.margin });
  const width = PAGE.w - 2 * PAGE.margin;
  const height = width / 1.6;
  let top = PAGE.margin + 34;
  for (const zone of zones) {
    if (top + height + 24 > PAGE.h - PAGE.margin) {
      doc.addPage();
      top = PAGE.margin;
    }
    doc.fontSize(12).fillColor('#444444').text(zoneLabel(input.lang, zone), PAGE.margin, top);
    const y0 = top + 18;
    const x0 = PAGE.margin;
    doc.lineWidth(1.2).strokeColor('#222222').rect(x0, y0, width, height).stroke();
    const f = zoneFixtures(input.layout, zone);
    const box = (r: FloorRect, label: string, color: string) => {
      doc.save().fillColor(color).rect(x0 + r.x * width, y0 + r.y * height, r.w * width, r.h * height).fill().restore();
      doc.fontSize(9).fillColor('#333333').text(label, x0 + r.x * width + 4, y0 + r.y * height + 4, { width: r.w * width - 8 });
    };
    if (f.bar) box(f.bar, l.bar, '#f1e3c8');
    if (f.kitchen) box(f.kitchen, l.kitchen, '#e3e8ef');
    // Entrance: a gap marker on its wall.
    const along = f.entrance.side === 'top' || f.entrance.side === 'bottom';
    const doorLen = along ? 100 / 800 : 100 / 500;
    const ex = f.entrance.side === 'left' ? 0 : f.entrance.side === 'right' ? 1 : f.entrance.at - doorLen / 2;
    const ey = f.entrance.side === 'top' ? 0 : f.entrance.side === 'bottom' ? 1 : f.entrance.at - doorLen / 2;
    doc
      .save()
      .lineWidth(4)
      .strokeColor('#2f7d4f')
      .moveTo(x0 + ex * width, y0 + ey * height)
      .lineTo(x0 + (along ? ex + doorLen : ex) * width, y0 + (along ? ey : ey + doorLen) * height)
      .stroke()
      .restore();
    doc.fontSize(8).fillColor('#2f7d4f').text(l.entrance, x0 + Math.min(Math.max(ex, 0.02), 0.9) * width, y0 + Math.min(Math.max(ey, 0.02), 0.95) * height - (f.entrance.side === 'bottom' ? 12 : -4));
    for (const t of input.tables.filter((x) => x.zone === zone)) {
      const s = tableBox(t);
      const tx = x0 + (t.x - s.w / 2) * width;
      const ty = y0 + (t.y - s.h / 2) * height;
      doc.save().lineWidth(1).fillColor('#ffffff').strokeColor('#222222').roundedRect(tx, ty, s.w * width, s.h * height, 4).fillAndStroke().restore();
      doc.fontSize(11).fillColor('#111111').text(`${t.number}`, tx, ty + (s.h * height) / 2 - 10, { width: s.w * width, align: 'center' });
      doc.fontSize(7).fillColor('#666666').text(`${t.seats}`, tx, ty + (s.h * height) / 2 + 3, { width: s.w * width, align: 'center' });
    }
    top = y0 + height + 22;
  }
}

/** A4 PDF: the floor plan first when asked, then QR cards, six per page (2 × 3), cut lines between them. */
export async function qrSheetPdf(input: SheetInput): Promise<Buffer> {
  // Lazy load: keeps cold start lighter; on Vercel the VERCEL=1 esbuild step aliases pdfkit to the
  // standalone build (AFM/ICC inlined) and embeds DejaVu — both used to be missing at runtime.
  const mod = (await import('pdfkit')) as { default?: typeof PDFDocumentType } & typeof PDFDocumentType;
  const PDFDocument = (mod.default ?? mod) as typeof PDFDocumentType;
  const doc = new PDFDocument({ size: 'A4', margin: 0, font: dejaVu() as unknown as string, info: { Title: `${input.venueName} — QR`, Producer: 'Seatiko' } });
  const chunks: Buffer[] = [];
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  const l = LABELS[input.lang];
  if (input.plan && input.tables.length) {
    drawPlan(doc, input);
    doc.addPage();
  }
  const cols = 2;
  const rows = 3;
  const cardW = (PAGE.w - 2 * PAGE.margin) / cols;
  const cardH = (PAGE.h - 2 * PAGE.margin) / rows;
  input.tables.forEach((t, i) => {
    const slot = i % (cols * rows);
    if (i > 0 && slot === 0) doc.addPage();
    const x = PAGE.margin + (slot % cols) * cardW;
    const y = PAGE.margin + Math.floor(slot / cols) * cardH;
    doc.save().lineWidth(0.5).dash(3, { space: 3 }).strokeColor('#bbbbbb').rect(x, y, cardW, cardH).stroke().undash().restore();
    doc.fontSize(11).fillColor('#555555').text(input.venueName, x + 10, y + 12, { width: cardW - 20, align: 'center', height: 16, ellipsis: true });
    doc.fontSize(26).fillColor('#111111').text(`${l.table} ${t.number}`, x + 10, y + 30, { width: cardW - 20, align: 'center' });
    const qr = Math.min(cardW - 60, cardH - 120);
    drawQr(doc, t.payload, x + (cardW - qr) / 2, y + 66, qr);
    doc.fontSize(9).fillColor('#555555').text(`${zoneLabel(input.lang, t.zone)} · ${t.seats} ${l.seats}`, x + 10, y + 70 + qr, { width: cardW - 20, align: 'center' });
    doc.fontSize(8).fillColor('#777777').text(l.scan, x + 16, y + 84 + qr, { width: cardW - 32, align: 'center' });
  });
  if (!input.tables.length) doc.fontSize(14).text(input.venueName, PAGE.margin, PAGE.margin);
  doc.end();
  return done;
}

const escape = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** The same sheet as an HTML page that prints on A4 (the browser's "Save as PDF" works too). */
export async function qrSheetHtml(input: SheetInput): Promise<string> {
  const l = LABELS[input.lang];
  const cards = await Promise.all(
    input.tables.map(async (t) => {
      const svg = await QRCode.toString(t.payload, { type: 'svg', errorCorrectionLevel: 'M', margin: 2 });
      return `<figure class="card"><p class="venue">${escape(input.venueName)}</p><h2>${l.table} ${t.number}</h2>${svg}<p class="meta">${escape(zoneLabel(input.lang, t.zone))} · ${t.seats} ${l.seats}</p><p class="hint">${escape(l.scan)}</p></figure>`;
    }),
  );
  const plan = input.plan
    ? `<section class="plan"><h1>${escape(input.venueName)} · ${l.plan}</h1>${[...new Set(input.tables.map((t) => t.zone))]
        .map((zone) => {
          const f = zoneFixtures(input.layout, zone);
          const rect = (r: FloorRect | null, label: string, cls: string) =>
            r ? `<div class="fx ${cls}" style="left:${r.x * 100}%;top:${r.y * 100}%;width:${r.w * 100}%;height:${r.h * 100}%">${label}</div>` : '';
          const tables = input.tables
            .filter((t) => t.zone === zone)
            .map((t) => {
              const s = tableBox(t);
              return `<div class="tb" style="left:${(t.x - s.w / 2) * 100}%;top:${(t.y - s.h / 2) * 100}%;width:${s.w * 100}%;height:${s.h * 100}%"><b>${t.number}</b><small>${t.seats}</small></div>`;
            })
            .join('');
          return `<h3>${escape(zoneLabel(input.lang, zone))}</h3><div class="hall">${rect(f.bar, l.bar, 'bar')}${rect(f.kitchen, l.kitchen, 'kitchen')}<div class="door ${f.entrance.side}" style="--at:${f.entrance.at * 100}%">${l.entrance}</div>${tables}</div>`;
        })
        .join('')}</section>`
    : '';
  return `<!doctype html><html lang="${input.lang}"><head><meta charset="utf-8"><title>${escape(input.venueName)} — QR</title><style>
@page{size:A4;margin:12mm}*{box-sizing:border-box}body{font-family:system-ui,sans-serif;margin:0;color:#111}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:0}.card{margin:0;height:91mm;border:1px dashed #bbb;padding:4mm;text-align:center;break-inside:avoid;display:flex;flex-direction:column;align-items:center}
.card svg{width:52mm;height:52mm}.card h2{margin:1mm 0;font-size:20pt}.venue{margin:0;color:#555;font-size:10pt;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}
.meta{margin:1mm 0 0;color:#555;font-size:9pt}.hint{margin:1mm 0 0;color:#777;font-size:8pt}
.plan{break-after:page}.plan h1{font-size:16pt}.hall{position:relative;width:100%;aspect-ratio:16/10;border:1.5px solid #222;margin-bottom:6mm}
.fx{position:absolute;font-size:8pt;padding:2px}.bar{background:#f1e3c8}.kitchen{background:#e3e8ef}
.tb{position:absolute;border:1px solid #222;border-radius:4px;display:flex;flex-direction:column;align-items:center;justify-content:center;background:#fff;font-size:10pt}.tb small{font-size:7pt;color:#666}
.door{position:absolute;color:#2f7d4f;font-size:8pt;border:2px solid #2f7d4f;padding:0 4px}.door.bottom{bottom:-2px;left:var(--at)}.door.top{top:-2px;left:var(--at)}.door.left{left:-2px;top:var(--at)}.door.right{right:-2px;top:var(--at)}
@media print{.noprint{display:none}}</style></head><body>${plan}<div class="grid">${cards.join('')}</div></body></html>`;
}
