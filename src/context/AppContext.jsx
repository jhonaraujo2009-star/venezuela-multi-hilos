import { createContext, useContext, useState, useEffect } from "react";
import { doc, onSnapshot, setDoc } from "firebase/firestore";
import { db } from "../config/firebase";
import { useLocation, useNavigate } from "react-router-dom"; 

const AppContext = createContext(null);

const DEFAULT_SETTINGS = {
  exchangeRate: 36.5,
  whatsappNumber: "",
  freeShippingGoal: 50,
  primaryColor: "#ec4899",
  announcementText: "",
  profileImage: "",
  heroTitle: "",
  heroDescription: "",
  socialLinks: { instagram: "", tiktok: "", facebook: "", twitter: "" },
  quickButtons: [
    { id: "1", label: "Catálogo", icon: "🛍️", filter: "all" },
    { id: "2", label: "Ofertas", icon: "🔥", filter: "ofertas" },
    { id: "3", label: "Top Ventas", icon: "🏆", filter: "top" },
    { id: "4", label: "Lo Último", icon: "✨", filter: "new" },
  ],
  legalText: "Todos los precios están expresados en dólares americanos (USD).",
};

export function AppProvider({ children }) {
  const [settings, setSettings] = useState(DEFAULT_SETTINGS);
  const [storeData, setStoreData] = useState(null);
  const [loading, setLoading] = useState(true);

  const location = useLocation();
  const navigate = useNavigate();

  // 🌟 BRANDING GLOBAL (Logo y Nombre de la Plataforma configurados en SuperAdmin)
  const [globalBranding, setGlobalBranding] = useState(() => {
    try {
      const saved = localStorage.getItem("global_branding");
      if (saved) return JSON.parse(saved);
    } catch (e) {}
    return { companyName: "", companyLogo: "", homepageSections: null, isCommissionActive: false };
  });

  useEffect(() => {
    const unsubConfig = onSnapshot(
      doc(db, "config", "settings"),
      (snap) => {
        if (snap.exists()) {
          const rawConfig = snap.data() || {};
          // 🔒 AISLAMIENTO MULTI-INQUILINO: Nunca permitir que datos visuales o de contacto de una tienda heredada contaminen otras tiendas
          const {
            whatsappNumber: _ignoredPhone,
            whatsappWidget: _ignoredWidget,
            phone: _ignoredTel,
            telefono: _ignoredTelefono,
            profileImage: _ignoredProfileImage,
            logo: _ignoredLogo,
            appLogos: _ignoredAppLogos,
            heroTitle: _ignoredHeroTitle,
            heroDescription: _ignoredHeroDescription,
            announcementText: _ignoredAnnouncement,
            primaryColor: _ignoredPrimaryColor,
            quickButtons: _ignoredQuickButtons,
            socialLinks: _ignoredSocialLinks,
            customIcons: _ignoredCustomIcons,
            shippingLogos: _ignoredShippingLogos,
            legalText: _ignoredLegalText,
            ...safeGlobalSettings
          } = rawConfig;
          setSettings((prev) => ({
            ...prev,
            ...safeGlobalSettings,
            whatsappNumber: "",
            profileImage: "",
            heroTitle: "",
            heroDescription: "",
            announcementText: "",
            primaryColor: "#ec4899",
          }));
        }
      },
      (err) => console.warn("Aviso leyendo config/settings:", err)
    );
    const unsubGlobal = onSnapshot(
      doc(db, "settings", "global"),
      (snap) => {
        if (snap.exists()) {
          const data = snap.data();
          const updated = {
            companyName: data.companyName || "",
            companyLogo: data.companyLogo || "",
            homepageSections: data.homepageSections || null,
            isCommissionActive: Boolean(data.isCommissionActive)
          };
          setGlobalBranding(updated);
          try {
            localStorage.setItem("global_branding", JSON.stringify(updated));
          } catch (e) {}
        }
      },
      (err) => console.warn("Aviso leyendo settings/global:", err)
    );
    return () => {
      unsubConfig();
      unsubGlobal();
    };
  }, []);

  useEffect(() => {
    setLoading(true);
    const pathParts = location.pathname.split('/').filter(Boolean);
    
    // 🌟 MAGIA: Rutas seguras completas (incluyendo 'api' para evitar conflictos con store-og)
    const reservedPaths = ['admin', 'login', 'registro-vendedor', 'super-admin', 'search', 'ofertas', 'preguntas', 'aprender', 'api']; 
    
    let storeId = null; 
    
    if (pathParts.length > 0 && !reservedPaths.includes(pathParts[0].toLowerCase())) {
      storeId = decodeURIComponent(pathParts[0]).trim().toLowerCase(); 
    }

    if (!storeId) {
      setStoreData(null);
      setLoading(false);
      return;
    }

    // 🔒 Limpieza estricta inmediata al cambiar de tienda para evitar contaminación de estado (Global State Contamination)
    setStoreData((prev) => (prev?.id === storeId ? prev : null));

    const unsubStore = onSnapshot(
      doc(db, "stores", storeId),
      (snap) => {
        if (snap.exists() && snap.id.trim().toLowerCase() === storeId) {
          const data = snap.data() || {};
          const resolvedStorePhone = String(
            data.phone ||
              data.whatsappNumber ||
              data.whatsappWidget?.number ||
              data.telefono ||
              ""
          ).trim();
          setStoreData({ 
            id: snap.id, 
            ...data,
            phone: resolvedStorePhone,
            whatsappNumber: data.whatsappNumber || resolvedStorePhone,
            ownerEmail: data.ownerEmail || data.email || "",
            verification: data.verification || { status: 'none' } 
          });
        } else {
          setStoreData(null);
          navigate("/", { replace: true });
        }
        setLoading(false);
      },
      (err) => {
        console.error("Error cargando tienda:", err);
        setStoreData(null);
        setLoading(false);
      }
    );

    return () => unsubStore();
  }, [location.pathname, navigate]);

  useEffect(() => {
    const activeColor = storeData?.primaryColor || "#ec4899";
    document.documentElement.style.setProperty("--primary", activeColor);
  }, [storeData?.primaryColor]);

  const bsPrice = (usdPrice) => {
    const rate = Number(storeData?.exchangeRate || settings?.exchangeRate || 36.5);
    const num = Number(usdPrice) || 0;
    return (num * rate).toFixed(2);
  };

  return (
    <AppContext.Provider value={{ settings, storeData, loading, bsPrice, globalBranding }}>
      {children}
    </AppContext.Provider>
  );
}

export const useApp = () => {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp must be used within AppProvider");
  return ctx;
};