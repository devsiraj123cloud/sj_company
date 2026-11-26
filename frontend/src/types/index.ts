// ─── Enums ────────────────────────────────────────────────────────────────────

export type AdminRole = 'ADMIN' | 'SUPER_ADMIN';
export type DriverStatus = 'ACTIVE' | 'INACTIVE';
export type VehicleStatus = 'ACTIVE' | 'INACTIVE' | 'MAINTENANCE';
export type ReportStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'REVIEW';
export type CallStatus = 'INITIATED' | 'RINGING' | 'ANSWERED' | 'COMPLETED' | 'NO_ANSWER' | 'BUSY' | 'FAILED';
export type SyncStatus = 'PENDING' | 'SUCCESS' | 'FAILED';
export type GpsImportStatus = 'PENDING' | 'PROCESSING' | 'DONE' | 'FAILED';

// ─── Core Models ──────────────────────────────────────────────────────────────

export interface AdminUser {
  id: string;
  email: string;
  name: string;
  role: AdminRole;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface Driver {
  id: string;
  driverId: string;
  name: string;
  mobileNumber: string;
  whatsappNumber?: string;
  status: DriverStatus;
  joiningDate: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
  currentVehicle?: Vehicle;
  todayReport?: DailyReport;
}

export interface Vehicle {
  id: string;
  registrationNumber: string;
  make: string;
  model: string;
  year: number;
  status: VehicleStatus;
  notes?: string;
  createdAt: string;
  updatedAt: string;
  currentDriver?: Driver;
}

export interface DriverVehicleAssignment {
  id: string;
  driverId: string;
  vehicleId: string;
  assignedDate: string;
  unassignedDate?: string;
  isActive: boolean;
  driver?: Driver;
  vehicle?: Vehicle;
}

export interface DailyReport {
  id: string;
  reportDate: string;
  driverId: string;
  vehicleId: string;
  originalImagePath?: string;
  startingKm?: number;
  endingKm?: number;
  distanceKm?: number;
  startingTime?: string;
  endingTime?: string;
  dutyHours?: number;
  aiConfidence?: number;
  requiresReview: boolean;
  status: ReportStatus;
  adminNotes?: string;
  correctedBy?: string;
  correctedAt?: string;
  createdAt: string;
  updatedAt: string;
  driver?: Driver;
  vehicle?: Vehicle;
}

export interface CallRecord {
  id: string;
  driverId: string;
  mobileNumber: string;
  plivoCallUuid?: string;
  callStatus: CallStatus;
  attemptNumber: number;
  scheduledAt: string;
  initiatedAt?: string;
  answeredAt?: string;
  endedAt?: string;
  duration?: number;
  cost?: number;
  reportDate: string;
  createdAt: string;
  driver?: Driver;
}

export interface GpsRecord {
  id: string;
  gpsImportId: string;
  vehicleRegistration: string;
  recordDate: string;
  startKm?: number;
  endKm?: number;
  distanceKm?: number;
  createdAt: string;
}

export interface GpsImport {
  id: string;
  fileName: string;
  importedBy: string;
  recordCount: number;
  status: GpsImportStatus;
  errorMessage?: string;
  importedAt: string;
  createdAt: string;
}

export interface ExcelSyncLog {
  id: string;
  reportId?: string;
  operation: 'APPEND' | 'UPDATE';
  status: SyncStatus;
  errorMessage?: string;
  retryCount: number;
  syncedAt?: string;
  createdAt: string;
}

export interface SystemSetting {
  id: string;
  key: string;
  value: string;
  description?: string;
  updatedAt: string;
}

// ─── Dashboard / Stats ────────────────────────────────────────────────────────

export interface DashboardStats {
  totalDrivers: number;
  activeDrivers: number;
  reportsToday: number;
  submittedToday: number;
  missingReports: number;
  callsMadeToday: number;
  pendingReview: number;
  totalKmToday: number;
  activeVehicles: number;
}

export interface KmTrendPoint {
  date: string;
  totalKm: number;
  reportCount: number;
}

export interface SubmissionRatePoint {
  date: string;
  submitted: number;
  total: number;
  rate: number;
}

export interface CallStatusSummary {
  answered: number;
  noAnswer: number;
  busy: number;
  failed: number;
  total: number;
}

// ─── API Response Wrappers ────────────────────────────────────────────────────

export interface ApiResponse<T> {
  success: boolean;
  data: T;
  message?: string;
}

export interface PaginatedResponse<T> {
  success: boolean;
  data: T[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

// ─── Auth ─────────────────────────────────────────────────────────────────────

export interface LoginRequest {
  email: string;
  password: string;
}

export interface LoginResponse {
  token: string;
  user: AdminUser;
}

// ─── Form Types ───────────────────────────────────────────────────────────────

export interface DriverFormData {
  name: string;
  mobileNumber: string;
  whatsappNumber?: string;
  status: DriverStatus;
  joiningDate: string;
  notes?: string;
  vehicleId?: string;
}

export interface ReportCorrection {
  startingKm: number;
  endingKm: number;
  startingTime: string;
  endingTime: string;
  adminNotes: string;
}
