export class ApiError extends Error {
  /**
   * @param {number} status HTTP durum kodu
   * @param {string} code   makine tarafından okunacak kod
   * @param {string} message kullanıcıya gösterilebilecek açıklama
   * @param {object} [extra] ek bilgi (ör. kilit kontrolleri)
   */
  constructor(status, code, message, extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export const bad = (msg, extra) => new ApiError(400, 'invalid', msg, extra);
export const notFound = (msg = 'Kayıt bulunamadı.') => new ApiError(404, 'not_found', msg);
export const forbidden = (msg, extra) => new ApiError(403, 'forbidden', msg, extra);
export const unauthenticated = () => new ApiError(401, 'login_required', 'Bu işlem için öğrenci hesabınla giriş yapman gerekiyor.');
export const conflict = (msg) => new ApiError(409, 'conflict', msg);
export const tooMany = (msg) => new ApiError(429, 'rate_limited', msg);
export const unavailable = (msg) => new ApiError(503, 'unavailable', msg);
