import OpenAI from 'openai';

const OPENAI_API_KEY = process.env.OPENAI_API_KEY || '';
const PRODUCTION_MODE = process.env.PRODUCTION_MODE === 'true';

const openai = new OpenAI({ apiKey: OPENAI_API_KEY });

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ExtractionResult {
  vehicle_number: string | null;
  driver_name: string | null;
  report_date: string | null;       // YYYY-MM-DD
  starting_km: number | null;
  ending_km: number | null;
  distance_km: number | null;
  starting_time: string | null;     // HH:MM
  ending_time: string | null;       // HH:MM
  confidence: number;               // 0–1
  requires_review: boolean;
  raw_response?: string;
  validation_errors?: string[];
}

// ---------------------------------------------------------------------------
// System prompt
// ---------------------------------------------------------------------------

const EXTRACTION_SYSTEM_PROMPT = `You are an AI assistant that extracts data from km-register / daily duty sheet images used by transport fleet drivers.

Extract the following fields from the image and return ONLY valid JSON (no markdown, no explanation):

{
  "vehicle_number": "<string or null>",
  "driver_name": "<string or null>",
  "report_date": "<YYYY-MM-DD or null>",
  "starting_km": <number or null>,
  "ending_km": <number or null>,
  "distance_km": <number or null>,
  "starting_time": "<HH:MM or null>",
  "ending_time": "<HH:MM or null>",
  "confidence": <0.0–1.0>,
  "requires_review": <true|false>
}

Rules:
- vehicle_number: registration plate, e.g. "MH12AB1234"
- report_date: the date shown on the sheet in YYYY-MM-DD format
- starting_km / ending_km: odometer readings as plain numbers
- distance_km: ending_km - starting_km (compute it if not shown)
- starting_time / ending_time: 24-hour HH:MM format
- confidence: your overall confidence in the extraction (0 = cannot read, 1 = perfectly clear)
- requires_review: set true if any field is unclear, smudged, or inconsistent
- If a field is not visible or not applicable, return null`;

// ---------------------------------------------------------------------------
// Validation helpers
// ---------------------------------------------------------------------------

function isValidDate(dateStr: string | null): boolean {
  if (!dateStr) return false;
  const d = new Date(dateStr);
  return !isNaN(d.getTime()) && /^\d{4}-\d{2}-\d{2}$/.test(dateStr);
}

function isValidTime(timeStr: string | null): boolean {
  if (!timeStr) return false;
  return /^\d{2}:\d{2}$/.test(timeStr);
}

function validateExtractionResult(result: ExtractionResult): string[] {
  const errors: string[] = [];

  if (result.starting_km !== null && result.ending_km !== null) {
    if (result.ending_km < result.starting_km) {
      errors.push(`ending_km (${result.ending_km}) is less than starting_km (${result.starting_km})`);
    }
    const computedDistance = result.ending_km - result.starting_km;
    if (result.distance_km !== null) {
      const diff = Math.abs(result.distance_km - computedDistance);
      if (diff > 1) {
        errors.push(
          `distance_km (${result.distance_km}) does not match ending_km - starting_km (${computedDistance})`,
        );
      }
    }
  }

  if (result.report_date !== null && !isValidDate(result.report_date)) {
    errors.push(`report_date "${result.report_date}" is not a valid YYYY-MM-DD date`);
  }

  if (result.starting_time !== null && !isValidTime(result.starting_time)) {
    errors.push(`starting_time "${result.starting_time}" is not in HH:MM format`);
  }

  if (result.ending_time !== null && !isValidTime(result.ending_time)) {
    errors.push(`ending_time "${result.ending_time}" is not in HH:MM format`);
  }

  if (result.confidence < 0 || result.confidence > 1) {
    errors.push(`confidence ${result.confidence} is out of range [0, 1]`);
  }

  return errors;
}

// ---------------------------------------------------------------------------
// Main extraction function
// ---------------------------------------------------------------------------

/**
 * Extracts km-register fields from a vehicle duty image using GPT-4V.
 * In MOCK mode (PRODUCTION_MODE=false) returns realistic mock data.
 */
