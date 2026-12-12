import axios, { type AxiosProgressEvent } from 'axios';
import type { CacheMode, serviceHttpProps } from '../cache/index.js';
import {
  createGroupCacheGetter,
  type GroupCacheGetter,
} from '../cache/group-cache.fetch.js';
import {
  createFrameFilesGetter,
  GETFrameFilesCached,
  type FrameFilesGetter,
} from '../cache/frame-cache.fetch.js';
import {
  COLBIN_ACCEPT,
  COLBIN_MEDIA_TYPE,
  decodeColbinBody,
  encodeColbinBody,
  isColbinContentType,
  isColbinDisabled,
} from './serialization.js';
import { notifyFailure, notifySuccess } from '../notify/notify.svelte.js';
import { registerPageCachedService } from './page-services-registry.js';
import { readLocalCache, writeLocalCache } from './local-cache.js';
import { readStaticCache, writeStaticCache } from './static-cache.js';
import { pushAppLog } from '../logs/app-logs.js';
import { countResponseRecords, logValueText } from '../logs/app-log-text.js';

// logRequest writes one API call to the app log: "<status> · <ms> · <records or the API's error>".
// Status 0 is a request that got no answer (network down, CORS, aborted).
const logRequest = (requestName: string, requestStartedAt: number, statusCode: number, outcome: string) => {
  pushAppLog('request', requestName, [statusCode || 'no response', `${Date.now() - requestStartedAt} ms`, outcome].filter(Boolean).join(' · '));
};

const recordsOutcome = (response: unknown) => {
  const recordsCount = countResponseRecords(response);
  return recordsCount > 0 ? `${recordsCount} records` : '';
};

export * from './get-handler.svelte.js';
export * from './page-services-registry.js';
export { readLocalCache } from './local-cache.js';
export { readStaticCache } from './static-cache.js';
export type { AxiosProgressEvent };

export interface IHttpStatus {
  code: number;
  message: string;
  metadata?: {
    preSerializeMs: number;
    finalMs: number;
  };
}

export interface httpProps {
  data?: any;
  route: string;
  apiName?: string;
  headers?: Record<string, string>;
  successMessage?: string;
  errorMessage?: string;
  // Suppresses the failure toast so the caller can render the message where it belongs — inline in
  // a form, for instance. The promise still rejects with the raw response; pair it with
  // extractError() to get the readable text.
  silentError?: boolean;
  // Sends the body of a POST/PUT as a self-describing colbin message instead of JSON text. Opt-in
  // per call: colbin is lossy where JSON is not for empty arrays (they come back as null) and the
  // backend then gets a nil slice. Falls back to JSON when the value has no colbin shape.
  colbinBody?: boolean;
  module?: string;
  onUploadProgress?: (event: AxiosProgressEvent) => void;
  status?: IHttpStatus;
  refreshRoutes?: string[];
  keysIDs?: Record<string, string | string[]>;
  keyID?: string | string[];
  columnarIDField?: string;
  combineColumnarValuesOnFields?: string[];
  cacheMode?: CacheMode;
  // 'bytes' answers a 200 as the raw body (Uint8Array), for binary routes such as frame files.
  responseType?: 'bytes';
  useCache?: {
    min: number;
    ver: number;
  };
  // useCacheLocal in IndexedDB (see static-cache.ts), for answers too big for localStorage: read
  // asynchronously with readStaticCache(route, ver).
  useCacheStatic?: {
    min: number;
    ver: number;
  };
  // Keeps the answer in localStorage (see local-cache.ts): answered from there while younger than
  // `min` minutes, and readable synchronously with readLocalCache(route, ver). `ver` invalidates it.
  useCacheLocal?: {
    min: number;
    ver: number;
  };
  contentLength?: number;
}

export interface HttpClientRuntime {
  makeRoute: (route: string) => string;
  getToken: () => string;
  transformResponse?: (response: any) => any;
  onUnauthorized?: () => void;
  startRequest?: (route: string) => number;
  finishRequest?: (requestId: number) => void;
  fetchCached?: (request: serviceHttpProps) => Promise<any>;
  // A write opens a pending write over its refreshRoutes before its request leaves and closes it
  // (marking the routes) once the response is handled: see cache/delta-cache.idb.ts.
  openRoutesWrite?: (routes: string[], pendingWriteID: string) => Promise<unknown>;
  refreshRoutes?: (routes: string[], pendingWriteID?: string) => Promise<unknown> | void;
  verifyRouteMemoryState?: () => boolean;
}

