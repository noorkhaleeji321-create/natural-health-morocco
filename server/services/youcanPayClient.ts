import crypto from 'crypto';
import type { BankSettings } from '../../src/types.js';

export type YouCanPayMode = 'sandbox' | 'live';

export interface ResolvedYouCanPayConfig {
  publicKey: string;
  privateKey: string;
  mode: YouCanPayMode;
  baseUrl: string;
  scriptUrl: string;
}

const YOUCAN_PAY_BASE_URLS: Record<YouCanPayMode, string> = {
  sandbox: 'https://youcanpay.com/sandbox',
  live: 'https://youcanpay.com',
};

export const YOUCAN_PAY_SCRIPT_URL = 'https://youcanpay.com/js/ycpay.js';

export function resolveYoucanPayConfig(
  bankSettings?: Partial<BankSettings> | null
): ResolvedYouCanPayConfig {
  const publicKey = String(
    process.env.YOUCAN_PAY_PUBLIC_KEY ||
      process.env.VITE_YOUCAN_PAY_PUBLIC_KEY ||
      bankSettings?.youcanPayPublicKey ||
      bankSettings?.cardPublishableKey ||
      ''
  ).trim();

  // Private key MUST ONLY come from server environment variables — never from Firestore or client payloads
  const privateKey = String(
    process.env.YOUCAN_PAY_PRIVATE_KEY || process.env.YOUCAN_PAY_SECRET_KEY || ''
  ).trim();

  const envMode = String(process.env.YOUCAN_PAY_MODE || '')
    .trim()
    .toLowerCase();

  const hasSandboxKey =
    publicKey.startsWith('pub_sandbox_') || privateKey.startsWith('pri_sandbox_');
  const hasLiveKeys =
    publicKey.startsWith('pub_live_') && privateKey.startsWith('pri_live_');

  let mode: YouCanPayMode;
  if (hasSandboxKey) {
    // Sandbox keys must always talk to the YouCan Pay sandbox endpoint
    mode = 'sandbox';
  } else if (envMode === 'live' || envMode === 'sandbox') {
    mode = envMode;
  } else if (hasLiveKeys) {
    mode = 'live';
  } else {
    mode =
      String(bankSettings?.paymentMode || 'sandbox')
        .trim()
        .toLowerCase() === 'live'
        ? 'live'
        : 'sandbox';
  }

  return {
    publicKey,
    privateKey,
    mode,
    baseUrl: YOUCAN_PAY_BASE_URLS[mode],
    scriptUrl: YOUCAN_PAY_SCRIPT_URL,
  };
}

export function madToCentimes(totalMad: number): number {
  if (!Number.isFinite(totalMad) || totalMad <= 0) {
    throw new Error('المبلغ الإجمالي غير صالح.');
  }
  const centimes = Math.round(totalMad * 100);
  if (!Number.isInteger(centimes) || centimes < 100) {
    throw new Error('الحد الأدنى للدفع بالبطاقة هو 1.00 درهم.');
  }
  return centimes;
}

export interface TokenizeYouCanPayParams {
  config: ResolvedYouCanPayConfig;
  orderId: string;
  amountCentimes: number;
  successUrl: string;
  errorUrl: string;
  customerIp?: string;
  customer: {
    name: string;
    phone: string;
    email?: string;
    address: string;
    city: string;
    countryCode?: string;
  };
  metadata?: Record<string, string | number>;
}

export interface TokenizeYouCanPayResult {
  transactionId: string;
  tokenId: string;
}

export async function tokenizeYouCanPayOrderApi(
  params: TokenizeYouCanPayParams
): Promise<TokenizeYouCanPayResult> {
  if (!params.config.privateKey) {
    throw new Error(
      'مفتاح YouCan Pay السري (YOUCAN_PAY_PRIVATE_KEY) غير مضبوط على الخادم بعد.'
    );
  }

  const payload = {
    pri_key: params.config.privateKey,
    order_id: params.orderId,
    amount: String(params.amountCentimes),
    currency: 'MAD',
    is_sandbox: params.config.mode === 'sandbox',
    success_url: params.successUrl,
    error_url: params.errorUrl,
    ...(params.customerIp ? { customer_ip: params.customerIp } : {}),
    customer: {
      name: params.customer.name.slice(0, 120),
      address: params.customer.address.slice(0, 250),
      zip_code: '00000',
      city: params.customer.city.slice(0, 80),
      state: params.customer.city.slice(0, 80),
      country_code: (params.customer.countryCode || 'MA').slice(0, 4),
      phone: params.customer.phone.slice(0, 32),
      ...(params.customer.email ? { email: params.customer.email.slice(0, 160) } : {}),
    },
    ...(params.metadata ? { metadata: params.metadata } : {}),
  };

  const res = await fetch(`${params.config.baseUrl}/api/tokenize`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(payload),
  });

  const data = (await res.json().catch(() => ({}))) as Record<string, any>;

  const tokenId = String(data?.token?.id || data?.token_id || '').trim();
  const transactionId = String(data?.transaction_id || data?.transaction?.id || '').trim();

  if (!res.ok || !tokenId) {
    const detail =
      data?.message ||
      data?.error ||
      (typeof data?.errors === 'object' ? JSON.stringify(data.errors) : '') ||
      `HTTP ${res.status}`;
    throw new Error(`YouCan Pay tokenize failed: ${detail}`);
  }

  return {
    transactionId: transactionId || tokenId,
    tokenId,
  };
}