export async function extractKmRegister(imageBuffer: Buffer): Promise<ExtractionResult> {
  if (!PRODUCTION_MODE) {
    const mockResult: ExtractionResult = {
      vehicle_number: 'MH12AB1234',
      driver_name: 'Ramesh Kumar',
      report_date: new Date().toISOString().split('T')[0],
      starting_km: 45230,
      ending_km: 45478,
      distance_km: 248,
      starting_time: '08:15',
      ending_time: '18:45',
      confidence: 0.92,
      requires_review: false,
      validation_errors: [],
    };
    console.log('MOCK: AI extraction returning mock data');
    return mockResult;
  }

  const base64Image = imageBuffer.toString('base64');
  // Detect mime type from magic bytes
  const mimeType = detectMimeType(imageBuffer);

  let rawResponse = '';

  try {
    const response = await openai.chat.completions.create({
      model: 'gpt-4o',
      max_tokens: 1024,
      messages: [
        {
          role: 'system',
          content: EXTRACTION_SYSTEM_PROMPT,
        },
        {
          role: 'user',
          content: [
            {
              type: 'image_url',
              image_url: {
                url: `data:${mimeType};base64,${base64Image}`,
                detail: 'high',
              },
            },
            {
              type: 'text',
              text: 'Extract the km register data from this image and return valid JSON only.',
            },
          ],
        },
      ],
    });

    rawResponse = response.choices[0]?.message?.content || '';

    // Strip markdown code fences if present
    const jsonText = rawResponse
      .replace(/```json\s*/gi, '')
      .replace(/```\s*/g, '')
      .trim();

    const parsed = JSON.parse(jsonText) as ExtractionResult;

    // Ensure required fields exist
    const result: ExtractionResult = {
      vehicle_number: parsed.vehicle_number ?? null,
      driver_name: parsed.driver_name ?? null,
      report_date: parsed.report_date ?? null,
      starting_km: parsed.starting_km ?? null,
      ending_km: parsed.ending_km ?? null,
      distance_km: parsed.distance_km ?? null,
      starting_time: parsed.starting_time ?? null,
      ending_time: parsed.ending_time ?? null,
      confidence: typeof parsed.confidence === 'number' ? parsed.confidence : 0.5,
      requires_review: Boolean(parsed.requires_review),
      raw_response: rawResponse,
      validation_errors: [],
    };

    // Auto-compute distance if missing
    if (result.distance_km === null && result.starting_km !== null && result.ending_km !== null) {
      result.distance_km = result.ending_km - result.starting_km;
    }

    // Validate
    const errors = validateExtractionResult(result);
    result.validation_errors = errors;

    // Force review if confidence too low or validation errors
    if (result.confidence < 0.75 || errors.length > 0) {
      result.requires_review = true;
    }

    return result;
  } catch (err: any) {
    console.error('AI extraction error:', err);
    return {
      vehicle_number: null,
      driver_name: null,
      report_date: null,
      starting_km: null,
      ending_km: null,
      distance_km: null,
      starting_time: null,
      ending_time: null,
      confidence: 0,
      requires_review: true,
      raw_response: rawResponse,
      validation_errors: [`Extraction failed: ${err.message}`],
    };
  }
}

// ---------------------------------------------------------------------------
// Helper: detect MIME type from buffer magic bytes
// ---------------------------------------------------------------------------

function detectMimeType(buffer: Buffer): string {
  if (buffer.length < 4) return 'image/jpeg';
  const header = buffer.subarray(0, 4);
  if (header[0] === 0xff && header[1] === 0xd8) return 'image/jpeg';
  if (header[0] === 0x89 && header[1] === 0x50 && header[2] === 0x4e && header[3] === 0x47) return 'image/png';
  if (header[0] === 0x47 && header[1] === 0x49 && header[2] === 0x46) return 'image/gif';
  if (header[0] === 0x25 && header[1] === 0x50 && header[2] === 0x44 && header[3] === 0x46) return 'application/pdf';
  return 'image/jpeg';
}
