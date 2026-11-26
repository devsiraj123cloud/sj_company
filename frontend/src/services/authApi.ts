import api from './api';
import type { LoginRequest, LoginResponse, ApiResponse } from '../types';

export const authApi = {
  login: async (data: LoginRequest): Promise<LoginResponse> => {
    const res = await api.post<ApiResponse<LoginResponse>>('/api/auth/login', data);
    return res.data.data;
  },
  logout: async (): Promise<void> => {
    await api.post('/api/auth/logout');
  },
  me: async () => {
    const res = await api.get('/api/auth/me');
    return res.data.data;
  },
};
