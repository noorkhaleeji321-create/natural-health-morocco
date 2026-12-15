import crypto from 'crypto';
import type { BankSettings } from '../../src/types.js';

export type PaypalMode = 'sandbox' | 'live';
export type SettlementCurrency = 'USD' | 'EUR';

export interface ResolvedPaypalConfig {
  clientId: string;
  clientSecret: string;
  webhookId: string;
  mode: PaypalMode;
  baseUrl: string;
  settlementCurrency: SettlementCurrency;
  exchangeRateMad: number | null;
  exchangeRateSource: string;
}

const PAYPAL_BASE_URLS: Record<PaypalMode, string> = {
  sandbox: 'https://api-m.sandbox.paypal.com',
  live: 'https://api-m.paypal.com',
};

let cachedAccessToken: {
  cacheKey: string;
  token: string;
  expiresAtMs: number;
} | null = null;

export function resolvePaypalConfig(bankSettings?: Partial<BankSettings> | null): ResolvedPaypalConfig {
  const clientId = String(
    process.env.PAYPAL_CLIENT_ID ||
      process.env.VITE_PAYPAL_CLIENT_ID ||
      bankSettings?.paypalClientId ||
      ''
  ).trim();

  const clientSecret = String(
    process.env.PAYPAL_CLIENT_SECRET || process.env.PAYPAL_SECRET_KEY || ''
  ).trim();

  const webhookId = String(process.env.PAYPAL_WEBHOOK_ID || '').trim();

  const rawMode = String(
    process.env.PAYPAL_MODE || bankSettings?.paymentMode || 'sandbox'
  )
    .trim()
    .toLowerCase();
  const mode: PaypalMode = rawMode === 'live' ? 'live' : 'sandbox';

  const rawCurrency = String(
    process.env.PAYPAL_SETTLEMENT_CURRENCY ||
      bankSettings?.paypalSettlementCurrency ||
      'USD'
  )
    .trim()
    .toUpperCase();
  const settlementCurrency: SettlementCurrency = rawCurrency === 'EUR' ? 'EUR' : 'USD';

  // Never hardcode an assumed exchange rate; require explicit env var or configured bank setting
  const envRateRaw = Number(process.env.PAYPAL_EXCHANGE_RATE_MAD);
  const settingsRateRaw = Number(bankSettings?.paypalExchangeRateMad);

  let exchangeRateMad: number | null = null;
  let exchangeRateSource = 'unconfigured';

  if (Number.isFinite(envRateRaw) && envRateRaw > 0) {
    exchangeRateMad = envRateRaw;
    exchangeRateSource = `env:PAYPAL_EXCHANGE_RATE_MAD(${settlementCurrency})`;
  } else if (Number.isFinite(settingsRateRaw) && settingsRateRaw > 0) {
    exchangeRateMad = settingsRateRaw;
    exchangeRateSource = `settings:bank.paypalExchangeRateMad(${settlementCurrency})`;
  }

  return {
    clientId,
    clientSecret,
    webhookId,
    mode,
    baseUrl: PAYPAL_BASE_URLS[mode],
    settlementCurrency,
    exchangeRateMad,
    exchangeRateSource,
  };
}

export function convertMadToSettlement(
  totalMad: number,
  exchangeRateMad: number
): number {
  if (!Number.isFinite(totalMad) || totalMad <= 0) {
    throw new Error('Invalid MAD total amount.');
  }
  if (!Number.isFinite(exchangeRateMad) || exchangeRateMad <= 0) {
    throw new Error('Exchange rate MAD per settlement currency unit is not configured.');
  }
  const converted = Math.round((totalMad / exchangeRateMad) * 100) / 100;
  if (!Number.isFinite(converted) || converted < 0.01) {
    throw new Error('Converted PayPal amount must be at least 0.01.');
  }
  return converted;
}

