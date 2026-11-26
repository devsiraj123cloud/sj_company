import { Router } from 'express';
import { env } from '../config/env';
import {
  verifyWebhookSignature,
  processWebhookEvent,
  sendTextMessage,
} from '../services/whatsappService';
import { asyncHandler } from '../utils/asyncHandler';
import logger from '../config/logger';

const router = Router();

/**
 * Meta webhook verification challenge
 */
router.get('/webhook', (req, res) => {
  const mode = req.query['hub.mode'];
  const token = req.query['hub.verify_token'];
  const challenge = req.query['hub.challenge'];

  if (mode === 'subscribe' && token === env.WHATSAPP_VERIFY_TOKEN) {
    logger.info('WhatsApp webhook verified successfully');
    return res.status(200).send(challenge);
  }

  logger.warn('WhatsApp webhook verification failed');
  return res.sendStatus(403);
});

/**
 * Webhook handler for incoming messages
 */
router.post(
  '/webhook',
  asyncHandler(async (req, res) => {
    const signature = req.headers['x-hub-signature-256'] as string;

    if (env.PRODUCTION_MODE === 'true' && signature) {
      const isValid = verifyWebhookSignature(req.body, signature);
      if (!isValid) {
        logger.warn('WhatsApp webhook signature verification failed');
        return res.status(401).json({ error: 'Invalid signature' });
      }
    }

    await processWebhookEvent(req.body);
    // Meta requires immediate 200 OK
    res.status(200).json({ status: 'received' });
  })
);

/**
 * Send test confirmation message
 */
router.post(
  '/send-test',
  asyncHandler(async (req, res) => {
    const { to, message } = req.body;
    if (!to || !message) {
      return res.status(400).json({ error: 'to and message are required' });
    }
    await sendTextMessage(to, message);
    res.json({ success: true, message: 'Message sent or logged in mock mode' });
  })
);

export default router;