// Mirrors backend/main-handlers.go: a route prefixed with "p-" is public and its handler never
// validates the token. Attaching one is pointless and — with an expired token in storage — makes
// getToken() clear the session and toast "session expired" while the user is signing in.
export const isPublicApiRoute = (route?: string): boolean => {
  return (route || '').startsWith('p-');
};

export interface HttpClient {
  buildHeaders: (contentType?: string, route?: string, announceColbin?: boolean) => Record<string, string>;
  GET: (props: httpProps) => Promise<any>;
  GETWithGroupCache: GroupCacheGetter;
  GETFrameFiles: FrameFilesGetter;
  GETFrameFilesCached: typeof GETFrameFilesCached;
  POST: (props: httpProps) => Promise<any>;
  PUT: (props: httpProps) => Promise<any>;
  POST_XMLHR: (props: httpProps) => Promise<any>;
}

export const extractError = (result: any): string => {
  let errorValue: any;
  let errorMessage = '';

  if (typeof result === 'string') {
    errorMessage = result.trim();
    if (errorMessage[0] === '{' || errorMessage[0] === '[') {
      try {
        errorValue = JSON.parse(errorMessage);
      } catch {
        // Keep the original response text when it is not valid JSON.
      }
    }
  } else {
    errorValue = result;
  }

  if (errorValue) {
    if (Array.isArray(errorValue)) {
      errorValue = errorValue[0];
    }
    if (errorValue.message || errorValue.error || errorValue.errorMessage) {
      errorValue = errorValue.message || errorValue.error || errorValue.errorMessage;
    }
    errorMessage = typeof errorValue === 'string'
      ? errorValue
      : JSON.stringify(errorValue);
  }

  return errorMessage;
};

const setResponseMetadata = (headers: Headers, status: IHttpStatus): void => {
  const rawMetadata = headers.get('X-Metadata') || '';
  if (!rawMetadata) { return; }

  const [preSerializeMsRaw, finalMsRaw] = rawMetadata.split(',');
  status.metadata = {
    preSerializeMs: parseInt(preSerializeMsRaw || '0'),
    finalMs: parseInt(finalMsRaw || '0'),
  };
};

