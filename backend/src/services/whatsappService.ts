import crypto from 'crypto';
import axios from 'axios';
import { Driver } from '@prisma/client';
import prisma from '../config/database';

const WHATSAPP_APP_SECRET = process.env.WHATSAPP_APP_SECRET || '';
const WHATSAPP_PHONE_NUMBER_ID = process.env.WHATSAPP_PHONE_NUMBER_ID || '';
const WHATSAPP_ACCESS_TOKEN = process.env.WHATSAPP_ACCESS_TOKEN || '';
const PRODUCTION_MODE = process.env.PRODUCTION_MODE === 'true';
const GRAPH_API_VERSION = process.env.GRAPH_API_VERSION || 'v18.0';
const GRAPH_API_BASE = `https://graph.facebook.com/${GRAPH_API_VERSION}`;

// ---------------------------------------------------------------------------
// Webhook Signature Verification
// ---------------------------------------------------------------------------

/**
 * Verifies the HMAC-SHA256 signature of an incoming WhatsApp webhook payload.
 * @param payload  Raw request body Buffer
 * @param signature  Value of the X-Hub-Signature-256 header (sha256=<hex>)
 */
export function verifyWebhookSignature(payload: Buffer, signature: string): boolean {
  if (!WHATSAPP_APP_SECRET) {
    console.warn('WHATSAPP_APP_SECRET not configured — skipping signature check');
    return true; // fail-open in dev; set to false for stricter behaviour
  }

  const expected = crypto
    .createHmac('sha256', WHATSAPP_APP_SECRET)
    .update(payload)
    .digest('hex');

  const received = signature.replace(/^sha256=/, '');

  try {
    return crypto.timingSafeEqual(
      Buffer.from(expected, 'hex'),
      Buffer.from(received, 'hex'),
    );
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Webhook Event Processing
// ---------------------------------------------------------------------------

export interface IncomingWhatsAppMessage {
  messageId: string;
  fromNumber: string;
  toNumber: string;
  messageType: string;
  mediaId?: string;
  timestamp: Date;
  rawPayload: any;
}

/**
 * Parses and stores an incoming WhatsApp webhook event.
 * Detects image messages, extracts sender, message ID, and timestamp.
 */
export async function processWebhookEvent(body: any): Promise<void> {
  try {
    const entry = body?.entry?.[0];
    const changes = entry?.changes?.[0];
    const value = changes?.value;

    if (!value) {
      console.warn('WhatsApp webhook: no value in payload');
      return;
    }

    const messages: any[] = value.messages || [];
    const metadata = value.metadata || {};
    const toNumber: string = metadata.phone_number_id || WHATSAPP_PHONE_NUMBER_ID;

    for (const msg of messages) {
      const messageId: string = msg.id;
      const fromNumber: string = msg.from;
      const messageType: string = msg.type; // text | image | document | ...
      const timestamp = new Date(Number(msg.timestamp) * 1000);

      let mediaId: string | undefined;
      if (messageType === 'image') {
        mediaId = msg.image?.id;
      } else if (messageType === 'document') {
        mediaId = msg.document?.id;
      }

      // Persist to DB
      const existing = await prisma.whatsAppMessage.findUnique({ where: { messageId } });
      if (existing) {
        console.log(`WhatsApp: duplicate message ${messageId}, skipping`);
        continue;
      }

      // Try to identify driver
      const driver = await identifyDriver(fromNumber);

      await prisma.whatsAppMessage.create({
        data: {
          messageId,
          fromNumber,
          toNumber,
          messageType,
          mediaId: mediaId ?? null,
          rawPayload: JSON.stringify(body),
          driverId: driver?.id ?? null,
          processed: false,
        },
      });

      console.log(
        `WhatsApp: stored message ${messageId} from ${fromNumber} (type=${messageType}, driver=${driver?.name ?? 'unknown'})`,
      );
    }
  } catch (err) {
    console.error('WhatsApp processWebhookEvent error:', err);
    throw err;
  }
}

// ---------------------------------------------------------------------------
// Media Download
// ---------------------------------------------------------------------------

export interface MediaDownloadResult {
  buffer: Buffer;
  mimeType: string;
}

/**
 * Downloads a WhatsApp media file by its media ID.
 * In MOCK mode (PRODUCTION_MODE=false) returns a placeholder buffer.
 */
export async function downloadMedia(mediaId: string): Promise<MediaDownloadResult> {
  if (!PRODUCTION_MODE) {
    console.log('MOCK: media download skipped');
    // Return a minimal valid JPEG placeholder
    const placeholder = Buffer.from(
      '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8U' +
        'HRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgN' +
        'DRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIy' +
        'MjIyMjL/wAARCAABAAEDASIAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AJQAB/9k=',
      'base64',
    );
    return { buffer: placeholder, mimeType: 'image/jpeg' };
  }

  // Step 1: Get the media URL from Graph API
  const metaRes = await axios.get(`${GRAPH_API_BASE}/${mediaId}`, {
    headers: { Authorization: `Bearer ${WHATSAPP_ACCESS_TOKEN}` },
  });
  const mediaUrl: string = metaRes.data.url;
  const mimeType: string = metaRes.data.mime_type || 'image/jpeg';

  // Step 2: Download the binary content
  const mediaRes = await axios.get(mediaUrl, {
    responseType: 'arraybuffer',
    headers: { Authorization: `Bearer ${WHATSAPP_ACCESS_TOKEN}` },
  });

  return { buffer: Buffer.from(mediaRes.data), mimeType };
}

// ---------------------------------------------------------------------------
// Send Text Message
// ---------------------------------------------------------------------------

/**
 * Sends a WhatsApp text message to a given number.
 * In MOCK mode only logs the message.
 */
export async function sendTextMessage(to: string, message: string): Promise<void> {
  if (!PRODUCTION_MODE) {
    console.log(`MOCK: WhatsApp message to ${to}: ${message}`);
    return;
  }

  await axios.post(
    `${GRAPH_API_BASE}/${WHATSAPP_PHONE_NUMBER_ID}/messages`,
    {
      messaging_product: 'whatsapp',
      to,
      type: 'text',
      text: { body: message },
    },
    {
      headers: {
        Authorization: `Bearer ${WHATSAPP_ACCESS_TOKEN}`,
        'Content-Type': 'application/json',
      },
    },
  );

  console.log(`WhatsApp: sent message to ${to}`);
}

// ---------------------------------------------------------------------------
// Driver Identification
// ---------------------------------------------------------------------------

/**
 * Looks up a driver in the database by their WhatsApp number.
 */
export async function identifyDriver(phoneNumber: string): Promise<Driver | null> {
  // Normalize: strip leading + and spaces
  const normalized = phoneNumber.replace(/\s+/g, '').replace(/^\+/, '');

  const driver = await prisma.driver.findFirst({
    where: {
      OR: [
        { whatsappNumber: phoneNumber },
        { whatsappNumber: normalized },
        { whatsappNumber: `+${normalized}` },
        { mobileNumber: phoneNumber },
        { mobileNumber: normalized },
        { mobileNumber: `+${normalized}` },
      ],
      status: 'ACTIVE',
    },
  });

  return driver;
}
