import axios, { type AxiosError, type InternalAxiosRequestConfig } from 'axios'
import apiClient from './axios'
import { authStorage } from '@/core/infrastructure/storage/auth-storage'
import { isTokenExpired } from '@/features/auth/utils/jwt'
import type { AuthResponse } from '@/features/auth/types/auth.types'
import { logger } from '@/core/infrastructure/logger'

/**
 * SESSION EXPIRATION EVENT
 *
 * When the API returns 401, the interceptor:
 *  1. Clears all persisted auth tokens from storage
 *  2. Dispatches this DOM custom event
 *
 * App.vue listens for this event and coordinates:
 *  - authStore.clearSession()
 *  - router.push('/login')
 *
 * This keeps the infrastructure layer free of any dependency
 * on feature stores or Vue Router.
 */
export const SESSION_EXPIRED_EVENT = 'cybeat:session-expired'
export const TOKEN_REFRESHED_EVENT = 'cybeat:token-refreshed'

const REFRESH_TIMEOUT_MS = 15_000
const REFRESH_LOCK_NAME = 'cybeat:token-refresh'

interface RefreshOptions {
  /** Force a refresh even if the current access token is not yet expired (e.g. proactive timer). */
  force?: boolean
  /** Access token that triggered a 401 response, used to detect if another tab already refreshed it. */
  failedAccessToken?: string
}

let refreshPromise: Promise<string | null> | null = null
type RetriableRequestConfig = InternalAxiosRequestConfig & {
  __cybeatRetried?: boolean
}

async function withRefreshLock<T>(task: () => Promise<T>): Promise<T> {
  if (typeof navigator !== 'undefined' && navigator.locks?.request) {
    return (await navigator.locks.request(REFRESH_LOCK_NAME, task)) as T
  }
  return task()
}

function isDefinitiveRefreshFailure(error: unknown): boolean {
  if (axios.isAxiosError(error)) {
    const status = error.response?.status
    // Only treat explicit auth rejections (401/400) as expired/invalid session.
    // Network errors, timeouts (no status), and 5xx server errors are transient.
    return status === 401 || status === 400
  }
  return true
}

function extractBearerToken(headerValue: unknown): string | undefined {
  if (typeof headerValue !== 'string') return undefined
  const match = headerValue.match(/^Bearer\s+(\S+)$/i)
  return match?.[1]
}

async function attemptTokenRefresh(options: RefreshOptions = {}): Promise<string | null> {
  if (!refreshPromise) {
    const initialAccessToken = authStorage.getAccessToken()

    refreshPromise = withRefreshLock(async () => {
      const currentAccessToken = authStorage.getAccessToken()

      // If another tab already refreshed the access token while we waited for the lock, adopt it.
      if (
        currentAccessToken &&
        currentAccessToken !== initialAccessToken &&
        !isTokenExpired(currentAccessToken)
      ) {
        logger.info('HttpAuth', 'Adopted fresh access token refreshed by another tab')
        window.dispatchEvent(new CustomEvent(TOKEN_REFRESHED_EVENT))
        return currentAccessToken
      }

      // If not forced and the stored access token is already valid (and different from any 401 token), reuse it.
      if (
        !options.force &&
        currentAccessToken &&
        !isTokenExpired(currentAccessToken) &&
        (!options.failedAccessToken || currentAccessToken !== options.failedAccessToken)
      ) {
        window.dispatchEvent(new CustomEvent(TOKEN_REFRESHED_EVENT))
        return currentAccessToken
      }

      const refreshToken = authStorage.getRefreshToken()
      if (!refreshToken) {
        logger.warn('HttpAuth', 'Refresh token not found during refresh attempt')
        authStorage.clearAll()
        window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT))
        return null
      }

      logger.info('HttpAuth', 'Attempting to refresh access token...')

      try {
        const { data } = await apiClient.post<AuthResponse>('/auth/refresh', null, {
          headers: { Authorization: `Bearer ${refreshToken}` },
          timeout: REFRESH_TIMEOUT_MS,
        })

        if (data.status !== 'success' || !data.access_token) {
          throw new Error(data.message || 'Unable to refresh session')
        }

        logger.info('HttpAuth', 'Session access token refreshed successfully')
        authStorage.setAccessToken(data.access_token)
        if (data.refresh_token) {
          authStorage.setRefreshToken(data.refresh_token)
        }
        window.dispatchEvent(new CustomEvent(TOKEN_REFRESHED_EVENT))
        return data.access_token
      } catch (err) {
        // Fallback for browsers without Web Locks: check if another tab rotated the token concurrently.
        const latestRefreshToken = authStorage.getRefreshToken()
        const latestAccessToken = authStorage.getAccessToken()
        if (
          latestRefreshToken &&
          latestRefreshToken !== refreshToken &&
          latestAccessToken &&
          !isTokenExpired(latestAccessToken)
        ) {
          logger.info('HttpAuth', 'Refresh token was rotated by another tab; adopting fresh token')
          window.dispatchEvent(new CustomEvent(TOKEN_REFRESHED_EVENT))
          return latestAccessToken
        }

        if (isDefinitiveRefreshFailure(err)) {
          logger.warn('HttpAuth', 'Session expired. Broadcasting expiration event', undefined, err)
          authStorage.clearAll()
          window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT))
        } else {
          logger.warn(
            'HttpAuth',
            'Token refresh failed due to transient network/server error. Keeping session tokens',
            undefined,
            err,
          )
        }

        return null
      }
    }).finally(() => {
      refreshPromise = null
    })
  }

  return refreshPromise
}

