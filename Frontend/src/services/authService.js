import api from '@/services/api';

const authService = {
  register: async (userData) => {
    const response = await api.post('/users/register', userData);
    return response.data;
  },

  login: async (credentials) => {
    const response = await api.post('/users/login', credentials);
    return response.data;
  },

  getMe: async (config = {}) => {
    const response = await api.get('/users/me', { silent403: true, ...config });
    return response.data;
  },

  logout: async () => {
    const response = await api.post('/users/logout', {}, { silent403: true });
    return response.data;
  },
};

export default authService;
