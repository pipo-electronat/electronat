/**
 * CSRF Protection Middleware
 * Protege contra ataques Cross-Site Request Forgery vinculando el token a la sesión real.
 */

import { createHmac, randomBytes, timingSafeEqual as nodeTimingSafeEqual } from "crypto";
import type { Request, Response, NextFunction } from "express";
import { COOKIE_NAME } from "@shared/const";

const EPHEMERAL_FALLBACK_SECRET = randomBytes(32).toString("hex");

function getCsrfSecret(): string {
  return process.env.CSRF_SECRET || process.env.JWT_SECRET || EPHEMERAL_FALLBACK_SECRET;
}

function getRequestSessionId(req: Request): string | undefined {
  return (
    req.cookies?.[COOKIE_NAME] ||
    req.cookies?.app_session_id ||
    req.cookies?.sessionId ||
    undefined
  );
}

/**
 * Genera un token CSRF criptográfico ligado al sessionId real.
 */
export function generateCSRFToken(sessionId?: string): string {
  const sid = String(sessionId || "anonymous");
  const sig = createHmac("sha256", getCsrfSecret())
    .update(`mpshop_csrf:${sid}`)
    .digest("hex");
  return sig;
}

/**
 * Verifica que un token CSRF corresponda al sessionId activo en cookie.
 */
export function verifyCSRFToken(token: string, sessionId?: string): boolean {
  if (!token || !sessionId) return false;

  const expectedToken = generateCSRFToken(sessionId);

  try {
    const a = Buffer.from(String(token), "utf8");
    const b = Buffer.from(expectedToken, "utf8");
    if (a.length !== b.length) return false;
    return nodeTimingSafeEqual(a, b);
  } catch {
    return false;
  }
}

/**
 * Middleware de Express para generar token CSRF
 * Lo agrega a res.locals y al header X-CSRF-Token vinculado a la cookie de sesión.
 */
export function csrfMiddleware(req: Request, res: Response, next: NextFunction) {
  const sessionId = getRequestSessionId(req) || "anonymous";
  const csrfToken = generateCSRFToken(sessionId);

  res.locals.csrfToken = csrfToken;
  res.setHeader("X-CSRF-Token", csrfToken);

  next();
}

/**
 * Middleware para validar tokens CSRF en mutaciones
 * Solo se aplica a métodos POST, PUT, PATCH, DELETE
 */
export function validateCSRF(req: Request, res: Response, next: NextFunction) {
  if (!["POST", "PUT", "PATCH", "DELETE"].includes(req.method)) {
    return next();
  }

  // Endpoints públicos de login/logout no requieren sesión previa (están protegidos por rate limit)
  if (
    req.path.includes("/auth.loginTraditional") ||
    req.path.includes("/auth.logout")
  ) {
    return next();
  }

  const token =
    req.headers["x-csrf-token"] ||
    req.headers["csrf-token"] ||
    req.body?._csrf ||
    req.query._csrf;

  const sessionId = getRequestSessionId(req);

  if (!sessionId) {
    return res.status(401).json({
      error: {
        message: "No hay sesión activa",
        code: "NO_SESSION",
      },
    });
  }

  if (!token || typeof token !== "string") {
    return res.status(403).json({
      error: {
        message: "Token CSRF no proporcionado",
        code: "CSRF_TOKEN_MISSING",
      },
    });
  }

  if (!verifyCSRFToken(token, sessionId)) {
    return res.status(403).json({
      error: {
        message: "Token CSRF inválido",
        code: "CSRF_TOKEN_INVALID",
      },
    });
  }

  next();
}

/**
 * Endpoint para obtener token CSRF
 * GET /api/csrf-token
 */
export function getCSRFTokenEndpoint(req: Request, res: Response) {
  const sessionId = getRequestSessionId(req) || "anonymous";
  const csrfToken = generateCSRFToken(sessionId);

  res.json({
    csrfToken,
    expiresIn: 3600,
  });
}