export function refreshAccessToken(options?: RefreshOptions): Promise<string | null> {
  return attemptTokenRefresh(options)
}

function isRefreshRequest(config?: InternalAxiosRequestConfig): boolean {
  return config?.url?.replace(/\/$/, '') === '/auth/refresh'
}

export function setupInterceptors(): void {
  // ─── Request Interceptor ────────────────────────────────────────────────────
  // Attaches the access token from storage to every outgoing request.
  // Does NOT import or depend on any feature store.
  apiClient.interceptors.request.use(
    (config: InternalAxiosRequestConfig) => {
      const token = authStorage.getAccessToken()
      if (token && !isRefreshRequest(config) && isTokenExpired(token)) {
        logger.info('HttpInterceptor', `Token expired for ${config.method?.toUpperCase()} ${config.url}. Refreshing...`)
        return attemptTokenRefresh().then((newAccessToken) => {
          if (!newAccessToken) {
            return Promise.reject(new axios.Cancel('Unable to refresh token'))
          }
          config.headers.Authorization = `Bearer ${newAccessToken}`
          return config
        })
      }

      if (token && !isRefreshRequest(config)) {
        config.headers.Authorization = `Bearer ${token}`
      }
      return config
    },
    (error: AxiosError) => {
      logger.error('HttpInterceptor', 'Request configuration error', error)
      return Promise.reject(error)
    },
  )

  // ─── Response Interceptor ───────────────────────────────────────────────────
  // Detects 401 Unauthorized responses.
  // Clears persisted tokens and notifies the app layer via a DOM event.
  // Does NOT import useAuthStore() — zero feature coupling.
  apiClient.interceptors.response.use(
    (response) => {
      return response
    },
    (error: AxiosError) => {
      const status = error.response?.status
      const requestConfig = error.config as RetriableRequestConfig | undefined
      const url = requestConfig?.url || 'unknown'
      const method = requestConfig?.method?.toUpperCase() || 'GET'

      if (status === 401 && !isRefreshRequest(requestConfig) && !requestConfig?.__cybeatRetried) {
        logger.warn('HttpInterceptor', `Received 401 for ${method} ${url}. Retrying with fresh token...`)
        const failedAccessToken = extractBearerToken(requestConfig?.headers?.Authorization)
        return attemptTokenRefresh({ failedAccessToken }).then((newAccessToken) => {
          if (!newAccessToken || !requestConfig) {
            return Promise.reject(error)
          }

          requestConfig.__cybeatRetried = true
          requestConfig.headers.Authorization = `Bearer ${newAccessToken}`
          return apiClient.request(requestConfig)
        })
      }

      if (status && status >= 500) {
        logger.error('HttpInterceptor', `Server Error (${status}) on ${method} ${url}`, error, {
          status,
          responseData: error.response?.data,
        })
      } else if (status && status >= 400 && status !== 401) {
        logger.warn('HttpInterceptor', `Client Error (${status}) on ${method} ${url}`, {
          status,
          responseData: error.response?.data,
        }, error)
      } else if (error.code === 'ECONNABORTED' || error.message?.includes('timeout')) {
        logger.error('HttpInterceptor', `Request timeout on ${method} ${url}`, error)
      } else if (!error.response) {
        logger.error('HttpInterceptor', `Network error on ${method} ${url}`, error)
      }

      return Promise.reject(error)
    },
  )
}

