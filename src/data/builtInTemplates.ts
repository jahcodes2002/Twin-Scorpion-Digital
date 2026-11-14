import type { TemplateCategory } from '../shared/validation.ts';

export interface BuiltInTemplateSeed {
  id: string;
  name: string;
  category: TemplateCategory;
  description: string;
  thumbnailUrl: string;
  demoHeadline: string;
  demoSubheadline: string;
  primaryColor: string;
  features: string[];
}

export const BUILT_IN_TEMPLATES: BuiltInTemplateSeed[] = [
  {
    id: 'tpl_barbershop_heritage',
    name: 'Heritage & Blade',
    category: 'barbershops',
    description: 'Editorial dark-wood grooming storefront featuring instant barber booking, service menus, and walk-in wait status.',
    thumbnailUrl: '/src/assets/images/template_barbershop_1794626291806.jpg',
    demoHeadline: 'Precision cuts and straight-razor craft in the heart of town.',
    demoSubheadline: 'Reserve your chair online in 30 seconds, view master barber schedules, and explore grooming memberships.',
    primaryColor: '#B45309',
    features: ['Online Chair Booking', 'Service & Beard Menu', 'Barber Roster Profiles', 'Mobile Tap-to-Call'],
  },
  {
    id: 'tpl_restaurant_bistro',
    name: 'Table & Ember',
    category: 'restaurants',
    description: 'Warm hospitality layout built for independent restaurants, bistros, and cafes with interactive menus and table reservations.',
    thumbnailUrl: '/src/assets/images/template_restaurant_1794626293889.jpg',
    demoHeadline: 'Seasonal wood-fired dining and neighborhood cellar pairings.',
    demoSubheadline: 'Browse tonight’s tasting menu, book private dining tables, or place direct pickup orders without third-party fees.',
    primaryColor: '#9A3412',
    features: ['Digital Dinner & Drink Menu', 'Table Reservation Flow', 'Private Events Inquiry', 'Hours & Parking Map'],
  },
  {
    id: 'tpl_cleaning_pristine',
    name: 'Lumen Clean Co.',
    category: 'cleaning',
    description: 'High-trust residential and commercial cleaning template with instant room-count estimate calculator and recurring plans.',
    thumbnailUrl: '/src/assets/images/template_cleaning_1794626292991.jpg',
    demoHeadline: 'Spotless homes and offices delivered on your exact schedule.',
    demoSubheadline: 'Insured, background-checked teams using non-toxic botanical supplies with a 24-hour satisfaction guarantee.',
    primaryColor: '#0F766E',
    features: ['Instant Quote Estimator', 'Checklist Breakdown', 'Recurring Plan Selector', 'Verified Client Reviews'],
  },
  {
    id: 'tpl_auto_precision',
    name: 'Apex Bay Automotive',
    category: 'auto_repair',
    description: 'Clean diagnostic and mechanical service portal with bay scheduling, warranty highlights, and inspection transparency.',
    thumbnailUrl: '/src/assets/images/template_auto_repair_1794626293408.jpg',
    demoHeadline: 'Factory-grade diagnostics and honest mechanical repair.',
    demoSubheadline: 'ASE-certified technicians, digital photo inspection reports sent to your phone, and 36-month parts warranty.',
    primaryColor: '#1D4ED8',
    features: ['Service Bay Scheduler', 'Digital Inspection Preview', 'Make & Model Coverage', '3-Year Warranty Badge'],
  },
  {
    id: 'tpl_salon_atelier',
    name: 'Lumiere Studio',
    category: 'salons',
    description: 'Refined salon and spa showcase highlighting color specialists, treatment pricing tiers, and seamless appointment booking.',
    thumbnailUrl: '/src/assets/images/template_salon_1794626292954.jpg',
    demoHeadline: 'Effortless color, tailored cuts, and restorative botanical care.',
    demoSubheadline: 'Meet our senior stylists, explore transparent tier pricing, and reserve your next studio session online.',
    primaryColor: '#7C3AED',
    features: ['Stylist Portfolio Grid', 'Tiered Treatment Menu', 'Gift Card Checkout', 'Consultation Intake Form'],
  },
  {
    id: 'tpl_small_business_arcus',
    name: 'Arcus Local Pro',
    category: 'small_business',
    description: 'Versatile local business foundation suited for consultants, contractors, clinics, and neighborhood retail storefronts.',
    thumbnailUrl: '/src/assets/images/template_small_business_1794626293848.jpg',
    demoHeadline: 'Trusted local expertise built around measurable outcomes.',
    demoSubheadline: 'Clear service scopes, recent neighborhood case studies, and direct consultation scheduling in one fast storefront.',
    primaryColor: '#047857',
    features: ['Service Scope Matrix', 'Local Case Studies', 'Direct Lead Capture', 'Fast Local SEO Schema'],
  },
];
