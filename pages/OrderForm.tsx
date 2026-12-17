import React, { useState, useEffect, useRef } from 'react';
import { useForm, useFieldArray, Controller, type FieldErrors } from 'react-hook-form';
import { useParams, useNavigate, useLocation } from 'react-router-dom';
import { FunctionsFetchError, FunctionsHttpError, FunctionsRelayError } from '@supabase/supabase-js';
import { supabase } from '../services/supabaseClient';
import { TRACK_FORM_KEY } from '../utils/trackLink';
import type { OrderFormData, Product } from '../types';
import Header from '../components/Header';
import FormSection from '../components/FormSection';
import { Input, Textarea, Checkbox, ChoiceChipGroup } from '../components/FormElements';
import MapPlaceholder from '../components/MapPlaceholder';
import DeliveryFeeEstimate from '../components/DeliveryFeeEstimate';
import { clearDraft, filesSignature, loadDraftFiles, loadDraftText, pruneDraftFiles, regularFormKey, saveDraftFiles, saveDraftText } from '../utils/formDraftStorage';
import AddressModal from '../components/AddressModal';
import { SavedAddressList, SavedChips, parseSavedDetails, type SavedAddress, type SavedDetails } from '../components/SavedChoices';
import { isPickupAddress, prefilledReceiver, sameText } from '../utils/prefill';
import { formatPhoneNumber } from '../utils/helpers';
import { Plus, Trash2, LoaderCircle } from 'lucide-react';
import {
  ImageUploadError,
  MAX_SOURCE_IMAGE_BYTES,
  prepareImage,
  SUPPORTED_IMAGE_TYPES,
  uploadPreparedImageWith,
  uploadWithConcurrency,
  uploadWithConcurrencyUsing,
  type PendingUpload,
} from '../utils/imageUpload';

const productOptions: { types: string[]; subTypes: Record<string, string[]> } = {
  types: ["1 Tier", "2 Tier", "3 Tier", "4 Tier", "Square or Rectangular", "Cupcakes & Pastries", "Other"],
  subTypes: {
    "1 Tier": ["Bento Cake (4\")", "6\" Round (4\" Thickness)", "8\" Round (4\" Thickness)", "9\" Round (4\" Thickness)", "10\" Round (4\" Thickness)", "6\" Round (5\" Thickness)", "8\" Round (5\" Thickness)", "9\" Round (5\" Thickness)", "10\" Round (5\" Thickness)", "6\" Round (6\" Thickness)", "8\" Round (6\" Thickness)", "Others"],
    "2 Tier": ["6\"x9\"", "7\"x10\"", "8\"x10\""],
    "3 Tier": ["5\"x8\"x10\"", "6\"x9\"x12\"", "7\"x10\"x14\""],
    "Square or Rectangular": ["8x12 Rectangular Cake", "10x14 Rectangular Cake", "12x16 Rectangular Cake", "8x8 Square Cake", "9x9 Square Cake", "10x10 Square Cake"],
    "Cupcakes & Pastries": ["Chocolate Cupcakes", "Vanilla Cupcakes", "Cakepops", "Brownies", "Custom Sugar Cookies", "Crinkles", "Macaroons"],
  }
};

const CAKE_FLAVORS = ['Chocolate', 'Vanilla', 'Ube'];
const BENTO_CAKE_SUBTYPE = 'Bento Cake (4")';

const supportsSingleCakeFlavor = (productType: string): boolean =>
  productType === '1 Tier' || productType === 'Square or Rectangular';

const flavorOptionsFor = (productSubType: string): string[] =>
  productSubType === BENTO_CAKE_SUBTYPE ? ['Chocolate'] : CAKE_FLAVORS;

export const formatProductDescription = (product: Pick<Product, 'productType' | 'productSubType' | 'otherProduct' | 'cakeFlavor' | 'topTierFlavor' | 'middleTierFlavor' | 'bottomTierFlavor'>): string => {
  let productDescription = product.productType;
  if (product.productType === 'Other') {
    productDescription = product.otherProduct;
  } else if (product.productSubType) {
    productDescription = product.productSubType === 'Others'
      ? product.otherProduct || product.productType
      : product.productSubType;
  }

  const flavorDescription = supportsSingleCakeFlavor(product.productType)
    ? product.cakeFlavor
    : product.productType === '2 Tier'
      ? `Top Tier: ${product.topTierFlavor}, Bottom Tier: ${product.bottomTierFlavor}`
      : product.productType === '3 Tier'
        ? `Top Tier: ${product.topTierFlavor}, Middle Tier: ${product.middleTierFlavor}, Bottom Tier: ${product.bottomTierFlavor}`
        : '';

  return [productDescription, flavorDescription].filter(Boolean).join(' ');
};

/**
 * The AI picks sizes from the shop's price list, which names some of them differently from this
 * form's menu: 6"9" (2 tier), "… Fondant", "2oz Vanilla Cupcakes", "8x12 (3" thickness)". Turn those
 * into the form's option, and return what the menu can't hold (fondant, thickness) as a note for the
 * cake's details, so the customer sees the right size instead of "Other".
 */
