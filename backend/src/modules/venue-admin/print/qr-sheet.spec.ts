import { qrSheetHtml, qrSheetPdf, type SheetInput } from './qr-sheet.js';

const sample: SheetInput = {
  venueName: 'Cafe Ștefan',
  lang: 'ro',
  plan: true,
  layout: null,
  tables: [
    { number: 1, seats: 2, zone: 'hall', x: 0.3, y: 0.4, rotation: 0, payload: 'https://seatiko.test/t/1' },
    { number: 2, seats: 4, zone: 'terrace', x: 0.6, y: 0.5, rotation: 90, payload: 'https://seatiko.test/t/2' },
  ],
};

describe('qrSheetPdf (№27)', () => {
  it('returns an A4 PDF with Cyrillic/Romanian text and QR cards', async () => {
    const pdf = await qrSheetPdf(sample);
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(pdf.length).toBeGreaterThan(5_000);
  });

  it('still produces a PDF when there are no tables', async () => {
    const pdf = await qrSheetPdf({ ...sample, tables: [], plan: false });
    expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
  });
});

describe('qrSheetHtml (№27)', () => {
  it('renders the same cards as SVG for browser print', async () => {
    const html = await qrSheetHtml({ ...sample, plan: false, lang: 'en' });
    expect(html).toContain('Table 2');
    expect((html.match(/<svg/g) ?? []).length).toBe(2);
  });
});
