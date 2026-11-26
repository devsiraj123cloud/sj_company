import axios from 'axios';
import { CallRecord } from '@prisma/client';
import prisma from '../config/database';

export type CallStatus = 'INITIATED' | 'RINGING' | 'ANSWERED' | 'COMPLETED' | 'NO_ANSWER' | 'BUSY' | 'FAILED';

const PRODUCTION_MODE = process.env.PRODUCTION_MODE === 'true';
const PLIVO_AUTH_ID = process.env.PLIVO_AUTH_ID || '';
const PLIVO_AUTH_TOKEN = process.env.PLIVO_AUTH_TOKEN || '';
const PLIVO_CALLER_ID = process.env.PLIVO_CALLER_ID || '';
const PLIVO_ANSWER_URL = process.env.PLIVO_ANSWER_URL || 'https://s3.amazonaws.com/static.plivo.com/answer.xml';

const MAX_CALL_RETRIES = parseInt(process.env.MAX_CALL_RETRIES || '2', 10);
const RETRY_INTERVAL_MINUTES = parseInt(process.env.RETRY_INTERVAL_MINUTES || '15', 10);

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface CallSummary {
  INITIATED: number;
  RINGING: number;
  ANSWERED: number;
  COMPLETED: number;
  NO_ANSWER: number;
  BUSY: number;
  FAILED: number;
  total: number;
}

// In-memory retry timeout registry (keyed by callRecordId)
const pendingRetries = new Map<string, NodeJS.Timeout>();
// Key for driver-date -> Set of callRecordIds with pending retries
const driverDateRetries = new Map<string, Set<string>>();

function driverDateKey(driverId: string, reportDate: string): string {
  return `${driverId}:${reportDate}`;
}

// ---------------------------------------------------------------------------
// Initiate Call
// ---------------------------------------------------------------------------

/**
 * Creates a CallRecord in the DB (status=INITIATED) and, in PRODUCTION_MODE,
 * places the call via the Plivo REST API.
 * In MOCK mode: creates the DB record and simulates COMPLETED after 2 seconds.
 */
export async function initiateCall(
  driverId: string,
  mobileNumber: string,
  reportDate: string,
): Promise<CallRecord> {
  // Count existing attempts for this driver + date
  const existingAttempts = await prisma.callRecord.count({
    where: { driverId, reportDate: new Date(reportDate) },
  });

  const callRecord = await prisma.callRecord.create({
    data: {
      driverId,
      mobileNumber,
      callStatus: 'INITIATED',
      attemptNumber: existingAttempts + 1,
      scheduledAt: new Date(),
      initiatedAt: new Date(),
      reportDate: new Date(reportDate),
    },
  });

  if (!PRODUCTION_MODE) {
    console.log(
      `MOCK: Call initiated for driver ${driverId} at ${mobileNumber} (record ${callRecord.id})`,
    );
    // Simulate the call completing after 2 seconds
    setTimeout(async () => {
      try {
        await prisma.callRecord.update({
          where: { id: callRecord.id },
          data: {
            callStatus: 'COMPLETED',
            answeredAt: new Date(),
            endedAt: new Date(Date.now() + 30_000),
            duration: 30,
          },
        });
        console.log(`MOCK: Call ${callRecord.id} marked COMPLETED`);
      } catch (err) {
        console.error('MOCK: failed to update call record', err);
      }
    }, 2000);

    return callRecord;
  }

  // Production: call Plivo
  try {
    const plivoUrl = `https://api.plivo.com/v1/Account/${PLIVO_AUTH_ID}/Call/`;

    const response = await axios.post(
      plivoUrl,
      {
        from: PLIVO_CALLER_ID,
        to: mobileNumber,
        answer_url: PLIVO_ANSWER_URL,
        answer_method: 'GET',
        hangup_url: `${process.env.BACKEND_URL}/api/calls/webhook`,
        hangup_method: 'POST',
      },
      {
        auth: {
          username: PLIVO_AUTH_ID,
          password: PLIVO_AUTH_TOKEN,
        },
        headers: { 'Content-Type': 'application/json' },
      },
    );

    const plivoCallUuid: string = response.data.request_uuid || response.data.call_uuid || '';

    const updated = await prisma.callRecord.update({
      where: { id: callRecord.id },
      data: {
        callStatus: 'RINGING',
        plivoCallUuid,
        rawResponse: JSON.stringify(response.data),
      },
    });

    console.log(`Call initiated: ${callRecord.id} → Plivo UUID ${plivoCallUuid}`);
    return updated;
  } catch (err: any) {
    // Mark as FAILED if Plivo call errors
    const failed = await prisma.callRecord.update({
      where: { id: callRecord.id },
      data: {
        callStatus: 'FAILED',
        rawResponse: JSON.stringify({ error: err.message }),
      },
    });
    console.error('Plivo call failed:', err.message);
    return failed;
  }
}

// ---------------------------------------------------------------------------
// Handle Call Webhook
// ---------------------------------------------------------------------------

/**
 * Processes Plivo status callback and updates the CallRecord in the DB.
 */
