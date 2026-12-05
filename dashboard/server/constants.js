'use strict';

const LIMITS = Object.freeze({ documentBytes: 1024 * 1024, revisionHeadBytes: 4096, revisionRefsBytes: 1024 * 1024, jobMs: 15000, writeMs: 180000, suggestCopyMs: 150000, candidates: 5000, bodyBytes: 64 * 1024 });
const API = '/api/v1';
const API_HEADER = 'x-agentforge-read';
const API_HEADER_VALUE = '1';
const WRITE_HEADER = 'x-agentforge-write';
const WRITE_ROUTES = Object.freeze({ '/api/v1/changes/preview': 'preview', '/api/v1/changes/apply': 'apply' });
const SUGGEST_ROUTE = '/api/v1/suggest';
const HOST = '127.0.0.1';
/** The name a suggested set carries when the request names none. */
const DEFAULT_SET_NAME = 'starter';
const ERROR = Object.freeze({
  INVALID: 'INVALID_REQUEST', BOUNDARY: 'READ_BOUNDARY', NOT_FOUND: 'NOT_FOUND', STALE: 'STALE_CATALOG',
  LARGE: 'DOCUMENT_TOO_LARGE', LIMIT: 'CATALOG_LIMIT', BUSY: 'BUSY', TIMEOUT: 'READ_TIMEOUT',
  UNAVAILABLE: 'UNAVAILABLE', CHANGED: 'FILE_CHANGED', INTERNAL: 'INTERNAL_ERROR', METHOD: 'METHOD_NOT_ALLOWED',
});
/** The query keys each read operation accepts. Every operation not named here accepts none. */
const QUERY_KEYS = Object.freeze({ explain: ['target', 'skill'], document: ['generation'], compare: ['generation'], suggestSet: ['name', 'prefer'] });
const allowedQuery = (operation, keys) => keys.every(k => (QUERY_KEYS[operation] || []).includes(k));
class ReadError extends Error {
  constructor(code, message, status = 503) { super(message); this.code = code; this.status = status; }
}
function errorDto(error) {
  const known = error instanceof ReadError;
  return { status: known ? error.status : 500, error: {
    code: known ? error.code : ERROR.INTERNAL,
    message: known ? error.message : 'The local read failed. Check the adapter console.',
    retryable: known && [503, 504, 409].includes(error.status),
  } };
}
module.exports = { LIMITS, API, API_HEADER, API_HEADER_VALUE, WRITE_HEADER, WRITE_ROUTES, SUGGEST_ROUTE, HOST, DEFAULT_SET_NAME, ERROR, ReadError, errorDto, allowedQuery };
