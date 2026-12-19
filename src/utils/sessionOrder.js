import { doc, writeBatch } from "firebase/firestore";

export const esCollator = new Intl.Collator("es", {
  sensitivity: "base",
  numeric: true,
});

export function isSessionPinned(session) {
  return Boolean(session && session.id !== "orphans" && session.isPinned === true);
}

/**
 * Comparador estricto de colecciones:
 * 1) "orphans" ("Catálogo General" / "Sin Categoría") siempre al final.
 * 2) Colecciones fijadas (isPinned === true) siempre primero, ordenadas por pinnedOrder ascendente.
 * 3) Colecciones no fijadas ordenadas automáticamente de forma alfabética (A → Z, español).
 */
export function compareStoreSessions(a, b) {
  const aIsOrphan = a?.id === "orphans";
  const bIsOrphan = b?.id === "orphans";
  if (aIsOrphan && !bIsOrphan) return 1;
  if (!aIsOrphan && bIsOrphan) return -1;

  const aPinned = isSessionPinned(a);
  const bPinned = isSessionPinned(b);
  if (aPinned && !bPinned) return -1;
  if (!aPinned && bPinned) return 1;

  const nameA = String(a?.name || "").trim();
  const nameB = String(b?.name || "").trim();

  if (aPinned && bPinned) {
    const numA = Number(a?.pinnedOrder);
    const numB = Number(b?.pinnedOrder);
    const orderA = Number.isFinite(numA) ? numA : 999999;
    const orderB = Number.isFinite(numB) ? numB : 999999;
    if (orderA !== orderB) return orderA - orderB;
  }

  return esCollator.compare(nameA, nameB);
}

/**
 * Devuelve una copia ordenada sin mutar el arreglo original.
 */
export function sortStoreSessions(sessions = []) {
  if (!Array.isArray(sessions)) return [];
  return [...sessions].sort(compareStoreSessions);
}

function getOwnedSessions(sessions, storeId) {
  return sortStoreSessions(
    (sessions || []).filter((s) => s && s.id !== "orphans" && s.storeId === storeId)
  );
}

function validateTarget(sessions, targetId, storeId) {
  if (!storeId) throw new Error("No se detectó la tienda actual.");
  const target = (sessions || []).find((s) => s && s.id === targetId);
  if (!target || target.storeId !== storeId) {
    throw new Error("Acceso denegado: esta colección no pertenece a tu tienda.");
  }
  return target;
}

/**
 * Fija una colección en la posición #1 y desplaza las demás fijadas a #2, #3...
 */
export async function pinSessionFirst(db, sessions, targetId, storeId) {
  validateTarget(sessions, targetId, storeId);
  const owned = getOwnedSessions(sessions, storeId);
  const otherPinned = owned.filter((s) => isSessionPinned(s) && s.id !== targetId);

  const batch = writeBatch(db);
  batch.update(doc(db, "sessions", targetId), {
    isPinned: true,
    pinnedOrder: 1,
    storeId,
  });
  otherPinned.forEach((s, idx) => {
    batch.update(doc(db, "sessions", s.id), {
      isPinned: true,
      pinnedOrder: idx + 2,
      storeId,
    });
  });
  await batch.commit();
}

/**
 * Añade una colección al final del grupo de fijadas (#N+1).
 */
export async function pinSessionAppend(db, sessions, targetId, storeId) {
  validateTarget(sessions, targetId, storeId);
  const owned = getOwnedSessions(sessions, storeId);
  const otherPinned = owned.filter((s) => isSessionPinned(s) && s.id !== targetId);

  const batch = writeBatch(db);
  otherPinned.forEach((s, idx) => {
    batch.update(doc(db, "sessions", s.id), {
      isPinned: true,
      pinnedOrder: idx + 1,
      storeId,
    });
  });
  batch.update(doc(db, "sessions", targetId), {
    isPinned: true,
    pinnedOrder: otherPinned.length + 1,
    storeId,
  });
  await batch.commit();
}

/**
 * Desfija una colección para que vuelva al orden alfabético automático (A–Z)
 * y renumera secuencialmente las demás fijadas.
 */
export async function unpinSession(db, sessions, targetId, storeId) {
  validateTarget(sessions, targetId, storeId);
  const owned = getOwnedSessions(sessions, storeId);
  const remainingPinned = owned.filter((s) => isSessionPinned(s) && s.id !== targetId);

  const batch = writeBatch(db);
  batch.update(doc(db, "sessions", targetId), {
    isPinned: false,
    pinnedOrder: null,
    storeId,
  });
  remainingPinned.forEach((s, idx) => {
    batch.update(doc(db, "sessions", s.id), {
      isPinned: true,
      pinnedOrder: idx + 1,
      storeId,
    });
  });
  await batch.commit();
}

/**
 * Mueve una colección fijada una posición arriba (direction = -1) o abajo (+1).
 */
export async function movePinnedSession(db, sessions, targetId, direction, storeId) {
  validateTarget(sessions, targetId, storeId);
  const owned = getOwnedSessions(sessions, storeId);
  const pinnedList = owned.filter((s) => isSessionPinned(s));
  const currentIdx = pinnedList.findIndex((s) => s.id === targetId);
  if (currentIdx === -1) return;

  const swapIdx = currentIdx + (direction < 0 ? -1 : 1);
  if (swapIdx < 0 || swapIdx >= pinnedList.length) return;

  const reordered = [...pinnedList];
  [reordered[currentIdx], reordered[swapIdx]] = [reordered[swapIdx], reordered[currentIdx]];

  const batch = writeBatch(db);
  reordered.forEach((s, idx) => {
    batch.update(doc(db, "sessions", s.id), {
      isPinned: true,
      pinnedOrder: idx + 1,
      storeId,
    });
  });
  await batch.commit();
}

/**
 * Quita todas las fijaciones de la tienda para que todas las colecciones se ordenen A–Z.
 */
export async function resetAllSessionPins(db, sessions, storeId) {
  if (!storeId) throw new Error("No se detectó la tienda actual.");
  const pinned = getOwnedSessions(sessions, storeId).filter((s) => isSessionPinned(s));
  if (pinned.length === 0) return;

  const batch = writeBatch(db);
  pinned.forEach((s) => {
    batch.update(doc(db, "sessions", s.id), {
      isPinned: false,
      pinnedOrder: null,
      storeId,
    });
  });
  await batch.commit();
}
