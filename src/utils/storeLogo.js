import { normalizeImageUrl } from "./imageNormalizer";
import { CLOUDINARY_CLOUD_NAME } from "../config/constants";

function cleanUrl(value) {
  return typeof value === "string" ? value.trim() : "";
}

function getOrigin(explicitOrigin) {
  if (explicitOrigin && typeof explicitOrigin === "string") {
    return explicitOrigin.replace(/\/+$/, "");
  }
  if (typeof window !== "undefined" && window.location?.origin) {
    return window.location.origin.replace(/\/+$/, "");
  }
  return "";
}

/**
 * Obtiene la URL cruda del logo estrictamente del documento de la tienda.
 * Nunca lee ni mezcla configuraciones globales ni de otras tiendas.
 */
export function getRawStoreLogo(store) {
  if (!store || typeof store !== "object") return "";
  return (
    cleanUrl(store.profileImage) ||
    cleanUrl(store.logo) ||
    cleanUrl(store.appLogos?.icon512) ||
    cleanUrl(store.appLogos?.icon192) ||
    ""
  );
}

/**
 * Logo normalizado de la tienda para mostrar en la interfaz (Header, Hero, HomePage).
 */
export function getStoreLogo(store) {
  const raw = getRawStoreLogo(store);
  return raw ? normalizeImageUrl(raw) : "";
}

/**
 * Ícono de app (PWA / notificaciones) aislado para la tienda actual.
 */
export function getStoreAppIcon(store, size = 192) {
  const fallback = size === 512 ? "/logo512.png" : "/logo192.png";
  if (!store || typeof store !== "object") return fallback;

  const raw =
    size === 512
      ? cleanUrl(store.appLogos?.icon512) ||
        cleanUrl(store.profileImage) ||
        cleanUrl(store.logo) ||
        cleanUrl(store.appLogos?.icon192)
      : cleanUrl(store.appLogos?.icon192) ||
        cleanUrl(store.profileImage) ||
        cleanUrl(store.logo) ||
        cleanUrl(store.appLogos?.icon512);

  return raw ? normalizeImageUrl(raw) : fallback;
}

/**
 * Imagen Open Graph / vista previa para WhatsApp, Telegram, Facebook y hojas nativas de compartir.
 * Fuerza formato JPG optimizado (<300KB) en Cloudinary para máxima compatibilidad.
 */
export function getStoreOgImage(store, explicitOrigin) {
  const origin = getOrigin(explicitOrigin);
  const raw = getRawStoreLogo(store);

  if (!raw) {
    return origin ? `${origin}/logo512.png` : "/logo512.png";
  }

  let url = raw;
  if (url.startsWith("/")) {
    return origin ? `${origin}${url}` : url;
  }

  if (url.includes("res.cloudinary.com/dp3abweme/")) {
    url = url.replace(
      "res.cloudinary.com/dp3abweme/",
      `res.cloudinary.com/${CLOUDINARY_CLOUD_NAME}/`
    );
  }

  if (url.includes("res.cloudinary.com") && url.includes("/image/upload/")) {
    const transformParams = "f_jpg,q_auto:good,c_pad,b_auto,w_800,h_800";
    url = url.replace(
      /\/image\/upload\/(?:(?:f_|q_|c_|w_|h_|b_|dpr_|ar_|g_)[^/]*\/)*/,
      `/image/upload/${transformParams}/`
    );
  }

  return url;
}

/**
 * Hash determinístico corto (FNV-1a 32-bit en base36) para invalidar la caché
 * de vistas previas de WhatsApp/redes cuando la tienda cambia su logo o datos.
 */
export function computeStoreShareVersion(store) {
  const input = `ogv2|${getRawStoreLogo(store)}|${cleanUrl(store?.nombre)}|${cleanUrl(
    store?.heroDescription
  )}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

/**
 * Construye el enlace oficial de compartir que pasa por /api/store-og
 * con versionado para garantizar que siempre muestre el logo correcto de la tienda.
 */
export function buildStoreShareUrl({
  storeId,
  store = null,
  productId = null,
  origin: explicitOrigin,
} = {}) {
  const origin = getOrigin(explicitOrigin);
  const cleanStoreId = String(storeId || store?.id || "").trim().toLowerCase();
  if (!cleanStoreId) return origin || "/";

  const params = new URLSearchParams();
  params.set("storeId", cleanStoreId);
  if (productId) {
    params.set("product", String(productId).trim());
  }
  if (store) {
    params.set("v", computeStoreShareVersion(store));
  }
  return `${origin}/api/store-og?${params.toString()}`;
}