export const sizeAlias = (sizeStr: string): { size: string; notes: string[] } => {
  let size = sizeStr.trim();
  const notes: string[] = [];
  if (/\s+fondant$/i.test(size)) {
    size = size.replace(/\s+fondant$/i, '').trim();
    notes.push('Fondant');
  }
  // 2 and 3 tiers: 6"9" → 6"x9", 6"9"12" → 6"x9"x12"
  size = size.replace(/(\d+)"(?=\d)/g, '$1"x');
  // Cupcakes: "2oz Vanilla Cupcakes" → "Vanilla Cupcakes"
  size = size.replace(/^\d+\s*oz\s+/i, '');
  // Square and rectangular: "8x12 (3" thickness)" → "8x12 Rectangular Cake" (+ the thickness as a note)
  const flat = /^(\d+)\s*x\s*(\d+)\s*\((\d+)"\s*thickness\)$/i.exec(size);
  if (flat) {
    const [, w, h, thickness] = flat;
    size = `${w}x${h} ${w === h ? 'Square' : 'Rectangular'} Cake`;
    notes.push(`${thickness}" thickness`);
  }
  return { size, notes };
};

const mapProductSize = (sizeStr: string) => {
  if (!sizeStr || sizeStr === 'N/A') return { type: '', subType: '', other: '', notes: [] as string[] };

  const normalize = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const find = (value: string) => {
    for (const [type, subs] of Object.entries(productOptions.subTypes)) {
      const found = subs.find(s => normalize(s) === normalize(value));
      if (found) return { type, subType: found };
    }
    return null;
  };

  const exact = find(sizeStr);
  if (exact) return { ...exact, other: '', notes: [] as string[] };
  const alias = sizeAlias(sizeStr);
  const aliased = find(alias.size);
  if (aliased) return { ...aliased, other: '', notes: alias.notes };

  return { type: 'Other', subType: '', other: sizeStr, notes: [] as string[] };
};

/** Adds lines to a cake's details unless they are already mentioned there. */
const withNotes = (details: string, notes: string[]): string =>
  notes.reduce((text, note) => (
    !note || text.toLowerCase().includes(note.toLowerCase()) ? text : (text.trim() ? `${text.trim()}\n${note}` : note)
  ), details);

export const getPrefilledTime = (data: Record<string, unknown>): string => {
  const time = typeof data.TimeEvent === 'string' ? data.TimeEvent.substring(0, 5) : '';
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return '';
  const metadata = data.messenger_prefill as { eventTime?: unknown } | null;
  return time === '00:00' && metadata?.eventTime !== '00:00' ? '' : time;
};

export const prefilledQuantity = (value: unknown, messenger: boolean): number => {
  const number = value === null || value === undefined || value === '' ? NaN : Number(value);
  return Number.isInteger(number) && number > 0 ? number : messenger ? NaN : 1;
};

// Keep the legacy PRE fields authoritative; structured metadata supplements flavors only.
export const mapPreOrderProducts = (data: Record<string, unknown>): Product[] => {
  const metadata = data.messenger_prefill as { products?: Record<string, unknown>[] } | null;
  const structured = Array.isArray(metadata?.products) ? metadata.products : [];
  const text = (value: unknown): string => typeof value === 'string' ? value : '';
  const images = (value: unknown): string[] => {
    if (Array.isArray(value)) return value.filter((item): item is string => typeof item === 'string' && Boolean(item));
    if (typeof value !== 'string' || !value.trim()) return [];
    try {
      const parsed: unknown = JSON.parse(value);
      if (Array.isArray(parsed)) return images(parsed);
    } catch { /* Legacy pic columns also contain plain URLs. */ }
    return [value];
  };
  const flavor = (value: unknown): string => CAKE_FLAVORS.find(option => option.toLowerCase() === text(value).trim().toLowerCase()) || '';
  const products: Product[] = [];
  for (let i = 1; i <= 3; i++) {
    const size = text(data[`Product${i}`] || data[`product${i}`]);
    const details = text(data[`details${i}`]);
    const message = text(data[`Message${i}`] || data[`message${i}`]);
    const existingImages = images(i === 1 ? data.cakeimages : data[`pic${i}`]);
    const extra = structured[i - 1];
    if ((!size || size === 'N/A') && !existingImages.length && !details && !message && !extra) continue;
    const { type, subType, other, notes } = mapProductSize(size);
    // "Other" products have no flavor field, so a flavor the AI found goes into the details instead of being lost.
    const otherFlavor = type === 'Other' && flavor(extra?.flavor) ? [`Flavor: ${flavor(extra?.flavor)}`] : [];
    // Keep gaps so Product3 images cannot silently become Product2 images on submission.
    while (products.length < i - 1) products.push(emptyPreProduct());
    products.push({
      productType: type, productSubType: subType, otherProduct: other,
      cakeFlavor: subType === BENTO_CAKE_SUBTYPE ? 'Chocolate' : flavor(extra?.flavor),
      topTierFlavor: flavor(extra?.topTierFlavor), middleTierFlavor: flavor(extra?.middleTierFlavor),
      bottomTierFlavor: flavor(extra?.bottomTierFlavor),
      message, details: withNotes(details, [...notes, ...otherFlavor]), quantity: prefilledQuantity(data[`quantity${i}`] ?? data[`qty${i}`], Boolean(metadata)),
      candle: text(i === 1 ? data.Candle : data[`candle${i}`] ?? data[`Candle${i}`]), images: [], preExistingImages: existingImages,
    });
  }
  return products.length ? products : [emptyPreProduct()];
};

const emptyPreProduct = (): Product => ({
  productType: '', productSubType: '', otherProduct: '', cakeFlavor: '', topTierFlavor: '',
  middleTierFlavor: '', bottomTierFlavor: '', message: '', details: '', quantity: 1, candle: '', images: [],
});

// QR payment images to show per selected option
const PAYMENT_QR_MAP: Record<string, string> = {
  'GCash': 'https://congofivupobtfudnhni.supabase.co/storage/v1/object/public/files/paymentoptions/cakesandmemories-gcash.webp',
  'Maya': 'https://congofivupobtfudnhni.supabase.co/storage/v1/object/public/files/paymentoptions/cakesandmemories-maya.webp',
  'GoTyme': 'https://congofivupobtfudnhni.supabase.co/storage/v1/object/public/files/paymentoptions/cakesandmemories-gotyme.webp',
  'BPI Bank Transfer': 'https://congofivupobtfudnhni.supabase.co/storage/v1/object/public/files/paymentoptions/cakesandmemories-bpi.webp',
  'Unionbank': 'https://congofivupobtfudnhni.supabase.co/storage/v1/object/public/files/paymentoptions/cakesandmemories-unionbank.webp',
  'Metrobank': 'https://congofivupobtfudnhni.supabase.co/storage/v1/object/public/files/paymentoptions/cakesandmemories-metrobank.webp',
};

// Account numbers as text under the QR, for customers who cannot scan it (Messenger, 2026-11/12).
// Only numbers staff already send in chat. Add the others here when known.
const PAYMENT_ACCOUNT_TEXT: Record<string, { name: string; number: string }> = {
  'GCash': { name: 'Rawan C.', number: '0917 625 2875' },
};

const PAYMENT_OPTIONS = ["GCash", "Maya", "GoTyme", "BPI Bank Transfer", "Unionbank", "Metrobank", "Credit Card", "Store Payment"];

type SubmissionStage = 'idle' | 'validating' | 'preparing' | 'uploading' | 'saving' | 'payment' | 'complete';

type VisibleSubmissionError = {
  code: string;
  message: string;
  attemptId: string;
};

type SignedUploadTarget = {
  kind: 'product' | 'payment_screenshot';
  bucket: string;
  path: string;
  token: string;
  publicUrl: string;
  contentType: string;
};

type ServerSubmissionResponse = {
  kind: 'order_created' | 'payment_required' | 'retryable_error';
  attemptId: string;
  orderNumber?: string | null;
  paymentUrl?: string;
  code?: string;
  message?: string;
};

const SUBMISSION_STAGE_LABELS: Record<SubmissionStage, string> = {
  idle: '',
  validating: 'Validating details…',
  preparing: 'Preparing images…',
  uploading: 'Uploading images…',
  saving: 'Saving order…',
  payment: 'Creating payment…',
  complete: 'Order created',
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SERVER_OWNED_SUBMISSION = import.meta.env.VITE_ORDER_SUBMISSION_API === 'server';
export function retainedSubmissionId(key: string): string {
  try {
    const existing = sessionStorage.getItem(key);
    if (isUuid(existing)) return existing;
    const id = crypto.randomUUID(); sessionStorage.setItem(key, id); return id;
  } catch { return crypto.randomUUID(); }
}

async function customerOrderStatus(capability: string) {
  const { data, error } = await supabase.rpc('order_customer_status', { p_capability: capability });
  if (error) return { data: null, error };
  if (data?.kind === 'payment_pending') {
    if (data.paymentUrl) window.location.assign(data.paymentUrl);
    throw new Error('A card payment is already in progress. Resume the existing payment link or ask staff to reconcile it.');
  }
  return { data: data?.kind === 'completed' ? { order_number_text: data.orderNumber } : null, error: null };
}

export function staffPreviewRequest(search: string): { active: boolean; url?: string; error?: string } {
  const params = new URLSearchParams(search);
  const names = ['previewSession', 'previewRevision', 'previewHash', 'previewExpires', 'previewToken'];
  const present = [...params.keys()].filter(key => key.startsWith('preview'));
  if (!present.length) return { active: false };
  const invalid = { active: true, error: 'This staff preview link is incomplete or invalid. Generate a new preview from the staff dashboard.' };
  if (present.some(key => !names.includes(key)) || names.some(key => params.getAll(key).length !== 1)) return invalid;
  const session = params.get('previewSession')!, revision = params.get('previewRevision')!, hash = params.get('previewHash')!;
  const expires = params.get('previewExpires')!, token = params.get('previewToken')!;
  if (!isUuid(session) || !/^[1-9]\d*$/.test(revision) || !Number.isSafeInteger(Number(revision)) ||
      !/^[a-f0-9]{64}$/i.test(hash) || !/^[a-f0-9]{64}$/i.test(token) || !/^\d+$/.test(expires) || !Number.isSafeInteger(Number(expires))) return invalid;
  if (Number(expires) <= Math.floor(Date.now() / 1000)) return { active: true, error: 'This staff preview link has expired. Generate a new preview from the staff dashboard.' };
  const url = new URL('https://production.cakesandmemories.com/api/messenger-preview');
  for (const [key, value] of Object.entries({ session, revision, hash, expires, token })) url.searchParams.set(key, value);
  return { active: true, url: url.toString() };
}

const SUBMISSION_NETWORK_TIMEOUT_MS = 30_000;

export const isUuid = (value: string | null | undefined): value is string =>
  Boolean(value && UUID_PATTERN.test(value.trim()));

class SubmissionTimeoutError extends Error {
  readonly stage: string;

  constructor(stage: string) {
    super(`${stage} took too long.`);
    this.name = 'SubmissionTimeoutError';
    this.stage = stage;
  }
}

const withSubmissionTimeout = async <T,>(
  operation: PromiseLike<T>,
  stage: string,
): Promise<T> => {
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(
      () => reject(new SubmissionTimeoutError(stage)),
      SUBMISSION_NETWORK_TIMEOUT_MS,
    );
  });

  try {
    return await Promise.race([Promise.resolve(operation), timeout]);
  } finally {
    if (timeoutId) clearTimeout(timeoutId);
  }
};

const runInBackground = (operation: PromiseLike<unknown>) => {
  void Promise.resolve(operation).catch(() => undefined);
};

/**
 * Today in the shop's time zone (YYYY-MM-DD). The phone's own date is wrong for customers abroad
 * ordering for family in Cebu, and a UTC date is still yesterday before 8 AM in Manila.
 */
export const getLocalDateInputValue = (now: Date = new Date()): string =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Manila', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);

const collectErrorEntries = (
  errors: FieldErrors<OrderFormData>,
  prefix = '',
): Array<{ path: string; message: string }> => {
  const entries: Array<{ path: string; message: string }> = [];

  Object.entries(errors).forEach(([key, value]) => {
    if (!value) return;
    const path = prefix ? `${prefix}.${key}` : key;
    if ('message' in value && typeof value.message === 'string') {
      entries.push({ path, message: value.message });
      return;
    }
    if (typeof value === 'object') {
      entries.push(...collectErrorEntries(value as FieldErrors<OrderFormData>, path));
    }
  });

  return entries;
};

const fieldAnchorId = (path: string): string => {
  if (path === 'address') return 'address-display';
  if (path === 'deliveryMethod' || path === 'paymentOption') return path;
  const match = path.match(/^products\.(\d+)\.(productType|productSubType|cakeFlavor|topTierFlavor|middleTierFlavor|bottomTierFlavor)$/);
  if (match) return `products-${match[1]}-${match[2]}`;
  return path;
};

const customerSafeError = async (error: unknown): Promise<{ code: string; message: string }> => {
  if (error instanceof ImageUploadError) {
    return { code: error.code, message: error.message };
  }

  if (error instanceof SubmissionTimeoutError) {
    return {
      code: `${error.stage.toLowerCase().replace(/\s+/g, '_')}_timeout`,
      message: `${error.stage} took too long. Please check your connection and try again.`,
    };
  }

  if (error instanceof FunctionsHttpError) {
    const responseBody = await error.context.json().catch(() => null) as { code?: string; message?: string } | null;
    return {
      code: responseBody?.code || 'payment_service_error',
      message: responseBody?.message || 'The payment service could not complete this request. Please try again.',
    };
  }

  if (error instanceof FunctionsFetchError || error instanceof FunctionsRelayError) {
    return {
      code: 'payment_service_unavailable',
      message: 'The payment service is temporarily unavailable. Please check your connection and try again.',
    };
  }

  return {
    code: 'order_submission_failed',
    message: 'We could not save your order. Your details are still here—please try again.',
  };
};

const sanitizePathPart = (fileName: string): string =>
  fileName
    .toLowerCase()
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40) || 'image';

const validateSelectedImage = (file: File): string | null => {
  if (!SUPPORTED_IMAGE_TYPES.includes(file.type as typeof SUPPORTED_IMAGE_TYPES[number])) {
    return `${file.name} is not supported. Please choose a JPG, PNG, or WebP image.`;
  }
  if (file.size > MAX_SOURCE_IMAGE_BYTES) return `${file.name} is larger than the 20 MB upload limit.`;
  return null;
};

/** A photo from the chat. If it can't load, say so instead of showing a broken image. */
export const PrefilledPhoto = ({ url, index }: { url: string; index: number }): React.JSX.Element => {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <div role="img" aria-label={`Photo ${index + 1} couldn't load`} className="w-full h-full flex items-center justify-center rounded-xl border border-dashed border-gray-300 bg-gray-50 p-1 text-center text-[9px] leading-tight text-gray-500">
        Photo couldn&apos;t load. Remove it and upload it again.
      </div>
    );
  }
  return (
    <img
      src={url}
      alt={`Existing ${index + 1}`}
      onError={() => setFailed(true)}
      className="w-full h-full object-cover rounded-xl border border-gray-300 opacity-80"
    />
  );
};

