import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import {
  agencySettingsInputSchema,
  clientInputSchema,
  invoiceInputSchema,
  projectInputSchema,
  subscriptionInputSchema,
  templateInputSchema,
  updateRequestInputSchema,
} from './src/shared/validation.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = 3000;

const previewRequestSchema = z.object({
  templateName: z.string().trim().min(1).max(120),
  category: z.enum(['barbershops', 'restaurants', 'cleaning', 'auto_repair', 'salons', 'small_business']),
  businessName: z.string().trim().min(1).max(140),
  demoHeadline: z.string().trim().min(1).max(160),
  demoSubheadline: z.string().trim().min(1).max(300),
  primaryColor: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/),
  thumbnailUrl: z.string().trim().min(1).max(500),
  features: z.array(z.string().trim().max(80)).max(10),
  domain: z.string().trim().max(180).optional().default(''),
});

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatZodError(err: z.ZodError) {
  return err.issues.map((issue) => ({
    field: issue.path.join('.') || 'body',
    message: issue.message,
  }));
}

function buildPreviewHtml(data: z.infer<typeof previewRequestSchema>): string {
  const safeName = escapeHtml(data.businessName);
  const safeHeadline = escapeHtml(data.demoHeadline);
  const safeSubheadline = escapeHtml(data.demoSubheadline);
  const safeColor = escapeHtml(data.primaryColor);
  const safeThumb = escapeHtml(data.thumbnailUrl);
  const safeDomain = escapeHtml(data.domain || `${data.businessName.toLowerCase().replace(/[^a-z0-9]+/g, '')}.com`);

  const ctaByCategory: Record<typeof data.category, string> = {
    barbershops: 'Book a Chair',
    restaurants: 'Reserve a Table',
    cleaning: 'Request Free Quote',
    auto_repair: 'Schedule Service',
    salons: 'Book Appointment',
    small_business: 'Schedule Consultation',
  };

  const secondaryNavByCategory: Record<typeof data.category, [string, string, string]> = {
    barbershops: ['Services', 'Barbers', 'Hours'],
    restaurants: ['Menu', 'Private Dining', 'Location'],
    cleaning: ['Packages', 'Checklist', 'Reviews'],
    auto_repair: ['Diagnostics', 'Warranty', 'Estimate'],
    salons: ['Treatments', 'Stylists', 'Gallery'],
    small_business: ['Services', 'Case Work', 'Contact'],
  };

  const navItems = secondaryNavByCategory[data.category];
  const ctaText = ctaByCategory[data.category];
  const featureCards = data.features
    .slice(0, 4)
    .map(
      (feat, idx) => `
      <div style="border:1px solid #e2e8f0;padding:20px;border-radius:10px;background:#ffffff;">
        <div style="font-size:12px;font-weight:600;color:${safeColor};margin-bottom:8px;">0${idx + 1}</div>
        <div style="font-size:15px;font-weight:600;color:#0f172a;margin-bottom:6px;">${escapeHtml(feat)}</div>
        <div style="font-size:13px;line-height:1.5;color:#475569;">Tailored digital experience engineered for ${safeName} customers on desktop and mobile.</div>
      </div>`
    )
    .join('');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>${safeName} — Preview</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; background: #f8fafc; line-height: 1.5; }
  .wrap { max-width: 1040px; margin: 0 auto; padding: 0 24px; }
  header { background: #ffffff; border-bottom: 1px solid #e2e8f0; }
  .nav { display: flex; align-items: center; justify-content: space-between; height: 68px; gap: 20px; }
  .brand { font-weight: 700; font-size: 17px; letter-spacing: -0.02em; color: #0f172a; white-space: nowrap; }
  .links { display: flex; gap: 24px; font-size: 14px; color: #475569; }
  .cta { background: ${safeColor}; color: #ffffff; border: none; padding: 10px 18px; border-radius: 8px; font-size: 13px; font-weight: 600; cursor: pointer; white-space: nowrap; }
  .hero { display: grid; grid-template-columns: 1.1fr 0.9fr; gap: 40px; align-items: center; padding: 56px 0; }
  .hero h1 { font-size: 38px; line-height: 1.15; letter-spacing: -0.03em; margin-bottom: 16px; color: #0f172a; }
  .hero p { font-size: 16px; color: #475569; margin-bottom: 24px; max-width: 48ch; }
  .hero-img { width: 100%; aspect-ratio: 4 / 3; object-fit: cover; border-radius: 12px; border: 1px solid #e2e8f0; display: block; }
  .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; padding-bottom: 56px; }
  footer { border-top: 1px solid #e2e8f0; background: #ffffff; padding: 24px 0; font-size: 13px; color: #64748b; }
  @media (max-width: 720px) {
    .hero { grid-template-columns: 1fr; padding: 32px 0; }
    .hero h1 { font-size: 28px; }
    .links { display: none; }
    .grid { grid-template-columns: 1fr; }
  }
</style>
</head>
<body>
  <header>
    <div class="wrap nav">
      <div class="brand">${safeName}</div>
      <div class="links">
        <span>${escapeHtml(navItems[0])}</span>
        <span>${escapeHtml(navItems[1])}</span>
        <span>${escapeHtml(navItems[2])}</span>
      </div>
      <button class="cta" type="button">${ctaText}</button>
    </div>
  </header>
  <main class="wrap">
    <section class="hero">
      <div>
        <h1>${safeHeadline}</h1>
        <p>${safeSubheadline}</p>
        <button class="cta" type="button">${ctaText}</button>
      </div>
      <img class="hero-img" src="${safeThumb}" alt="${safeName} preview" />
    </section>
    <section class="grid">${featureCards}</section>
  </main>
  <footer>
    <div class="wrap" style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:12px;">
      <span>${safeName} · ${safeDomain}</span>
      <span>${escapeHtml(data.templateName)} Template</span>
    </div>
  </footer>
</body>
</html>`;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '256kb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      service: 'agency-platform-backend',
      timestamp: new Date().toISOString(),
    });
  });

  function createValidationRoute<T extends z.ZodTypeAny>(schema: T) {
    return (req: Request, res: Response) => {
      const parsed = schema.safeParse(req.body);
      if (!parsed.success) {
        res.status(400).json({
          valid: false,
          errors: formatZodError(parsed.error),
          message: parsed.error.issues[0]?.message || 'Validation failed',
        });
        return;
      }
      res.json({ valid: true, data: parsed.data });
    };
  }

  app.post('/api/validate/client', createValidationRoute(clientInputSchema));
  app.post('/api/validate/project', createValidationRoute(projectInputSchema));
  app.post('/api/validate/template', createValidationRoute(templateInputSchema));
  app.post('/api/validate/invoice', (req: Request, res: Response) => {
    const raw = req.body as Record<string, unknown>;
    const forbiddenKeys = ['cardNumber', 'card', 'cvv', 'cvc', 'pan', 'expiry', 'cardHolder'];
    if (raw && typeof raw === 'object' && forbiddenKeys.some((key) => key in raw)) {
      res.status(400).json({
        valid: false,
        message: 'Payment card details must never be transmitted or stored.',
      });
      return;
    }
    const parsed = invoiceInputSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        valid: false,
        errors: formatZodError(parsed.error),
        message: parsed.error.issues[0]?.message || 'Invoice validation failed',
      });
      return;
    }
    res.json({ valid: true, data: parsed.data });
  });
  app.post('/api/validate/subscription', createValidationRoute(subscriptionInputSchema));
  app.post('/api/validate/update-request', createValidationRoute(updateRequestInputSchema));
  app.post('/api/validate/settings', createValidationRoute(agencySettingsInputSchema));

  app.post('/api/templates/generate-preview', (req: Request, res: Response) => {
    const parsed = previewRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        valid: false,
        errors: formatZodError(parsed.error),
        message: 'Invalid template preview parameters',
      });
      return;
    }
    const html = buildPreviewHtml(parsed.data);
    res.json({ html });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Agency Platform server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
