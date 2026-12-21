export type ErrorCode =
  | 'VALIDATION'
  | 'AUTH_INVALID'
  | 'AUTH_REQUIRED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'RATE_LIMITED'
  | 'REGISTRATION_CLOSED'
  | 'INVITE_INVALID'
  | 'USER_DISABLED'
  | 'COUPLE_EXISTS'
  | 'COUPLE_NOT_ACTIVE'
  | 'BLOCKED'
  | 'NOT_SETUP'
  | 'ALREADY_SETUP'
  | 'INTERNAL';

const STATUS: Record<ErrorCode, number> = {
  VALIDATION: 400,
  AUTH_INVALID: 401,
  AUTH_REQUIRED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  RATE_LIMITED: 429,
  REGISTRATION_CLOSED: 403,
  INVITE_INVALID: 400,
  USER_DISABLED: 403,
  COUPLE_EXISTS: 409,
  COUPLE_NOT_ACTIVE: 409,
  BLOCKED: 403,
  NOT_SETUP: 409,
  ALREADY_SETUP: 409,
  INTERNAL: 500,
};

export class AppError extends Error {
  readonly code: ErrorCode;
  readonly status: number;
  readonly details?: unknown;

  constructor(code: ErrorCode, message: string, details?: unknown) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = STATUS[code] ?? 500;
    this.details = details;
  }
}

export function notFound(what = '资源'): AppError {
  return new AppError('NOT_FOUND', `${what}不存在`);
}
