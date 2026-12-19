import { useState, useEffect, useLayoutEffect, useMemo, useRef, useCallback } from "react";
import { collection, query, where, onSnapshot } from "firebase/firestore";
import { db } from "../../config/firebase";
import ProductCard from "./ProductCard";
import { useApp } from "../../context/AppContext"; 
import { useBackButton } from "../../hooks/useBackButton";
import { motion, AnimatePresence } from "framer-motion"; // 🌟 MAGIA: Importamos framer-motion para las animaciones Premium
import { calculateProductPricing } from "../../utils/pricing";
import { normalizeImageUrl } from "../../utils/imageNormalizer";

// ═══════════════════════════════════════════════════════════════════
// 🌟 SISTEMA INTELIGENTE DE SUB-CATEGORÍAS 🌟
// Agrupa automáticamente los productos de cada colección por palabra
// clave en el nombre, creando un nivel intermedio de navegación
// con vista previa visual tipo cuadrícula premium.
// ═══════════════════════════════════════════════════════════════════

const SUBCATEGORY_DEFINITIONS = [
  { key: 'collares', label: 'Collares', emoji: '📿', keywords: ['collar', 'collares', 'gargantilla', 'gargantillas', 'choker', 'chokers'] },
  { key: 'cadenas', label: 'Cadenas', emoji: '⛓️', keywords: ['cadena', 'cadenas'] },
  { key: 'zarcillos', label: 'Zarcillos', emoji: '💎', keywords: ['zarcillo', 'zarcillos', 'sarcillo', 'sarcillos', 'arete', 'aretes', 'pendiente', 'pendientes', 'candonga', 'candongas'] },
  { key: 'pulseras', label: 'Pulseras', emoji: '🔗', keywords: ['pulsera', 'pulseras', 'brazalete', 'brazaletes', 'manilla', 'manillas', 'esclava', 'esclavas'] },
  { key: 'anillos', label: 'Anillos', emoji: '💍', keywords: ['anillo', 'anillos', 'sortija', 'sortijas'] },
  { key: 'dijes', label: 'Dijes', emoji: '🔮', keywords: ['dije', 'dijes'] },
  { key: 'tobilleras', label: 'Tobilleras', emoji: '🦶', keywords: ['tobillera', 'tobilleras'] },
  { key: 'relojes', label: 'Relojes', emoji: '⌚', keywords: ['reloj', 'relojes'] },
  { key: 'piercings', label: 'Piercings', emoji: '🔩', keywords: ['piercing', 'piercings'] },
  { key: 'broches', label: 'Broches', emoji: '📌', keywords: ['broche', 'broches', 'pin', 'pines'] },
  { key: 'cabello', label: 'Accesorios Cabello', emoji: '🎀', keywords: ['cintillo', 'cintillos', 'bandana', 'bandanas', 'cola', 'colas', 'moño', 'moños', 'gancho', 'ganchos', 'pinza', 'pinzas', 'coleta', 'coletas'] },
  { key: 'lentes', label: 'Lentes y Gafas', emoji: '🕶️', keywords: ['lente', 'lentes', 'gafa', 'gafas'] },
  { key: 'bolsos', label: 'Bolsos y Carteras', emoji: '👜', keywords: ['bolso', 'bolsos', 'cartera', 'carteras', 'mochila', 'mochilas', 'billetera', 'billeteras'] },
  { key: 'calzado', label: 'Calzado', emoji: '👟', keywords: ['zapato', 'zapatos', 'sandalia', 'sandalias', 'bota', 'botas'] },
  { key: 'ropa', label: 'Prendas de Vestir', emoji: '👗', keywords: ['vestido', 'vestidos', 'falda', 'faldas', 'pantalon', 'pantalones', 'camisa', 'camisas', 'franela', 'franelas', 'short', 'shorts', 'blusa', 'blusas', 'top'] },
  { key: 'sets', label: 'Sets y Conjuntos', emoji: '🎁', keywords: ['conjunto', 'conjuntos', 'set', 'sets', 'combo', 'combos'] },
];

