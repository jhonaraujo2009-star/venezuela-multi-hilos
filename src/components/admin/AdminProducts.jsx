import { useState, useEffect } from "react";
import {
  collection, addDoc, updateDoc, deleteDoc, doc, onSnapshot, serverTimestamp, getDocs, query, where, increment
} from "firebase/firestore";
import { db } from "../../config/firebase";
import toast from "react-hot-toast";
import { useApp } from "../../context/AppContext"; // 🌟 INYECTAMOS EL CEREBRO
import { uploadImage } from "../../utils/imageUploader";
import { calculateProductPricing } from "../../utils/pricing";
import { normalizeImageUrl } from "../../utils/imageNormalizer";
import {
  isSessionPinned,
  sortStoreSessions,
  pinSessionFirst,
  unpinSession,
} from "../../utils/sessionOrder";
import JSZip from "jszip";

// ==========================================
// 1. VARIANT MANAGER
// ==========================================
function VariantManager({ variants, onChange }) {
  const addVariant = () => {
    onChange([...variants, { id: Date.now().toString(), label: "", stock: 0 }]);
  };
  const removeVariant = (id) => onChange(variants.filter((v) => v.id !== id));
  const updateVariant = (id, field, value) =>
    onChange(variants.map((v) => (v.id === id ? { ...v, [field]: value } : v)));

  return (
    <div>
      <div className="flex items-center justify-between mb-2">
        <label className="text-sm font-semibold text-gray-600">Variantes (Tallas/Colores)</label>
        <button type="button" onClick={addVariant}
          className="text-xs px-3 py-1 rounded-xl font-semibold text-white"
          style={{ background: "var(--primary)" }}>
          + Agregar variante
        </button>
      </div>
      <div className="space-y-2">
        {variants.map((v) => (
          <div key={v.id} className="flex gap-2">
            <input
              value={v.label}
              onChange={(e) => updateVariant(v.id, "label", e.target.value)}
              placeholder="Nombre (ej. Talla M)"
              className="flex-1 bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 text-sm outline-none"
            />
            <input
              type="number"
              value={v.stock}
              onChange={(e) => updateVariant(v.id, "stock", parseInt(e.target.value) || 0)}
              placeholder="Stock"
              className="w-20 bg-gray-50 border border-gray-200 rounded-xl px-3 py-2 text-sm outline-none"
            />
            <button type="button" onClick={() => removeVariant(v.id)}
              className="px-2 py-2 text-red-400 hover:text-red-600 text-sm">✕</button>
          </div>
        ))}
      </div>
    </div>
  );
}

