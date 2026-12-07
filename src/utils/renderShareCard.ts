/**
 * Draws the shareable result card as a PNG with the Canvas API (no extra dependencies).
 * Content comes from buildShareCardModel; the card's height grows with its content.
 */
import type { VerificationResult } from '../types';
import { buildShareCardModel, formatCheckedDate, wrapText, type ShareCardModel } from './shareCard';

const WIDTH = 1080;
const PAD = 64;
const INNER = WIDTH - PAD * 2;
// Nirmala UI / Noto cover Indian scripts, so Hindi, Urdu, Tamil etc. claims render instead of boxes
const SANS = '"Segoe UI", "Nirmala UI", "Noto Sans", "Noto Sans Devanagari", system-ui, -apple-system, Roboto, sans-serif';
const SERIF = 'Georgia, "Nirmala UI", "Noto Serif", "Noto Sans Devanagari", serif';

const INK = '#172033';
const MUTED = '#64748B';
const BRAND = '#0F766E';

function loadImage(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Draws the card onto ctx starting at y=0 and returns the height used. */
function drawCard(ctx: CanvasRenderingContext2D, m: ShareCardModel, image: HTMLImageElement | null): number {
  const measure = (s: string) => ctx.measureText(s).width;
  ctx.textBaseline = 'top';

  // Brand bar
  ctx.fillStyle = BRAND;
  ctx.fillRect(0, 0, WIDTH, 104);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = `800 42px ${SANS}`;
  ctx.fillText('TruthCheck', PAD, 30);
  ctx.font = `600 26px ${SANS}`;
  const tag = 'FACT CHECK';
  ctx.fillText(tag, WIDTH - PAD - measure(tag), 40);
  let y = 104;

  // Verdict banner: confidence pill on its own row so long verdicts never collide with it
  const hasPill = !!m.confidence;
  const top = hasPill ? 104 : 64; // where the verdict text starts inside the banner
  ctx.font = `600 32px ${SANS}`;
  const meaningLines = wrapText(m.theme.meaning, INNER, measure, 2);
  const bannerH = top + 84 + 16 + meaningLines.length * 42 + 56;
  ctx.fillStyle = m.theme.color;
  ctx.fillRect(0, y, WIDTH, bannerH);
  if (hasPill) {
    ctx.font = `800 24px ${SANS}`;
    const pill = `${m.confidence} CONFIDENCE`;
    const pw = measure(pill) + 36;
    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    roundRect(ctx, PAD, y + 40, pw, 44, 22);
    ctx.fill();
    ctx.fillStyle = '#FFFFFF';
    ctx.fillText(pill, PAD + 18, y + 50);
  }
  // Long verdicts ("MANIPULATED MEDIA") shrink to fit the width instead of running off the card
  ctx.fillStyle = '#FFFFFF';
  let verdictSize = 76;
  ctx.font = `900 ${verdictSize}px ${SANS}`;
  while (verdictSize > 48 && measure(m.headline) > INNER) ctx.font = `900 ${(verdictSize -= 4)}px ${SANS}`;
  ctx.fillText(m.headline, PAD, y + top + (76 - verdictSize) / 2);
  ctx.font = `600 32px ${SANS}`;
  meaningLines.forEach((line, i) => ctx.fillText(line, PAD, y + top + 84 + 16 + i * 42));
  y += bannerH + 48;

  const label = (text: string) => {
    ctx.fillStyle = MUTED;
    ctx.font = `800 24px ${SANS}`;
    ctx.fillText(text.toUpperCase(), PAD, y);
    y += 40;
  };

  // The checked image (screenshots / photos), so readers can see which picture the verdict is about
  // Media-only cards (forensics) have no claim, so the image gets the section label
  if (image && !m.claim) label(m.subjectLabel);
  if (image) {
    const maxH = 440;
    const scale = Math.min(INNER / image.width, maxH / image.height, 1.5);
    const w = Math.round(image.width * scale);
    const h = Math.round(image.height * scale);
    const x = PAD + Math.round((INNER - w) / 2);
    ctx.fillStyle = '#E2E5E9';
    roundRect(ctx, x - 4, y - 4, w + 8, h + 8, 14);
    ctx.fill();
    ctx.save();
    roundRect(ctx, x, y, w, h, 10);
    ctx.clip();
    ctx.drawImage(image, x, y, w, h);
    ctx.restore();
    y += h + 44;
  }

  // Claim
  if (m.claim) {
    label(m.subjectLabel);
    ctx.fillStyle = INK;
    ctx.font = `700 40px ${SERIF}`;
    const claimLines = wrapText(`“${m.claim}”`, INNER, measure, 6);
    claimLines.forEach((line, i) => ctx.fillText(line, PAD, y + i * 54));
    y += claimLines.length * 54 + 40;
  }

  // Reason
  if (m.reason) {
    label('Why');
    ctx.fillStyle = '#334155';
    ctx.font = `400 32px ${SANS}`;
    const reasonLines = wrapText(m.reason, INNER, measure, 8);
    reasonLines.forEach((line, i) => ctx.fillText(line, PAD, y + i * 44));
    y += reasonLines.length * 44 + 40;
  }

  // Evidence list: sources (verification) or signals that ran (forensics)
  if (m.items.length) {
    label(m.listTitle);
    const textX = PAD + 28;
    const textW = INNER - 28;
    for (const it of m.items) {
      ctx.fillStyle = BRAND;
      ctx.fillRect(PAD, y + 12, 10, 10);
      ctx.fillStyle = INK;
      ctx.font = `700 30px ${SANS}`;
      const primary = wrapText(it.primary, textW, measure, 2);
      primary.forEach((line, i) => ctx.fillText(line, textX, y + i * 40));
      const lastW = measure(primary[primary.length - 1] || '');
      y += (primary.length - 1) * 40;
      if (it.secondary) {
        ctx.fillStyle = MUTED;
        ctx.font = `400 28px ${SANS}`;
        const room = textW - lastW - 20;
        if (measure(it.secondary) <= room) {
          ctx.fillText(it.secondary, textX + lastW + 20, y + 2);
        } else {
          const sec = wrapText(it.secondary, textW, measure, 2);
          sec.forEach((line, i) => ctx.fillText(line, textX, y + 42 + i * 38));
          y += sec.length * 38 + 4;
        }
      }
      y += 50;
    }
    y += 24;
  }

  // Caveat
  ctx.font = `600 28px ${SANS}`;
  const caveatLines = wrapText(m.caveat, INNER - 56, measure, 3);
  const boxH = caveatLines.length * 38 + 44;
  ctx.fillStyle = '#FEF3C7';
  roundRect(ctx, PAD, y, INNER, boxH, 16);
  ctx.fill();
  ctx.fillStyle = '#78350F';
  caveatLines.forEach((line, i) => ctx.fillText(line, PAD + 28, y + 22 + i * 38));
  y += boxH + 40;

  // Footer
  ctx.fillStyle = '#E2E5E9';
  ctx.fillRect(PAD, y, INNER, 2);
  y += 26;
  ctx.fillStyle = MUTED;
  ctx.font = `600 26px ${SANS}`;
  const date = formatCheckedDate(m.checkedAt);
  ctx.fillText(`Checked with TruthCheck${date ? ` · ${date}` : ''}`, PAD, y);
  y += 26 + PAD;
  return y;
}

/** Renders a card model as a PNG blob. */
export async function renderShareCardModel(model: ShareCardModel): Promise<Blob> {
  const image = model.imageDataUrl ? await loadImage(model.imageDataUrl) : null;
  try {
    await (document as any).fonts?.ready;
  } catch {
    /* system fonts only; nothing to wait for */
  }

  // Draw on a tall scratch canvas, then copy the used part to a canvas of the exact height
  const scratch = document.createElement('canvas');
  scratch.width = WIDTH;
  scratch.height = 4000;
  const sctx = scratch.getContext('2d');
  if (!sctx) throw new Error('Canvas is not available in this browser');
  sctx.fillStyle = '#FFFFFF';
  sctx.fillRect(0, 0, scratch.width, scratch.height);
  const height = Math.min(scratch.height, Math.ceil(drawCard(sctx, model, image)));

  const out = document.createElement('canvas');
  out.width = WIDTH;
  out.height = height;
  out.getContext('2d')!.drawImage(scratch, 0, 0);

  return new Promise((resolve, reject) =>
    out.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not create the image'))), 'image/png'),
  );
}

/** Renders the card for a verification result. */
export function renderShareCard(result: VerificationResult): Promise<Blob> {
  return renderShareCardModel(buildShareCardModel(result));
}

export function shareCardFileName(headline: string, id?: string): string {
  const slug = headline.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'result';
  return `truthcheck-${slug}${id ? `-${id}` : ''}.png`;
}