export async function getPaypalAccessToken(config: ResolvedPaypalConfig): Promise<string> {
  if (!config.clientId || !config.clientSecret) {
    throw new Error('PayPal server credentials (PAYPAL_CLIENT_ID / PAYPAL_CLIENT_SECRET) are not configured.');
  }

  const cacheKey = `${config.mode}:${config.clientId}`;
  if (
    cachedAccessToken &&
    cachedAccessToken.cacheKey === cacheKey &&
    Date.now() < cachedAccessToken.expiresAtMs
  ) {
    return cachedAccessToken.token;
  }

  const basicAuth = Buffer.from(`${config.clientId}:${config.clientSecret}`).toString('base64');
  const res = await fetch(`${config.baseUrl}/v1/oauth2/token`, {
    method: 'POST',
    headers: {
      Authorization: `Basic ${basicAuth}`,
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: 'grant_type=client_credentials',
  });

  const data = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (!res.ok || !data.access_token) {
    const detail = data.error_description || data.error || `HTTP ${res.status}`;
    throw new Error(`PayPal OAuth failed: ${detail}`);
  }

  const expiresInSec = Number(data.expires_in || 300);
  cachedAccessToken = {
    cacheKey,
    token: String(data.access_token),
    expiresAtMs: Date.now() + Math.max(30, expiresInSec - 60) * 1000,
  };

  return cachedAccessToken.token;
}

export interface CreatePaypalOrderParams {
  config: ResolvedPaypalConfig;
  orderId: string;
  currencyCode: SettlementCurrency;
  settlementAmount: number;
  description: string;
}

export interface CreatePaypalOrderResponse {
  paypalOrderId: string;
  status: string;
}

export async function createPaypalOrderApi(
  params: CreatePaypalOrderParams
): Promise<CreatePaypalOrderResponse> {
  const accessToken = await getPaypalAccessToken(params.config);
  const idempotencyKey = `nhm-create-${params.orderId}-${crypto.randomUUID()}`;

  const body = {
    intent: 'CAPTURE',
    purchase_units: [
      {
        reference_id: params.orderId,
        custom_id: params.orderId,
        invoice_id: params.orderId,
        description: params.description.slice(0, 127),
        amount: {
          currency_code: params.currencyCode,
          value: params.settlementAmount.toFixed(2),
        },
      },
    ],
    payment_source: {
      paypal: {
        experience_context: {
          brand_name: 'Natural Health Morocco',
          shipping_preference: 'NO_SHIPPING',
          user_action: 'PAY_NOW',
        },
      },
    },
  };

  const res = await fetch(`${params.config.baseUrl}/v2/checkout/orders`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'PayPal-Request-Id': idempotencyKey,
    },
    body: JSON.stringify(body),
  });

  const data = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (!res.ok || !data.id) {
    const issue = data.details?.[0]?.description || data.message || `HTTP ${res.status}`;
    throw new Error(`PayPal create order failed: ${issue}`);
  }

  return {
    paypalOrderId: String(data.id),
    status: String(data.status || 'CREATED'),
  };
}

export interface CapturePaypalOrderResult {
  paypalOrderId: string;
  orderStatus: string;
  captureId: string | null;
  captureStatus: string | null;
  captureCurrency: string | null;
  captureAmount: number | null;
  payerEmail?: string;
  payerId?: string;
  paidAt?: string;
  rawStatusIssue?: string;
}

export async function capturePaypalOrderApi(
  config: ResolvedPaypalConfig,
  paypalOrderId: string,
  orderId: string
): Promise<CapturePaypalOrderResult> {
  if (!/^[A-Z0-9_-]{8,64}$/i.test(paypalOrderId)) {
    throw new Error('Invalid PayPal order ID format.');
  }

  const accessToken = await getPaypalAccessToken(config);
  const res = await fetch(
    `${config.baseUrl}/v2/checkout/orders/${encodeURIComponent(paypalOrderId)}/capture`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'PayPal-Request-Id': `nhm-capture-${orderId}-${paypalOrderId}`,
      },
      body: JSON.stringify({}),
    }
  );

  const data = (await res.json().catch(() => ({}))) as Record<string, any>;

  if (!res.ok) {
    // Handle already captured idempotently by reading PayPal order details
    const issueName = data.details?.[0]?.issue || data.name || '';
    if (issueName === 'ORDER_ALREADY_CAPTURED') {
      return getPaypalOrderCaptureSummary(config, paypalOrderId);
    }
    const issueDesc = data.details?.[0]?.description || data.message || `HTTP ${res.status}`;
    return {
      paypalOrderId,
      orderStatus: String(data.status || 'FAILED'),
      captureId: null,
      captureStatus: issueName || 'FAILED',
      captureCurrency: null,
      captureAmount: null,
      rawStatusIssue: issueDesc,
    };
  }

  return parsePaypalCapturePayload(paypalOrderId, data);
}