export async function handleCallWebhook(payload: any): Promise<void> {
  const plivoCallUuid: string =
    payload.CallUUID || payload.call_uuid || payload.RequestUUID || '';
  const rawEvent: string = payload.Event || payload.CallStatus || '';

  if (!plivoCallUuid) {
    console.warn('CallWebhook: no CallUUID in payload', payload);
    return;
  }

  // Map Plivo event strings to our enum
  const statusMap: Record<string, CallStatus> = {
    initiated: 'INITIATED',
    ringing: 'RINGING',
    'in-progress': 'ANSWERED',
    answered: 'ANSWERED',
    completed: 'COMPLETED',
    'no-answer': 'NO_ANSWER',
    busy: 'BUSY',
    failed: 'FAILED',
    hangup: 'COMPLETED',
  };
  const newStatus: CallStatus = statusMap[rawEvent.toLowerCase()] ?? 'FAILED';

  const record = await prisma.callRecord.findFirst({
    where: { plivoCallUuid },
  });

  if (!record) {
    console.warn(`CallWebhook: no record found for UUID ${plivoCallUuid}`);
    return;
  }

  const updateData: any = {
    callStatus: newStatus,
    rawResponse: JSON.stringify(payload),
  };

  if (newStatus === 'ANSWERED') {
    updateData.answeredAt = new Date();
  }

  if (newStatus === 'COMPLETED' || newStatus === 'FAILED' || newStatus === 'NO_ANSWER' || newStatus === 'BUSY') {
    updateData.endedAt = new Date();
    if (payload.Duration) updateData.duration = parseInt(payload.Duration, 10);
    if (payload.TotalCost) updateData.cost = parseFloat(payload.TotalCost);
    // Cancel any pending retries if completed successfully
    if (newStatus === 'COMPLETED' || newStatus === 'ANSWERED') {
      cancelPendingRetries(record.driverId, record.reportDate.toISOString().split('T')[0]);
    }
  }

  await prisma.callRecord.update({
    where: { id: record.id },
    data: updateData,
  });

  console.log(`CallWebhook: ${plivoCallUuid} → ${newStatus}`);
}

// ---------------------------------------------------------------------------
// Retry Scheduling
// ---------------------------------------------------------------------------

/**
 * Schedules a retry call after `delayMinutes`, but only if the driver hasn't
 * already submitted their report.
 */
export function scheduleRetry(callRecordId: string, delayMinutes: number): void {
  const delayMs = delayMinutes * 60 * 1000;

  const timer = setTimeout(async () => {
    // Remove from pending registry
    pendingRetries.delete(callRecordId);

    try {
      const record = await prisma.callRecord.findUnique({ where: { id: callRecordId } });
      if (!record) {
        console.warn(`scheduleRetry: callRecord ${callRecordId} not found`);
        return;
      }

      const reportDateStr = record.reportDate.toISOString().split('T')[0];

      // Check if driver already submitted
      const report = await prisma.dailyReport.findUnique({
        where: {
          driverId_reportDate: {
            driverId: record.driverId,
            reportDate: record.reportDate,
          },
        },
      });

      if (report && (report.status === 'APPROVED' || report.status === 'PENDING')) {
        console.log(`scheduleRetry: driver ${record.driverId} already submitted, skipping retry`);
        // Clean up driverDateRetries registry
        const key = driverDateKey(record.driverId, reportDateStr);
        driverDateRetries.get(key)?.delete(callRecordId);
        return;
      }

      // Check attempt count
      const totalAttempts = await prisma.callRecord.count({
        where: { driverId: record.driverId, reportDate: record.reportDate },
      });

      if (totalAttempts >= MAX_CALL_RETRIES + 1) {
        console.log(`scheduleRetry: max retries (${MAX_CALL_RETRIES}) reached for driver ${record.driverId}`);
        return;
      }

      console.log(`scheduleRetry: placing retry call for driver ${record.driverId}`);
      await initiateCall(record.driverId, record.mobileNumber, reportDateStr);
    } catch (err) {
      console.error('scheduleRetry error:', err);
    }
  }, delayMs);

  pendingRetries.set(callRecordId, timer);

  // Track by driver+date
  // We need to look up the callRecord to get driverId. For the registry, store by callRecordId for now
  // The cancelPendingRetries uses a separate driverDateRetries map
  console.log(`scheduleRetry: retry scheduled for callRecord ${callRecordId} in ${delayMinutes}m`);
}

/**
 * Registers a callRecordId under a driver+date key so it can be batch-cancelled.
 */
export function registerRetryForDriver(
  callRecordId: string,
  driverId: string,
  reportDate: string,
): void {
  const key = driverDateKey(driverId, reportDate);
  if (!driverDateRetries.has(key)) {
    driverDateRetries.set(key, new Set());
  }
  driverDateRetries.get(key)!.add(callRecordId);
}

/**
 * Cancels all scheduled retry timeouts for a given driver and report date.
 */
export function cancelPendingRetries(driverId: string, reportDate: string): void {
  const key = driverDateKey(driverId, reportDate);
  const ids = driverDateRetries.get(key);

  if (!ids || ids.size === 0) {
    return;
  }

  for (const id of ids) {
    const timer = pendingRetries.get(id);
    if (timer) {
      clearTimeout(timer);
      pendingRetries.delete(id);
      console.log(`cancelPendingRetries: cancelled retry ${id} for driver ${driverId}`);
    }
  }

  driverDateRetries.delete(key);
}

// ---------------------------------------------------------------------------
// Daily Summary
// ---------------------------------------------------------------------------

/**
 * Returns a count of CallRecords grouped by status for today.
 */
export async function getTodayCallSummary(): Promise<CallSummary> {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const tomorrow = new Date(today);
  tomorrow.setDate(tomorrow.getDate() + 1);

  const records = await prisma.callRecord.findMany({
    where: {
      reportDate: { gte: today, lt: tomorrow },
    },
    select: { callStatus: true },
  });

  const summary: CallSummary = {
    INITIATED: 0,
    RINGING: 0,
    ANSWERED: 0,
    COMPLETED: 0,
    NO_ANSWER: 0,
    BUSY: 0,
    FAILED: 0,
    total: records.length,
  };

  for (const r of records) {
    summary[r.callStatus]++;
  }

  return summary;
}