// 🌟 Extrae de forma robusta la primera imagen válida de un producto
const getProductImage = (p) => {
  if (!p) return null;
  const raw = p.image || p.imageUrl || p.imagen || p.img || p.thumbnail || p.photo || p.foto;
  if (typeof raw === 'string' && raw.trim()) return normalizeImageUrl(raw.trim());

  const arrayCandidates = [p.images, p.imagenes, p.fotos, p.photos];
  for (const arr of arrayCandidates) {
    if (Array.isArray(arr) && arr.length > 0) {
      const foundStr = arr.find(img => typeof img === 'string' && img.trim().length > 0);
      if (foundStr) return normalizeImageUrl(foundStr.trim());
      const foundObj = arr.find(img => img && typeof img.url === 'string' && img.url.trim().length > 0);
      if (foundObj) return normalizeImageUrl(foundObj.url.trim());
    }
  }
  return null;
};

// 🌟 Detecta la sub-categoría canónica de un producto basándose en su nombre
const detectSubcategory = (productName) => {
  const nameLower = (productName || '')
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");

  for (const def of SUBCATEGORY_DEFINITIONS) {
    for (const kw of def.keywords) {
      const kwNorm = kw.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      if (nameLower.includes(kwNorm)) {
        return { key: def.key, label: def.label, emoji: def.emoji };
      }
    }
  }
  return { key: 'otros', label: 'Otros', emoji: '🛍️' };
};

// 🌟 Obtiene la info de una sub-categoría por su clave
const getSubcategoryInfo = (key) => {
  if (key === 'otros') return { key: 'otros', label: 'Otros', emoji: '🛍️' };
  const found = SUBCATEGORY_DEFINITIONS.find(s => s.key === key);
  return found || { key, label: key.charAt(0).toUpperCase() + key.slice(1), emoji: '🛍️' };
};

// 🌟 Agrupa productos de una colección en sub-categorías con la foto del artículo MÁS CARO y su precio final
const buildSubcategories = (sessionProducts) => {
  const groups = {};
  
  sessionProducts.forEach(p => {
    const pName = p.name || p.nombre || p.title || '';
    const sub = detectSubcategory(pName);
    if (!groups[sub.key]) {
      groups[sub.key] = {
        ...sub,
        products: [],
        preview: null,
        finalPrice: 0,
        oldPrice: 0,
        hasDiscount: false,
        discountPerc: 0
      };
    }
    groups[sub.key].products.push(p);
  });

  // 🌟 Para cada subcategoría, encontramos el artículo MÁS CARO y su precio final con descuento
  Object.values(groups).forEach(group => {
    // Ordenamos de mayor a menor valor de referencia
    const sorted = [...group.products].sort((a, b) => {
      const valA = calculateProductPricing(a).baseValuation;
      const valB = calculateProductPricing(b).baseValuation;
      return valB - valA;
    });
    
    // Buscamos el artículo de referencia para portada
    const topItem = sorted.find(p => !!getProductImage(p)) || sorted[0];

    if (topItem) {
      const topImg = getProductImage(topItem) || topItem.images?.[0] || topItem.image;
      group.preview = normalizeImageUrl(topImg);
      const pricing = calculateProductPricing(topItem);
      group.finalPrice = pricing.finalPrice;
      group.oldPrice = pricing.oldPrice;
      group.hasDiscount = pricing.hasDiscount;
      group.discountPerc = pricing.discountPerc;
    }
  });

  // Ordenar: más productos primero, "otros" siempre al final
  return Object.values(groups).sort((a, b) => {
    if (a.key === 'otros') return 1;
    if (b.key === 'otros') return -1;
    return b.products.length - a.products.length;
  });
};

const SPECIAL_FILTERS = ['all', 'top', 'new', 'ofertas', 'wishlist'];

