import { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import toast from "react-hot-toast";
import { useBackButton } from "../../hooks/useBackButton";
import {
  getStoreLogo,
  getStoreOgImage,
  buildStoreShareUrl,
} from "../../utils/storeLogo";

export default function ShareStoreModal({ isOpen, onClose, storeData }) {
  const [sharingImage, setSharingImage] = useState(false);

  useBackButton(Boolean(isOpen), onClose);

  useEffect(() => {
    if (!isOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const onKeyDown = (e) => {
      if (e.key === "Escape") onClose?.();
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      document.body.style.overflow = prevOverflow || "";
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen || !storeData?.id || typeof document === "undefined") return null;

  const cleanStoreId = String(storeData.id).trim().toLowerCase();
  const storeName = String(storeData.nombre || storeData.heroTitle || cleanStoreId).trim();
  const storeDesc = String(
    storeData.heroDescription || `Explora el catálogo oficial de ${storeName}.`
  ).trim();
  const primaryColor = storeData.primaryColor || "#ec4899";

  // 🔒 AISLAMIENTO ESTRICTO: Solo el logo de ESTA tienda (sin fallback a ninguna otra tienda)
  const storeLogo = getStoreLogo(storeData);
  const storeOgImg = getStoreOgImage(storeData);
  const shareUrl = buildStoreShareUrl({ storeId: cleanStoreId, store: storeData });
  const displayLink =
    typeof window !== "undefined" ? `${window.location.host}/${cleanStoreId}` : `/${cleanStoreId}`;
  const shareTitle = `¡Visita ${storeName}!`;
  const shareText = `¡Visita ${storeName}! ${storeDesc}`;

  const copyShareLink = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      toast.success(`¡Enlace de ${storeName} copiado! 🔗`);
    } catch {
      try {
        const input = document.createElement("input");
        input.value = shareUrl;
        document.body.appendChild(input);
        input.select();
        document.execCommand("copy");
        document.body.removeChild(input);
        toast.success(`¡Enlace de ${storeName} copiado! 🔗`);
      } catch {
        toast.error("No se pudo copiar el enlace");
      }
    }
  };

  const handleShareWhatsApp = () => {
    const waUrl = `https://api.whatsapp.com/send?text=${encodeURIComponent(
      `${shareText}\n${shareUrl}`
    )}`;
    window.open(waUrl, "_blank", "noopener,noreferrer");
  };

  const handleShareTelegram = () => {
    const tgUrl = `https://t.me/share/url?url=${encodeURIComponent(
      shareUrl
    )}&text=${encodeURIComponent(shareText)}`;
    window.open(tgUrl, "_blank", "noopener,noreferrer");
  };

  const handleShareFacebook = () => {
    const fbUrl = `https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(
      shareUrl
    )}`;
    window.open(fbUrl, "_blank", "noopener,noreferrer");
  };

  // Comparte el ARCHIVO REAL del logo de esta tienda junto con el enlace para que la hoja nativa
  // de Android/iOS jamás muestre un ícono cacheado de otra tienda del mismo dominio.
  const handleShareWithLogoFile = async () => {
    if (sharingImage) return;
    setSharingImage(true);
    try {
      const canUseShare = typeof navigator !== "undefined" && typeof navigator.share === "function";
      const canShareFiles =
        canUseShare && typeof navigator.canShare === "function";

      if (storeLogo && canShareFiles) {
        const res = await fetch(storeOgImg, { mode: "cors", cache: "no-store" });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const blob = await res.blob();
        const mime = blob.type || "image/jpeg";
        const ext = mime.includes("png") ? "png" : "jpg";
        const logoFile = new File([blob], `${cleanStoreId}-logo.${ext}`, { type: mime });

        if (navigator.canShare({ files: [logoFile] })) {
          await navigator.share({
            files: [logoFile],
            title: shareTitle,
            text: `${shareText}\n${shareUrl}`,
          });
          return;
        }
      }

      // Respaldo seguro: nunca llamar navigator.share({ url }) sin archivo para evitar
      // que Chrome Android reutilice el favicon/touch-icon cacheado de otra tienda.
      await copyShareLink();
    } catch (err) {
      if (err?.name !== "AbortError") {
        await copyShareLink();
      }
    } finally {
      setSharingImage(false);
    }
  };

  const modalContent = (
    <div
      className="fixed inset-0 z-[120] bg-black/60 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`Compartir ${storeName}`}
    >
      <div
        className="w-full max-w-md bg-white rounded-t-[2rem] sm:rounded-[2rem] shadow-2xl overflow-hidden border border-gray-100 animate-in slide-in-from-bottom-6 sm:zoom-in-95 duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Cabecera */}
        <div className="px-5 pt-5 pb-3 flex items-center justify-between border-b border-gray-100">
          <div className="min-w-0">
            <p className="text-[10px] font-black uppercase tracking-[0.2em] text-gray-400">
              Compartir Tienda
            </p>
            <h3 className="text-base font-black text-gray-900 truncate">
              {storeName}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar ventana de compartir"
            className="w-9 h-9 rounded-full bg-gray-100 hover:bg-gray-200 text-gray-600 flex items-center justify-center font-bold transition-colors shrink-0"
          >
            ✕
          </button>
        </div>

        <div className="p-5 space-y-4">
          {/* Vista previa con el logo EXCLUSIVO de esta tienda */}
          <div className="rounded-3xl bg-gradient-to-br from-slate-50 via-white to-pink-50/40 border border-gray-200/80 p-3.5 shadow-sm">
            <p className="text-[9px] font-black uppercase tracking-[0.2em] text-gray-400 mb-2.5">
              Vista previa al compartir
            </p>
            <div className="flex items-center gap-3.5">
              <div className="w-16 h-16 rounded-2xl overflow-hidden bg-gray-100 border-2 border-white shadow-md shrink-0 flex items-center justify-center">
                {storeLogo ? (
                  <img
                    src={storeLogo}
                    alt={`Logo de ${storeName}`}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <span className="text-2xl opacity-40" aria-hidden="true">
                    🏪
                  </span>
                )}
              </div>
              <div className="min-w-0 flex-1">
                <p
                  className="text-sm font-black truncate"
                  style={{ color: primaryColor }}
                >
                  {storeName}
                </p>
                <p className="text-xs text-gray-600 line-clamp-2 leading-snug mt-0.5">
                  {storeDesc}
                </p>
                <p className="text-[10px] font-bold text-gray-400 truncate mt-1">
                  {displayLink}
                </p>
              </div>
            </div>
          </div>

          {/* Botones principales */}
          <div className="space-y-2.5">
            <button
              type="button"
              onClick={handleShareWhatsApp}
              className="w-full py-3.5 px-4 rounded-2xl bg-[#25D366] hover:bg-[#1fb858] text-white font-black text-xs uppercase tracking-[0.14em] shadow-lg shadow-emerald-500/20 flex items-center justify-center gap-2 transition-all active:scale-[0.98]"
            >
              <span className="text-base leading-none">💬</span>
              <span>Compartir por WhatsApp</span>
            </button>

            <button
              type="button"
              disabled={sharingImage}
              onClick={handleShareWithLogoFile}
              className="w-full py-3.5 px-4 rounded-2xl text-white font-black text-xs uppercase tracking-[0.12em] shadow-md flex items-center justify-center gap-2 transition-all active:scale-[0.98] disabled:opacity-60"
              style={{ backgroundColor: primaryColor }}
            >
              <span className="text-base leading-none">🖼️</span>
              <span>
                {sharingImage
                  ? "Preparando logo..."
                  : "Compartir con mi Logo (Imagen + Enlace)"}
              </span>
            </button>
          </div>

          {/* Fila rápida: Copiar enlace / Telegram / Facebook */}
          <div className="grid grid-cols-3 gap-2 pt-1">
            <button
              type="button"
              onClick={copyShareLink}
              className="py-2.5 px-2 rounded-2xl bg-gray-100 hover:bg-gray-200 text-gray-800 font-extrabold text-[11px] flex flex-col items-center justify-center gap-1 transition-colors active:scale-95"
            >
              <span className="text-base leading-none">📋</span>
              <span>Copiar</span>
            </button>

            <button
              type="button"
              onClick={handleShareTelegram}
              className="py-2.5 px-2 rounded-2xl bg-sky-50 hover:bg-sky-100 text-sky-700 font-extrabold text-[11px] flex flex-col items-center justify-center gap-1 transition-colors active:scale-95 border border-sky-100"
            >
              <span className="text-base leading-none">✈️</span>
              <span>Telegram</span>
            </button>

            <button
              type="button"
              onClick={handleShareFacebook}
              className="py-2.5 px-2 rounded-2xl bg-blue-50 hover:bg-blue-100 text-blue-700 font-extrabold text-[11px] flex flex-col items-center justify-center gap-1 transition-colors active:scale-95 border border-blue-100"
            >
              <span className="text-base leading-none">📘</span>
              <span>Facebook</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return createPortal(modalContent, document.body);
}
