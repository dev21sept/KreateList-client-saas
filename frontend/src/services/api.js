import axios from 'axios';

const API = axios.create({
  baseURL: import.meta.env.MODE === 'production'
    ? (import.meta.env.VITE_API_URL ? `${import.meta.env.VITE_API_URL}/api` : 'https://api.elister.ai/api')
    : 'http://localhost:5000/api',
  timeout: 120000,
});

// Add a request interceptor to add the auth token
API.interceptors.request.use((config) => {
  const token = localStorage.getItem('token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

export const authService = {
  login: (data) => API.post('/auth/login', data),
  signup: (data) => API.post('/auth/register', data),
  getMe: () => API.get('/auth/me'),
  updateSubscription: (data) => API.put('/auth/subscription', data),
  verifyOtp: (data) => API.post('/auth/verify-otp', data),
  resendOtp: (data) => API.post('/auth/resend-otp', data),
  updateProfile: (data) => API.put('/auth/profile', data),
  changePassword: (data) => API.put('/auth/password', data),
  forgotPassword: (data) => API.post('/auth/forgot-password', data),
  resetPasswordWithOtp: (data) => API.post('/auth/reset-password-otp', data),
  resetPassword: (token, data) => API.post(`/auth/reset-password/${token}`, data),
};

export const subscriptionService = {
  createRazorpayOrder: (data) => API.post('/subscriptions/razorpay/order', data),
  verifyRazorpayPayment: (data) => API.post('/subscriptions/razorpay/verify', data),
  getTokenUsage: () => API.get('/subscriptions/token-usage'),
  getTokenRecords: (month) => API.get(`/subscriptions/token-records${month ? `?month=${month}` : ''}`),
};

export const ebayService = {
  connect: () => API.get('/ebay/auth'),
  callback: (code) => API.post('/ebay/callback', { code }),
  refresh: () => API.post('/ebay/refresh'),
  getStatus: () => API.get('/ebay/status'),
  getPolicies: () => API.get('/ebay/policies'),
  disconnect: () => API.delete('/ebay/disconnect'),
  suggestCategories: (query) => API.get(`/ebay/categories/suggest?q=${encodeURIComponent(query)}`),
  getCategoryAspects: (categoryId) => API.get(`/ebay/categories/${categoryId}/aspects`),
  getInventory: () => API.get('/ebay/inventory'),
  syncInventory: () => API.post('/ebay/sync/inventory'),
};

export const bulkListingEbayService = {
  analyze: (data) => API.post('/bulklistingebay/analyze', data),
  saveDrafts: (data) => API.post('/bulklistingebay/save-drafts', data),
  publish: (data) => API.post('/bulklistingebay/publish', data),
};

export const listingService = {
  getAll: () => API.get('/listings'),
  getOne: (id) => API.get(`/listings/${id}`),
  getById: (id) => API.get(`/listings/${id}`),
  create: (data) => API.post('/listings', data),
  update: (id, data) => API.put(`/listings/${id}`, data),
  delete: (id) => API.delete(`/listings/${id}`),
  publish: (id) => API.post(`/listings/${id}/publish`),
  getStats: () => API.get('/listings/stats'),
  checkDuplicate: (data) => API.post('/listings/check-duplicate', data),
  verifyLive: (id, platform) => API.post(`/listings/${id}/verify-live${platform ? `?platform=${platform}` : ''}`, { platform }),
  delist: (id, platform) => API.post(`/listings/${id}/delist`, { platform }),
  delistAll: (id, data = {}) => API.post(`/listings/${id}/delist-all`, data),
  deletePlatform: (id, platform, disconnectOnly = false) => API.post(`/listings/${id}/delete-platform`, { platform, disconnectOnly }),
  moveToNewItem: (id, platform) => API.post(`/listings/${id}/move-to-new-item`, { platform }),
  mergeChannel: (data) => API.post('/listings/merge-channel', data),
  linkExisting: (id, data) => API.post(`/listings/${id}/link-existing`, data),
  getCrossListPrep: (id, platform) => API.get(`/listings/${id}/cross-list-prep?platform=${platform}`),
  getLocalMergePreview: () => API.get('/listings/local-merge-preview'),
  bulkMergeListings: (data) => API.post('/listings/bulk-merge', data),
  syncAll: () => API.post('/listings/sync-all'),
  getSyncSummary: () => API.get('/listings/sync-summary'),
  dismissSyncSummary: () => API.post('/listings/sync-summary/dismiss'),
  getFullSyncStatus: () => API.get('/listings/full-sync-status'),
  runFullSync: () => API.post('/listings/full-sync'),
  getSyncLockStatus: () => API.get('/listings/sync-lock-status'),
  mergeNow: () => API.post('/listings/merge-now'),
};

export const ruleService = {
  getAll: () => API.get('/rules'),
  create: (data) => API.post('/rules', data),
  update: (id, data) => API.put(`/rules/${id}`, data),
  delete: (id) => API.delete(`/rules/${id}`),
};

export const aiService = {
  analyze: (data) => API.post('/ai/analyze', data),
  ebayAnalyze: (data) => API.post('/ai/analyze', { ...data, platform: 'ebay' }),
  poshmarkAnalyze: (data) => API.post('/ai/poshmark-analyze', data),
  poshmarkSuggestCategories: (query) => API.get(`/ai/poshmark-categories?query=${encodeURIComponent(query)}`),
  mercariAnalyze: (data) => API.post('/ai/mercari-analyze', data),
  mercariSuggestCategories: (query) => API.get(`/ai/mercari-categories?query=${encodeURIComponent(query)}`),
  depopAnalyze: (data) => API.post('/ai/depop-analyze', data),
  depopSuggestCategories: (query) => API.get(`/ai/depop-categories?query=${query}`),
  depopGetCategoryDetails: (params) => API.get('/ai/depop-category-details', { params }),
  etsyFetch: (data) => API.post('/ai/etsy-fetch', data),
  etsyAnalyze: (data) => API.post('/ai/etsy-analyze', data),
  etsySuggestCategories: (query) => API.get(`/ai/etsy-categories?query=${query}`),
  amazonAnalyze: (data) => API.post('/ai/amazon-analyze', data),
  amazonSuggestCategories: (query) => API.get(`/ai/amazon-categories?q=${encodeURIComponent(query)}`),
};

export const etsyService = {
  connect: () => API.get('/etsy/connect'),
  disconnect: () => API.post('/etsy/disconnect'),
  sync: () => API.post('/etsy/sync'),
  getInventory: () => API.get('/etsy/inventory'),
  publish: (id, data) => API.post(`/etsy/publish/${id}`, data),
  getShippingProfiles: () => API.get('/etsy/shipping-profiles'),
  getCategoryProperties: (categoryId) => API.get(`/etsy/categories/${categoryId}/properties`),
  resolveCategory: (path) => API.get('/etsy/resolve-category', { params: { path } })
};

export const amazonService = {
  connect: () => API.get('/amazon/connect'),
  disconnect: () => API.post('/amazon/disconnect'),
  sync: () => API.post('/amazon/sync'),
  getInventory: () => API.get('/amazon/inventory'),
  publish: (id, data) => API.post(`/amazon/publish/${id}`, data)
};

export const adminService = {
  getStats: () => API.get('/admin/stats'),
  getUsers: () => API.get('/admin/users'),
  updateUser: (id, data) => API.put(`/admin/users/${id}`, data),
};

export const poshmarkService = {
  importCloset: (data) => API.post('/poshmark/import', data),
  connect: (data) => API.post('/poshmark/connect', data),
  connectPassword: (data) => API.post('/poshmark/connect-password', data),
  verify2fa: (data) => API.post('/poshmark/verify-2fa', data),
  publish: (id, data) => API.post(`/poshmark/publish/${id}`, data),
  getLive: () => API.get('/poshmark/live')
};

export const depopService = {
  importCloset: (data) => API.post('/depop/import', data),
  connect: (data) => API.post('/depop/connect', data),
  connectInteractive: () => API.post('/depop/connect-interactive'),
  publish: (id, data) => API.post(`/depop/publish/${id}`, data),
  getLive: () => API.get('/depop/live')
};

export const mercariService = {
  importCloset: (data) => API.post('/mercari/import', data),
  connect: (data) => API.post('/mercari/connect', data),
  connectPassword: (data) => API.post('/mercari/connect-password', data),
  verify2fa: (data) => API.post('/mercari/verify-2fa', data),
  initiateLogin: (data) => API.post('/mercari/initiate-login', data),
  getSessionStatus: (sessionId) => API.get(`/mercari/session-status/${sessionId}`),
  submit2faStream: (data) => API.post('/mercari/submit-2fa-stream', data),
  triggerVerificationMethod: (data) => API.post('/mercari/trigger-verification-method', data),
  publish: (id, data) => API.post(`/mercari/publish/${id}`, data),
  delist: (id) => API.post(`/mercari/delist/${id}`),
  delete: (id) => API.post(`/mercari/delete/${id}`),
  verifyStatus: (id) => API.post(`/mercari/verify-status/${id}`),
  getLive: () => API.get('/mercari/live'),
  suggestBrands: (query) => API.get(`/mercari/brands?query=${encodeURIComponent(query)}`),
  getItemDetails: (id) => API.get(`/mercari/item-details/${id}`)
};

// Legacy mapping for compatibility
export const externalImportService = {
  importCloset: (data) => data.platform === 'depop' ? depopService.importCloset(data) : data.platform === 'mercari' ? mercariService.importCloset(data) : poshmarkService.importCloset(data),
  connect: (data) => data.platform === 'depop' ? depopService.connect(data) : data.platform === 'mercari' ? mercariService.connect(data) : poshmarkService.connect(data),
  connectPassword: (data) => data.platform === 'mercari' ? mercariService.connectPassword(data) : poshmarkService.connectPassword(data),
  initiateLogin: (data) => mercariService.initiateLogin(data),
  getSessionStatus: (sessionId) => mercariService.getSessionStatus(sessionId),
  submit2faStream: (data) => mercariService.submit2faStream(data),
  triggerVerificationMethod: (data) => mercariService.triggerVerificationMethod(data),
  connectInteractiveDepop: () => depopService.connectInteractive(),
  verifyPoshmark2fa: (data) => data.platform === 'mercari' ? mercariService.verify2fa(data) : poshmarkService.verify2fa(data),
  // Publishes to exactly one platform, chosen by data.platform. Each platform calls its own endpoint,
  // so publishing on one marketplace never touches another. Unknown platforms are rejected.
  publish: (id, data = {}) => {
    const publishers = {
      ebay: () => listingService.publish(id),
      poshmark: () => poshmarkService.publish(id, data),
      depop: () => depopService.publish(id, data),
      mercari: () => mercariService.publish(id, data),
      etsy: () => etsyService.publish(id, data),
      amazon: () => amazonService.publish(id, data)
    };
    const run = publishers[data.platform];
    if (!run) return Promise.reject(new Error(`Unknown publish platform: ${data.platform}`));
    return run();
  },
  getLive: (platform) => platform === 'depop' ? depopService.getLive() : platform === 'mercari' ? mercariService.getLive() : poshmarkService.getLive()
};

export const orderService = {
  getAll: (params) => API.get('/orders', { params }),
  sync: () => API.post('/orders/sync'),
  update: (id, data) => API.put(`/orders/${id}`, data),
  delete: (id) => API.delete(`/orders/${id}`),
  relist: (id) => API.post(`/orders/${id}/relist`),
  getProfit: () => API.get('/orders/profit'),
  updateProfit: (id, data) => API.patch(`/orders/${id}/profit`, data),
};

export const pricingService = {
  getRecommendation: (data) => API.post('/v1/pricing/recommendations', data),
  createBatch: (data) => API.post('/v1/pricing/batch', data),
  getBatchStatus: (jobId) => API.get(`/v1/pricing/batch/${jobId}`),
  submitFeedback: (data) => API.post('/v1/pricing/feedback', data),
  getSourcesStatus: () => API.get('/v1/pricing/sources/status'),
};

export const automationService = {
  getSettings: () => API.get('/automation/settings'),
  updateSettings: (platform, feature, data) => API.put(`/automation/settings/${platform}/${feature}`, data),
  createJob: (data) => API.post('/automation/jobs', data),
  getJobs: (params = {}) => API.get('/automation/jobs', { params }),
  getJob: (id) => API.get(`/automation/jobs/${id}`),
  cancelJob: (id) => API.post(`/automation/jobs/${id}/cancel`),
  getActivity: () => API.get('/automation/activity'),
};

export const affiliateService = {
  apply: () => API.post('/affiliate/apply'),
  getMe: () => API.get('/affiliate/me'),
  getCommissions: (page) => API.get('/affiliate/commissions', { params: page ? { page } : {} }),
};

export const adminAffiliateService = {
  list: (status) => API.get('/admin/affiliates', { params: status ? { status } : {} }),
  get: (id) => API.get(`/admin/affiliates/${id}`),
  approve: (id) => API.post(`/admin/affiliates/${id}/approve`),
  reject: (id, reason) => API.post(`/admin/affiliates/${id}/reject`, { reason }),
  terminate: (id, reason) => API.post(`/admin/affiliates/${id}/terminate`, { reason }),
  reactivate: (id) => API.post(`/admin/affiliates/${id}/reactivate`),
};

export const adaptiveAiService = {
  getLearningProfile: () => API.get('/adaptive/learning-profile'),
  updatePreference: (key, value) => API.patch('/adaptive/preferences', { key, value }),
  getRecommendations: (status) => API.get('/adaptive/recommendations', { params: status ? { status } : {} }),
  submitFeedback: (id, action, editedPayload) => API.post(`/adaptive/recommendations/${id}/feedback`, { action, editedPayload }),
  refresh: () => API.post('/adaptive/recommendations/refresh'),
  analyze: () => API.post('/adaptive/analyze'),
  getAnalysisStatus: () => API.get('/adaptive/analysis-status'),
  getProductGroups: () => API.get('/adaptive/product-groups'),
  getGroupProfile: (productGroup) => API.get(`/adaptive/groups/${encodeURIComponent(productGroup)}/profile`),
  getDiscoveredRules: (params = {}) => API.get('/adaptive/rules/discovered', { params }),
  approveRule: (ruleId) => API.post(`/adaptive/rules/${ruleId}/approve`),
  rejectRule: (ruleId) => API.post(`/adaptive/rules/${ruleId}/reject`),
  disableRule: (ruleId) => API.post(`/adaptive/rules/${ruleId}/disable`),
};

export const marketPulseService = {
  getTrends: (params = {}) => API.get('/market/trends', { params }),
  getComparables: (params = {}) => API.get('/market/prices/comparables', { params }),
  getBrands: () => API.get('/market/brands'),
  refresh: () => API.post('/market/refresh'),
};

export const agentService = {
  createTask: (goal) => API.post('/agents/tasks', { goal }),
  listTasks: () => API.get('/agents/tasks'),
  getTask: (id) => API.get(`/agents/tasks/${id}`),
  approveTask: (id) => API.post(`/agents/tasks/${id}/approve`),
  runTask: (id) => API.post(`/agents/tasks/${id}/run`),
  cancelTask: (id) => API.post(`/agents/tasks/${id}/cancel`),
};

export const connectService = {
  listCredentials: () => API.get('/connect/credentials'),
  createCredential: (name, scopes) => API.post('/connect/credentials', { name, scopes }),
  revokeCredential: (id) => API.post(`/connect/credentials/${id}/revoke`),
};

export default API;