// ==========================================
// 2. PRODUCT FORM
// ==========================================
// 🌟 RECIBIMOS storeData para saber de quién es el producto
function ProductForm({ sessions, product, onClose, storeData, defaultSessionId }) {
  const initialImages = product?.images?.length
    ? product.images
    : product?.image || product?.imageUrl
    ? [product.image || product.imageUrl]
    : [];

  const [form, setForm] = useState({
    name: product?.name || "",
    description: product?.description || "",
    price: product?.price || "",
    oldPrice: product?.oldPrice || "", 
    sessionId: product?.sessionId || defaultSessionId || "",
    totalStock: product?.totalStock || 0,
    images: initialImages,
    variants: product?.variants || [],
    offerDiscount: product?.offerDiscount || "",
    offerHours: "", 
    offerEndsAt: product?.offerEndsAt || null,
  });
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);

  // 🌟 CREACIÓN RÁPIDA DE CATEGORÍA (sin salir del formulario)
  const [newCatName, setNewCatName] = useState("");
  const [showNewCat, setShowNewCat] = useState(sessions.length === 0);
  const [creatingCat, setCreatingCat] = useState(false);
  const SUGGESTED_CATEGORIES = ["Maquillaje", "Ropa", "Accesorios", "Calzado", "Ofertas"];

  // Crea la categoría (o reutiliza una existente con el mismo nombre) y devuelve su id
  const ensureCategory = async (rawName) => {
    const name = rawName.trim();
    if (!name || !storeData?.id) return null;
    const existing = sessions.find((s) => s.name.trim().toLowerCase() === name.toLowerCase());
    if (existing) return existing.id;
    const ref = await addDoc(collection(db, "sessions"), {
      name,
      slug: name.toLowerCase().replace(/\s+/g, "-"),
      hidden: false,
      order: sessions.length,
      createdAt: serverTimestamp(),
      storeId: storeData.id,
    });
    return ref.id;
  };

  const createCategory = async (name = newCatName) => {
    if (!name.trim()) return;
    setCreatingCat(true);
    try {
      const id = await ensureCategory(name);
      if (id) {
        setForm((prev) => ({ ...prev, sessionId: id }));
        setNewCatName("");
        setShowNewCat(false);
        toast.success(`Categoría "${name.trim()}" lista ✅`);
      }
    } catch {
      toast.error("Error al crear la categoría");
    } finally {
      setCreatingCat(false);
    }
  };

  const handleImages = async (e) => {
    const files = Array.from(e.target.files);
    if (!files.length) return;

    // 🌟 Validación de seguridad: Asegurarnos de tener la tienda
    if (!storeData?.id) {
      toast.error("Error: No se detectó la tienda para guardar la imagen.");
      return;
    }

    setUploading(true);
    
    try {
      const urls = await Promise.all(
        files.map(async (f) => {
          return await uploadImage(f, `tienda_maquillaje/${storeData.id}`);
        })
      );
      setForm((prev) => ({ ...prev, images: [...prev.images, ...urls] }));
      toast.success("Imágenes listas en tu servidor local");
    } catch (error) {
      console.error(error);
      toast.error("Error al subir imagen");
    } finally {
      setUploading(false);
    }
  };

  const removeImage = (url) => {
    setForm((prev) => ({ ...prev, images: prev.images.filter((u) => u !== url) }));
  };

  const handleSave = async () => {
    if (!form.name.trim() || !form.price) {
      toast.error("Completa nombre y precio");
      return;
    }
    
    if (!storeData?.id) {
      toast.error("Error crítico: No se detectó tu tienda.");
      return;
    }

    setSaving(true);
    try {
      // 🌟 Si no eligió categoría: usamos la que escribió, o "General" automáticamente
      let sessionId = form.sessionId;
      if (!sessionId) {
        sessionId = await ensureCategory(newCatName.trim() || "General");
      }

      let finalOfferEndsAt = form.offerDiscount ? form.offerEndsAt : null;
      if (form.offerHours && form.offerDiscount) {
        finalOfferEndsAt = Date.now() + (parseFloat(form.offerHours) * 60 * 60 * 1000);
      }

      const { offerHours, ...cleanForm } = form;
      const data = {
        ...cleanForm,
        image: form.images?.[0] || null,
        sessionId,
        price: parseFloat(form.price),
        oldPrice: form.oldPrice ? parseFloat(form.oldPrice) : null,
        totalStock: form.variants.length
          ? form.variants.reduce((s, v) => s + (v.stock || 0), 0)
          : parseInt(form.totalStock) || 0,
        offerDiscount: form.offerDiscount ? parseFloat(form.offerDiscount) : null,
        offerEndsAt: finalOfferEndsAt,
        updatedAt: serverTimestamp(),
        storeId: storeData.id // 🌟 MAGIA: Le pegamos la etiqueta de la tienda al producto
      };

      if (product?.id) {
        if (product.storeId && product.storeId !== storeData.id) {
          toast.error("Acceso denegado: este producto no pertenece a tu tienda.");
          return;
        }
        await updateDoc(doc(db, "products", product.id), data);
        toast.success("Producto actualizado ✅");
      } else {
        await addDoc(collection(db, "products"), { ...data, createdAt: serverTimestamp(), salesCount: 0 });
        try {
          await updateDoc(doc(db, "stores", storeData.id), { total_productos: increment(1) });
        } catch (e) {}
        toast.success("Producto creado ✅");
      }
      onClose();
    } catch {
      toast.error("Error al guardar");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-end sm:items-center justify-center p-4">
      <div className="bg-white w-full max-w-lg rounded-3xl max-h-[90vh] overflow-y-auto">
        <div className="flex items-center justify-between p-5 border-b border-gray-100">
          <h3 className="font-bold text-gray-900">{product ? "Editar Producto" : "Nuevo Producto"}</h3>
          <button onClick={onClose} className="w-8 h-8 rounded-full bg-gray-100 flex items-center justify-center text-gray-500">✕</button>
        </div>

        <div className="p-5 space-y-4">
          <div>
            <label className="block text-sm font-semibold text-gray-600 mb-2">Categoría</label>
            <div className="flex flex-wrap gap-2">
              {sessions.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setForm({ ...form, sessionId: s.id })}
                  className={`px-3 py-1.5 rounded-full text-xs font-bold border transition-all ${
                    form.sessionId === s.id
                      ? "text-white border-transparent shadow-md"
                      : "bg-gray-50 text-gray-600 border-gray-200 hover:border-pink-300"
                  }`}
                  style={form.sessionId === s.id ? { background: "var(--primary)" } : undefined}
                >
                  {s.name}
                </button>
              ))}
              {!showNewCat && (
                <button
                  type="button"
                  onClick={() => setShowNewCat(true)}
                  className="px-3 py-1.5 rounded-full text-xs font-bold border border-dashed border-pink-300 text-pink-500 hover:bg-pink-50"
                >
                  + Nueva categoría
                </button>
              )}
            </div>

            {showNewCat && (
              <div className="mt-3 space-y-2">
                <div className="flex gap-2">
                  <input
                    value={newCatName}
                    onChange={(e) => setNewCatName(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); createCategory(); } }}
                    placeholder="Escribe una categoría (ej. Labiales)"
                    autoFocus={sessions.length > 0}
                    className="flex-1 bg-gray-50 border border-gray-200 rounded-2xl px-4 py-2 text-sm outline-none focus:border-pink-300"
                  />
                  <button
                    type="button"
                    onClick={() => createCategory()}
                    disabled={creatingCat || !newCatName.trim()}
                    className="px-4 rounded-2xl text-white text-xs font-black disabled:opacity-50"
                    style={{ background: "var(--primary)" }}
                  >
                    {creatingCat ? "..." : "Crear"}
                  </button>
                  {sessions.length > 0 && (
                    <button type="button" onClick={() => { setShowNewCat(false); setNewCatName(""); }}
                      className="px-3 rounded-2xl bg-gray-100 text-gray-500 text-xs font-bold">✕</button>
                  )}
                </div>
                {sessions.length === 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {SUGGESTED_CATEGORIES.map((c) => (
                      <button key={c} type="button" onClick={() => createCategory(c)} disabled={creatingCat}
                        className="px-2.5 py-1 rounded-full text-[11px] font-bold bg-pink-50 text-pink-500 hover:bg-pink-100">
                        + {c}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
            {!form.sessionId && (
              <p className="text-[10px] text-gray-400 mt-2">
                Si no eliges ninguna, se guardará en "{newCatName.trim() || "General"}" automáticamente.
              </p>
            )}
          </div>

          <div>
            <label className="block text-sm font-semibold text-gray-600 mb-1">Nombre</label>
            <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })}
              className="w-full bg-gray-50 border border-gray-200 rounded-2xl px-4 py-2.5 text-sm outline-none focus:border-pink-300" />
          </div>

          <div>
            <label className="block text-sm font-semibold text-gray-600 mb-1">Descripción</label>
            <textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })}
              rows={3} className="w-full bg-gray-50 border border-gray-200 rounded-2xl px-4 py-2.5 text-sm outline-none focus:border-pink-300 resize-none" />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-semibold text-gray-600 mb-1">Precio Actual (USD)</label>
              <input type="number" step="0.01" value={form.price} onChange={(e) => setForm({ ...form, price: e.target.value })}
                className="w-full bg-pink-50 border border-pink-200 rounded-2xl px-4 py-2.5 text-sm outline-none focus:border-pink-400 font-bold text-pink-600" />
            </div>
            <div>
              <label className="block text-sm font-semibold text-gray-600 mb-1">Precio Anterior (Opcional)</label>
              <input type="number" step="0.01" value={form.oldPrice} onChange={(e) => setForm({ ...form, oldPrice: e.target.value })}
                placeholder="Opcional"
                className="w-full bg-gray-50 border border-gray-200 rounded-2xl px-4 py-2.5 text-sm outline-none focus:border-gray-400 text-gray-500 line-through" />
            </div>
          </div>

          <div className="bg-pink-50 p-4 rounded-2xl border border-pink-100">
            <label className="block text-sm font-black text-pink-600 mb-2">⚡ Oferta Relámpago</label>
            <div className="grid grid-cols-2 gap-4">
              <div>
                <label className="block text-[10px] font-bold text-gray-500 uppercase">Descuento (%)</label>
                <input type="number" placeholder="Ej: 15" value={form.offerDiscount} onChange={e => setForm({...form, offerDiscount: e.target.value})} className="w-full bg-white border border-pink-200 rounded-xl px-3 py-2 text-sm outline-none font-bold text-pink-500" />
              </div>
              <div>
                <label className="block text-[10px] font-bold text-gray-500 uppercase">Duración (Horas)</label>
                <input type="number" placeholder="Ej: 24" value={form.offerHours} onChange={e => setForm({...form, offerHours: e.target.value})} className="w-full bg-white border border-pink-200 rounded-xl px-3 py-2 text-sm outline-none" />
              </div>
            </div>
            {form.offerEndsAt > Date.now() && (
              <div className="mt-3 flex items-center justify-between bg-white p-2 rounded-xl border border-pink-100">
                <span className="text-[10px] font-bold text-red-500 animate-pulse">⏳ Oferta Activa actualmente</span>
                <button type="button" onClick={() => setForm({...form, offerDiscount: "", offerHours: "", offerEndsAt: null})} className="text-[10px] font-bold text-gray-400 hover:text-red-500">✕ Quitar</button>
              </div>
            )}
          </div>

          {form.variants.length === 0 && (
            <div>
              <label className="block text-sm font-semibold text-gray-600 mb-1">Stock total (sin variantes)</label>
              <input type="number" value={form.totalStock} onChange={(e) => setForm({ ...form, totalStock: e.target.value })}
                className="w-full bg-gray-50 border border-gray-200 rounded-2xl px-4 py-2.5 text-sm outline-none focus:border-pink-300" />
            </div>
          )}

          <VariantManager variants={form.variants} onChange={(v) => setForm({ ...form, variants: v })} />

          <div>
            <label className="block text-sm font-semibold text-gray-600 mb-2">Imágenes del producto</label>
            <div className="grid grid-cols-3 gap-2">
              {form.images.map((url, i) => (
                <div key={i} className="relative aspect-square rounded-xl overflow-hidden bg-gray-100">
                  <img src={url} alt="" className="w-full h-full object-cover" />
                  <button onClick={() => removeImage(url)}
                    className="absolute top-1 right-1 w-5 h-5 bg-red-500 text-white rounded-full text-xs flex items-center justify-center">✕</button>
                </div>
              ))}
              <label className="aspect-square rounded-xl border-2 border-dashed border-gray-300 flex items-center justify-center cursor-pointer hover:border-pink-300 transition-colors">
                {uploading ? <span className="text-xs text-gray-400 animate-pulse">Subiendo...</span> : <span className="text-gray-400 text-2xl">+</span>}
                <input type="file" accept="image/*" multiple onChange={handleImages} className="hidden" disabled={uploading} />
              </label>
            </div>
          </div>

          <button onClick={handleSave} disabled={saving || uploading}
            className="w-full py-3 rounded-2xl text-white font-bold disabled:opacity-50"
            style={{ background: "var(--primary)" }}>
            {saving ? "Guardando..." : "Guardar producto"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ==========================================
// 3. ADMIN PRODUCTS (BUSCADOR + ACORDEÓN REPARADO CSS GRID)
// ==========================================
export default function AdminProducts() {
  const [products, setProducts] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [loading, setLoading] = useState(true);
  const [formProduct, setFormProduct] = useState(null);
  const [showForm, setShowForm] = useState(false);
  const [defaultSessionId, setDefaultSessionId] = useState("");
  
  // 🌟 EXTRAEMOS LOS DATOS DE LA TIENDA ACTUAL
  const { storeData } = useApp();

  // ESTADOS DEL BUSCADOR Y ACORDEÓN
  const [searchTerm, setSearchTerm] = useState("");
  const [expandedSessionId, setExpandedSessionId] = useState(null);

  // 🌟 ESTADOS PARA DESCARGA DE GALERíA
  const [downloadMode, setDownloadMode] = useState(false);
  const [selectedImages, setSelectedImages] = useState(new Set());
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    if (!storeData?.id) {
      setProducts([]);
      setSessions([]);
      setSelectedImages(new Set());
      return;
    }

    setProducts([]);
    setSessions([]);
    setSelectedImages(new Set());

    // 🌟 MAGIA 1: El panel admin AHORA SOLO CARGA los productos de la tienda actual
    const qProducts = query(collection(db, "products"), where("storeId", "==", storeData.id));
    const unsub = onSnapshot(
      qProducts,
      (snap) => {
        setProducts(snap.docs.map((d) => ({ id: d.id, ...d.data() })));
        setLoading(false);
      },
      (err) => {
        console.warn("Error leyendo productos:", err);
        setLoading(false);
      }
    );

    // 🌟 MAGIA 2: El panel admin AHORA ESCUCHA en tiempo real las colecciones ordenadas de la tienda
    const qSessions = query(collection(db, "sessions"), where("storeId", "==", storeData.id));
    const unsubSessions = onSnapshot(
      qSessions,
      (snap) => {
        const list = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        setSessions(sortStoreSessions(list));
      },
      (err) => console.warn("Error leyendo sesiones:", err)
    );

    return () => {
      unsub();
      unsubSessions();
    };
  }, [storeData?.id]); // Recarga si cambia la tienda

  const deleteProduct = async (id, e) => {
    e.stopPropagation();
    if (!storeData?.id) return;
    const targetProduct = products.find((p) => p.id === id);
    if (!targetProduct || targetProduct.storeId !== storeData.id) {
      toast.error("Acceso denegado: este producto no pertenece a tu tienda.");
      return;
    }
    if (!confirm("¿Eliminar este producto?")) return;
    await deleteDoc(doc(db, "products", id));
    try {
      await updateDoc(doc(db, "stores", storeData.id), { total_productos: increment(-1) });
    } catch (err) {}
    toast.success("Producto eliminado");
  };

  const editProduct = (p, e) => {
    e.stopPropagation();
    if (!storeData?.id || p?.storeId !== storeData.id) {
      toast.error("Acceso denegado: este producto no pertenece a tu tienda.");
      return;
    }
    setFormProduct(p);
    setShowForm(true);
  };

  // 🔍 LÓGICA DE BÚSQUEDA INTELIGENTE
  const filteredProducts = products.filter(p => 
    (p.name || "").toLowerCase().includes(searchTerm.toLowerCase())
  );

  const groupedProducts = sessions.map(session => ({
    ...session,
    items: filteredProducts.filter(p => p.sessionId === session.id)
  }));

  const orphanProducts = filteredProducts.filter(p => !sessions.find(s => s.id === p.sessionId));
  if (orphanProducts.length > 0) {
    groupedProducts.push({ id: 'orphans', name: 'Sin Categoría', items: orphanProducts });
  }

  const displayGroups = searchTerm 
    ? groupedProducts.filter(group => group.items.length > 0) 
    : groupedProducts;

  const toggleSession = (id) => {
    setExpandedSessionId(prev => prev === id ? null : id);
  };

  const isExpanded = (groupId) => {
    if (searchTerm !== "") return true; 
    return expandedSessionId === groupId; 
  };

  // 🌟 FUNCIONES DE DESCARGA DE GALERÍA
  const getAllImages = () => {
    const imgs = [];
    products.forEach(p => {
      const list = p.images?.length ? p.images : (p.image || p.imageUrl ? [p.image || p.imageUrl] : []);
      list.forEach((url, i) => {
        if (url) imgs.push({ url, productName: p.name || "producto", index: i });
      });
    });
    return imgs;
  };

  const toggleImageSelection = (url) => {
    setSelectedImages(prev => {
      const next = new Set(prev);
      if (next.has(url)) next.delete(url);
      else next.add(url);
      return next;
    });
  };

  const selectAllImages = () => {
    const allImgs = getAllImages();
    if (selectedImages.size === allImgs.length) {
      setSelectedImages(new Set());
    } else {
      setSelectedImages(new Set(allImgs.map(i => i.url)));
    }
  };

  // 🌟 Forzar URL de calidad original en Cloudinary
  const getOriginalQualityUrl = (url) => {
    if (!url.includes('cloudinary.com')) return url;
    return url.replace(/\/upload\/([^v])/, '/upload/q_100/$1');
  };

  // 🌟 DESCARGAR COMO ZIP (UN SOLO ARCHIVO)
  const downloadAsZip = async (imagesToDownload) => {
    if (imagesToDownload.length === 0) return toast.error("No hay imágenes para descargar");
    setDownloading(true);
    const toastId = toast.loading(`Empaquetando ${imagesToDownload.length} foto(s) en ZIP...`);
    
    try {
      const zip = new JSZip();
      const folder = zip.folder("galeria_productos");
      
      let completed = 0;
      for (const img of imagesToDownload) {
        try {
          const originalUrl = getOriginalQualityUrl(img.url);
          const res = await fetch(originalUrl);
          const blob = await res.blob();
          
          // Determinar extensión real del archivo
          const mimeToExt = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };
          const ext = mimeToExt[blob.type] || img.url.split('.').pop()?.split('?')[0] || 'jpg';
          const safeName = img.productName.replace(/[^a-zA-Z0-9_\- ]/g, '_').substring(0, 40);
          const fileName = `${safeName}_${img.index + 1}.${ext}`;
          
          folder.file(fileName, blob);
          completed++;
          toast.loading(`Empaquetando... ${completed}/${imagesToDownload.length}`, { id: toastId });
        } catch (err) {
          console.error(`Error descargando ${img.url}:`, err);
        }
      }
      
      // Generar y descargar el ZIP
      const zipBlob = await zip.generateAsync({ type: 'blob' });
      const blobUrl = URL.createObjectURL(zipBlob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = `Galeria_Productos_${new Date().toLocaleDateString('es-VE').replace(/\//g, '-')}.zip`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(blobUrl);
      
      toast.success(`✅ ${completed} foto(s) descargadas en un ZIP`, { id: toastId });
    } catch (err) {
      console.error(err);
      toast.error("Error al crear el ZIP", { id: toastId });
    } finally {
      setDownloading(false);
    }
  };

  const downloadSelectedImages = () => {
    if (selectedImages.size === 0) return toast.error("Selecciona al menos una imagen");
    const allImgs = getAllImages();
    const selected = allImgs.filter(img => selectedImages.has(img.url));
    downloadAsZip(selected);
  };

  const downloadAllImages = () => {
    const allImgs = getAllImages();
    if (allImgs.length === 0) return toast.error("No hay imágenes para descargar");
    setSelectedImages(new Set(allImgs.map(i => i.url)));
    downloadAsZip(allImgs);
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h2 className="text-2xl font-bold text-gray-900">📦 Inventario</h2>
        <div className="flex items-center gap-2">
          <button
            onClick={() => { setDownloadMode(!downloadMode); setSelectedImages(new Set()); }}
            className={`px-4 py-2.5 rounded-2xl text-sm font-black transition-all ${
              downloadMode 
                ? 'bg-gray-900 text-white shadow-lg' 
                : 'bg-gray-100 text-gray-500 hover:bg-gray-200 border border-gray-200'
            }`}
          >
            {downloadMode ? '✖ Cancelar' : '📷 Descargar Fotos'}
          </button>
          <button
            onClick={() => { setFormProduct(null); setShowForm(true); }}
            className="px-5 py-2.5 rounded-2xl text-white text-sm font-black shadow-lg hover:scale-105 transition-transform"
            style={{ background: "var(--primary)" }}>
            + Agregar Producto
          </button>
        </div>
      </div>

      {/* 🌟 BARRA DE DESCARGA DE GALERÍA */}
      {downloadMode && (
        <div className="bg-gradient-to-r from-gray-900 to-gray-800 rounded-2xl p-4 flex flex-col sm:flex-row items-center justify-between gap-3 shadow-lg animate-in slide-in-from-top-2 duration-300">
          <div className="flex items-center gap-3">
            <span className="text-white text-sm font-bold">📷 Modo descarga</span>
            <span className="bg-white/10 text-white/80 text-xs font-bold px-3 py-1 rounded-full">
              {selectedImages.size} seleccionada(s)
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button 
              onClick={selectAllImages}
              className="px-4 py-2 rounded-xl text-xs font-black bg-white/10 hover:bg-white/20 text-white transition-colors border border-white/10"
            >
              {selectedImages.size === getAllImages().length ? '✖ Deseleccionar todo' : '✔ Seleccionar todo'}
            </button>
            <button 
              onClick={downloadSelectedImages}
              disabled={downloading || selectedImages.size === 0}
              className="px-4 py-2 rounded-xl text-xs font-black bg-emerald-500 hover:bg-emerald-600 text-white transition-colors disabled:opacity-40 disabled:cursor-not-allowed shadow-lg shadow-emerald-500/20"
            >
              {downloading ? 'Descargando...' : `⬇ Descargar (${selectedImages.size})`}
            </button>
            <button 
              onClick={downloadAllImages}
              disabled={downloading}
              className="px-4 py-2 rounded-xl text-xs font-black bg-pink-500 hover:bg-pink-600 text-white transition-colors disabled:opacity-40 disabled:cursor-not-allowed shadow-lg shadow-pink-500/20"
            >
              {downloading ? 'Descargando...' : '📥 Toda la Galería'}
            </button>
          </div>
        </div>
      )}

      {/* 🌟 BARRA DE BÚSQUEDA VIP 🌟 */}
      <div className="relative">
        <div className="absolute inset-y-0 left-0 pl-4 flex items-center pointer-events-none">
          <span className="text-gray-400 text-lg">🔍</span>
        </div>
        <input
          type="text"
          placeholder="Buscar producto por nombre..."
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          className="w-full pl-12 pr-4 py-3.5 bg-white border border-gray-100 rounded-2xl text-sm font-medium text-gray-800 placeholder-gray-400 focus:outline-none focus:border-pink-300 focus:ring-4 focus:ring-pink-50 transition-all shadow-sm"
        />
        {searchTerm && (
          <button 
            onClick={() => setSearchTerm("")}
            className="absolute inset-y-0 right-0 pr-4 flex items-center text-gray-400 hover:text-pink-500"
          >
            ✕
          </button>
        )}
      </div>

      {loading ? (
        <div className="space-y-3">
          {[...Array(3)].map((_, i) => <div key={i} className="h-16 bg-gray-100 rounded-3xl animate-pulse" />)}
        </div>
      ) : (
        <div className="space-y-4">
          {displayGroups.length === 0 ? (
            <div className="bg-white rounded-3xl shadow-sm p-8 text-center border border-gray-100">
              <span className="text-4xl block mb-3">
                {searchTerm ? "🕵️‍♂️" : "📁"}
              </span>
              <p className="text-gray-500 text-sm font-semibold">
                {searchTerm ? `No se encontraron productos para "${searchTerm}"` : "Tu inventario está vacío. ¡Sube tu primer producto!"}
              </p>
            </div>
          ) : (
            displayGroups.map((group) => {
              const pinnedList = sessions.filter((s) => isSessionPinned(s));
              const isPinnedGroup = group.id !== "orphans" && isSessionPinned(group);
              const pinnedRank = isPinnedGroup
                ? pinnedList.findIndex((s) => s.id === group.id) + 1
                : 0;

              return (
              <div key={group.id} className="bg-white rounded-[2rem] shadow-sm border border-gray-100 overflow-hidden transition-all duration-300">
                
                {/* Cabecera del Acordeón (sin botones anidados) */}
                <div className="w-full flex items-center justify-between gap-2 p-4 sm:p-5 hover:bg-gray-50/50 transition-colors">
                  <button
                    type="button"
                    onClick={() => toggleSession(group.id)}
                    className="flex-1 min-w-0 flex items-center gap-3 text-left"
                  >
                    <div className="w-10 h-10 rounded-xl bg-gray-50 flex items-center justify-center text-xl shadow-inner shrink-0">
                      {isExpanded(group.id) ? "📂" : "📁"}
                    </div>
                    <div className="min-w-0">
                      <h3 className="font-bold text-gray-900 text-sm truncate">{group.name}</h3>
                      <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest">{group.items.length} Productos</p>
                    </div>
                  </button>

                  {group.id !== "orphans" && (
                    <div className="flex items-center gap-1.5 shrink-0">
                      {isPinnedGroup && pinnedRank === 1 ? (
                        <button
                          type="button"
                          onClick={async (e) => {
                            e.stopPropagation();
                            try {
                              await unpinSession(db, sessions, group.id, storeData.id);
                              toast.success(`"${group.name}" volvió al orden automático A–Z`);
                            } catch (err) {
                              toast.error(err?.message || "No se pudo actualizar el orden");
                            }
                          }}
                          title="Quitar prioridad #1 (volver a A–Z)"
                          className="text-[9px] font-black uppercase tracking-wider px-2.5 py-1.5 rounded-full text-white shadow-sm whitespace-nowrap transition-transform active:scale-95"
                          style={{ background: "var(--primary)" }}
                        >
                          📌 1° en Tienda
                        </button>
                      ) : isPinnedGroup ? (
                        <>
                          <span className="text-[9px] font-black uppercase tracking-wider px-2 py-1 rounded-full bg-pink-100 text-pink-700 whitespace-nowrap">
                            📌 #{pinnedRank}
                          </span>
                          <button
                            type="button"
                            onClick={async (e) => {
                              e.stopPropagation();
                              try {
                                await pinSessionFirst(db, sessions, group.id, storeData.id);
                                toast.success(`📌 "${group.name}" ahora se muestra de #1 en tu tienda`);
                              } catch (err) {
                                toast.error(err?.message || "No se pudo actualizar el orden");
                              }
                            }}
                            className="text-[9px] font-black uppercase tracking-wider px-2.5 py-1.5 rounded-full bg-pink-50 hover:bg-pink-100 text-pink-600 border border-pink-200 whitespace-nowrap"
                          >
                            Poner 1°
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={async (e) => {
                            e.stopPropagation();
                            try {
                              await pinSessionFirst(db, sessions, group.id, storeData.id);
                              toast.success(`📌 "${group.name}" ahora se muestra de #1 en tu tienda`);
                            } catch (err) {
                              toast.error(err?.message || "No se pudo actualizar el orden");
                            }
                          }}
                          title="Mostrar esta colección de primero en tu tienda"
                          className="text-[9px] font-black uppercase tracking-wider px-2.5 py-1.5 rounded-full bg-gray-100 hover:bg-pink-50 text-gray-600 hover:text-pink-600 border border-gray-200 hover:border-pink-200 whitespace-nowrap transition-colors"
                        >
                          📌 Mostrar 1°
                        </button>
                      )}
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => toggleSession(group.id)}
                    aria-label={isExpanded(group.id) ? "Contraer colección" : "Expandir colección"}
                    className={`p-1 transform transition-transform duration-300 text-gray-400 shrink-0 ${isExpanded(group.id) ? "rotate-180" : ""}`}
                  >
                    ▼
                  </button>
                </div>

                <div 
                  className={`grid transition-all duration-500 ease-in-out ${
                    isExpanded(group.id) ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0"
                  }`}
                >
                  <div className="overflow-hidden">
                    <div className="border-t border-gray-50 divide-y divide-gray-50/50">
                      {group.id !== 'orphans' && (
                        <button
                          onClick={() => { setFormProduct(null); setDefaultSessionId(group.id); setShowForm(true); }}
                          className="w-full px-6 py-3 text-left text-xs font-black text-pink-500 hover:bg-pink-50/50 transition-colors"
                        >
                          + Agregar producto en "{group.name}"
                        </button>
                      )}
                      {group.items.length === 0 ? (
                        <div className="p-5 text-center text-xs text-gray-400 italic">No hay productos en esta categoría.</div>
                      ) : (
                        group.items.map((p) => {
                          const stock = p.variants?.length
                            ? p.variants.reduce((s, v) => s + (v.stock || 0), 0)
                            : (p.totalStock ?? 0);
                          const pricing = calculateProductPricing(p);
                          const thumbUrl = normalizeImageUrl(p.images?.[0] || p.image || p.imageUrl);
                          const rowImgs = p.images?.length ? p.images : (p.image || p.imageUrl ? [p.image || p.imageUrl] : []);

                          return (
                            <div key={p.id} className="relative flex items-center gap-4 px-6 py-4 hover:bg-pink-50/30 transition-colors group/item">
                              <div className="w-4 border-b-2 border-l-2 border-gray-100 h-8 -mt-8 ml-2 rounded-bl-lg absolute" />
                              
                              <div className="ml-8 w-12 h-12 rounded-xl overflow-hidden bg-gray-50 shadow-sm flex-shrink-0 relative">
                                {thumbUrl ? <img src={thumbUrl} alt={p.name} className="w-full h-full object-cover" /> : <span className="flex items-center justify-center h-full text-gray-300">🖼️</span>}
                              </div>
                              
                              <div className="flex-1 min-w-0">
                                <p className="text-sm font-bold text-gray-800 truncate flex items-center gap-2">
                                  {p.name} 
                                  {pricing.isFlashOffer && <span className="px-1.5 py-0.5 bg-red-100 text-red-600 text-[9px] rounded-md font-black animate-pulse">⚡ OFERTA {pricing.discountPerc > 0 ? `-${pricing.discountPerc}%` : ""}</span>}
                                </p>
                                <div className="flex items-center gap-2 mt-0.5">
                                  <span className={`text-xs font-black ${pricing.hasDiscount ? "text-pink-500" : "text-gray-500"}`}>${pricing.finalPrice.toFixed(2)}</span>
                                  {pricing.hasDiscount && pricing.oldPrice > pricing.finalPrice && <span className="line-through text-gray-300 text-[10px]">${pricing.oldPrice.toFixed(2)}</span>}
                                  <span className="text-gray-300 text-[10px]">|</span>
                                  <span className="text-[10px] font-bold text-gray-400">Stock: {stock}</span>
                                </div>
                              </div>

                              <div className={`flex gap-2 transition-opacity ${downloadMode ? "opacity-100" : "opacity-100 sm:opacity-0 sm:group-hover/item:opacity-100"}`}>
                                {downloadMode && rowImgs.length > 0 && (
                                  <div className="flex items-center gap-1">
                                    {rowImgs.map((imgUrl, imgIdx) => (
                                      <button 
                                        key={imgIdx}
                                        onClick={(e) => { e.stopPropagation(); toggleImageSelection(imgUrl); }}
                                        className={`w-8 h-8 rounded-lg border-2 overflow-hidden transition-all relative ${
                                          selectedImages.has(imgUrl) 
                                            ? 'border-emerald-500 ring-2 ring-emerald-200 scale-110' 
                                            : 'border-gray-200 hover:border-gray-400 opacity-60 hover:opacity-100'
                                        }`}
                                      >
                                        <img src={imgUrl} alt="" className="w-full h-full object-cover" />
                                        {selectedImages.has(imgUrl) && (
                                          <div className="absolute inset-0 bg-emerald-500/40 flex items-center justify-center">
                                            <span className="text-white text-xs font-black">✔</span>
                                          </div>
                                        )}
                                      </button>
                                    ))}
                                  </div>
                                )}
                                <button onClick={(e) => editProduct(p, e)} className="p-2 rounded-xl bg-white shadow-sm border border-gray-100 text-gray-500 hover:text-pink-500 hover:border-pink-200 transition-all text-sm">✏️</button>
                                <button onClick={(e) => deleteProduct(p.id, e)} className="p-2 rounded-xl bg-white shadow-sm border border-gray-100 text-gray-500 hover:text-red-500 hover:border-red-200 transition-all text-sm">🗑️</button>
                              </div>
                            </div>
                          );
                        })
                      )}
                    </div>
                  </div>
                </div>

              </div>
              );
            })
          )}
        </div>
      )}

      {showForm && (
        <ProductForm
          sessions={sessions}
          product={formProduct}
          storeData={storeData} // 🌟 PASAMOS LA TIENDA AL FORMULARIO
          defaultSessionId={defaultSessionId}
          onClose={() => { setShowForm(false); setFormProduct(null); setDefaultSessionId(""); }}
        />
      )}
    </div>
  );
}