/** Expected, user-presentable failure. The HTTP layer maps `status`/`code` straight to the response. */
export class ServiceError extends Error {
  constructor(public readonly status: number, public readonly code: string, message: string) { super(message); }
}
