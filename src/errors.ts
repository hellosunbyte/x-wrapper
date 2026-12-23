export type ErrorCode =
  | 'INVALID_OPTIONS' | 'BROWSER_START_FAILED' | 'NOT_LOGGED_IN' | 'LOGIN_TIMEOUT'
  | 'NAVIGATION_FAILED' | 'ACCESS_BLOCKED' | 'RATE_LIMITED'
  | 'CONTENT_TIMEOUT' | 'RESPONSE_CHANGED' | 'IMAGE_FAILED';

export class WrapperError extends Error {
  constructor(
    public readonly code: ErrorCode,
    public readonly stage: string,
    message: string,
    options?: ErrorOptions,
  ) {
    super(message, options);
    this.name = 'WrapperError';
  }

  toJSON() {
    return { code: this.code, stage: this.stage, message: this.message };
  }
}
