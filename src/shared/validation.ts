import { z } from 'zod';

export const VALID_ID_REGEX = /^[a-zA-Z0-9_-]+$/;
export const ISO_DATE_REGEX = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
export const HEX_COLOR_REGEX = /^#[0-9a-fA-F]{6}$/;
export const SAFE_THUMBNAIL_URL_REGEX = /^(\/[a-zA-Z0-9_./-]+|https?:\/\/[^\s"'<>]+)$/;

export const CLIENT_STATUSES = ['lead', 'active', 'paused', 'archived'] as const;
export type ClientStatus = (typeof CLIENT_STATUSES)[number];

export const PROJECT_STATUSES = ['discovery', 'design', 'development', 'review', 'completed', 'on_hold'] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

export const TEMPLATE_CATEGORIES = ['barbershops', 'restaurants', 'cleaning', 'auto_repair', 'salons', 'small_business'] as const;
export type TemplateCategory = (typeof TEMPLATE_CATEGORIES)[number];

export const INVOICE_CATEGORIES = ['website_sale', 'maintenance', 'addon'] as const;
export type InvoiceCategory = (typeof INVOICE_CATEGORIES)[number];

export const INVOICE_STATUSES = ['draft', 'pending', 'paid', 'overdue', 'cancelled'] as const;
export type InvoiceStatus = (typeof INVOICE_STATUSES)[number];

export const SUBSCRIPTION_STATUSES = ['active', 'paused', 'cancelled', 'past_due'] as const;
export type SubscriptionStatus = (typeof SUBSCRIPTION_STATUSES)[number];

export const UPDATE_PRIORITIES = ['low', 'normal', 'urgent'] as const;
export type UpdatePriority = (typeof UPDATE_PRIORITIES)[number];

export const UPDATE_STATUSES = ['open', 'in_progress', 'completed'] as const;
export type UpdateStatus = (typeof UPDATE_STATUSES)[number];

export const CURRENCIES = ['USD', 'CAD', 'GBP', 'EUR', 'AUD'] as const;
export type CurrencyCode = (typeof CURRENCIES)[number];

export const clientInputSchema = z.object({
  businessName: z.string().trim().min(1, 'Business name is required').max(140, 'Max 140 characters'),
  industry: z.string().trim().min(1, 'Industry is required').max(80, 'Max 80 characters'),
  contactPerson: z.string().trim().min(1, 'Contact person is required').max(120, 'Max 120 characters'),
  email: z.string().trim().email('Enter a valid email address').min(3).max(200),
  phone: z.string().trim().max(40, 'Max 40 characters'),
  address: z.string().trim().max(240, 'Max 240 characters'),
  domain: z.string().trim().max(180, 'Max 180 characters'),
  notes: z.string().trim().max(2000, 'Max 2000 characters'),
  status: z.enum(CLIENT_STATUSES),
}).strict();

export const projectInputSchema = z.object({
  clientId: z.string().trim().min(1, 'Client is required').max(128).regex(VALID_ID_REGEX, 'Invalid client ID'),
  clientName: z.string().trim().min(1).max(140),
  title: z.string().trim().min(1, 'Project title is required').max(160, 'Max 160 characters'),
  websiteType: z.string().trim().min(1, 'Website type is required').max(80, 'Max 80 characters'),
  deadline: z.string().trim().regex(ISO_DATE_REGEX, 'Use YYYY-MM-DD format'),
  status: z.enum(PROJECT_STATUSES),
  budget: z.number().min(0, 'Budget must be 0 or greater').max(10000000),
  progress: z.number().min(0).max(100),
  templateId: z.string().trim().max(128),
  templateName: z.string().trim().max(120),
  liveUrl: z.string().trim().max(300),
  notes: z.string().trim().max(2000),
}).strict();

export const templateInputSchema = z.object({
  name: z.string().trim().min(1, 'Template name is required').max(120),
  category: z.enum(TEMPLATE_CATEGORIES),
  description: z.string().trim().min(1, 'Description is required').max(600),
  thumbnailUrl: z
    .string()
    .trim()
    .min(1)
    .max(500)
    .regex(SAFE_THUMBNAIL_URL_REGEX, 'Thumbnail URL must be a relative path or http(s) URL'),
  demoHeadline: z.string().trim().min(1, 'Demo headline is required').max(160),
  demoSubheadline: z.string().trim().min(1, 'Demo subheadline is required').max(300),
  primaryColor: z.string().trim().regex(HEX_COLOR_REGEX, 'Must be a valid 6-digit hex color'),
  features: z.array(z.string().trim().min(1).max(80)).max(10),
}).strict();

export const invoiceInputSchema = z.object({
  clientId: z.string().trim().min(1, 'Client is required').max(128).regex(VALID_ID_REGEX, 'Invalid client ID'),
  clientName: z.string().trim().min(1).max(140),
  projectId: z.string().trim().max(128),
  invoiceNumber: z.string().trim().min(2, 'Invoice number is required').max(40),
  category: z.enum(INVOICE_CATEGORIES),
  description: z.string().trim().min(1, 'Description is required').max(300),
  amount: z.number().min(0, 'Amount must be 0 or greater').max(10000000),
  status: z.enum(INVOICE_STATUSES),
  dueDate: z.string().trim().regex(ISO_DATE_REGEX, 'Use YYYY-MM-DD format'),
  paidDate: z.string().trim().max(10).refine((v) => v === '' || ISO_DATE_REGEX.test(v), 'Use YYYY-MM-DD format'),
}).strict();

export const subscriptionInputSchema = z.object({
  clientId: z.string().trim().min(1, 'Client is required').max(128).regex(VALID_ID_REGEX, 'Invalid client ID'),
  clientName: z.string().trim().min(1).max(140),
  planName: z.string().trim().min(1, 'Plan name is required').max(100),
  monthlyAmount: z.number().min(0, 'Amount must be 0 or greater').max(1000000),
  renewalDate: z.string().trim().regex(ISO_DATE_REGEX, 'Use YYYY-MM-DD format'),
  status: z.enum(SUBSCRIPTION_STATUSES),
  updateRequestsCount: z.number().min(0).max(100000),
  lastUpdateNote: z.string().trim().max(500),
}).strict();

export const updateRequestInputSchema = z.object({
  subscriptionId: z.string().trim().min(1).max(128).regex(VALID_ID_REGEX),
  title: z.string().trim().min(1, 'Request title is required').max(160),
  details: z.string().trim().min(1, 'Request details are required').max(1500),
  priority: z.enum(UPDATE_PRIORITIES),
  status: z.enum(UPDATE_STATUSES),
}).strict();

export const agencySettingsInputSchema = z.object({
  agencyName: z.string().trim().min(1, 'Agency name is required').max(120),
  tagline: z.string().trim().max(200),
  supportEmail: z.string().trim().max(200),
  phone: z.string().trim().max(40),
  website: z.string().trim().max(200),
  address: z.string().trim().max(240),
  accentColor: z.string().trim().regex(HEX_COLOR_REGEX, 'Must be a valid 6-digit hex color'),
  defaultCurrency: z.enum(CURRENCIES),
  invoicePrefix: z.string().trim().min(1, 'Prefix is required').max(12),
}).strict();

export type ClientInput = z.infer<typeof clientInputSchema>;
export type ProjectInput = z.infer<typeof projectInputSchema>;
export type TemplateInput = z.infer<typeof templateInputSchema>;
export type InvoiceInput = z.infer<typeof invoiceInputSchema>;
export type SubscriptionInput = z.infer<typeof subscriptionInputSchema>;
export type UpdateRequestInput = z.infer<typeof updateRequestInputSchema>;
export type AgencySettingsInput = z.infer<typeof agencySettingsInputSchema>;

export interface ClientRecord extends ClientInput {
  id: string;
  ownerId: string;
  authorizedUids?: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ProjectRecord extends ProjectInput {
  id: string;
  ownerId: string;
  authorizedUids?: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface TemplateRecord extends TemplateInput {
  id: string;
  ownerId: string;
  authorizedUids?: string[];
  isBuiltIn: boolean;
  usageCount: number;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface InvoiceRecord extends InvoiceInput {
  id: string;
  ownerId: string;
  authorizedUids?: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface SubscriptionRecord extends SubscriptionInput {
  id: string;
  ownerId: string;
  authorizedUids?: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface UpdateRequestRecord extends UpdateRequestInput {
  id: string;
  ownerId: string;
  authorizedUids?: string[];
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ActivityLogRecord {
  id: string;
  ownerId: string;
  authorizedUids?: string[];
  actorEmail: string;
  action: string;
  entityType: 'client' | 'project' | 'template' | 'invoice' | 'subscription' | 'settings' | 'auth';
  entityId: string;
  summary: string;
  createdAt?: unknown;
}

export interface AgencySettingsRecord extends AgencySettingsInput {
  id: string;
  ownerId: string;
  authorizedUids?: string[];
  updatedAt?: unknown;
}

export interface AdminRecord {
  id: string;
  uid: string;
  email: string;
  displayName: string;
  role: 'admin';
  active: boolean;
  addedBy: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}
