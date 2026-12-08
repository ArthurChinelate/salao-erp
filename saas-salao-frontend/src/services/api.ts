import axios from 'axios';

export const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL ?? 'http://localhost:3333/api',
});

// Staff token by default. A call that sets its own Authorization (a client
// account's token on the public page, see utils/contaCliente.ts) keeps it.
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('salao_token');
  if (token && !config.headers.Authorization) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});