const OrderForm = (): React.JSX.Element => {
  const { subscriberId, facebookU } = useParams<{ subscriberId?: string; numProducts?: string; facebookU?: string }>();
  const normalizedFacebookU = isUuid(facebookU) ? facebookU.trim() : null;
  // The thank-you page finds this form's "Track your cake" link with it, also after a card payment return.
  useEffect(() => {
    if (!normalizedFacebookU) return;
    try { sessionStorage.setItem(TRACK_FORM_KEY, normalizedFacebookU); } catch { /* The link is optional. */ }
  }, [normalizedFacebookU]);
  const location = useLocation();
  const preview = staffPreviewRequest(location.search);
  const isPreview = preview.active;
  const [previewReady, setPreviewReady] = useState(false);
  const [loadedPreviewSearch, setLoadedPreviewSearch] = useState('');
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewReasons, setPreviewReasons] = useState<string[]>([]);
  const [previewProcessing, setPreviewProcessing] = useState(false);
  const routeSubscriberId = (
    subscriberId && subscriberId !== 'default-user'
      ? subscriberId
      : facebookU && facebookU !== 'default-user' && !normalizedFacebookU
        ? facebookU
        : null
  )?.trim() || null;
  const isDefaultUser = facebookU === 'default-user' || subscriberId === 'default-user' || (!facebookU && !subscriberId);
  const navigate = useNavigate();
  const [isLoading, setIsLoading] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submissionStage, setSubmissionStage] = useState<SubmissionStage>('idle');
  const [submissionError, setSubmissionError] = useState<VisibleSubmissionError | null>(null);
  const [validationErrors, setValidationErrors] = useState<Array<{ path: string; message: string }>>([]);
  const messengerDraftRef = useRef(false);
  const [prefilledTime, setPrefilledTime] = useState('');
  const [activeSubscriberId, setActiveSubscriberId] = useState<string | null>(routeSubscriberId);
  const [imagePreviews, setImagePreviews] = useState<{ [key: number]: string[] }>({});
  const [imageSelectionErrors, setImageSelectionErrors] = useState<Record<number, string>>({});
  const [paymentPreview, setPaymentPreview] = useState<string | null>(null);
  const [isAddressModalOpen, setAddressModalOpen] = useState(false);
  const [deliveryCoordinates, setDeliveryCoordinates] = useState<{ lat: number; lng: number } | null>(null);
  const [addressSource, setAddressSource] = useState<'map' | 'manual'>('manual');
  // A repeat customer's past names, numbers and addresses (Messenger drafts only).
  const [savedDetails, setSavedDetails] = useState<SavedDetails | null>(null);
  // Keep the form on this device, so a refresh does not erase it (utils/formDraftStorage.ts).
  // Personal links keep the copy on this device; the regular form only for this browser tab.
  const [regularKey] = useState(regularFormKey);
  const draftLinkKey = normalizedFacebookU || (routeSubscriberId && routeSubscriberId !== 'default-user' ? `s-${routeSubscriberId}` : regularKey);
  const [loadFinished, setLoadFinished] = useState(false);
  const [restoredFromDevice, setRestoredFromDevice] = useState(false);
  const draftReadyRef = useRef(false);
  const savedFilesSignatureRef = useRef('');
  const attemptStorageKey = `order-form-attempt:${normalizedFacebookU || routeSubscriberId || 'default-user'}`;
  const submissionIdRef = useRef(isPreview ? crypto.randomUUID() : retainedSubmissionId(attemptStorageKey));
  const submissionStageRef = useRef<SubmissionStage>('idle');
  useEffect(() => { if (!isPreview) submissionIdRef.current = retainedSubmissionId(attemptStorageKey); }, [attemptStorageKey, isPreview]);
  const addressDisplayRef = useRef<HTMLDivElement>(null);
  const imagePreviewsRef = useRef(imagePreviews);
  const paymentPreviewRef = useRef(paymentPreview);

  const updateSubmissionStage = (stage: SubmissionStage) => {
    submissionStageRef.current = stage;
    setSubmissionStage(stage);
  };

  const {
    register,
    handleSubmit,
    control,
    watch,
    getValues,
    reset,
    setValue,
    setError,
    clearErrors,
    formState: { errors },
  } = useForm<OrderFormData>({
    shouldFocusError: false,
    defaultValues: {
      facebookname: '',
      name: '',
      contact: '',
      address: '',
      deliveryMethod: 'Delivery',
      isDifferentReceiver: false,
      receiverName: '',
      receiverContact: '',
      dateEvent: '',
      timeEvent: '',
      products: [
        {
          productType: '',
          productSubType: '',
          otherProduct: '',
          cakeFlavor: '',
          topTierFlavor: '',
          middleTierFlavor: '',
          bottomTierFlavor: '',
          message: '',
          details: '',
          quantity: 1,
          candle: '',
          images: [],
        }
      ],
      paymentOption: '',
      instructions: '',
      paymentScreenshot: null,
      price: 0,
    },
  });

  const { fields, append, remove } = useFieldArray({
    control,
    name: 'products',
  });

  // Hydrate UUID pre-filled routes. A final order is authoritative even when
  // the legacy pre-order "submitted" flag drifted.
  useEffect(() => {
    let cancelled = false;

    const fetchPreFilledData = async () => {
      if (!isPreview && (!normalizedFacebookU || isDefaultUser)) { setLoadFinished(true); return; }
      setIsLoading(true);
      try {
        let data: Record<string, any> | null = null;
        if (isPreview) {
          setPreviewReady(false); setPreviewError(null);
          if (preview.error || !preview.url || !normalizedFacebookU) throw new Error(preview.error || 'This staff preview order link is invalid. Generate a new preview.');
          const response = await fetch(preview.url, { method: 'GET', cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(15_000) });
          if (!response.ok) throw new Error(response.status === 410 || response.status === 403
            ? 'This staff preview link has expired or changed. Generate a new preview from the staff dashboard.'
            : 'Staff preview is unavailable. Generate a new preview or try again.');
          const result = await response.json();
          if (!result?.draft || typeof result.draft !== 'object' || Array.isArray(result.draft) || result.draft.facebookU !== normalizedFacebookU ||
              !Array.isArray(result.reviewReasons) || result.reviewReasons.some((reason: unknown) => typeof reason !== 'string'))
            throw new Error('The staff preview does not match this order. Generate a new preview.');
          if (cancelled) return;
          data = result.draft; setPreviewReasons(result.reviewReasons); setPreviewProcessing(Boolean(result.processing));
        } else {
        const { data: submittedOrder, error: submittedOrderError } = SERVER_OWNED_SUBMISSION
          ? await customerOrderStatus(normalizedFacebookU)
          : await supabase.rpc('order_form_submitted_order', { p_facebook_u: normalizedFacebookU });

        if (submittedOrderError) throw submittedOrderError;
        if (cancelled) return;
        if (submittedOrder) {
          void clearDraft(draftLinkKey);
          navigate('/thank-you', {
            state: { orderNumber: submittedOrder.order_number_text, facebookU: normalizedFacebookU },
            replace: true,
          });
          return;
        }

        const status = SERVER_OWNED_SUBMISSION
          ? await supabase.rpc('order_customer_status', { p_capability: normalizedFacebookU }) : null;
        const { data: messengerDraft, error: messengerError } = SERVER_OWNED_SUBMISSION
          ? { data: status?.data?.draft, error: status?.error }
          : await supabase.rpc('messenger_customer_draft', { p_facebook_u: normalizedFacebookU });
        if (messengerError) throw messengerError;
        data = messengerDraft;
        if (!data && !SERVER_OWNED_SUBMISSION) {
          const legacy = await supabase.rpc('order_form_legacy_draft', { p_facebook_u: normalizedFacebookU });
          if (legacy.error) throw legacy.error;
          data = legacy.data;
        }
        if (!data && SERVER_OWNED_SUBMISSION) throw new Error('This order link is unavailable. Ask staff for a new link.');
        }
        messengerDraftRef.current = Boolean(data?.messenger_prefill);
        if (cancelled) return;
        if (data) {
          if (data.submitted && !isPreview) {
            setSubmissionError({
              code: 'unfinished_order_recovered',
              message: 'We found an unfinished order attempt. Your details have been restored so you can safely continue.',
              attemptId: submissionIdRef.current,
            });
          }
          const mappedProducts = mapPreOrderProducts(data);

          setValue('facebookname', data.facebookname || '');
          setValue('name', data.Name || '');
          setValue('contact', data.contact || '');
          const pickupDraft = isPickupAddress(data.Addres);
          // A pickup draft keeps the address box empty, so switching to Delivery asks for a real address
          // instead of sending "PICKUP - Cakes and Memories Treehouse" as the delivery address.
          setValue('address', pickupDraft ? '' : data.Addres || '');
          const latitude = Number(data.latitude);
          const longitude = Number(data.longitude);
          if (
            Number.isFinite(latitude) &&
            Number.isFinite(longitude) &&
            !(latitude === 0 && longitude === 0)
          ) {
            setDeliveryCoordinates({ lat: latitude, lng: longitude });
            setAddressSource('map');
          } else {
            setDeliveryCoordinates(null);
            setAddressSource('manual');
          }
          setValue('dateEvent', data.DateEvent || '');
          const validTime = getPrefilledTime(data);
          setPrefilledTime(validTime);
          setValue('timeEvent', validTime);
          setValue('paymentOption', data.paymentOption || '');
          setValue('instructions', data.Comment || '');
          setValue('price', data.totalorderprice || data.price || data.Price || data.paymentamount || 0);
          setValue('products', mappedProducts);
          
          if (data.subscriberid) {
            setActiveSubscriberId(String(data.subscriberid).trim());
          } else if (!isPreview) {
            // Fallback: Check aichatassistant table using the UUID
            const { data: chatSubscriberId } = await supabase
              .rpc('order_form_subscriber', { p_facebook_u: normalizedFacebookU });

            if (!cancelled && chatSubscriberId) {
              const trimmedId = String(chatSubscriberId).trim();
              setActiveSubscriberId(trimmedId);
            }
          }

          // PRE's legacy orderNumber column stores the receipt image URL.
          // Retain the URL rather than trying to populate a browser File input.
          let savedReceipt = '';
          if (typeof data.orderNumber === 'string') {
            try {
              const receiptUrl = new URL(data.orderNumber);
              if (receiptUrl.protocol === 'https:') savedReceipt = receiptUrl.href;
            } catch { /* An order identifier is not an image URL. */ }
          }
          setValue('preExistingPaymentScreenshot', savedReceipt);

          if (pickupDraft) {
            setValue('deliveryMethod', 'Pickup at Treehouse');
          } else {
            setValue('deliveryMethod', 'Delivery');
            // A different receiver from the chat (for example a surprise cake) is shown, not lost.
            const receiver = prefilledReceiver(data);
            if (receiver) {
              setValue('isDifferentReceiver', true);
              setValue('receiverName', receiver.name);
              setValue('receiverContact', formatPhoneNumber(receiver.contact));
            }
          }

          // Repeat customer: offer their saved details. Never blocks the form.
          if (!isPreview && messengerDraftRef.current && normalizedFacebookU) {
            try {
              const { data: savedData, error: savedError } = await supabase
                .rpc('order_form_saved_details', { p_facebook_u: normalizedFacebookU });
              const saved = savedError ? null : parseSavedDetails(savedData);
              if (!cancelled && saved) {
                setSavedDetails(saved);
                // Fill a blank name and number with the newest saved ones. The address stays the customer's choice.
                // The chat AI usually copies the Facebook name (often a nickname); a name from a past order is better.
                const prefilledName = String(data.Name || '').trim();
                if ((!prefilledName || sameText(prefilledName, data.facebookname)) && saved.names[0]) {
                  setValue('name', saved.names[0]);
                }
                if (!String(data.contact || '').trim() && saved.phones[0]) {
                  setValue('contact', formatPhoneNumber(saved.phones[0]));
                }
              }
            } catch (savedLoadError) {
              console.warn('Saved details are unavailable', savedLoadError);
            }
          }
        }
        if (isPreview && !cancelled) { setLoadedPreviewSearch(location.search); setPreviewReady(true); }
      } catch (err) {
        if (!cancelled) {
          if (isPreview) {
            setPreviewError(err instanceof Error ? err.message : 'Staff preview is unavailable. Generate a new preview.');
            return;
          }
          setSubmissionError({
            code: 'prefill_load_failed',
            message: 'We could not load the saved order details. Please refresh and try again.',
            attemptId: submissionIdRef.current,
          });
        }
      } finally {
        if (!cancelled) { setIsLoading(false); setLoadFinished(true); }
      }
    };

    fetchPreFilledData();
    return () => {
      cancelled = true;
    };
  }, [normalizedFacebookU, isDefaultUser, navigate, setValue, isPreview, location.search]);

  // Effect to clean up object URLs on unmount
  useEffect(() => {
    imagePreviewsRef.current = imagePreviews;
  }, [imagePreviews]);

  useEffect(() => {
    paymentPreviewRef.current = paymentPreview;
  }, [paymentPreview]);

  useEffect(() => {
    return () => {
      Object.values(imagePreviewsRef.current).forEach((urls: string[]) => urls.forEach(URL.revokeObjectURL));
      if (paymentPreviewRef.current) {
        URL.revokeObjectURL(paymentPreviewRef.current);
      }
    };
  }, []);

  // After the order link has loaded, put back what the customer entered on this device before a refresh.
  useEffect(() => {
    if (!loadFinished || isPreview || draftReadyRef.current) return;
    let cancelled = false;
    (async () => {
      void pruneDraftFiles();
      const saved = loadDraftText(draftLinkKey);
      if (saved) {
        const files = await loadDraftFiles(draftLinkKey);
        if (cancelled) return;
        const current = getValues();
        const savedProducts = Array.isArray(saved.values.products) ? saved.values.products as Array<Record<string, unknown>> : current.products;
        const products = savedProducts.map((product, index) => ({
          ...(current.products[index] ?? current.products[0]),
          ...product,
          images: files?.products[index] ?? [],
        })) as Product[];
        let paymentScreenshot: FileList | null = null;
        if (files?.payment) {
          if (typeof DataTransfer !== 'undefined') {
            const transfer = new DataTransfer();
            transfer.items.add(files.payment);
            paymentScreenshot = transfer.files;
          } else {
            paymentScreenshot = [files.payment] as unknown as FileList;
          }
        }
        reset({ ...current, ...(saved.values as Partial<OrderFormData>), products, paymentScreenshot });
        setDeliveryCoordinates(saved.deliveryCoordinates);
        setAddressSource(saved.addressSource === 'map' ? 'map' : 'manual');
        setImagePreviews(Object.fromEntries(products
          .map((product, index) => [index, (product.images || []).map((file) => URL.createObjectURL(file))] as const)
          .filter(([, urls]) => urls.length > 0)));
        if (files?.payment) setPaymentPreview(URL.createObjectURL(files.payment));
        savedFilesSignatureRef.current = files ? filesSignature(files) : '';
        setRestoredFromDevice(true);
      }
      draftReadyRef.current = true;
    })();
    return () => { cancelled = true; };
  }, [draftLinkKey, getValues, isPreview, loadFinished, reset]);

  // Save on this device while the customer types (text in localStorage, photos in IndexedDB).
  const saveTimerRef = useRef<number | undefined>(undefined);
  const deliveryCoordinatesRef = useRef(deliveryCoordinates);
  const addressSourceRef = useRef(addressSource);
  const scheduleDraftSave = React.useCallback(() => {
    if (!draftReadyRef.current || isPreview) return;
    window.clearTimeout(saveTimerRef.current);
    saveTimerRef.current = window.setTimeout(() => {
      const values = getValues();
      const { paymentScreenshot, ...rest } = values;
      const products = (values.products || []).map(({ images, ...product }) => product);
      saveDraftText(draftLinkKey, {
        values: { ...rest, products },
        deliveryCoordinates: deliveryCoordinatesRef.current,
        addressSource: addressSourceRef.current,
      });
      const files = {
        products: (values.products || []).map((product) => [...(product.images || [])]),
        payment: paymentScreenshot?.[0] ?? null,
      };
      const signature = filesSignature(files);
      if (signature !== savedFilesSignatureRef.current) {
        savedFilesSignatureRef.current = signature;
        void saveDraftFiles(draftLinkKey, files);
      }
    }, 400);
  }, [draftLinkKey, getValues, isPreview]);

  useEffect(() => {
    deliveryCoordinatesRef.current = deliveryCoordinates;
    addressSourceRef.current = addressSource;
    scheduleDraftSave();
  }, [addressSource, deliveryCoordinates, scheduleDraftSave]);

  useEffect(() => {
    const subscription = watch(() => scheduleDraftSave());
    return () => { subscription.unsubscribe(); window.clearTimeout(saveTimerRef.current); };
  }, [scheduleDraftSave, watch]);

  const startOver = async () => {
    await clearDraft(draftLinkKey);
    window.location.reload();
  };

  const deliveryMethod = watch('deliveryMethod');
  const isDifferentReceiver = watch('isDifferentReceiver');
  const watchedProducts = watch('products');
  const addressValue = watch('address');
  const nameValue = watch('name');
  const contactValue = watch('contact');
  const watchPrice = watch('price');
  const watchPaymentOption = watch('paymentOption');

  useEffect(() => {
    if (deliveryMethod === 'Delivery') return;
    // Keep the address and pin so switching back to Delivery restores them;
    // submission already ignores both for pickup orders.
    setValue('isDifferentReceiver', false);
    setValue('receiverName', '');
    setValue('receiverContact', '');
    clearErrors(['address', 'receiverName', 'receiverContact']);
  }, [clearErrors, deliveryMethod, setValue]);

  useEffect(() => {
    if (isDifferentReceiver) return;
    setValue('receiverName', '');
    setValue('receiverContact', '');
    clearErrors(['receiverName', 'receiverContact']);
  }, [clearErrors, isDifferentReceiver, setValue]);

  const { onChange: paymentScreenshotOnChange, ...paymentScreenshotRegister } = register("paymentScreenshot");

  const navigateToFirstError = (path: string) => {
    if (path === 'address') {
      setAddressModalOpen(true);
      window.setTimeout(() => {
        addressDisplayRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        addressDisplayRef.current?.focus({ preventScroll: true });
      }, 0);
      return;
    }

    window.setTimeout(() => {
      const target = document.getElementById(fieldAnchorId(path));
      target?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      target?.focus({ preventScroll: true });
    }, 0);
  };

  const onInvalid = (invalidErrors: FieldErrors<OrderFormData>) => {
    const entries = collectErrorEntries(invalidErrors);
    setValidationErrors(entries);
    setSubmissionError(null);
    updateSubmissionStage('idle');
    setIsSubmitting(false);
    if (entries[0]) navigateToFirstError(entries[0].path);
  };

  const removeProduct = (indexToRemove: number) => {
    (imagePreviews[indexToRemove] || []).forEach(URL.revokeObjectURL);
    setImagePreviews((current) => Object.fromEntries(
      Object.entries(current)
        .filter(([index]) => Number(index) !== indexToRemove)
        .map(([index, urls]) => [
          Number(index) > indexToRemove ? Number(index) - 1 : Number(index),
          urls,
        ]),
    ));
    setImageSelectionErrors((current) => Object.fromEntries(
      Object.entries(current)
        .filter(([index]) => Number(index) !== indexToRemove)
        .map(([index, message]) => [
          Number(index) > indexToRemove ? Number(index) - 1 : Number(index),
          message,
        ]),
    ));
    remove(indexToRemove);
  };

  const onSubmit = async (data: OrderFormData) => {
    if (isPreview) return;
    const submissionId = submissionIdRef.current;
    setIsSubmitting(true);
    setValidationErrors([]);
    setSubmissionError(null);
    updateSubmissionStage('validating');
    try {
      if (normalizedFacebookU) {
        const { data: existingOrder, error: existingOrderError } = await withSubmissionTimeout(
          SERVER_OWNED_SUBMISSION ? customerOrderStatus(normalizedFacebookU) : supabase
            .rpc('order_form_submitted_order', { p_facebook_u: normalizedFacebookU }),
          'Checking existing order',
        );

        if (existingOrderError) throw existingOrderError;
        if (existingOrder) {
          updateSubmissionStage('complete');
          void clearDraft(draftLinkKey);
          navigate('/thank-you', {
            state: { orderNumber: existingOrder.order_number_text, facebookU: normalizedFacebookU },
            replace: true,
          });
          return;
        }
      }

      const paymentScreenshotFile = data.paymentScreenshot?.[0];
      const uploads: Array<PendingUpload & { kind: 'payment' | 'product'; productIndex?: number }> = [];

      if (paymentScreenshotFile) {
        uploads.push({
          file: paymentScreenshotFile,
          label: 'Payment screenshot',
          path: '',
          kind: 'payment',
        });
      }

      data.products.forEach((product, productIndex) => {
        (product.images || []).forEach((file, imageIndex) => {
          uploads.push({
            file,
            label: `Product ${productIndex + 1} image ${imageIndex + 1}`,
            path: '',
            kind: 'product',
            productIndex,
          });
        });
      });

      updateSubmissionStage('preparing');
      const preparedUploads = new Array<typeof uploads[number]>(uploads.length);
      let nextPreparationIndex = 0;
      const prepareWorker = async () => {
        while (nextPreparationIndex < uploads.length) {
          const index = nextPreparationIndex;
          nextPreparationIndex += 1;
          const upload = uploads[index];
          const preparedFile = await prepareImage(upload.file);
          const extension = preparedFile.name.split('.').pop() || 'jpg';
          const slot = upload.kind === 'payment'
            ? 'payment'
            : `product-${(upload.productIndex ?? 0) + 1}-${index + 1}`;
          preparedUploads[index] = {
            ...upload,
            file: preparedFile,
            path: `order-form/${submissionId}/${slot}-${sanitizePathPart(upload.file.name)}.${extension}`,
          };
        }
      };

      await Promise.all(
        Array.from({ length: Math.min(3, uploads.length) }, () => prepareWorker()),
      );

      updateSubmissionStage('uploading');
      let uploadsReady = preparedUploads;
      let assetReferences: Array<{
        bucket: string;
        path: string;
        kind: 'product' | 'payment_screenshot';
      }> = [];
      let uploadedUrls: string[];

      if (SERVER_OWNED_SUBMISSION && preparedUploads.length > 0) {
        const { data: uploadInitialization, error: uploadInitializationError } = await withSubmissionTimeout(
          supabase.functions.invoke('initialize-order-upload', {
            body: {
              submissionId,
              files: preparedUploads.map((upload) => ({
                kind: upload.kind === 'payment' ? 'payment_screenshot' : 'product',
                contentType: upload.file.type,
                size: upload.file.size,
              })),
            },
          }),
          'Initializing uploads',
        );

        if (uploadInitializationError) throw uploadInitializationError;
        const signedTargets = (
          uploadInitialization as { uploads?: SignedUploadTarget[] } | null
        )?.uploads;
        if (!signedTargets || signedTargets.length !== preparedUploads.length) {
          throw new FunctionsRelayError('The upload service returned an incomplete response.');
        }

        uploadsReady = preparedUploads.map((upload, index) => ({
          ...upload,
          path: signedTargets[index].path,
        }));
        assetReferences = signedTargets.map((target) => ({
          bucket: target.bucket,
          path: target.path,
          kind: target.kind,
        }));
        const signedTargetByPath = new Map(
          signedTargets.map((target) => [target.path, target]),
        );

        uploadedUrls = await uploadWithConcurrencyUsing(
          uploadsReady,
          (upload) => uploadPreparedImageWith(upload, async (currentUpload) => {
            const target = signedTargetByPath.get(currentUpload.path);
            if (!target) throw new Error('Signed upload target is missing.');

            const { error } = await supabase.storage
              .from(target.bucket)
              .uploadToSignedUrl(target.path, target.token, currentUpload.file, {
                cacheControl: '3600',
                contentType: currentUpload.file.type,
              });
            if (error) throw error;
            return target.publicUrl;
          }),
        );
      } else {
        uploadedUrls = await uploadWithConcurrency(preparedUploads);
      }

      let paymentScreenshotUrl: string | null = data.preExistingPaymentScreenshot || null;
      const productImageUrls = data.products.map((product) => [...(product.preExistingImages || [])]);

      uploadsReady.forEach((upload, index) => {
        if (upload.kind === 'payment') {
          paymentScreenshotUrl = uploadedUrls[index];
        } else if (typeof upload.productIndex === 'number') {
          productImageUrls[upload.productIndex].push(uploadedUrls[index]);
        }
      });

      // Step 2: Construct the base order data object according to the mapping guide
      let finalAddress = '';
      switch (data.deliveryMethod) {
        case 'Pickup at Treehouse':
          finalAddress = 'PICKUP - Cakes and Memories Treehouse';
          break;
        case 'Delivery':
        default:
          finalAddress = data.address;
          break;
      }

      const orderData: Record<string, unknown> = {
        // Customer Info
        facebookname: data.facebookname || '',
        Name: data.name || '',
        contact: data.contact || '',

        // Delivery Info
        Addres: finalAddress,
        latitude: data.deliveryMethod === 'Delivery' ? deliveryCoordinates?.lat ?? null : null,
        longitude: data.deliveryMethod === 'Delivery' ? deliveryCoordinates?.lng ?? null : null,
        receiverName: data.isDifferentReceiver ? data.receiverName : '',
        receiverContact: data.isDifferentReceiver ? data.receiverContact : '',

        // Date & Time
        // Manila's day (DateOrdered is a date column; a UTC timestamp gave yesterday before 8 AM,
        // and with it yesterday's order number).
        DateOrdered: getLocalDateInputValue(),
        DateEvent: data.dateEvent || '',
        TimeEvent: data.timeEvent ? `${data.timeEvent}:00` : '',

        // Payment & Additional
        paymentOption: data.paymentOption || '',
        Comment: data.instructions, // Temporarily set comment; will be updated with order number

        // Auto-generated/System Fields
        orderNumber: paymentScreenshotUrl || '',
        numberproducts: data.products.length,
        branch: "Cebu",
        payment: data.price || 0,
        copiedToList: false,
        hold: false,
        manychatlink: '',
        facebookU: isDefaultUser ? null : normalizedFacebookU,
        subscriberid: isDefaultUser ? null : (activeSubscriberId || null),
      };

      // Step 3: Map product data, ensuring all product columns are present
      data.products.forEach((product, index) => {
        if (index > 2) return;

        const productDescription = formatProductDescription(product);

        // Get image URLs for this product - store as JSON array for multiple images
        const imageUrls = productImageUrls[index] || [];
        const imageValue = imageUrls.length > 0 ? JSON.stringify(imageUrls) : '';

        switch (index) {
          case 0:
            orderData['Product1'] = productDescription;
            orderData['code1'] = '';
            orderData['Message1'] = product.message || '';
            orderData['details1'] = product.details || '';
            orderData['quantity1'] = product.quantity || 0;
            orderData['Price1'] = 0;
            orderData['Candle'] = product.candle || '';
            orderData['orderLink'] = imageValue;
            break;
          case 1:
            orderData['Product2'] = productDescription;
            orderData['code2'] = '';
            orderData['message2'] = product.message || '';
            orderData['details2'] = product.details || '';
            orderData['quantity2'] = product.quantity || 0;
            orderData['price2'] = 0;
            orderData['candle2'] = product.candle || '';
            orderData['pic2'] = imageValue;
            break;
          case 2:
            orderData['product3'] = productDescription;
            orderData['code3'] = '';
            orderData['message3'] = product.message || '';
            orderData['details3'] = product.details || '';
            orderData['qty3'] = String(product.quantity || 0);
            orderData['candle3'] = product.candle || '';
            orderData['pic3'] = imageValue;
            break;
        }
      });

      // Step 4: Pad out unused product fields with default empty/zero values
      for (let i = data.products.length; i < 3; i++) {
        switch (i) {
          case 1:
            orderData['Product2'] = ''; orderData['code2'] = ''; orderData['message2'] = ''; orderData['details2'] = ''; orderData['quantity2'] = 0; orderData['price2'] = 0; orderData['candle2'] = ''; orderData['pic2'] = '';
            break;
          case 2:
            orderData['product3'] = ''; orderData['code3'] = ''; orderData['message3'] = ''; orderData['details3'] = ''; orderData['qty3'] = '0'; orderData['candle3'] = ''; orderData['pic3'] = '';
            break;
        }
      }

      const requiresCreditPayment = Boolean(
        !isDefaultUser &&
        data.price &&
        Number(data.price) > 0 &&
        data.paymentOption === 'Credit Card',
      );

      if (SERVER_OWNED_SUBMISSION) {
        updateSubmissionStage(requiresCreditPayment ? 'payment' : 'saving');
        const routeIdentity = normalizedFacebookU
          ? { kind: 'facebook_uuid' as const, facebookU: normalizedFacebookU }
          : routeSubscriberId
            ? { kind: 'subscriber_psid' as const, subscriberId: routeSubscriberId }
            : { kind: 'default' as const };
        const releaseSha = import.meta.env.VITE_RELEASE_SHA?.trim();
        const { data: serverResponseData, error: serverResponseError } = await withSubmissionTimeout(
          supabase.functions.invoke('submit-order', {
            body: {
              submissionId,
              routeIdentity,
              orderData,
              assets: assetReferences,
              payment: {
                mode: requiresCreditPayment ? 'xendit' : 'direct',
                amount: requiresCreditPayment ? Number(data.price) : undefined,
              },
              customer: { name: data.name },
              releaseSha: releaseSha || undefined,
            },
          }),
          requiresCreditPayment ? 'Creating payment' : 'Saving order',
        );

        if (serverResponseError) throw serverResponseError;
        const serverResponse = serverResponseData as ServerSubmissionResponse | null;
        if (!serverResponse) {
          throw new FunctionsRelayError('The order service returned an empty response.');
        }

        if (serverResponse.kind === 'order_created') {
          try { sessionStorage.removeItem(attemptStorageKey); } catch { /* Order success does not depend on browser storage. */ }
          updateSubmissionStage('complete');
          void clearDraft(draftLinkKey);
          navigate('/thank-you', {
            state: { orderNumber: serverResponse.orderNumber, facebookU: normalizedFacebookU },
          });
          return;
        }

        if (serverResponse.kind === 'payment_required' && serverResponse.paymentUrl) {
          window.location.href = serverResponse.paymentUrl;
          return;
        }

        throw new FunctionsRelayError('The order service returned an invalid response.');
      }

      if (requiresCreditPayment) {
        updateSubmissionStage('payment');
        const xenditPayload = {
          submissionId,
          orderData,
          amount: Number(data.price),
          customerName: data.name,
          userId: normalizedFacebookU || '00000000-0000-0000-0000-000000000000',
        };

        const { data: xenditResponse, error: xenditError } = await withSubmissionTimeout(
          supabase.functions.invoke('create-xendit-payment', {
            body: xenditPayload,
          }),
          'Creating payment',
        );

        if (xenditError) throw xenditError;
        if (!xenditResponse || !xenditResponse.paymentUrl) {
          throw new FunctionsRelayError('The payment function did not return a payment URL.');
        }

        if (activeSubscriberId && activeSubscriberId !== 'default-user') {
        }

        if (activeSubscriberId && activeSubscriberId !== 'default-user') {
          runInBackground(supabase
            .rpc('order_form_reset_first_message', { p_subscriberid: activeSubscriberId }));
        }

        window.location.href = xenditResponse.paymentUrl;
        return;
      }

      updateSubmissionStage('saving');
      const { data: insertedData, error: insertError } = await withSubmissionTimeout(
        supabase.rpc('order_form_submit', { p_order: orderData }),
        'Saving order',
      );

      if (insertError) throw insertError;
      if (!insertedData) throw new Error('Failed to create order and retrieve order details.');

      // Step 6: Use the auto-generated order number from the database
      let orderNumber = insertedData.order_number_text;

      // Fallback: If order_number_text is not available, use the database ID
      if (!orderNumber) {
        const today = new Date();
        const paddedId = String(insertedData.id).padStart(3, '0');
        const year = String(today.getFullYear()).slice(-2);
        const month = String(today.getMonth() + 1).padStart(2, '0');
        const day = String(today.getDate()).padStart(2, '0');
        orderNumber = `CEB-${year}${month}${day}-${paddedId}`;
      }

      // Step 7: Send automated Messenger confirmation
      if (activeSubscriberId && activeSubscriberId !== 'default-user') {
      }

      if (normalizedFacebookU && !isDefaultUser) {
        runInBackground(messengerDraftRef.current
          ? supabase.rpc('messenger_customer_submitted', { p_facebook_u: normalizedFacebookU })
          : supabase.rpc('order_form_legacy_submitted', { p_facebook_u: normalizedFacebookU }));
      }

      if (activeSubscriberId && activeSubscriberId !== 'default-user') {
        runInBackground(supabase
          .rpc('order_form_reset_first_message', { p_subscriberid: activeSubscriberId }));
      }

      updateSubmissionStage('complete');
      void clearDraft(draftLinkKey);
          void clearDraft(draftLinkKey);
      navigate('/thank-you', { state: { orderNumber, facebookU: normalizedFacebookU } });
    } catch (error) {
      const safeError = await customerSafeError(error);
      setSubmissionError({
        ...safeError,
        attemptId: submissionId,
      });
      console.warn('order_form_submission_failed', {
        submissionId,
        stage: submissionStageRef.current,
        routeKind: normalizedFacebookU ? 'facebook_uuid' : routeSubscriberId ? 'subscriber_psid' : 'default',
        productCount: data.products.length,
        imageCount: data.products.reduce((count, product) => count + (product.images?.length || 0), 0)
          + (data.paymentScreenshot?.length || 0),
        releaseSha: import.meta.env.VITE_RELEASE_SHA || 'unknown',
        errorCode: safeError.code,
      });
      updateSubmissionStage('idle');
    } finally {
      setIsSubmitting(false);
    }
  };

  const today = getLocalDateInputValue();
  if (isPreview && (!previewReady || loadedPreviewSearch !== location.search || previewError)) return (
    <div className="font-sans"><Header /><main className="max-w-md mx-auto p-4">
      <h1 className="text-xl font-bold">Staff preview — not sent, read-only</h1>
      {previewError ? <p className="mt-4 text-red-700" role="alert">{previewError}</p>
        : <p className="mt-4" role="status">Loading staff preview…</p>}
    </main></div>
  );


  return (
    <div className="font-sans relative">
      {isLoading && (
        <div className="fixed inset-0 bg-white/80 backdrop-blur-sm z-50 flex flex-col items-center justify-center">
          <LoaderCircle className="w-12 h-12 text-primary animate-spin mb-4" />
          <p className="text-gray-600 font-medium">Fetching order details...</p>
        </div>
      )}
      <Header />
      <main className="max-w-md mx-auto p-4">
        {restoredFromDevice && !isPreview && (
          <div className="mb-4 rounded-2xl border border-teal bg-teal/10 p-3 text-sm text-gray-800 flex items-center justify-between gap-3" role="status">
            <span>We kept what you entered before.</span>
            <button type="button" onClick={() => { void startOver(); }} className="shrink-0 rounded-full border border-gray-300 bg-white px-3 py-1 text-xs font-semibold text-gray-700 hover:bg-gray-100">
              Start over
            </button>
          </div>
        )}
        {isPreview && <aside className="mb-6 rounded-2xl border border-amber-300 bg-amber-50 p-4" role="status">
          <h1 className="text-lg font-bold">Staff preview — not sent, read-only</h1>
          <p className="mt-2 text-sm">This is the saved draft for staff review. Submission, uploads and payment are disabled.</p>
          {previewProcessing && <p className="mt-2 text-sm">A new preparation is in progress. This preview shows the last saved draft.</p>}
          {previewReasons.length > 0 && <><h2 className="mt-3 font-semibold">Needs review</h2><ul className="mt-1 list-disc pl-5">{previewReasons.map((reason, index) => <li key={index}>{reason}</li>)}</ul></>}
        </aside>}
        <form noValidate onSubmit={event => { if (isPreview) { event.preventDefault(); return; } void handleSubmit(onSubmit, onInvalid)(event); }} className="space-y-6">
          <fieldset disabled={isPreview} className="space-y-6" aria-label={isPreview ? 'Read-only staff preview' : undefined}>
          <FormSection title="Customer Details">
            <Input<OrderFormData> label="Facebook Name" name="facebookname" register={register} placeholder="e.g. Juan dela Cruz" isCapitalized />
            <Input<OrderFormData>
              label="First & Last Name"
              name="name"
              register={register}
              rules={{ required: 'First and last name are required' }}
              error={errors.name?.message}
              placeholder="e.g. Juan dela Cruz"
              isCapitalized
            />
            {savedDetails && (
              <SavedChips
                label="Your saved names"
                options={savedDetails.names}
                value={nameValue || ''}
                onPick={(name) => setValue('name', name, { shouldValidate: true, shouldDirty: true })}
              />
            )}
            <Input<OrderFormData>
              label="Contact Number"
              name="contact"
              register={register}
              rules={{ required: 'Contact number is required' }}
              error={errors.contact?.message}
              placeholder="09XX XXX XXXX"
              type="tel"
              isPhoneNumber
            />
            {savedDetails && (
              <SavedChips
                label="Your saved numbers"
                options={savedDetails.phones}
                value={contactValue || ''}
                format={formatPhoneNumber}
                onPick={(phone) => setValue('contact', formatPhoneNumber(phone), { shouldValidate: true, shouldDirty: true })}
              />
            )}
          </FormSection>

          <FormSection title="Delivery Information">
            <Controller
              control={control}
              name="deliveryMethod"
              rules={{ required: 'Please select a delivery or pickup option' }}
              render={({ field: { onChange, value, ref }, fieldState: { error } }) => (
                <ChoiceChipGroup
                  id="deliveryMethod"
                  label="Delivery or Pickup?"
                  options={["Delivery", "Pickup at Treehouse"]}
                  value={value}
                  onChange={onChange}
                  error={error?.message}
                  inputRef={ref}
                />
              )}
            />
            {deliveryMethod === 'Delivery' && (
              <>
                <div className="mb-4">
                  <label htmlFor="address-display" className="block text-sm font-medium text-gray-700 mb-1">Complete delivery address</label>
                  <div
                    id="address-display"
                    ref={addressDisplayRef}
                    onClick={() => { if (!isPreview) setAddressModalOpen(true); }}
                    className={`w-full px-4 py-3 border rounded-2xl bg-white cursor-pointer min-h-[50px] flex items-center focus:outline-none focus:ring-2 focus:ring-teal ${
                      errors.address ? 'border-red-500 ring-2 ring-red-500' : 'border-primaryLight'
                    }`}
                    aria-label="Set delivery address"
                    aria-invalid={Boolean(errors.address)}
                    aria-describedby={errors.address ? 'address-error' : undefined}
                    tabIndex={0}
                    role="button"
                    onKeyDown={(e) => { if (!isPreview && (e.key === 'Enter' || e.key === ' ')) setAddressModalOpen(true); }}
                  >
                    {addressValue ? (
                      <span className="text-gray-900">{addressValue}</span>
                    ) : (
                      <span className="text-gray-500">Enter the complete delivery address</span>
                    )}
                  </div>
                  <input type="hidden" {...register('address', { required: deliveryMethod === 'Delivery' ? 'Address is required for delivery' : false })} />
                  {errors.address && <p id="address-error" className="text-red-500 text-xs mt-1" role="alert">{errors.address.message}</p>}
                </div>

                {savedDetails && (
                  <SavedAddressList
                    addresses={savedDetails.addresses}
                    value={addressValue || ''}
                    onPick={(saved: SavedAddress) => {
                      setValue('address', saved.address, { shouldValidate: true, shouldDirty: true });
                      const pin = saved.lat !== null && saved.lng !== null ? { lat: saved.lat, lng: saved.lng } : null;
                      setDeliveryCoordinates(pin);
                      setAddressSource(pin ? 'map' : 'manual');
                      clearErrors('address');
                    }}
                  />
                )}

                <MapPlaceholder
                  address={addressValue}
                  coordinates={deliveryCoordinates}
                  onAddPin={isPreview ? undefined : () => setAddressModalOpen(true)}
                />
                {!isPreview && (
                  <DeliveryFeeEstimate facebookU={normalizedFacebookU} coordinates={deliveryCoordinates} />
                )}

                <Checkbox<OrderFormData> label="Different Receiver" name="isDifferentReceiver" register={register} />
                {isDifferentReceiver && (
                  <div className="pl-4 border-l-2 border-primaryLight mt-4">
                    <Input<OrderFormData>
                      label="Receiver's Name"
                      name="receiverName"
                      register={register}
                      rules={{ required: isDifferentReceiver ? "Receiver's name is required" : false }}
                      error={errors.receiverName?.message}
                      placeholder="Receiver's full name"
                      isCapitalized
                    />
                    <Input<OrderFormData>
                      label="Receiver's Contact"
                      name="receiverContact"
                      register={register}
                      rules={{ required: isDifferentReceiver ? "Receiver's contact is required" : false }}
                      error={errors.receiverContact?.message}
                      placeholder="09XX XXX XXXX"
                      type="tel"
                      isPhoneNumber
                    />
                  </div>
                )}
              </>
            )}

            {deliveryMethod === 'Pickup at Treehouse' && (
              <div className="mt-4 p-4 bg-lightBg rounded-2xl border border-dashed border-primaryLight text-center">
                <p className="font-semibold text-primary">Pickup Location:</p>
                <p className="text-gray-800">Cakes and Memories Treehouse</p>
                <a href="https://maps.app.goo.gl/FPcQxJVM3taLjuzC7" target="_blank" rel="noopener noreferrer" className="text-teal hover:underline font-medium text-sm mt-1 inline-block">
                  View on Google Maps
                </a>
              </div>
            )}
          </FormSection>

          <FormSection title="Date & Time of Delivery / Pickup">
            <Input<OrderFormData>
              label="Date of Delivery / Pickup"
              name="dateEvent"
              register={register}
              rules={{
                required: 'Delivery or pickup date is required',
                validate: (value) => !value || value >= today || 'Date cannot be in the past',
              }}
              error={errors.dateEvent?.message}
              type="date"
              min={today}
            />
            <div className="mb-4">
              <label htmlFor="timeEvent" className="block text-sm font-medium text-gray-700 mb-1">Time of Delivery / Pickup</label>
              <select
                id="timeEvent"
                value={watch('timeEvent')}
                {...register("timeEvent", { required: "Time is required" })}
                aria-invalid={Boolean(errors.timeEvent)}
                aria-describedby={errors.timeEvent ? 'timeEvent-error' : undefined}
                className={`w-full px-4 py-3 border rounded-2xl bg-white focus:outline-none focus:ring-2 focus:ring-teal focus:border-teal transition-all ${
                  errors.timeEvent ? 'border-red-500' : 'border-primaryLight'
                }`}
              >
                <option value="">Select a time</option>
                {prefilledTime && !['10:00', '11:00', '12:00', '13:00', '14:00', '15:00', '16:00', '17:00', '18:00', '19:00', '20:00'].includes(prefilledTime) && (
                  <option value={prefilledTime}>{prefilledTime} (prefilled)</option>
                )}
                <option value="10:00">10:00 AM</option>
                <option value="11:00">11:00 AM</option>
                <option value="12:00">12:00 PM</option>
                <option value="13:00">1:00 PM</option>
                <option value="14:00">2:00 PM</option>
                <option value="15:00">3:00 PM</option>
                <option value="16:00">4:00 PM</option>
                <option value="17:00">5:00 PM</option>
                <option value="18:00">6:00 PM</option>
                <option value="19:00">7:00 PM</option>
                <option value="20:00">8:00 PM</option>
              </select>
              {errors.timeEvent && <p id="timeEvent-error" className="text-red-500 text-xs mt-1" role="alert">{errors.timeEvent.message}</p>}
            </div>
          </FormSection>

          <FormSection title="Product Details">
            {fields.map((field, index) => {
              return (
                <div key={field.id} className="relative p-4 mb-4 border border-primaryLight rounded-2xl">
                  {fields.length > 1 && (
                    <button
                      type="button"
                      onClick={() => removeProduct(index)}
                      className="absolute top-2 right-2 p-1 text-red-500 hover:text-red-700 hover:bg-red-100 rounded-full"
                    >
                      <Trash2 size={18} />
                    </button>
                  )}
                  <h3 className="font-semibold text-gray-800 mb-2">Product {index + 1}</h3>

                  <Controller
                    control={control}
                    name={`products.${index}.productType`}
                    rules={{ required: 'Please select a product type' }}
                    render={({ field: { onChange, value, ref }, fieldState: { error } }) => (
                      <ChoiceChipGroup
                        id={`products-${index}-productType`}
                        label="Product Type"
                        options={productOptions.types}
                        value={value}
                        onChange={(nextValue) => {
                          onChange(nextValue);
                          setValue(`products.${index}.productSubType`, '');
                          setValue(`products.${index}.otherProduct`, '');
                          setValue(`products.${index}.cakeFlavor`, '');
                          setValue(`products.${index}.topTierFlavor`, '');
                          setValue(`products.${index}.middleTierFlavor`, '');
                          setValue(`products.${index}.bottomTierFlavor`, '');
                          clearErrors([
                            `products.${index}.productType`,
                            `products.${index}.productSubType`,
                            `products.${index}.otherProduct`,
                            `products.${index}.cakeFlavor`,
                            `products.${index}.topTierFlavor`,
                            `products.${index}.middleTierFlavor`,
                            `products.${index}.bottomTierFlavor`,
                          ]);
                        }}
                        error={error?.message}
                        inputRef={ref}
                      />
                    )}
                  />

                  {supportsSingleCakeFlavor(watchedProducts[index]?.productType || '') && (
                    <Controller
                      control={control}
                      name={`products.${index}.cakeFlavor`}
                      rules={{ required: 'Please select a cake flavor' }}
                      render={({ field: { onChange, value, ref }, fieldState: { error } }) => (
                        <ChoiceChipGroup
                          id={`products-${index}-cakeFlavor`}
                          label="Cake Flavor"
                          options={flavorOptionsFor(watchedProducts[index]?.productSubType || '')}
                          value={value}
                          onChange={onChange}
                          error={error?.message}
                          inputRef={ref}
                        />
                      )}
                    />
                  )}

                  {watchedProducts[index]?.productType === '2 Tier' && (
                    <>
                      <Controller
                        control={control}
                        name={`products.${index}.topTierFlavor`}
                        rules={{ required: 'Please select the top tier flavor' }}
                        render={({ field: { onChange, value, ref }, fieldState: { error } }) => (
                          <ChoiceChipGroup id={`products-${index}-topTierFlavor`} label="Top Tier Flavor" options={CAKE_FLAVORS} value={value} onChange={onChange} error={error?.message} inputRef={ref} />
                        )}
                      />
                      <Controller
                        control={control}
                        name={`products.${index}.bottomTierFlavor`}
                        rules={{ required: 'Please select the bottom tier flavor' }}
                        render={({ field: { onChange, value, ref }, fieldState: { error } }) => (
                          <ChoiceChipGroup id={`products-${index}-bottomTierFlavor`} label="Bottom Tier Flavor" options={CAKE_FLAVORS} value={value} onChange={onChange} error={error?.message} inputRef={ref} />
                        )}
                      />
                    </>
                  )}

                  {watchedProducts[index]?.productType === '3 Tier' && (
                    <>
                      <Controller
                        control={control}
                        name={`products.${index}.topTierFlavor`}
                        rules={{ required: 'Please select the top tier flavor' }}
                        render={({ field: { onChange, value, ref }, fieldState: { error } }) => (
                          <ChoiceChipGroup id={`products-${index}-topTierFlavor`} label="Top Tier Flavor" options={CAKE_FLAVORS} value={value} onChange={onChange} error={error?.message} inputRef={ref} />
                        )}
                      />
                      <Controller
                        control={control}
                        name={`products.${index}.middleTierFlavor`}
                        rules={{ required: 'Please select the middle tier flavor' }}
                        render={({ field: { onChange, value, ref }, fieldState: { error } }) => (
                          <ChoiceChipGroup id={`products-${index}-middleTierFlavor`} label="Middle Tier Flavor" options={CAKE_FLAVORS} value={value} onChange={onChange} error={error?.message} inputRef={ref} />
                        )}
                      />
                      <Controller
                        control={control}
                        name={`products.${index}.bottomTierFlavor`}
                        rules={{ required: 'Please select the bottom tier flavor' }}
                        render={({ field: { onChange, value, ref }, fieldState: { error } }) => (
                          <ChoiceChipGroup id={`products-${index}-bottomTierFlavor`} label="Bottom Tier Flavor" options={CAKE_FLAVORS} value={value} onChange={onChange} error={error?.message} inputRef={ref} />
                        )}
                      />
                    </>
                  )}

                  {watchedProducts[index]?.productType && productOptions.subTypes[watchedProducts[index].productType] && (
                    <Controller
                      control={control}
                      name={`products.${index}.productSubType`}
                      rules={{ required: 'Please select an option' }}
                      render={({ field: { onChange, value, ref }, fieldState: { error } }) => (
                        <ChoiceChipGroup
                          id={`products-${index}-productSubType`}
                          label="Details"
                          options={productOptions.subTypes[watchedProducts[index].productType]}
                          value={value}
                          onChange={(nextValue) => {
                            onChange(nextValue);
                            setValue(
                              `products.${index}.cakeFlavor`,
                              nextValue === BENTO_CAKE_SUBTYPE ? 'Chocolate' : '',
                            );
                            clearErrors(`products.${index}.cakeFlavor`);
                            if (nextValue !== 'Others') {
                              setValue(`products.${index}.otherProduct`, '');
                              clearErrors(`products.${index}.otherProduct`);
                            }
                          }}
                          error={error?.message}
                          inputRef={ref}
                        />
                      )}
                    />
                  )}

                  {(watchedProducts[index]?.productType === 'Other' || watchedProducts[index]?.productSubType === 'Others') && (
                    <Input<OrderFormData>
                      label="Please specify"
                      name={`products.${index}.otherProduct`}
                      register={register}
                      rules={{ required: 'Please specify the product details' }}
                      error={errors.products?.[index]?.otherProduct?.message}
                      placeholder="Specify product details"
                    />
                  )}

                  <Textarea<OrderFormData> label="Message on Cake" name={`products.${index}.message`} register={register} placeholder="e.g. Happy Birthday, Juan!" />
                  <Textarea<OrderFormData> label="Additional Details" name={`products.${index}.details`} register={register} placeholder="Design, colors, topper type (edible, printout or toy), etc." />
                  <Input<OrderFormData>
                    label="Quantity"
                    name={`products.${index}.quantity`}
                    register={register}
                    rules={{
                      valueAsNumber: true,
                      required: 'Quantity is required',
                      min: { value: 1, message: 'Quantity must be at least 1' },
                      validate: value => Number.isInteger(value) && Number(value) > 0 || 'Enter a whole-number quantity of at least 1',
                    }}
                    error={errors.products?.[index]?.quantity?.message}
                    type="number"
                    min={1}
                  />
                  <Input<OrderFormData> label="Candle" name={`products.${index}.candle`} register={register} placeholder="e.g. 1pc stick candle" />
                  <div className="mb-4">
                    <label className="block text-sm font-medium text-gray-700 mb-1">Upload Images</label>
                    
                    {/* Pre-existing images from DB */}
                    {watchedProducts[index]?.preExistingImages && watchedProducts[index].preExistingImages!.length > 0 && (
                      <div className="flex flex-wrap gap-2 mb-3">
                        {watchedProducts[index].preExistingImages!.map((url, imgIndex) => (
                          <div key={`existing-${imgIndex}-${url}`} className="relative w-20 h-20 group">
                            <PrefilledPhoto url={url} index={imgIndex} />
                            <div className="absolute inset-0 flex items-center justify-center bg-black/20 rounded-xl opacity-0 group-hover:opacity-100 transition-opacity">
                               <span className="text-[8px] text-white font-bold bg-black/40 px-1 rounded">PRE-FILLED</span>
                            </div>
                            <button
                              type="button"
                              onClick={() => {
                                const current = [...(watchedProducts[index].preExistingImages || [])];
                                current.splice(imgIndex, 1);
                                setValue(`products.${index}.preExistingImages`, current);
                              }}
                              className="absolute -top-1 -right-1 p-0.5 bg-red-500 text-white rounded-full shadow-md hover:bg-red-600 transition-colors"
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Image preview grid */}
                    {imagePreviews[index] && imagePreviews[index].length > 0 && (
                      <div className="flex flex-wrap gap-2 mb-3">
                        {imagePreviews[index].map((previewUrl, imgIndex) => (
                          <div key={imgIndex} className="relative w-20 h-20">
                            <img
                              src={previewUrl}
                              alt={`Preview ${imgIndex + 1}`}
                              className="w-full h-full object-cover rounded-xl border border-gray-300"
                            />
                            <button
                              type="button"
                              onClick={() => {
                                // Revoke the URL and remove the image
                                URL.revokeObjectURL(previewUrl);
                                setImagePreviews(prev => {
                                  const newPreviews = { ...prev };
                                  newPreviews[index] = newPreviews[index].filter((_, i) => i !== imgIndex);
                                  if (newPreviews[index].length === 0) {
                                    delete newPreviews[index];
                                  }
                                  return newPreviews;
                                });
                                // Update form state
                                const currentImages = watch(`products.${index}.images`) || [];
                                setValue(`products.${index}.images`, currentImages.filter((_, i) => i !== imgIndex));
                              }}
                              className="absolute -top-1 -right-1 p-0.5 bg-red-500 text-white rounded-full shadow-md hover:bg-red-600 transition-colors"
                              aria-label={`Remove image ${imgIndex + 1}`}
                            >
                              <Trash2 size={12} />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}

                    {/* Add image button - limit to 5 images */}
                    {(!imagePreviews[index] || imagePreviews[index].length < 5) && (
                      <label
                        className="flex items-center justify-center gap-2 px-4 py-3 border border-dashed border-primaryLight text-primary rounded-2xl hover:bg-pink-50 cursor-pointer transition-colors"
                        tabIndex={0}
                        role="button"
                        aria-label="Add image"
                        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') e.currentTarget.click(); }}
                      >
                        <Plus size={18} />
                        <span className="text-sm font-medium">
                          {imagePreviews[index]?.length ? 'Add Another Image' : 'Add Image'}
                        </span>
                        <input
                          type="file"
                          accept="image/jpeg,image/png,image/webp"
                          className="hidden"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            if (file) {
                              const selectionError = validateSelectedImage(file);
                              if (selectionError) {
                                setImageSelectionErrors((current) => ({ ...current, [index]: selectionError }));
                                e.target.value = '';
                                return;
                              }
                              setImageSelectionErrors((current) => {
                                const next = { ...current };
                                delete next[index];
                                return next;
                              });
                              // Add to previews
                              const url = URL.createObjectURL(file);
                              setImagePreviews(prev => ({
                                ...prev,
                                [index]: [...(prev[index] || []), url]
                              }));
                              // Add to form state
                              const currentImages = watch(`products.${index}.images`) || [];
                              setValue(`products.${index}.images`, [...currentImages, file]);
                            }
                            // Reset input so same file can be selected again
                            e.target.value = '';
                          }}
                        />
                      </label>
                    )}

                    {imageSelectionErrors[index] && (
                      <p className="text-xs text-red-500 mt-1" role="alert">{imageSelectionErrors[index]}</p>
                    )}

                    {imagePreviews[index] && imagePreviews[index].length >= 5 && (
                      <p className="text-xs text-gray-500 mt-1">Maximum 5 images per product</p>
                    )}
                  </div>
                </div>
              )
            })}
            {fields.length < 3 && (
              <button
                type="button"
                onClick={() => append({ productType: '', productSubType: '', otherProduct: '', cakeFlavor: '', topTierFlavor: '', middleTierFlavor: '', bottomTierFlavor: '', message: '', details: '', quantity: 1, candle: '', images: [] })}
                className="w-full flex items-center justify-center gap-2 px-4 py-3 border border-dashed border-primaryLight text-primary rounded-2xl hover:bg-pink-50 transition-colors"
              >
                <Plus size={18} /> Add Another Product
              </button>
            )}
          </FormSection>

          <FormSection title="Payment & Instructions">
            {!isDefaultUser && (
              <Input<OrderFormData> 
                label="TOTAL ORDER PRICE" 
                name="price" 
                register={register} 
                type="number" 
                step="0.01" 
                placeholder="0.00" 
              />
            )}
            <Controller
              control={control}
              name="paymentOption"
              rules={{ required: 'Please select a payment option' }}
              render={({ field: { onChange, value, ref }, fieldState: { error } }) => (
                <ChoiceChipGroup
                  id="paymentOption"
                  label="Payment Option"
                  options={PAYMENT_OPTIONS}
                  value={value}
                  onChange={(nextValue) => {
                    onChange(nextValue);
                    if (nextValue === 'Store Payment') {
                      setValue('paymentScreenshot', null);
                      setValue('preExistingPaymentScreenshot', '');
                      if (paymentPreviewRef.current) URL.revokeObjectURL(paymentPreviewRef.current);
                      setPaymentPreview(null);
                      clearErrors('paymentScreenshot');
                    }
                  }}
                  error={error?.message}
                  inputRef={ref}
                />
              )}
            />

            {/* QR Code display for e-wallet / bank transfer options */}
            {watchPaymentOption && PAYMENT_QR_MAP[watchPaymentOption] && (
              <div className="mb-4 flex flex-col items-center gap-2 animate-fade-in">
                <p className="text-sm font-semibold text-gray-700">Scan to Pay via {watchPaymentOption}</p>
                <img
                  src={PAYMENT_QR_MAP[watchPaymentOption]}
                  alt={`${watchPaymentOption} QR`}
                  className="w-64 h-auto rounded-2xl border border-gray-200 shadow-md"
                />
                {PAYMENT_ACCOUNT_TEXT[watchPaymentOption] && (
                  <div className="flex flex-col items-center gap-1 rounded-xl bg-gray-50 px-4 py-2 text-center" data-testid="payment-account-text">
                    <p className="text-xs text-gray-500">Can't scan? Send to this {watchPaymentOption} number:</p>
                    <p className="text-lg font-bold tracking-wide text-gray-900 select-all">{PAYMENT_ACCOUNT_TEXT[watchPaymentOption].number}</p>
                    <p className="text-xs text-gray-600">{PAYMENT_ACCOUNT_TEXT[watchPaymentOption].name}</p>
                    <button
                      type="button"
                      onClick={() => { void navigator.clipboard?.writeText(PAYMENT_ACCOUNT_TEXT[watchPaymentOption].number.replace(/\s/g, '')); }}
                      className="mt-1 rounded-full border border-gray-300 bg-white px-3 py-1 text-xs font-semibold text-gray-700 hover:bg-gray-100"
                    >
                      Copy number
                    </button>
                  </div>
                )}
                <p className="text-xs text-gray-500 text-center">After paying, please upload your payment screenshot below.</p>
              </div>
            )}

            {/* Screenshot upload is available for online payments; store payment does not need one. */}
            {watchPaymentOption !== 'Store Payment' && (
              <div className="mb-4">
                <label className="block text-sm font-medium text-gray-700 mb-1">Upload Payment Screenshot</label>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  {...paymentScreenshotRegister}
                  onChange={(e) => {
                    paymentScreenshotOnChange(e);
                    const file = e.target.files?.[0];
                    if (paymentPreview) {
                      URL.revokeObjectURL(paymentPreview);
                    }
                    if (file) {
                      const selectionError = validateSelectedImage(file);
                      if (selectionError) {
                        setError('paymentScreenshot', { type: 'validate', message: selectionError });
                        e.target.value = '';
                        setValue('paymentScreenshot', null);
                        setPaymentPreview(null);
                        return;
                      }
                      clearErrors('paymentScreenshot');
                      const url = URL.createObjectURL(file);
                      setPaymentPreview(url);
                    } else {
                      setPaymentPreview(null);
                    }
                  }}
                  className="block w-full text-sm text-gray-500 file:mr-4 file:py-2 file:px-4 file:rounded-full file:border-0 file:text-sm file:font-semibold file:bg-pink-50 file:text-primary hover:file:bg-pink-100"
                />
                {errors.paymentScreenshot && (
                  <p className="mt-1 text-sm text-red-500 font-medium">{errors.paymentScreenshot.message as string}</p>
                )}
              </div>
            )}
            {/* Pre-existing payment screenshot */}
            {!paymentPreview && watch('preExistingPaymentScreenshot') && (
              <div className="mb-4 relative w-28 h-28 group">
                <a href={watch('preExistingPaymentScreenshot')} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" aria-label="Open saved payment screenshot">
                  <img src={watch('preExistingPaymentScreenshot')} alt="Saved payment screenshot" className="w-full h-full object-cover rounded-2xl border border-gray-300 opacity-80" />
                </a>
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/20 rounded-2xl opacity-0 group-hover:opacity-100 transition-opacity">
                   <span className="text-[10px] text-white font-bold bg-black/40 px-2 py-1 rounded">PRE-FILLED</span>
                </div>
                <button
                  type="button"
                  onClick={() => setValue('preExistingPaymentScreenshot', '')}
                  aria-label="Remove saved payment screenshot"
                  className="absolute -top-2 -right-2 p-1 bg-red-500 text-white rounded-full shadow-md hover:bg-red-600 transition-colors"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            )}
            {paymentPreview && (
              <div className="mb-4 relative w-28 h-28">
                <img src={paymentPreview} alt="Payment Preview" className="w-full h-full object-cover rounded-2xl border border-gray-300" />
                <button
                  type="button"
                  onClick={() => {
                    setValue(`paymentScreenshot`, null);
                    if (paymentPreview) {
                      URL.revokeObjectURL(paymentPreview);
                    }
                    setPaymentPreview(null);
                  }}
                  className="absolute -top-2 -right-2 p-1 bg-red-500 text-white rounded-full shadow-md hover:bg-red-600 transition-colors"
                  aria-label="Remove payment screenshot"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            )}
            <Textarea<OrderFormData> label="Special Instructions" name="instructions" register={register} placeholder="Any other notes for your order." />
          </FormSection>

          {validationErrors.length > 0 && (
            <div className="rounded-2xl border border-red-300 bg-red-50 p-4" role="alert" aria-live="assertive">
              <p className="font-semibold text-red-800">Please check the highlighted details:</p>
              <ul className="mt-2 list-disc pl-5 text-sm text-red-700 space-y-1">
                {validationErrors.map((entry) => (
                  <li key={entry.path}>{entry.message}</li>
                ))}
              </ul>
            </div>
          )}

          {submissionError && (
            <div
              className={`rounded-2xl border p-4 ${
                submissionError.code === 'unfinished_order_recovered'
                  ? 'border-teal bg-cyan-50 text-cyan-900'
                  : 'border-red-300 bg-red-50 text-red-800'
              }`}
              role={submissionError.code === 'unfinished_order_recovered' ? 'status' : 'alert'}
              aria-live="assertive"
            >
              <p className="font-semibold">
                {submissionError.code === 'unfinished_order_recovered' ? 'Order details recovered' : 'Order not submitted'}
              </p>
              <p className="mt-1 text-sm">{submissionError.message}</p>
              <p className="mt-2 text-xs">
                Attempt ID: <span className="font-mono">{submissionError.attemptId}</span>
              </p>
            </div>
          )}

          {isSubmitting && (
            <p className="text-center text-sm font-medium text-gray-700" role="status" aria-live="polite">
              {SUBMISSION_STAGE_LABELS[submissionStage]}
            </p>
          )}

          <div className="flex flex-col sm:flex-row gap-3 pt-2">
            <button
              type="submit"
              disabled={isSubmitting || isPreview}
              onClick={() => updateSubmissionStage('validating')}
              className="flex-1 bg-primary text-white font-bold py-4 rounded-2xl hover:bg-opacity-90 transition-all duration-200 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center"
            >
              {isSubmitting ? (
                <span className="flex items-center justify-center gap-2">
                  <LoaderCircle className="w-5 h-5 animate-spin" />
                  {SUBMISSION_STAGE_LABELS[submissionStage]}
                </span>
              ) : (
                !isDefaultUser && watchPrice && Number(watchPrice) > 0 && watchPaymentOption === 'Credit Card'
                  ? `Pay via Credit Card ₱${Number(watchPrice).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                  : "Submit Order"
              )}
            </button>

          </div>

          {/* Show Xendit / Secure Payment trust badges only when Credit Card is selected */}
          {!isDefaultUser && watchPaymentOption === 'Credit Card' && (
            <div className="flex flex-wrap gap-6 items-center justify-center pt-2">
              <img
                src="https://cqmhanqnfybyxezhobkx.supabase.co/storage/v1/object/public/landingpage/xendit-blue.webp"
                alt="Xendit"
                className="h-10 w-auto object-contain"
              />
              <img
                src="https://cqmhanqnfybyxezhobkx.supabase.co/storage/v1/object/public/landingpage/securepayment-green.webp"
                alt="Secure Payment"
                className="h-10 w-auto object-contain"
              />
            </div>
          )}
          </fieldset>
        </form>
      </main>
      <AddressModal
        isOpen={isAddressModalOpen}
        onClose={() => setAddressModalOpen(false)}
        currentSelection={{
          address: addressValue || '',
          coordinates: deliveryCoordinates,
          source: addressSource,
        }}
        onSelect={(selection) => {
          setValue('address', selection.address, { shouldValidate: true });
          setDeliveryCoordinates(selection.coordinates);
          setAddressSource(selection.source);
          clearErrors('address');
          setAddressModalOpen(false);
        }}
      />
    </div>
  );
};

export default OrderForm;