export default function ProductCatalog({ activeFilter, onProductClick, onFilter }) {
  const [sessions, setSessions] = useState([]);
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [visibleCount, setVisibleCount] = useState(8);
  const [activeSubcategory, setActiveSubcategory] = useState(null);
  
  const { storeData } = useApp();
  const catalogTopRef = useRef(null);
  const hasMountedRef = useRef(false);
  const storeAccentColor = storeData?.primaryColor || "#ec4899";

  const scrollInstantToY = useCallback((y) => {
    const safeY = Math.max(0, y);
    try {
      window.scrollTo({ top: safeY, left: 0, behavior: "instant" });
    } catch {
      window.scrollTo(0, safeY);
    }
    if (safeY === 0) {
      document.documentElement.scrollTop = 0;
      document.body.scrollTop = 0;
    }
  }, []);

  const scrollCatalogToStart = useCallback(
    (toTop = false) => {
      if (toTop) {
        scrollInstantToY(0);
        return;
      }
      const el = catalogTopRef.current;
      if (!el) {
        scrollInstantToY(0);
        return;
      }
      const rectTop = el.getBoundingClientRect().top;
      const rawTargetY = rectTop + window.scrollY - 92;
      scrollInstantToY(rawTargetY < 140 ? 0 : rawTargetY);
    },
    [scrollInstantToY]
  );

  // 🌟 HISTORIAL DEL BOTÓN ATRÁS DEL TELÉFONO POR NIVELES:
  // Nivel 1: Si está en una Colección o Filtro -> vuelve a la vista principal de Colecciones ("all")
  useBackButton(Boolean(activeFilter && activeFilter !== "all"), () => {
    onFilter("all");
    scrollInstantToY(0);
  });

  // Nivel 2: Si está dentro de una Categoría (Sub-categoría) -> vuelve a las Categorías de esa Colección
  useBackButton(Boolean(activeSubcategory), () => {
    setActiveSubcategory(null);
    scrollCatalogToStart(false);
  });

  useEffect(() => { 
    setVisibleCount(8); 
  }, [activeFilter, activeSubcategory]);

  // 🌟 RESETEAR SUB-CATEGORÍA AL CAMBIAR DE COLECCIÓN O FILTRO
  useEffect(() => {
    setActiveSubcategory(null);
  }, [activeFilter]);

  // 🌟 SIEMPRE POSICIONAR EL CATÁLOGO DE ARRIBA HACIA ABAJO AL ENTRAR A COLECCIÓN / SUBCATEGORÍA / FILTRO
  useLayoutEffect(() => {
    if (!hasMountedRef.current) {
      hasMountedRef.current = true;
      return;
    }
    const isRootCollections = !activeFilter || activeFilter === "all";
    scrollCatalogToStart(isRootCollections);
    const raf = requestAnimationFrame(() => {
      scrollCatalogToStart(isRootCollections);
    });
    return () => cancelAnimationFrame(raf);
  }, [activeFilter, activeSubcategory, scrollCatalogToStart]);

  useEffect(() => {
    if (!storeData?.id) return;

    setLoading(true);
    const sessionsQuery = query(
      collection(db, "sessions"), 
      where("hidden", "==", false),
      where("storeId", "==", storeData.id)
    );

    const unsubSessions = onSnapshot(
      sessionsQuery,
      (snap) => {
        setSessions(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
      },
      (err) => console.warn("Aviso al cargar colecciones:", err)
    );

    const productsQuery = query(
      collection(db, "products"),
      where("storeId", "==", storeData.id)
    );

    const unsubProducts = onSnapshot(
      productsQuery,
      (snap) => {
        const rawProducts = snap.docs.map((d) => {
          const data = d.data();
          const createdAtMs =
            typeof data.createdAt?.toMillis === "function"
              ? data.createdAt.toMillis()
              : (Number(new Date(data.createdAt).getTime()) || Date.now());
          
          let endTime = 0;
          if (data.offerEndsAt) {
            endTime = typeof data.offerEndsAt?.toMillis === "function"
              ? data.offerEndsAt.toMillis()
              : (Number(new Date(data.offerEndsAt).getTime()) || 0);
            if (endTime > 0 && endTime < 100000) endTime = createdAtMs + (endTime * 60 * 60 * 1000);
          } else if (data.horas || data.hours || data.duracion) {
            endTime = createdAtMs + (Number(data.horas || data.hours || data.duracion) * 60 * 60 * 1000);
          }

          return { 
            id: d.id, 
            ...data, 
            createdAtMs, 
            parsedOfferEndsAt: endTime 
          };
        });
        setProducts(rawProducts);
        setLoading(false);
      },
      (err) => {
        console.warn("Aviso al cargar productos:", err);
        setLoading(false);
      }
    );

    return () => { 
      unsubSessions(); 
      unsubProducts(); 
    };
  }, [storeData?.id]); 

  // 🌟 INCLUIR PRODUCTOS HUÉRFANOS (sin categoría o con categoría eliminada/oculta)
  const displaySessions = useMemo(() => {
    const validIds = new Set(sessions.map(s => s.id));
    const hasOrphans = products.some(p => !validIds.has(p.sessionId));
    return hasOrphans
      ? [...sessions, { id: "orphans", name: "Catálogo General" }]
      : sessions;
  }, [sessions, products]);

  const matchesSession = (p, targetSessionId) => {
    if (targetSessionId === "orphans") {
      return !sessions.some(s => s.id === p.sessionId);
    }
    return p.sessionId === targetSessionId;
  };

  // 🌟 CÓMPUTO DE SUB-CATEGORÍAS para la colección activa
  const isSessionFilter = activeFilter && !SPECIAL_FILTERS.includes(activeFilter);
  const subcategories = useMemo(() => {
    if (!activeFilter || SPECIAL_FILTERS.includes(activeFilter) || activeSubcategory) return [];
    const sessionProds = products.filter(p => matchesSession(p, activeFilter));
    if (sessionProds.length === 0) return [];
    const subcats = buildSubcategories(sessionProds);
    // Solo mostrar la cuadrícula de sub-categorías si hay 2+ grupos distintos
    return subcats.length > 1 ? subcats : [];
  }, [activeSubcategory, products, activeFilter, sessions]);
  const showSubcategoryGrid = isSessionFilter && !activeSubcategory && subcategories.length > 0;

  if (loading) {
    return (
      <div className="px-3.5 sm:px-4 pb-24 pt-4 animate-in fade-in duration-500">
        <div className="flex flex-col items-center mb-6 opacity-60">
          <div className="h-6 w-48 bg-pink-100/50 rounded-full animate-pulse mb-3"></div>
          <div className="h-3 w-24 bg-gray-100 rounded-full animate-pulse"></div>
        </div>
        <div className="grid grid-cols-2 gap-3.5 sm:gap-4">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="w-full flex flex-col gap-2.5">
              <div className="w-full aspect-[3/4] bg-gray-100 rounded-[1.75rem] sm:rounded-[2rem] animate-pulse relative overflow-hidden">
                <div className="absolute inset-0 -translate-x-full animate-[shimmer_2s_infinite] bg-gradient-to-r from-transparent via-white/40 to-transparent"></div>
              </div>
              <div className="h-3.5 w-3/4 bg-gray-100 rounded-full animate-pulse ml-1"></div>
              <div className="h-3 w-1/2 bg-pink-50 rounded-full animate-pulse ml-1"></div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  let filtered = [];
  const isTopTen = activeFilter === "top";
  const isNewArrivals = activeFilter === "new";
  const isOfertas = activeFilter === "ofertas";
  const isWishlist = activeFilter === "wishlist";

  if (isTopTen) {
    filtered = [...products]
      .filter(p => (p.salesCount || 0) > 0)
      .sort((a, b) => (b.salesCount || 0) - (a.salesCount || 0))
      .slice(0, 10);
      
  } else if (isNewArrivals) {
    const unaSemanaAtras = Date.now() - 7 * 24 * 60 * 60 * 1000;
    filtered = products
      .filter(p => p.createdAtMs >= unaSemanaAtras || p.isNew)
      .sort((a, b) => b.createdAtMs - a.createdAtMs);
      
  } else if (isOfertas) {
    filtered = products.filter(p => {
      const pricing = calculateProductPricing(p);
      return pricing.hasDiscount || pricing.isFlashOffer;
    }).sort((a, b) => {
      const pricingA = calculateProductPricing(a);
      const pricingB = calculateProductPricing(b);
      const ahorroA = (pricingA.oldPrice || pricingA.rawPrice) - pricingA.finalPrice;
      const ahorroB = (pricingB.oldPrice || pricingB.rawPrice) - pricingB.finalPrice;
      return ahorroB - ahorroA;
    });

  } else if (isWishlist) {
    const likedKey = `userLikes_${storeData?.id || "global"}`;
    let likedItems = {};
    try {
      likedItems = JSON.parse(localStorage.getItem(likedKey) || "{}") || {};
    } catch (e) {}
    filtered = products.filter(p => likedItems[p.id]);

  } else if (activeFilter && activeFilter !== "all") {
    if (activeSubcategory) {
      // 🌟 Filtrar por sub-categoría dentro de la colección
      filtered = products.filter(p => 
        matchesSession(p, activeFilter) && 
        detectSubcategory(p.name || p.nombre || p.title || '').key === activeSubcategory
      );
    } else {
      filtered = products.filter(p => matchesSession(p, activeFilter));
    }
  }

  // 🌟 DEFINIMOS LAS ANIMACIONES PARA LAS TARJETAS 🌟
  // containerVariants: Controla el efecto dominó (stagger) de toda la grilla
  const containerVariants = {
    hidden: { opacity: 0 },
    show: {
      opacity: 1,
      transition: {
        staggerChildren: 0.1 // 🌟 MAGIA: Cada tarjeta entra 0.1s después de la anterior
      }
    }
  };

  // itemVariants: Controla cómo entra y sale cada tarjeta individualmente
  const itemVariants = {
    hidden: { opacity: 0, y: 30, scale: 0.95 },
    show: { opacity: 1, y: 0, scale: 1, transition: { type: "spring", stiffness: 100, damping: 15 } },
    exit: { opacity: 0, y: -20, scale: 0.95, transition: { duration: 0.2 } }
  };

  if (!activeFilter || activeFilter === "all") {
    return (
      <div ref={catalogTopRef} className="px-3.5 sm:px-4 pb-24 space-y-4 scroll-mt-24">
        <div className="pt-2 pb-1 text-center">
          <div className="inline-flex items-center justify-center gap-2.5 mb-1">
            <span className="w-6 h-[1px] bg-gradient-to-r from-transparent to-gray-300" />
            <h2 className="text-[9px] font-black tracking-[0.45em] text-gray-400 uppercase text-center">
              Exclusividad
            </h2>
            <span className="w-6 h-[1px] bg-gradient-to-l from-transparent to-gray-300" />
          </div>
          <h1 className="text-2xl sm:text-3xl font-serif italic text-gray-900 text-center leading-tight">
            Nuestras Colecciones
          </h1>
        </div>
        
        {/* 🌟 GRILLA EDITORIAL DE 2 COLUMNAS PARA COLECCIONES (Estética boutique, nunca abarca todo el ancho) */}
        <motion.div 
          variants={containerVariants}
          initial="hidden"
          animate="show"
          className="grid grid-cols-2 gap-3.5 sm:gap-4"
        >
          {displaySessions.map((session) => {
            const sessionProducts = products.filter(p => matchesSession(p, session.id));
            if (sessionProducts.length === 0) return null;
            
            const pricedItems = sessionProducts.map((p) => ({
              product: p,
              pricing: calculateProductPricing(p),
            }));
            const sortedByValue = [...pricedItems].sort(
              (a, b) => b.pricing.baseValuation - a.pricing.baseValuation
            );
            const topSessionEntry =
              sortedByValue.find((entry) => !!getProductImage(entry.product)) || sortedByValue[0];
            const img = getProductImage(topSessionEntry?.product);
            const hasOffers = pricedItems.some(
              (entry) => entry.pricing.hasDiscount || entry.pricing.isFlashOffer
            );
            const positivePrices = pricedItems
              .map((entry) => Number(entry.pricing.finalPrice) || 0)
              .filter((price) => price > 0);
            const minPrice = positivePrices.length > 0 ? Math.min(...positivePrices) : 0;
            
            return (
              <motion.div 
                variants={itemVariants}
                key={session.id} 
                onClick={() => onFilter(session.id)} 
                className="group relative aspect-[3/4] w-full rounded-[1.75rem] sm:rounded-[2rem] overflow-hidden cursor-pointer select-none bg-neutral-950 shadow-[0_14px_32px_-10px_rgba(15,23,42,0.25)] hover:shadow-[0_20px_40px_-10px_rgba(236,72,153,0.28)] ring-1 ring-black/[0.06] transition-all duration-500 active:scale-[0.97]"
              >
                {/* Borde de cristal interior sutil */}
                <div className="pointer-events-none absolute inset-0 rounded-[inherit] ring-1 ring-inset ring-white/20 z-20" />

                {/* Fotografía de portada o fondo atmosférico de lujo */}
                {img ? (
                  <img 
                    src={img} 
                    decoding="async"
                    className="absolute inset-0 w-full h-full object-cover transition-transform duration-700 ease-out group-hover:scale-110" 
                    alt={session.name} 
                  />
                ) : (
                  <div className="absolute inset-0 bg-gradient-to-br from-rose-950 via-neutral-900 to-black flex items-center justify-center">
                    <span className="text-6xl text-white/10 select-none">✦</span>
                  </div>
                )}

                {/* Scrim editorial multicapa para nitidez fotográfica arriba y alto contraste abajo */}
                <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/35 to-black/5 pointer-events-none" />

                {/* Badges micro-glass superiores */}
                <div className="absolute top-2.5 inset-x-2.5 z-10 flex items-center justify-between gap-1.5">
                  {hasOffers ? (
                    <span className="bg-rose-600/90 backdrop-blur-md text-[8px] font-black uppercase tracking-wider text-white px-2 py-0.5 rounded-full border border-white/20 shadow-sm truncate">
                      🔥 Oferta
                    </span>
                  ) : (
                    <span className="w-6 h-6 rounded-full bg-black/35 backdrop-blur-md border border-white/20 flex items-center justify-center text-[10px] shrink-0">
                      <span style={{ color: storeAccentColor || "#f472b6" }}>✦</span>
                    </span>
                  )}

                  <span className="bg-black/45 backdrop-blur-md text-white/95 text-[8.5px] font-extrabold px-2.5 py-1 rounded-full border border-white/20 tracking-wider uppercase shadow-sm shrink-0">
                    {sessionProducts.length} {sessionProducts.length === 1 ? "pieza" : "piezas"}
                  </span>
                </div>
                
                {/* Bloque editorial inferior */}
                <div className="absolute inset-x-0 bottom-0 z-10 p-3 sm:p-3.5 flex flex-col items-start text-left">
                  <span
                    className="h-[2px] w-6 group-hover:w-10 rounded-full mb-1.5 transition-all duration-300"
                    style={{ backgroundColor: storeAccentColor }}
                  />
                  <h3 className="text-[13px] sm:text-[14px] font-black text-white uppercase tracking-[0.1em] leading-[1.2] line-clamp-2 drop-shadow-[0_2px_8px_rgba(0,0,0,0.65)]">
                    {session.name}
                  </h3>
                  {minPrice > 0 && (
                    <span className="text-[9.5px] font-semibold text-white/75 tracking-wide mt-0.5">
                      Desde ${minPrice.toFixed(2)}
                    </span>
                  )}
                  <div className="mt-2.5 w-full py-1.5 px-3 rounded-full bg-white/15 group-hover:bg-white backdrop-blur-md border border-white/25 flex items-center justify-between text-[8.5px] font-black uppercase tracking-[0.22em] text-white group-hover:text-gray-950 transition-all duration-300">
                    <span>Explorar</span>
                    <span className="text-[11px] leading-none transform group-hover:translate-x-0.5 transition-transform">
                      →
                    </span>
                  </div>
                </div>
              </motion.div>
            );
          })}
        </motion.div>
      </div>
    );
  }

  const visibleProducts = filtered.slice(0, visibleCount);

  // ═══════════════════════════════════════════════════════════════
  // 🌟 VISTA DE SUB-CATEGORÍAS (Nivel intermedio premium)
  // Cuando el usuario hace click en una colección y hay 2+ tipos
  // de productos, mostramos una cuadrícula de sub-categorías
  // con vista previa antes de mostrar los productos.
  // ═══════════════════════════════════════════════════════════════
  if (showSubcategoryGrid) {
    const sessionName = displaySessions.find(s => s.id === activeFilter)?.name || 'Colección';
    
    return (
      <div ref={catalogTopRef} className="px-4 pb-24 scroll-mt-24">
        {/* 🌟 HEADER PREMIUM DE SUB-CATEGORÍAS */}
        <motion.div 
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5 }}
          className="flex flex-col items-center py-4"
        >
          <h2 className="text-[10px] font-black tracking-[0.5em] text-gray-400 uppercase mb-2 text-center">
            {sessionName}
          </h2>
          <h1 className="text-2xl font-serif italic text-gray-900 text-center mb-1">
            Elige tu Categoría
          </h1>
          <p className="text-[10px] text-gray-400 font-medium tracking-wider uppercase mb-4">
            {subcategories.reduce((sum, s) => sum + s.products.length, 0)} piezas en {subcategories.length} categorías
          </p>
          <button 
            onClick={() => onFilter("all")} 
            className="text-[9px] font-black text-pink-500 border-b border-pink-200 pb-1 uppercase tracking-widest hover:text-pink-600 transition-colors"
          >
            ← Regresar a Colecciones
          </button>
        </motion.div>

        {/* 🌟 CUADRÍCULA PREMIUM DE SUB-CATEGORÍAS */}
        <motion.div 
          variants={containerVariants}
          initial="hidden"
          animate="show"
          className="grid grid-cols-2 gap-4"
        >
          {subcategories.map((subcat) => (
            <motion.div
              variants={itemVariants}
              key={subcat.key}
              onClick={() => setActiveSubcategory(subcat.key)}
              className="group relative aspect-[4/5] rounded-[2rem] overflow-hidden shadow-xl hover:shadow-2xl transition-all duration-500 active:scale-95 cursor-pointer bg-neutral-900 border border-gray-100"
            >
              {/* 🌟 1. IMAGEN DE FONDO REAL (El artículo más caro de la categoría) */}
              {subcat.preview ? (
                <img 
                  src={subcat.preview} 
                  decoding="async"
                  className="absolute inset-0 w-full h-full object-cover transition-transform duration-700 group-hover:scale-105" 
                  alt={subcat.label} 
                />
              ) : (
                <div className="absolute inset-0 bg-gradient-to-br from-pink-500/20 via-purple-600/30 to-black flex items-center justify-center">
                  <span className="text-6xl opacity-30">{subcat.emoji}</span>
                </div>
              )}

              {/* 🌟 2. GRADIENTE DEGRADADO SUAVE (Transparente arriba para ver la joya nítida; oscuro abajo para leer el texto) */}
              <div className="absolute inset-0 bg-gradient-to-t from-black/85 via-black/25 to-transparent transition-opacity group-hover:from-black/90 pointer-events-none" />

              {/* 🌟 3. BADGE SUPERIOR IZQUIERDO: PRECIO FINAL CON DESCUENTO */}
              {subcat.finalPrice > 0 && (
                <div className="absolute top-3 left-3 z-10 flex items-center gap-1.5">
                  <div className="bg-black/65 backdrop-blur-md text-white text-[10px] font-black px-2.5 py-1 rounded-full border border-white/20 shadow-md flex items-center gap-1.5 uppercase tracking-wider">
                    <span className="text-amber-300">⭐</span>
                    <span>${subcat.finalPrice.toFixed(2)}</span>
                    {subcat.hasDiscount && subcat.oldPrice > subcat.finalPrice && (
                      <span className="line-through text-gray-400 text-[9px] font-medium">
                        ${subcat.oldPrice.toFixed(2)}
                      </span>
                    )}
                  </div>
                  {subcat.discountPerc > 0 && (
                    <span className="bg-red-600 text-white text-[9px] font-black px-1.5 py-0.5 rounded-full shadow-sm">
                      -{subcat.discountPerc}%
                    </span>
                  )}
                </div>
              )}

              {/* 🌟 4. BADGE SUPERIOR DERECHO: CANTIDAD DE PIEZAS */}
              <div className="absolute top-3 right-3 z-10">
                <span className="bg-pink-600/95 backdrop-blur-md text-white text-[9px] font-black px-2.5 py-1 rounded-full shadow-md uppercase tracking-wider border border-white/20">
                  {subcat.products.length} {subcat.products.length === 1 ? 'pieza' : 'piezas'}
                </span>
              </div>

              {/* 🌟 5. ZONA INFERIOR: NOMBRE DE LA CATEGORÍA Y PRECIO FINAL */}
              <div className="absolute inset-x-0 bottom-0 p-4 flex flex-col items-center text-center z-10">
                <span className="text-2xl mb-1 drop-shadow-md transform group-hover:scale-110 transition-transform">
                  {subcat.emoji}
                </span>
                <h3 className="text-sm sm:text-base font-black text-white uppercase tracking-[0.15em] drop-shadow-md mb-0.5">
                  {subcat.label}
                </h3>
                {subcat.finalPrice > 0 && (
                  <div className="flex items-center gap-1.5 drop-shadow-sm mt-0.5">
                    <span className="text-[11px] text-white font-black tracking-wider">
                      ${subcat.finalPrice.toFixed(2)}
                    </span>
                    {subcat.hasDiscount && subcat.oldPrice > subcat.finalPrice && (
                      <span className="line-through text-gray-300 text-[9px] font-medium">
                        ${subcat.oldPrice.toFixed(2)}
                      </span>
                    )}
                    {subcat.discountPerc > 0 && (
                      <span className="bg-red-600/90 text-white text-[8px] font-black px-1.5 py-0.5 rounded-sm uppercase tracking-tighter">
                        Oferta
                      </span>
                    )}
                  </div>
                )}
              </div>
            </motion.div>
          ))}
        </motion.div>
      </div>
    );
  }

  return (
    <div ref={catalogTopRef} className="px-4 pb-24 scroll-mt-24">
      <div className="flex flex-col items-center py-5">
        <h2 className="text-xl sm:text-2xl font-light tracking-[0.2em] text-gray-900 uppercase text-center flex items-center gap-2">
          {isTopTen ? "🏆 Ranking Top 10" : 
           isNewArrivals ? "✨ Lo Nuevo" : 
           isOfertas ? "🔥 Ofertas Hot" : 
           isWishlist ? "💖 Mis Favoritos" : 
           activeSubcategory ? `${getSubcategoryInfo(activeSubcategory).emoji} ${getSubcategoryInfo(activeSubcategory).label}` :
           "Colección"}
        </h2>
        <button 
          onClick={() => {
            if (activeSubcategory) {
              setActiveSubcategory(null);
            } else {
              onFilter("all");
            }
          }} 
          className="mt-4 text-[9px] font-black text-pink-500 border-b border-pink-200 pb-1 uppercase tracking-widest hover:text-pink-600 transition-colors"
        >
          ← {activeSubcategory ? `Regresar a ${displaySessions.find(s => s.id === activeFilter)?.name || 'Categorías'}` : 'Regresar a Tienda'}
        </button>
      </div>

      {/* 🌟 AnimatePresence popLayout evita mantener altura vieja durante el reset de scroll */}
      <AnimatePresence mode="popLayout"> 
        {filtered.length === 0 ? (
          <motion.div 
            key="empty-state"
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.9 }}
            className="text-center py-20"
          >
            <span className="text-6xl block mb-4 grayscale opacity-40">
              {isWishlist ? "💔" : "👗"}
            </span>
            <p className="text-gray-400 font-bold text-sm uppercase tracking-widest">
              {isWishlist ? "Aún no tienes favoritos." : "Catálogo vacío..."}
            </p>
            {isWishlist && (
              <p className="text-[10px] text-gray-400 mt-2">
                ¡Explora y enamórate de nuestras prendas!
              </p>
            )}
          </motion.div>
        ) : (
          /* 🌟 APLICAMOS ANIMACIÓN EN CASCADA A LA GRILLA DE PRODUCTOS */
          <motion.div 
            key={`${activeFilter}-${activeSubcategory || 'all'}`} // 🌟 Importante: El key cambia con el filtro y subcategoría, forzando la re-animación
            variants={containerVariants}
            initial="hidden"
            animate="show"
            exit="hidden"
            className="grid grid-cols-2 gap-x-4 gap-y-12"
          >
            {visibleProducts.map((p, index) => (
              <motion.div variants={itemVariants} key={p.id}>
                <ProductCard 
                  product={p} 
                  onClick={onProductClick} 
                  rank={isTopTen ? index + 1 : null} 
                />
              </motion.div>
            ))}
          </motion.div>
        )}
      </AnimatePresence>

      {visibleCount < filtered.length && (
        <div className="flex justify-center mt-16">
          <button 
            onClick={() => setVisibleCount(prev => prev + 8)} 
            className="px-10 py-4 rounded-full text-xs font-black tracking-[0.3em] uppercase bg-black text-white shadow-xl active:scale-95 transition-transform"
          >
            Ver Más
          </button>
        </div>
      )}
    </div>
  );
}