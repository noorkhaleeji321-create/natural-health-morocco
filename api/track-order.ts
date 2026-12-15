import fs from 'fs';
import path from 'path';
import { initializeApp, getApps } from 'firebase/app';
import { getFirestore, doc, getDoc, collection, getDocs, query, where, limit } from 'firebase/firestore/lite';
import {
  findOrderByTrackingAdmin,
  isAdminCredentialsConfigured,
  matchesOrderTracking,
  normalizeTrackingOrderIdAdmin,
  normalizeTrackingPhoneAdmin,
  sanitizeOrderForPublicTracking,
} from '../server/services/firestoreAdminSdk.js';

let appPromise: Promise<any> | null = null;
let dbPromise: Promise<any> | null = null;

function loadFirebaseConfig(): Record<string, any> {
  const configPath = path.join(process.cwd(), 'firebase-applet-config.json');
  if (fs.existsSync(configPath)) {
    return JSON.parse(fs.readFileSync(configPath, 'utf8'));
  }

  if (process.env.VITE_FIREBASE_API_KEY && process.env.VITE_FIREBASE_PROJECT_ID) {
    return {
      apiKey: process.env.VITE_FIREBASE_API_KEY,
      authDomain: process.env.VITE_FIREBASE_AUTH_DOMAIN,
      projectId: process.env.VITE_FIREBASE_PROJECT_ID,
      storageBucket: process.env.VITE_FIREBASE_STORAGE_BUCKET,
      messagingSenderId: process.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
      appId: process.env.VITE_FIREBASE_APP_ID,
      firestoreDatabaseId: process.env.VITE_FIREBASE_DATABASE_ID,
    };
  }

  throw new Error('Firebase configuration not found');
}

async function getDb() {
  if (!dbPromise) {
    dbPromise = (async () => {
      try {
        const config = loadFirebaseConfig();
        if (!appPromise) {
          appPromise = Promise.resolve(
            getApps().find((a) => a.name === 'vercel-track-order') ||
              initializeApp(config, 'vercel-track-order')
          );
        }
        const app = await appPromise;
        return getFirestore(app, config.firestoreDatabaseId);
      } catch (err) {
        appPromise = null;
        dbPromise = null;
        throw err;
      }
    })();
  }
  return dbPromise;
}

function sendJson(res: any, statusCode: number, body: any) {
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.end(JSON.stringify(body));
}

export default async function handler(req: any, res: any) {
  try {
    let rawOrderId = '';
    let rawPhone = '';

    if (req.method === 'POST') {
      let body = req.body;
      if (typeof body === 'string') {
        try {
          body = JSON.parse(body);
        } catch {
          body = {};
        }
      }
      rawOrderId = String(body?.orderId || req.query?.orderId || '').trim();
      rawPhone = String(body?.phone || req.query?.phone || '').trim();
    } else {
      rawOrderId = String(req.query?.orderId || '').trim();
      rawPhone = String(req.query?.phone || '').trim();
    }

    if (!rawOrderId || !rawPhone) {
      return sendJson(res, 400, {
        success: false,
        error: 'يرجى إدخال رقم الطلب ورقم الهاتف المسجل.',
      });
    }

    if (rawOrderId.length > 128 || rawPhone.length > 40) {
      return sendJson(res, 400, {
        success: false,
        error: 'بيانات البحث غير صالحة.',
      });
    }

    const cleanId = normalizeTrackingOrderIdAdmin(rawOrderId);
    const cleanPhoneDigits = normalizeTrackingPhoneAdmin(rawPhone);

    if (cleanId.length < 4 || cleanPhoneDigits.length < 6) {
      return sendJson(res, 404, {
        success: false,
        error: 'لم يتم العثور على طلب يطابق هذا الرقم وهذا الهاتف. يرجى التأكد من صحة البيانات أو مراجعة رقم الطلب المستلم.',
      });
    }

    // Primary Path: Privileged Firebase Admin SDK lookup (works even when browser orders read is strictly locked)
    if (isAdminCredentialsConfigured()) {
      try {
        const adminMatch = await findOrderByTrackingAdmin(rawOrderId, rawPhone);
        if (adminMatch) {
          return sendJson(res, 200, {
            success: true,
            order: sanitizeOrderForPublicTracking(adminMatch),
          });
        }
        return sendJson(res, 404, {
          success: false,
          error: 'لم يتم العثور على طلب يطابق هذا الرقم وهذا الهاتف. يرجى التأكد من صحة البيانات أو مراجعة رقم الطلب المستلم.',
        });
      } catch (adminErr: any) {
        console.warn('[Vercel Track Order] Admin SDK lookup error, falling back:', adminErr?.message || adminErr);
      }
    }

    // Fallback Path (only used when Admin SDK credentials are not configured yet)
    const db = await getDb();
    const directCandidates = Array.from(
      new Set([cleanId, cleanId.startsWith('SAID-') ? cleanId : `SAID-${cleanId}`].filter(Boolean))
    );

    for (const candidateDocId of directCandidates) {
      try {
        const snap = await getDoc(doc(db, 'orders', candidateDocId));
        if (snap.exists()) {
          const order = { ...snap.data(), id: snap.id } as Record<string, any>;
          if (matchesOrderTracking(order, rawOrderId, rawPhone)) {
            return sendJson(res, 200, {
              success: true,
              order: sanitizeOrderForPublicTracking(order),
            });
          }
        }
      } catch {
        // Continue to next candidate
      }
    }

    for (const candidateNum of directCandidates) {
      try {
        const q = query(collection(db, 'orders'), where('orderNumber', '==', candidateNum), limit(5));
        const qSnap = await getDocs(q);
        for (const d of qSnap.docs) {
          const order = { ...d.data(), id: d.id } as Record<string, any>;
          if (matchesOrderTracking(order, rawOrderId, rawPhone)) {
            return sendJson(res, 200, {
              success: true,
              order: sanitizeOrderForPublicTracking(order),
            });
          }
        }
      } catch {
        // Continue to bounded fallback
      }
    }

    try {
      const snap = await getDocs(query(collection(db, 'orders'), limit(150)));
      for (const d of snap.docs) {
        const order = { ...d.data(), id: d.id } as Record<string, any>;
        if (matchesOrderTracking(order, rawOrderId, rawPhone)) {
          return sendJson(res, 200, {
            success: true,
            order: sanitizeOrderForPublicTracking(order),
          });
        }
      }
    } catch {
      // Blocked by strict Firestore read rules when Admin SDK is unconfigured
    }

    return sendJson(res, 404, {
      success: false,
      error: 'لم يتم العثور على طلب يطابق هذا الرقم وهذا الهاتف. يرجى التأكد من صحة البيانات أو مراجعة رقم الطلب المستلم.',
    });
  } catch (err: any) {
    console.error('[Vercel Track Order] Error:', err?.message || err);
    return sendJson(res, 500, {
      success: false,
      error: 'تعذر التحقق من الطلب حالياً، يرجى المحاولة بعد لحظات.',
    });
  }
}