export interface YouCanPayTransactionDetails {
  transactionId: string;
  orderId: string;
  status: string;
  amountCentimes: number | null;
  currency: string;
  paidAt?: string;
}

function parseTransactionPayload(
  fallbackTxId: string,
  raw: Record<string, any>
): YouCanPayTransactionDetails {
  const tx = (raw?.transaction && typeof raw.transaction === 'object'
    ? raw.transaction
    : raw?.data && typeof raw.data === 'object'
    ? raw.data
    : raw) as Record<string, any>;

  const rawAmount = tx?.amount;
  const amountNum = rawAmount !== undefined && rawAmount !== null ? Number(rawAmount) : NaN;

  const statusNum = Number(tx?.status);
  let normalizedStatus = String(tx?.status || '').trim().toLowerCase();
  // YouCan Pay sometimes encodes numeric status: 1 = paid
  if (normalizedStatus === '1' || statusNum === 1 || tx?.is_paid === true) {
    normalizedStatus = 'paid';
  }

  return {
    transactionId: String(tx?.id || tx?.transaction_id || fallbackTxId).trim(),
    orderId: String(
      tx?.order_id || tx?.metadata?.order_id || ''
    ).trim(),
    status: normalizedStatus,
    amountCentimes: Number.isFinite(amountNum) ? Math.round(amountNum) : null,
    currency: String(tx?.currency || 'MAD').trim().toUpperCase(),
    paidAt: tx?.paid_at ? String(tx.paid_at) : tx?.updated_at ? String(tx.updated_at) : undefined,
  };
}

export async function fetchYouCanPayTransactionApi(
  config: ResolvedYouCanPayConfig,
  transactionId: string
): Promise<YouCanPayTransactionDetails> {
  if (!config.privateKey) {
    throw new Error('YOUCAN_PAY_PRIVATE_KEY is not configured.');
  }
  if (!/^[a-zA-Z0-9_-]{6,128}$/.test(transactionId)) {
    throw new Error('Invalid YouCan Pay transaction ID format.');
  }

  const basicAuth = Buffer.from(`${config.privateKey}:`).toString('base64');

  // 1. Primary API v2 endpoint
  const v2Res = await fetch(
    `${config.baseUrl}/api/v2/transactions/${encodeURIComponent(transactionId)}`,
    {
      method: 'GET',
      headers: {
        Authorization: `Basic ${basicAuth}`,
        Accept: 'application/json',
      },
    }
  );

  if (v2Res.ok) {
    const v2Data = (await v2Res.json().catch(() => ({}))) as Record<string, any>;
    return parseTransactionPayload(transactionId, v2Data);
  }

  // 2. Fallback to v1 transaction endpoint if v2 returns 404/401
  let v1Res: Response;
  try {
    v1Res = await fetch(
      `${config.baseUrl}/api/transactions/${encodeURIComponent(transactionId)}?pri_key=${encodeURIComponent(
        config.privateKey
      )}`,
      {
        method: 'GET',
        headers: {
          Authorization: `Basic ${basicAuth}`,
          Accept: 'application/json',
        },
      }
    );
  } catch (netErr: any) {
    const safeMsg = String(netErr?.message || 'Network error').replace(/pri_key=[^&\s]+/gi, 'pri_key=[REDACTED]');
    throw new Error(`Failed to contact YouCan Pay transaction API: ${safeMsg}`);
  }

  const v1Data = (await v1Res.json().catch(() => ({}))) as Record<string, any>;
  if (!v1Res.ok) {
    const rawErr = String(
      v1Data?.message || v1Data?.error || `HTTP ${v1Res.status} (v2: ${v2Res.status})`
    );
    const errText = rawErr.replace(/pri_key=[^&\s]+/gi, 'pri_key=[REDACTED]');
    throw new Error(`Failed to fetch YouCan Pay transaction: ${errText}`);
  }

  return parseTransactionPayload(transactionId, v1Data);
}

export function isYouCanPayPaidStatus(status: string): boolean {
  const s = String(status || '').trim().toLowerCase();
  return s === 'paid' || s === 'succeeded' || s === 'completed' || s === 'success';
}

export function verifyYouCanPayWebhookSignature(params: {
  rawBody: Buffer | string;
  signatureHeader: string;
  privateKey: string;
}): boolean {
  const cleanSig = String(params.signatureHeader || '').trim().toLowerCase();
  if (!params.privateKey || !cleanSig || !/^[0-9a-f]{64}$/.test(cleanSig)) {
    return false;
  }

  const expectedHex = crypto
    .createHmac('sha256', params.privateKey)
    .update(params.rawBody)
    .digest('hex')
    .toLowerCase();

  try {
    const expectedBuf = Buffer.from(expectedHex, 'hex');
    const actualBuf = Buffer.from(cleanSig, 'hex');
    if (expectedBuf.length !== actualBuf.length || expectedBuf.length === 0) {
      return false;
    }
    return crypto.timingSafeEqual(expectedBuf, actualBuf);
  } catch {
    return false;
  }
}