export const createHttpClient = (runtime: HttpClientRuntime): HttpClient => {
  // Responses arrive already decoded (colbin in parsePreResponse, otherwise plain JSON);
  // lower-level clients may still post-process them.
  const transformResponse = runtime.transformResponse ?? ((response: any) => response);

  // announceColbin is false for axios uploads: axios would parse the binary body as text.
  const buildHeaders = (contentType?: string, route?: string, announceColbin = true): Record<string, string> => {
    const contentTypes: Record<string, string> = { json: 'application/json' };
    const headers: Record<string, string> = {};

    if (!isPublicApiRoute(route)) {
      headers.Authorization = `Bearer ${runtime.getToken()}`;
    }

    if (contentType && contentTypes[contentType]) {
      headers['Content-Type'] = contentTypes[contentType];
    }
    if (announceColbin && !isColbinDisabled()) {
      headers.Accept = COLBIN_ACCEPT;
    }
    return headers;
  };

  const parsePreResponse = async (response: Response, status: IHttpStatus, route: string): Promise<any> => {
    const contentType = response.headers.get('content-type');
    status.code = response.status;
    status.message = response.statusText;
    setResponseMetadata(response.headers, status);

    if (response.status === 200) {
      return isColbinContentType(contentType)
        ? decodeColbinBody(new Uint8Array(await response.arrayBuffer()))
        : response.json();
    }
    // A public route carries no session, so its 401 (a wrong password at login) is not an expired
    // session: its body holds the message to show.
    if (response.status === 401 && !isPublicApiRoute(route)) {
      console.warn('[http] Unauthorized response:', response.url);
      runtime.onUnauthorized?.();
      return undefined;
    }
    return !contentType || !contentType.includes('/json')
      ? response.text()
      : response.json();
  };

  const hasSuccessfulResponse = (
    rawResponse: any,
    props: httpProps,
    status: IHttpStatus,
  ): boolean => {
    const response = rawResponse || 'Hubo un error desconocido en el servidor';
    const isSuccessful = status.code === 200 && !response.errorMessage;

    if (!isSuccessful) {
      console.warn('[http] Request failed:', response);
      if (!props.silentError) {
        notifyFailure(extractError(response));
      }
      return false;
    }
    if (props.successMessage) {
      notifySuccess(props.successMessage);
    }
    return true;
  };

  // Awaited before the request leaves: if the page dies mid-request, the routes stay pending.
  const openRoutesWrite = async (routes: string[] | undefined): Promise<string | undefined> => {
    if (!routes?.length || !runtime.openRoutesWrite) { return undefined; }
    const pendingWriteID = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    try {
      await runtime.openRoutesWrite(routes, pendingWriteID);
      return pendingWriteID;
    } catch (error) {
      console.warn('[http] Failed to open the pending write:', error);
      return undefined;
    }
  };

  const refreshChangedRoutes = (routes: string[] | undefined, pendingWriteID?: string): void => {
    if (!routes?.length || !runtime.refreshRoutes) { return; }

    console.log('[http] Marking routes for refresh:', routes);
    Promise.resolve(runtime.refreshRoutes(routes, pendingWriteID))
      .then(() => console.log('[http] Routes marked for refresh:', routes))
      .catch((error) => console.warn('[http] Failed to mark routes for refresh:', error));
  };

  const write = async (props: httpProps, method: 'POST' | 'PUT'): Promise<any> => {
    if (typeof props.data !== 'object') {
      throw new Error('The data provided is not JSON');
    }

    const status = props.status || { code: 200, message: '' };
    const requestId = runtime.startRequest?.(props.route) || 0;
    const pendingWriteID = await openRoutesWrite(props.refreshRoutes);
    const requestStartedAt = Date.now();

    try {
      console.log(`[http] ${method}:`, props.route);
      const colbinBody = props.colbinBody && !isColbinDisabled() ? await encodeColbinBody(props.data) : null;
      const headers = buildHeaders('json', props.route);
      if (colbinBody) headers['Content-Type'] = COLBIN_MEDIA_TYPE;
      const response = await fetch(runtime.makeRoute(props.route), {
        method,
        headers,
        body: colbinBody ? (colbinBody as BodyInit) : JSON.stringify(props.data),
      });
      const result = transformResponse(await parsePreResponse(response, status, props.route));

      if (!hasSuccessfulResponse(result, props, status)) {
        logRequest(`${method} ${props.route}`, requestStartedAt, status.code, extractError(result || ''));
        return Promise.reject(result);
      }
      logRequest(`${method} ${props.route}`, requestStartedAt, status.code, recordsOutcome(result));
      return result;
    } catch (error) {
      logRequest(`${method} ${props.route}`, requestStartedAt, 0, logValueText(error));
      console.error(`[http] ${method} failed:`, props.route, error);
      if (!props.silentError) {
        notifyFailure(props.errorMessage || String(error));
      }
      throw error;
    } finally {
      // A failed write may still have written part of its records: refresh on every outcome.
      refreshChangedRoutes(props.refreshRoutes, pendingWriteID);
      if (requestId > 0) {
        runtime.finishRequest?.(requestId);
      }
    }
  };

  const POST_XMLHR = async (props: httpProps): Promise<any> => {
    if (typeof props.data !== 'object') {
      throw new Error('The data provided is not JSON');
    }

    props.status = { code: 200, message: '' };
    const pendingWriteID = await openRoutesWrite(props.refreshRoutes);
    const requestStartedAt = Date.now();

    try {
      console.log('[http] Upload POST:', props.route);
      const response = await axios.post(runtime.makeRoute(props.route), props.data, {
        onUploadProgress: props.onUploadProgress,
        headers: buildHeaders(undefined, props.route, false),
      });
      const result = transformResponse(response.data);

      if (response.status !== 200) {
        const message = result?.message || result?.error || result?.errorMessage || String(result);
        logRequest(`Upload POST ${props.route}`, requestStartedAt, response.status, String(message));
        notifyFailure(String(message));
        return Promise.reject(result);
      }
      logRequest(`Upload POST ${props.route}`, requestStartedAt, response.status, '');
      return result;
    } catch (rawError) {
      const error = (rawError as any)?.response?.data || rawError;
      const message = error?.message || error?.error || error?.errorMessage || String(error);
      logRequest(`Upload POST ${props.route}`, requestStartedAt, (rawError as any)?.response?.status || 0, String(message));
      console.error('[http] Upload POST failed:', props.route, error);
      notifyFailure(String(message));
      throw error;
    } finally {
      refreshChangedRoutes(props.refreshRoutes, pendingWriteID);
    }
  };

  const GET = async (props: httpProps): Promise<any> => {
    const status = props.status || { code: 200, message: '' };
    const routeParsed = runtime.makeRoute(props.route);

    if (props.useCache) {
      if (!runtime.fetchCached) {
        throw new Error('[http] Cached GET requested without a fetchCached adapter');
      }
      // A cached GET reads the same delta-cache rows a GetHandler does, so the page owns it too.
      registerPageCachedService(props.route, props.module || 'a');
      const cacheRequest = {
        routeParsed,
        route: props.route,
        useCache: props.useCache,
        module: props.module || 'a',
        headers: buildHeaders('json', props.route),
        cacheMode: props.cacheMode,
        verifyRouteMemoryState: runtime.verifyRouteMemoryState?.() ?? false,
        status,
        keyID: props.keyID,
        keysIDs: props.keysIDs,
        columnarIDField: props.columnarIDField,
        combineColumnarValuesOnFields: props.combineColumnarValuesOnFields,
      } as serviceHttpProps;
      return runtime.fetchCached(cacheRequest);
    }

    if (props.useCacheLocal) {
      const localEntry = readLocalCache(props.route, props.useCacheLocal.ver);
      if (localEntry && Date.now() - localEntry.savedAt < props.useCacheLocal.min * 60_000) {
        return localEntry.data;
      }
    }
    if (props.useCacheStatic) {
      const staticEntry = await readStaticCache(props.route, props.useCacheStatic.ver);
      if (staticEntry && Date.now() - staticEntry.savedAt < props.useCacheStatic.min * 60_000) {
        return staticEntry.data;
      }
    }

    const requestId = runtime.startRequest?.(props.route) || 0;
    const requestStartedAt = Date.now();
    try {
      console.log('[http] GET:', props.route);
      const response = await fetch(routeParsed, { headers: buildHeaders(undefined, props.route) });
      if (props.responseType === 'bytes' && response.status === 200) {
        status.code = response.status;
        const responseBytes = new Uint8Array(await response.arrayBuffer());
        logRequest(`GET ${props.route}`, requestStartedAt, status.code, `${(responseBytes.length / 1000).toFixed(1)} kB`);
        return responseBytes;
      }
      const result = transformResponse(await parsePreResponse(response, status, props.route));

      if (!hasSuccessfulResponse(result, props, status)) {
        logRequest(`GET ${props.route}`, requestStartedAt, status.code, extractError(result || ''));
        return Promise.reject(result);
      }
      logRequest(`GET ${props.route}`, requestStartedAt, status.code, recordsOutcome(result));
      if (props.useCacheLocal) { writeLocalCache(props.route, props.useCacheLocal.ver, result); }
      if (props.useCacheStatic) { await writeStaticCache(props.route, props.useCacheStatic.ver, result); }
      return result;
    } catch (error) {
      logRequest(`GET ${props.route}`, requestStartedAt, 0, logValueText(error));
      console.warn('[http] GET failed:', props.route, error);
      if (props.errorMessage) {
        notifyFailure(props.errorMessage);
      }
      throw error;
    } finally {
      if (requestId > 0) {
        runtime.finishRequest?.(requestId);
      }
    }
  };

  return {
    buildHeaders,
    GET,
    GETWithGroupCache: createGroupCacheGetter({
      get: (route) => GET({ route }),
    }),
    GETFrameFiles: createFrameFilesGetter({
      getBytes: (route) => GET({ route, responseType: 'bytes' }),
    }),
    GETFrameFilesCached,
    POST: (props) => write(props, 'POST'),
    PUT: (props) => write(props, 'PUT'),
    POST_XMLHR,
  };
};

export { isColbinDisabled, setColbinDisabled, decodeColbinBody, isColbinContentType, COLBIN_ACCEPT } from './serialization.js';
