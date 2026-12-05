/**
 * Django REST API client.
 *
 * This is the ONLY HTTP client in the frontend. It:
 *  - targets the PredictXI Django API (never API-Football),
 *  - attaches a Firebase ID token from `session.ts`,
 *  - maps 401/403 to explicit session/premium errors instead of silently
 *    showing stale data.
 *
 * It deliberately does NOT hold, read, or forward any provider credential.
 */
import axios, { AxiosError, AxiosRequestConfig } from 'axios';

import { apiConfig } from '../../config/api';
import { metaContextHeader } from '../meta/preferences';
import { getReferralTicket } from '../referrals/attribution';
import { EnvelopeResponse } from './types';
import { forceRefreshIdToken, notifySessionExpired, requireIdToken, SessionExpiredError, SignInRequiredError } from './session';

/** Caller lacks an active entitlement for premium data. */
export class PremiumRequiredError extends Error {
  constructor(message = 'An active prediction subscription is required.') {
    super(message);
    this.name = 'PremiumRequiredError';
  }
}

/** Request failed for a non-auth reason (network, 5xx, validation). */
export class ApiRequestError extends Error {
  public readonly status?: number;
  public readonly validationErrors?: unknown;

  constructor(message: string, status?: number, validationErrors?: unknown) {
    super(message);
    this.name = 'ApiRequestError';
    this.status = status;
    this.validationErrors = validationErrors;
  }
}

/** Signed in, but the requested provider write path is not permitted. */
export class ProviderAccessError extends Error {
  constructor(message = 'Provider access is handled by the server.') {
    super(message);
    this.name = 'ProviderAccessError';
  }
}

export const apiClient = axios.create({
  baseURL: `${apiConfig.baseUrl}${apiConfig.apiPrefix}`,
  timeout: apiConfig.timeoutMs,
  responseType: 'json',
});

/** Attach a fresh ID token to every request. */
apiClient.interceptors.request.use(async (request) => {
  const token = await requireIdToken();
  request.headers = request.headers ?? {};
  request.headers.Authorization = `Bearer ${token}`;
  const referral = getReferralTicket();
  if (referral) request.headers['X-Referral-Ticket'] = referral;
  const metaContext = metaContextHeader();
  if (metaContext) request.headers['X-Meta-Context'] = metaContext;
  return request;
});

/** Translate failures into typed errors. Never echo provider or server details. */
apiClient.interceptors.response.use(
  (response) => response,
  (error: AxiosError) => {
    // Our own typed errors (thrown from the request interceptor or callers) must keep
    // their meaning: an auth failure is not a generic service failure.
    if (error instanceof SessionExpiredError || error instanceof SignInRequiredError
        || error instanceof PremiumRequiredError || error instanceof ApiRequestError) {
      return Promise.reject(error);
    }
    const status = error.response?.status;
    if (status === 401) {
      // A cached ID token can be stale; refresh so the next attempt uses a fresh one.
      void forceRefreshIdToken();
      notifySessionExpired();
      return Promise.reject(new SessionExpiredError());
    }
    if (status === 403) {
      return Promise.reject(new PremiumRequiredError());
    }
    if (status === 400) {
      return Promise.reject(new ApiRequestError('The request was rejected. Check the selected filters.', status, error.response?.data));
    }
    if (status && status >= 500) {
      return Promise.reject(new ApiRequestError('The prediction service is temporarily unavailable.', status));
    }
    if (error.code === 'ECONNABORTED') {
      return Promise.reject(new ApiRequestError('The request timed out. Please try again.'));
    }
    return Promise.reject(new ApiRequestError('Could not reach the prediction service.', status));
  },
);

/** GET a Django endpoint. Defaults to the provider-shaped list envelope. */
export const apiGet = <T = EnvelopeResponse<unknown>>(path: string, config?: AxiosRequestConfig) =>
  apiClient.get<T>(path, config);

/**
 * Client for endpoints that are genuinely public.
 *
 * The authenticated `apiClient` attaches an ID token in a request interceptor
 * and *fails the request* when no session exists. That is correct for premium
 * data, but it would make public pages unusable to a signed-out visitor — so
 * public reads use this client, which:
 *
 *  - does not automatically attach an Authorization header,
 *  - never triggers the sign-in or session-expired flows,
 *  - still reuses the same base URL, timeout and error classification.
 *
 * Only endpoints the server has already made public may be called with it.
 */
export const publicClient = axios.create({
  baseURL: `${apiConfig.baseUrl}${apiConfig.apiPrefix}`,
  timeout: apiConfig.timeoutMs,
  responseType: 'json',
});

publicClient.interceptors.response.use(
  (response) => response,
  (error: AxiosError) => {
    const status = error.response?.status;
    if (status && status >= 500) {
      return Promise.reject(new ApiRequestError('The service is temporarily unavailable.', status));
    }
    if (error.code === 'ECONNABORTED') {
      return Promise.reject(new ApiRequestError('The request timed out. Please try again.'));
    }
    return Promise.reject(new ApiRequestError('Could not reach the service.'));
  },
);

/** GET a public endpoint. No session required. */
export const publicGet = <T = unknown>(path: string, config?: AxiosRequestConfig) =>
  publicClient.get<T>(path, config);

export { SignInRequiredError, SessionExpiredError };