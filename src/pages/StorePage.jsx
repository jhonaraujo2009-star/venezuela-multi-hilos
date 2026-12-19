import { useState, useEffect } from "react"; 
import { useSearchParams, useParams, useNavigate } from "react-router-dom";
import { doc, getDoc, updateDoc, increment } from "firebase/firestore";
import { db } from "../config/firebase";

import AnnouncementBar from "../components/layout/AnnouncementBar";
import Header from "../components/layout/Header";
import HeroBanner from "../components/layout/HeroBanner";
import ProductCatalog from "../components/product/ProductCatalog";
import ProductModal from "../components/product/ProductModal";
import CartDrawer from "../components/cart/CartDrawer";
import Footer from "../components/layout/Footer";
import InstallButton from "../InstallButton";
import WhatsAppVIP from "../components/layout/WhatsAppVIP";
import CreateStoreRibbon from "../components/layout/CreateStoreRibbon";

import { useCart } from "../context/CartContext";
import { useApp } from "../context/AppContext";
import { useAuth } from "../context/AuthContext";
import { isSuperAdmin } from "../config/constants";
import { getStoreOgImage } from "../utils/storeLogo";
import { AnimatePresence } from "framer-motion";

export default function StorePage() {
  const { storeId } = useParams();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [selectedProduct, setSelectedProduct] = useState(null);
  const [activeFilter, setActiveFilter] = useState("all");

  const { itemCount, total, setIsOpen, isOpen } = useCart();
  const { bsPrice, storeData, loading, globalBranding } = useApp();
  const { user, hasValidStoreSession } = useAuth();

  const normalizedStoreId = storeId ? decodeURIComponent(storeId).trim().toLowerCase() : "";
  const showFloatingElements = !isOpen && !selectedProduct;

  // 🌟 BLOQUEO DOBLE: Por deuda (solo si el cobro global de comisiones está activo) o porque el Súper Admin la apagó
  const isBlockedByDebt = Boolean(globalBranding?.isCommissionActive) && Number(storeData?.deuda_comision || 0) > 20;
  const isStoreDisabled = storeData?.isActive === false;
  const isUserSuperAdmin = isSuperAdmin(user);
  const isStoreOwner = Boolean(
    normalizedStoreId &&
      hasValidStoreSession(normalizedStoreId, user) &&
      user?.email &&
      storeData?.ownerEmail &&
      user.email.trim().toLowerCase() === storeData.ownerEmail.trim().toLowerCase() &&
      Boolean(storeData?.ownerId && user?.uid === storeData.ownerId)
  );
  const canBypassLock = isUserSuperAdmin || isStoreOwner;

  // 🌟 MAGIA: DETECTAR Y MARCAR ORIGEN DEL TRÁFICO + ESCUCHAR EVENTO DE REAPERTURA DE PRODUCTO DESDE LA BOLSA
  useEffect(() => {
    const handleOpenModal = (e) => {
      if (e.detail) setSelectedProduct(e.detail);
    };
    window.addEventListener("open_product_modal", handleOpenModal);
    return () => window.removeEventListener("open_product_modal", handleOpenModal);
  }, []);

  useEffect(() => {
    if (storeData?.id) {
      try {
        const originKey = `origenVenta_${storeData.id}`;
        const isFromIndexRef = searchParams.get("ref") === "index";
        if (isFromIndexRef) {
          sessionStorage.setItem(originKey, "index_super_admin");
        } else if (!sessionStorage.getItem(originKey)) {
          sessionStorage.setItem(originKey, "tienda_directa");
        }
      } catch (e) {}
    }
  }, [storeData?.id, searchParams]);

  // 🌟 CONTADOR DE VISITAS INDEPENDIENTE POR TIENDA (Aislamiento estricto por storeId)
  useEffect(() => {
    if (!normalizedStoreId || !storeData?.id) return;
    if (storeData.id.trim().toLowerCase() !== normalizedStoreId) return;
    if ((isBlockedByDebt || isStoreDisabled) && !canBypassLock) return;

    const visitKey = `store_visit_counted_${normalizedStoreId}`;
    try {
      if (sessionStorage.getItem(visitKey) === "1") return;
      sessionStorage.setItem(visitKey, "1");
    } catch (e) {}

    const storeRef = doc(db, "stores", storeData.id);
    updateDoc(storeRef, { visits: increment(1) }).catch((err) => {
      console.warn(`No se pudo incrementar el contador de visitas de ${storeData.id}:`, err);
      try {
        sessionStorage.removeItem(visitKey);
      } catch (e) {}
    });
  }, [normalizedStoreId, storeData?.id, isBlockedByDebt, isStoreDisabled, canBypassLock]);

  // 🌟 MAGIA: ESCUCHADOR DE ENLACES PROFUNDOS (DEEP-LINKS)
  useEffect(() => {
    const productId = searchParams.get('product');
    
    // Si viene en la URL un producto y ya cargó la info de la tienda...
    if (productId && storeData?.id) {
      let isMounted = true;
      const fetchDirectProduct = async () => {
        try {
          const productSnap = await getDoc(doc(db, "products", productId));
          if (!isMounted) return;
          if (productSnap.exists()) {
            const data = { id: productSnap.id, ...productSnap.data() };
            // Doble Seguridad: Confirmamos que el producto que intentan abrir realmente le pertenezca a este vendedor
            if (data.storeId === storeData.id) {
               let sourceOrigin = "tienda_directa";
               try {
                 sourceOrigin = sessionStorage.getItem(`origenVenta_${storeData.id}`) || "tienda_directa";
               } catch (e) {}
               data._origenVenta = sourceOrigin;

               setSelectedProduct(data);
               // Limpiar URL con replace: true para no alterar el historial ni chocar con useBackButton
               setSearchParams({}, { replace: true }); 
            }
          }
        } catch (error) {
          console.error("No se pudo cargar producto directo:", error);
        }
      };
      
      fetchDirectProduct();
      return () => { isMounted = false; };
    }
  }, [searchParams, storeData?.id, setSearchParams]);

  // 🌟 MAGIA: SEO DE WHATSAPP, REDES SOCIALES E ÍCONO NATIVO AISLADO POR TIENDA
  useEffect(() => {
    if (!storeData?.id || storeData.id.trim().toLowerCase() !== normalizedStoreId) return;

    const setMetaTag = (property, content) => {
      let el = document.querySelector(`meta[property="${property}"]`) || document.querySelector(`meta[name="${property}"]`);
      if (!el) {
        el = document.createElement('meta');
        el.setAttribute(property.includes(':') ? 'property' : 'name', property);
        document.head.appendChild(el);
      }
      el.setAttribute('content', content);
    };

    const setLinkTag = (rel, href) => {
      let el = document.querySelector(`link[rel="${rel}"]`);
      if (!el) {
        el = document.createElement('link');
        el.rel = rel;
        document.head.appendChild(el);
      }
      el.href = href;
    };

    const storeDisplayName = storeData.nombre || storeData.heroTitle || "Tienda Online";
    const storeDesc = storeData.heroDescription || "Descubre nuestro catálogo de productos exclusivos.";
    const storeOgImg = getStoreOgImage(storeData);

    document.title = storeDisplayName;

    // Etiquetas reforzadas para WhatsApp, redes sociales y hoja nativa de compartir
    setMetaTag('og:type', "website");
    setMetaTag('og:site_name', storeDisplayName);
    setMetaTag('og:url', window.location.href);
    setMetaTag('og:title', storeDisplayName);
    setMetaTag('og:description', storeDesc);
    setMetaTag('og:image', storeOgImg);
    setMetaTag('twitter:title', storeDisplayName);
    setMetaTag('twitter:description', storeDesc);
    setMetaTag('twitter:image', storeOgImg);

    // Ícono dinámico de pestaña y Share Sheet móvil (evita mostrar el logo de otra tienda)
    setLinkTag('icon', storeOgImg);
    setLinkTag('apple-touch-icon', storeOgImg);

    return () => {
      const defaultOgImg = `${window.location.origin}/logo512.png`;
      document.title = "✨ Venezuela Multi Hilos";
      setMetaTag('og:site_name', "Venezuela Multi Hilos");
      setMetaTag('og:title', "✨ Venezuela Multi Hilos");
      setMetaTag('og:description', "Descubre tiendas y productos exclusivos.");
      setMetaTag('og:image', defaultOgImg);
      setMetaTag('twitter:title', "✨ Venezuela Multi Hilos");
      setMetaTag('twitter:description', "Descubre tiendas y productos exclusivos.");
      setMetaTag('twitter:image', defaultOgImg);
      setLinkTag('icon', "/vite.svg");
      setLinkTag('apple-touch-icon', "/logo192.png");
    };
  }, [storeData, normalizedStoreId]);

  // 🌟 LÓGICA DE RECORTE DEL NOMBRE DE TIENDA (< 30 caracteres)
  const rawStoreName = String(storeData?.nombre || storeData?.id || "Mi Tienda");
  const displayStoreName = rawStoreName.length > 30 ? rawStoreName.substring(0, 30) + "..." : rawStoreName;

  // 🌟 ESTADO DE CARGA LIMPIO MIENTRAS SINCRONIZA LA TIENDA
  if (loading || (normalizedStoreId && storeData?.id !== normalizedStoreId)) {
    return (
      <div className="min-h-screen bg-white flex flex-col items-center justify-center p-6">
        <div className="w-10 h-10 border-4 border-pink-500 border-t-transparent rounded-full animate-spin mb-3"></div>
        <p className="text-xs font-bold text-gray-400 uppercase tracking-widest">Cargando tienda...</p>
      </div>
    );
  }

  // 🌟 PANTALLA DE BLOQUEO (Si debe dinero o fue apagada — Súper Admin y dueño pueden previsualizar)
  if ((isBlockedByDebt || isStoreDisabled) && !canBypassLock) {
    return (
      <div className="min-h-screen bg-[#F9FAFB] flex flex-col items-center justify-center p-6">
        <div className="bg-white max-w-md w-full rounded-[2.5rem] shadow-[0_20px_40px_rgba(0,0,0,0.04)] p-10 text-center border border-gray-100 relative overflow-hidden">
          <div className="absolute top-0 left-0 w-full h-1.5 bg-red-500"></div>
          <div className="w-20 h-20 bg-red-50 rounded-full flex items-center justify-center mx-auto mb-6 text-4xl">🛑</div>
          <h1 className="text-2xl font-black text-gray-900 mb-3 tracking-tight">Tienda No Disponible</h1>
          <p className="text-gray-500 text-sm leading-relaxed mb-6 font-medium">
            Lo sentimos, esta tienda se encuentra temporalmente inactiva o suspendida. Por favor, comunícate con el administrador.
          </p>
          <button
            onClick={() => navigate("/")}
            className="px-6 py-3 rounded-2xl bg-gray-900 text-white text-xs font-black uppercase tracking-widest hover:bg-pink-600 transition-colors"
          >
            Ir al Marketplace
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-white pb-32">
      {(isBlockedByDebt || isStoreDisabled) && canBypassLock && (
        <div className="bg-amber-500 text-white px-4 py-2.5 text-xs font-bold flex flex-wrap items-center justify-between gap-2 z-50 relative">
          <span>
            ⚠️ Vista previa privada ({isStoreDisabled ? "Tienda desactivada" : "Suspendida por comisión pendiente"}) — Oculta al público.
          </span>
          <div className="flex items-center gap-2">
            {isStoreOwner && (
              <button
                onClick={() => navigate(`/${storeData?.id}/admin`)}
                className="bg-white text-amber-900 px-3 py-1 rounded-lg font-black text-[11px] hover:bg-amber-50 transition-colors"
              >
                ⚙️ Panel Admin
              </button>
            )}
            {isUserSuperAdmin && (
              <button
                onClick={() => navigate("/super-admin")}
                className="bg-gray-900 text-white px-3 py-1 rounded-lg font-black text-[11px] hover:bg-gray-800 transition-colors"
              >
                👑 Súper Admin
              </button>
            )}
          </div>
        </div>
      )}
      <div className="sticky top-0 left-0 right-0 z-40">
        <AnnouncementBar />
        <Header onProductClick={setSelectedProduct} onFilter={setActiveFilter} />
      </div>

      {/* 🌟 Contenido principal compacto y elegante sin espacios muertos */}
      <div className="max-w-md mx-auto">
        <HeroBanner activeFilter={activeFilter} onFilter={setActiveFilter} />
        <ProductCatalog activeFilter={activeFilter} onProductClick={setSelectedProduct} onFilter={setActiveFilter} />
        <Footer />
      </div>

      <AnimatePresence>
        {selectedProduct && <ProductModal product={selectedProduct} onClose={() => setSelectedProduct(null)} />}
      </AnimatePresence>
      <CartDrawer onSelectProduct={setSelectedProduct} />
      {showFloatingElements && <CreateStoreRibbon />}
      {showFloatingElements && <WhatsAppVIP />}
      <InstallButton />

      {/* BOTÓN FLOTANTE DEL CARRITO */}
      {showFloatingElements && itemCount > 0 && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-40 w-[92%] max-w-md h-[72px] bg-white/70 backdrop-blur-2xl rounded-full flex items-center justify-between p-1.5 pr-2.5 shadow-[0_20px_50px_rgba(236,72,153,0.15),0_10px_10px_rgba(0,0,0,0.05)] border border-white/60 animate-in slide-in-from-bottom-10 fade-in duration-700 active:scale-[0.98] transition-transform shadow-[0_0_25px_-5px_rgba(236,72,153,0.3)]">
          <div className="flex-1 flex flex-col justify-center px-6">
            <div className="flex items-baseline gap-1.5">
              <span className="text-sm font-black text-gray-500 uppercase tracking-tighter">Total:</span>
              <span className="text-2xl font-black text-gray-950 tracking-tight">${total.toFixed(2)}</span>
            </div>
            <span className="text-[11px] font-bold text-gray-400 mt-[-1px] uppercase tracking-wider">
              Bs. {bsPrice(total)}
            </span>
          </div>
          <button onClick={() => setIsOpen(true)} className="h-[58px] min-w-[150px] bg-gray-950 text-white rounded-full font-black uppercase tracking-[0.2em] text-[11px] relative overflow-hidden group active:scale-95 transition-all flex items-center justify-center gap-2.5 shadow-inner">
            <span className="absolute inset-0 bg-gradient-to-r from-transparent via-white/10 to-transparent -translate-x-full group-hover:translate-x-full transition-transform duration-700"></span>
            Ver Bolsa
            <span className="text-base group-hover:animate-bounce transition-transform">🛍️</span>
            <span className="absolute -top-1.5 -right-1.5 bg-pink-500 text-white text-[10px] font-black w-6 h-6 rounded-full flex items-center justify-center border-2 border-white shadow-xl shadow-pink-500/30 animate-pulse-subtle">
              {itemCount}
            </span>
          </button>
        </div>
      )}
    </div>
  );
}