export async function getPaypalOrderCaptureSummary(
  config: ResolvedPaypalConfig,
  paypalOrderId: string
): Promise<CapturePaypalOrderResult> {
  if (!/^[A-Z0-9_-]{8,64}$/i.test(paypalOrderId)) {
    throw new Error('Invalid PayPal order ID format.');
  }

  const accessToken = await getPaypalAccessToken(config);
  const res = await fetch(
    `${config.baseUrl}/v2/checkout/orders/${encodeURIComponent(paypalOrderId)}`,
    {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        Accept: 'application/json',
      },
    }
  );

  const data = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (!res.ok) {
    const issueDesc = data.details?.[0]?.description || data.message || `HTTP ${res.status}`;
    throw new Error(`Failed to fetch PayPal order details: ${issueDesc}`);
  }

  return parsePaypalCapturePayload(paypalOrderId, data);
}

function parsePaypalCapturePayload(
  paypalOrderId: string,
  data: Record<string, any>
): CapturePaypalOrderResult {
  const purchaseUnit = Array.isArray(data.purchase_units) ? data.purchase_units[0] : null;
  const capture = Array.isArray(purchaseUnit?.payments?.captures)
    ? purchaseUnit.payments.captures[0]
    : null;

  const captureAmountNum =
    capture?.amount?.value !== undefined ? Number(capture.amount.value) : null;

  return {
    paypalOrderId: String(data.id || paypalOrderId),
    orderStatus: String(data.status || ''),
    captureId: capture?.id ? String(capture.id) : null,
    captureStatus: capture?.status ? String(capture.status) : null,
    captureCurrency: capture?.amount?.currency_code
      ? String(capture.amount.currency_code).toUpperCase()
      : null,
    captureAmount:
      captureAmountNum !== null && Number.isFinite(captureAmountNum)
        ? captureAmountNum
        : null,
    payerEmail: data.payer?.email_address ? String(data.payer.email_address) : undefined,
    payerId: data.payer?.payer_id ? String(data.payer.payer_id) : undefined,
    paidAt: capture?.create_time ? String(capture.create_time) : undefined,
  };
}

export interface PaypalWebhookVerificationInput {
  config: ResolvedPaypalConfig;
  authAlgo: string;
  certUrl: string;
  transmissionId: string;
  transmissionSig: string;
  transmissionTime: string;
  webhookEvent: Record<string, any>;
}

function isAllowedPaypalCertUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return host === 'api.paypal.com' || host === 'api.sandbox.paypal.com' || host.endsWith('.paypal.com');
  } catch {
    return false;
  }
}

export async function verifyPaypalWebhookSignatureApi(
  input: PaypalWebhookVerificationInput
): Promise<{ verified: boolean; status: string; reason?: string }> {
  if (!input.config.webhookId) {
    return { verified: false, status: 'UNCONFIGURED', reason: 'PAYPAL_WEBHOOK_ID is not configured.' };
  }
  if (!isAllowedPaypalCertUrl(input.certUrl)) {
    return { verified: false, status: 'INVALID_CERT_URL', reason: 'Untrusted PayPal cert URL.' };
  }

  const accessToken = await getPaypalAccessToken(input.config);
  const res = await fetch(`${input.config.baseUrl}/v1/notifications/verify-webhook-signature`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      auth_algo: input.authAlgo,
      cert_url: input.certUrl,
      transmission_id: input.transmissionId,
      transmission_sig: input.transmissionSig,
      transmission_time: input.transmissionTime,
      webhook_id: input.config.webhookId,
      webhook_event: input.webhookEvent,
    }),
  });

  const data = (await res.json().catch(() => ({}))) as Record<string, any>;
  const verificationStatus = String(data.verification_status || (res.ok ? 'UNKNOWN' : `HTTP_${res.status}`));

  if (!res.ok || verificationStatus !== 'SUCCESS') {
    return {
      verified: false,
      status: verificationStatus,
      reason: data.message || `Webhook verification returned ${verificationStatus}`,
    };
  }

  return { verified: true, status: 'SUCCESS' };
}
