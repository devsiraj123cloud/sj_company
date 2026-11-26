import api from './api';
import type { DashboardStats, KmTrendPoint, SubmissionRatePoint, CallStatusSummary } from '../types';

const MOCK_STATS: DashboardStats = {
  totalDrivers: 67,
  activeDrivers: 58,
  reportsToday: 67,
  submittedToday: 52,
  missingReports: 15,
  callsMadeToday: 12,
  pendingReview: 5,
  totalKmToday: 4823,
  activeVehicles: 55,
};

const generateDates = (days: number) =>
  Array.from({ length: days }, (_, i) => {
    const d = new Date();
    d.setDate(d.getDate() - (days - 1 - i));
    return d.toISOString().split('T')[0];
  });

const MOCK_KM_TREND: KmTrendPoint[] = generateDates(30).map((date) => ({
  date,
  totalKm: Math.floor(3000 + Math.random() * 3000),
  reportCount: Math.floor(40 + Math.random() * 25),
}));

const MOCK_SUBMISSION_RATE: SubmissionRatePoint[] = generateDates(14).map((date) => {
  const total = 67;
  const submitted = Math.floor(40 + Math.random() * 27);
  return { date, submitted, total, rate: Math.round((submitted / total) * 100) };
});

const MOCK_CALL_STATUS: CallStatusSummary = {
  answered: 7,
  noAnswer: 3,
  busy: 1,
  failed: 1,
  total: 12,
};

export const dashboardApi = {
  getStats: async (): Promise<DashboardStats> => {
    try {
      const res = await api.get('/api/dashboard/stats');
      return res.data.data;
    } catch {
      return MOCK_STATS;
    }
  },
  getKmTrend: async (): Promise<KmTrendPoint[]> => {
    try {
      const res = await api.get('/api/dashboard/km-trend');
      return res.data.data;
    } catch {
      return MOCK_KM_TREND;
    }
  },
  getSubmissionRate: async (): Promise<SubmissionRatePoint[]> => {
    try {
      const res = await api.get('/api/dashboard/submission-rate');
      return res.data.data;
    } catch {
      return MOCK_SUBMISSION_RATE;
    }
  },
  getCallStatus: async (): Promise<CallStatusSummary> => {
    try {
      const res = await api.get('/api/dashboard/call-status');
      return res.data.data;
    } catch {
      return MOCK_CALL_STATUS;
    }
  },
};
