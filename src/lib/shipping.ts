import type { OrderCustomerInfo, StoreSettings } from '../types.js';

export const MOROCCO_COUNTRY_CODE = 'MA';
export const MOROCCO_COUNTRY_NAME = 'المغرب';
export const INTERNATIONAL_COUNTRY_CODE = 'INTL';

export const DEFAULT_DOMESTIC_SHIPPING_FEE = 35;
export const DEFAULT_INTERNATIONAL_SHIPPING_FEE = 200;
export const DEFAULT_FREE_SHIPPING_THRESHOLD = 250;

const MOROCCO_ALIASES = new Set([
  'ma',
  'mar',
  'morocco',
  'maroc',
  'marruecos',
  'المغرب',
  'المملكة المغربية',
  'مملكة المغرب',
]);

export function isMoroccoDestination(
  customer?: Pick<Partial<OrderCustomerInfo>, 'countryCode' | 'country'> | null
): boolean {
  if (!customer) return true;

  const rawCode = String(customer.countryCode || '').trim().toUpperCase();
  const rawCountry = String(customer.country || '').trim().toLowerCase();

  if (!rawCode && !rawCountry) {
    // Backward compatibility with legacy orders/addresses that omit country
    return true;
  }

  if (rawCode) {
    if (rawCode === MOROCCO_COUNTRY_CODE) return true;
    return false;
  }

  return MOROCCO_ALIASES.has(rawCountry);
}

export function resolveShippingSettings(storeSettings?: Partial<StoreSettings> | null) {
  const freeThresholdRaw = Number(storeSettings?.freeShippingThreshold);
  const domesticFeeRaw = Number(storeSettings?.shippingFee);
  const internationalFeeRaw = Number(storeSettings?.internationalShippingFee);

  return {
    freeThreshold:
      Number.isFinite(freeThresholdRaw) && freeThresholdRaw > 0
        ? freeThresholdRaw
        : DEFAULT_FREE_SHIPPING_THRESHOLD,
    domesticFee:
      Number.isFinite(domesticFeeRaw) && domesticFeeRaw >= 0
        ? domesticFeeRaw
        : DEFAULT_DOMESTIC_SHIPPING_FEE,
    internationalFee:
      Number.isFinite(internationalFeeRaw) && internationalFeeRaw >= 0
        ? internationalFeeRaw
        : DEFAULT_INTERNATIONAL_SHIPPING_FEE,
  };
}

export interface ShippingCalculationResult {
  isMorocco: boolean;
  isFreeShipping: boolean;
  shippingCost: number;
  domesticFee: number;
  internationalFee: number;
  freeThreshold: number;
  remainingForFreeShipping: number;
}

export function calculateShippingCost(params: {
  subtotal: number;
  itemsCount?: number;
  customer?: Pick<Partial<OrderCustomerInfo>, 'countryCode' | 'country'> | null;
  storeSettings?: Partial<StoreSettings> | null;
}): ShippingCalculationResult {
  const { freeThreshold, domesticFee, internationalFee } = resolveShippingSettings(
    params.storeSettings
  );
  const isMorocco = isMoroccoDestination(params.customer);
  const hasItems =
    typeof params.itemsCount === 'number' ? params.itemsCount > 0 : params.subtotal > 0;

  if (!hasItems) {
    return {
      isMorocco,
      isFreeShipping: false,
      shippingCost: 0,
      domesticFee,
      internationalFee,
      freeThreshold,
      remainingForFreeShipping: isMorocco ? freeThreshold : 0,
    };
  }

  if (isMorocco) {
    const isFreeShipping = params.subtotal >= freeThreshold;
    return {
      isMorocco: true,
      isFreeShipping,
      shippingCost: isFreeShipping ? 0 : domesticFee,
      domesticFee,
      internationalFee,
      freeThreshold,
      remainingForFreeShipping: Math.max(0, freeThreshold - params.subtotal),
    };
  }

  return {
    isMorocco: false,
    isFreeShipping: false,
    shippingCost: internationalFee,
    domesticFee,
    internationalFee,
    freeThreshold,
    remainingForFreeShipping: 0,
  };
}
