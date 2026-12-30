import { AppError } from './http.js';

export function appError(status: number, code: string, message: string, details?: unknown): AppError {
  return new AppError(status, code, message, details);
}
