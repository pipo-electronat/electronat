import bcrypt from "bcrypt";
import { eq } from "drizzle-orm";
import { users, sessions } from "../drizzle/schema";
import { getDb, getUserByUsername } from "./db";
import { nanoid } from "nanoid";

const SALT_ROUNDS = 10;
export const SESSION_DURATION_MS = 12 * 60 * 60 * 1000; // 12 horas por turno operativo

/**
 * Hash una contraseña con bcrypt
 */
export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, SALT_ROUNDS);
}

/**
 * Verifica una contraseña contra su hash
 */
export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

// Almacenamiento en memoria para modo demo
const MOCK_SESSIONS = new Map<string, { userId: number; expiresAt: Date }>();

/**
 * Crea una sesión para un usuario
 */
export async function createSession(userId: number): Promise<string> {
  const db = await getDb();
  const sessionId = nanoid(32);
  const expiresAt = new Date(Date.now() + SESSION_DURATION_MS);

  if (!db) {
    console.log("[Auth] Demo Mode: Storing session in memory:", sessionId);
    MOCK_SESSIONS.set(sessionId, { userId, expiresAt });
    return sessionId;
  }

  await db.insert(sessions).values({
    id: sessionId,
    userId,
    expiresAt,
  });

  return sessionId;
}

/**
 * Obtiene una sesión válida
 */
export async function getSession(sessionId: string) {
  const db = await getDb();
  
  // Primero buscar en el mock (modo demo)
  const mockSession = MOCK_SESSIONS.get(sessionId);
  if (mockSession) {
    if (mockSession.expiresAt < new Date()) {
      MOCK_SESSIONS.delete(sessionId);
      return undefined;
    }
    return mockSession;
  }

  if (!db) return undefined;

  const result = await db
    .select()
    .from(sessions)
    .where(eq(sessions.id, sessionId))
    .limit(1);

  if (result.length === 0) return undefined;

  const session = result[0];

  // Verificar que no haya expirado
  if (new Date(session.expiresAt) < new Date()) {
    // Eliminar sesión expirada
    await db.delete(sessions).where(eq(sessions.id, sessionId));
    return undefined;
  }

  return session;
}

/**
 * Elimina una sesión
 */
export async function deleteSession(sessionId: string) {
  const db = await getDb();
  
  MOCK_SESSIONS.delete(sessionId);

  if (!db) return;

  await db.delete(sessions).where(eq(sessions.id, sessionId));
}

export async function authenticateUser(username: string, password: string) {
  const cleanUsername = String(username || "").trim();
  const cleanPassword = String(password || "");
  if (!cleanUsername || !cleanPassword) return null;

  const user = await getUserByUsername(cleanUsername);

  // Si el usuario está inactivo, rechazar autenticación
  if (user && user.status === "inactive") {
    console.warn(`[Auth] Inactive user blocked: ${cleanUsername}`);
    return null;
  }

  // Verificar estrictamente contra el hash bcrypt almacenado (sin contraseñas maestras hardcodeadas)
  if (user && user.passwordHash) {
    const isValid = await verifyPassword(cleanPassword, user.passwordHash);
    if (isValid) {
      return user;
    }
    return null;
  }

  // Fallback exclusivo para Modo Demo local sin DATABASE_URL cuando admin aún no tiene hash
  if (!process.env.DATABASE_URL && process.env.NODE_ENV !== "production" && cleanUsername === "admin") {
    const demoPassword = process.env.ADMIN_PASSWORD || "MPShop2026Admin!";
    if (cleanPassword === demoPassword) {
      console.log("[Auth] Demo Mode: Local admin authenticated");
      return {
        id: 999,
        username: "admin",
        passwordHash: "",
        name: "Administrador (Modo Demo)",
        role: "admin" as const,
        status: "active" as const,
        openId: "demo_admin",
        allowedModules: JSON.stringify(["sales","catalog","units","repairs","warranties","returns","orders","generate-codes","customers","suppliers","purchases","dashboard-kpis","reports","dashboard","analytics","analysis","finance","accounts-receivable","accounts-payable","expenses","branches","users","delivery-persons"]),
        specialPermissions: JSON.stringify({ canViewPurchaseCost: true, canApplyDiscounts: true, canViewFinancialReports: true, canManageInventory: true, canDeleteRecords: true }),
        assignedBranchIds: JSON.stringify(["all"]),
        createdAt: new Date(),
        updatedAt: new Date(),
        lastSignedIn: new Date(),
        email: "admin@demo.com",
        loginMethod: "traditional"
      };
    }
  }

  return null;
}
