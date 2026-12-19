import { useState, useEffect, useMemo } from "react";
import {
  collection, updateDoc, deleteDoc, doc, onSnapshot, query, serverTimestamp, where, writeBatch
} from "firebase/firestore";
import { db } from "../../config/firebase";
import toast from "react-hot-toast";
import { useApp } from "../../context/AppContext";
import {
  isSessionPinned,
  sortStoreSessions,
  pinSessionFirst,
  pinSessionAppend,
  unpinSession,
  movePinnedSession,
  resetAllSessionPins,
} from "../../utils/sessionOrder";

export default function AdminSessions() {
  const [sessions, setSessions] = useState([]);
  const [newName, setNewName] = useState("");
  const [pinNewFirst, setPinNewFirst] = useState(false);
  const [adding, setAdding] = useState(false);
  const [busyId, setBusyId] = useState(null);
  const [editId, setEditId] = useState(null);
  const [editName, setEditName] = useState("");
  const [showForm, setShowForm] = useState(false);

  const { storeData } = useApp();

  useEffect(() => {
    if (!storeData?.id) {
      setSessions([]);
      return;
    }

    setSessions([]);

    const unsub = onSnapshot(
      query(collection(db, "sessions"), where("storeId", "==", storeData.id)),
      (snap) => {
        const data = snap.docs.map((d) => ({ id: d.id, ...d.data() }));
        setSessions(sortStoreSessions(data));
      },
      (err) => console.warn("Error leyendo colecciones:", err)
    );
    return unsub;
  }, [storeData?.id]);

  const pinnedSessions = useMemo(
    () => sessions.filter((s) => isSessionPinned(s)),
    [sessions]
  );
  const pinnedCount = pinnedSessions.length;

  const addSession = async () => {
    if (!newName.trim() || !storeData?.id) return;
    setAdding(true);
    try {
      const batch = writeBatch(db);
      const newRef = doc(collection(db, "sessions"));

      batch.set(newRef, {
        name: newName.trim(),
        slug: newName.trim().toLowerCase().replace(/\s+/g, "-"),
        hidden: false,
        order: sessions.length,
        isPinned: pinNewFirst,
        pinnedOrder: pinNewFirst ? 1 : null,
        createdAt: serverTimestamp(),
        storeId: storeData.id,
      });

      if (pinNewFirst) {
        pinnedSessions.forEach((s, idx) => {
          batch.update(doc(db, "sessions", s.id), {
            isPinned: true,
            pinnedOrder: idx + 2,
            storeId: storeData.id,
          });
        });
      }

      await batch.commit();
      setNewName("");
      setPinNewFirst(false);
      setShowForm(false);
      toast.success(
        pinNewFirst
          ? "Colección creada y fijada de #1 ✅"
          : "Colección creada (ordenada A–Z) ✅"
      );
    } catch {
      toast.error("Error al crear colección");
    } finally {
      setAdding(false);
    }
  };

  const updateSession = async (id, updates) => {
    if (!storeData?.id) return;
    const targetSession = sessions.find((s) => s.id === id);
    if (!targetSession || targetSession.storeId !== storeData.id) {
      toast.error("Acceso denegado: esta colección no pertenece a tu tienda");
      return;
    }
    try {
      await updateDoc(doc(db, "sessions", id), { ...updates, storeId: storeData.id });
      toast.success("Colección actualizada");
    } catch {
      toast.error("Error al actualizar");
    }
  };

  const deleteSession = async (id) => {
    if (!storeData?.id) return;
    const targetSession = sessions.find((s) => s.id === id);
    if (!targetSession || targetSession.storeId !== storeData.id) {
      toast.error("Acceso denegado: esta colección no pertenece a tu tienda");
      return;
    }
    if (!confirm("¿Eliminar esta colección?")) return;
    try {
      await deleteDoc(doc(db, "sessions", id));
      toast.success("Colección eliminada");
    } catch {
      toast.error("Error al eliminar");
    }
  };

  const runPriorityAction = async (id, fn, successMsg) => {
    if (!storeData?.id || busyId) return;
    setBusyId(id || "__all__");
    try {
      await fn();
      toast.success(successMsg);
    } catch (err) {
      toast.error(err?.message || "No se pudo actualizar el orden");
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-5 pb-20">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-2xl font-black text-gray-900 italic">📂 Colecciones</h2>
        <button
          onClick={() => {
            setPinNewFirst(false);
            setShowForm(true);
          }}
          className="px-5 py-3 rounded-2xl text-white text-xs font-black uppercase tracking-widest shadow-lg shrink-0"
          style={{ background: "var(--primary)" }}
        >
          + Nueva
        </button>
      </div>

      {/* Banner explicativo del orden */}
      <div className="bg-pink-50/70 border border-pink-100 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <p className="text-xs text-gray-700 font-medium leading-relaxed">
          📌 Las colecciones fijadas se muestran primero según tu orden (#1, #2…). Las no fijadas se ordenan solas alfabéticamente (A–Z).
        </p>
        {pinnedCount > 0 && (
          <button
            type="button"
            disabled={busyId !== null}
            onClick={() =>
              runPriorityAction(
                "__all__",
                () => resetAllSessionPins(db, sessions, storeData.id),
                "Todas las colecciones volvieron al orden A–Z"
              )
            }
            className="text-[10px] font-black uppercase tracking-wider px-3.5 py-2 rounded-xl bg-white hover:bg-gray-100 text-gray-700 border border-pink-200 transition-colors whitespace-nowrap self-start sm:self-auto shrink-0 disabled:opacity-50"
          >
            ↺ Todo A–Z
          </button>
        )}
      </div>

      <div className="bg-white rounded-[2rem] shadow-sm border border-gray-100 overflow-hidden">
        {sessions.length === 0 ? (
          <p className="text-center text-gray-400 py-8 text-sm">No hay colecciones todavía.</p>
        ) : (
          <div className="divide-y divide-gray-100">
            {sessions.map((s) => {
              const pinned = isSessionPinned(s);
              const pinnedIdx = pinned
                ? pinnedSessions.findIndex((ps) => ps.id === s.id)
                : -1;
              const isFirst = pinned && pinnedIdx === 0;
              const isRowBusy = busyId === s.id || busyId === "__all__";

              return (
                <div key={s.id} className="px-4 sm:px-5 py-4 space-y-2.5">
                  {/* Fila principal: badge de orden + nombre + acciones básicas */}
                  <div className="flex items-center gap-2.5 sm:gap-3">
                    {pinned ? (
                      <div className="flex items-center gap-1 shrink-0">
                        <span
                          className="inline-flex items-center gap-1 text-[10px] font-black px-2.5 py-1 rounded-full text-white shadow-sm whitespace-nowrap"
                          style={{ background: "var(--primary)" }}
                        >
                          📌 #{pinnedIdx + 1}
                        </span>
                        {pinnedCount > 1 && (
                          <div className="flex items-center gap-0.5">
                            <button
                              type="button"
                              disabled={isRowBusy || pinnedIdx === 0}
                              onClick={() =>
                                runPriorityAction(
                                  s.id,
                                  () => movePinnedSession(db, sessions, s.id, -1, storeData.id),
                                  `"${s.name}" subió en prioridad`
                                )
                              }
                              title="Subir prioridad"
                              className="w-6 h-6 rounded-lg bg-gray-100 hover:bg-pink-100 text-gray-600 hover:text-pink-600 text-[10px] font-black flex items-center justify-center disabled:opacity-30"
                            >
                              ▲
                            </button>
                            <button
                              type="button"
                              disabled={isRowBusy || pinnedIdx === pinnedCount - 1}
                              onClick={() =>
                                runPriorityAction(
                                  s.id,
                                  () => movePinnedSession(db, sessions, s.id, 1, storeData.id),
                                  `"${s.name}" bajó en prioridad`
                                )
                              }
                              title="Bajar prioridad"
                              className="w-6 h-6 rounded-lg bg-gray-100 hover:bg-pink-100 text-gray-600 hover:text-pink-600 text-[10px] font-black flex items-center justify-center disabled:opacity-30"
                            >
                              ▼
                            </button>
                          </div>
                        )}
                      </div>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[10px] font-black px-2.5 py-1 rounded-full bg-gray-100 text-gray-500 whitespace-nowrap shrink-0">
                        🔤 A–Z
                      </span>
                    )}

                    <div className="flex-1 min-w-0">
                      {editId === s.id ? (
                        <input
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          onBlur={async () => {
                            if (editName.trim() && editName !== s.name) {
                              await updateSession(s.id, { name: editName.trim() });
                            }
                            setEditId(null);
                          }}
                          onKeyDown={(e) => e.key === "Enter" && e.target.blur()}
                          autoFocus
                          className="bg-pink-50 border border-pink-200 rounded-xl px-3 py-2 text-sm outline-none w-full font-bold text-pink-600"
                        />
                      ) : (
                        <span
                          className={`text-sm font-bold block truncate ${
                            s.hidden ? "text-gray-400 line-through" : "text-gray-800"
                          }`}
                        >
                          {s.name}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => updateSession(s.id, { hidden: !s.hidden })}
                        className={`text-[10px] font-black uppercase tracking-wider px-2.5 sm:px-3 py-2 rounded-xl transition-all ${
                          s.hidden ? "bg-gray-100 text-gray-400" : "bg-green-100 text-green-600"
                        }`}
                      >
                        {s.hidden ? "Oculta" : "Visible"}
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setEditId(s.id);
                          setEditName(s.name);
                        }}
                        className="p-2 bg-gray-50 rounded-xl text-xs hover:bg-gray-100"
                        title="Renombrar"
                      >
                        ✏️
                      </button>

                      <button
                        type="button"
                        onClick={() => deleteSession(s.id)}
                        className="p-2 bg-red-50 text-red-500 rounded-xl text-xs hover:bg-red-100"
                        title="Eliminar"
                      >
                        🗑️
                      </button>
                    </div>
                  </div>

                  {/* Controles rápidos de prioridad */}
                  <div className="flex flex-wrap items-center gap-1.5 pl-0 sm:pl-1">
                    {!isFirst && (
                      <button
                        type="button"
                        disabled={isRowBusy}
                        onClick={() =>
                          runPriorityAction(
                            s.id,
                            () => pinSessionFirst(db, sessions, s.id, storeData.id),
                            `📌 "${s.name}" ahora se muestra de #1 en tu tienda`
                          )
                        }
                        className="text-[10px] font-black uppercase tracking-wider px-2.5 py-1.5 rounded-xl bg-pink-50 hover:bg-pink-100 text-pink-600 border border-pink-200 transition-colors disabled:opacity-50"
                      >
                        📌 Poner 1°
                      </button>
                    )}

                    {!pinned && pinnedCount >= 1 && (
                      <button
                        type="button"
                        disabled={isRowBusy}
                        onClick={() =>
                          runPriorityAction(
                            s.id,
                            () => pinSessionAppend(db, sessions, s.id, storeData.id),
                            `📌 "${s.name}" fijada en #${pinnedCount + 1}`
                          )
                        }
                        className="text-[10px] font-black uppercase tracking-wider px-2.5 py-1.5 rounded-xl bg-gray-50 hover:bg-gray-100 text-gray-700 border border-gray-200 transition-colors disabled:opacity-50"
                      >
                        + Fijar #{pinnedCount + 1}
                      </button>
                    )}

                    {pinned && (
                      <button
                        type="button"
                        disabled={isRowBusy}
                        onClick={() =>
                          runPriorityAction(
                            s.id,
                            () => unpinSession(db, sessions, s.id, storeData.id),
                            `"${s.name}" volvió al orden automático A–Z`
                          )
                        }
                        className="text-[10px] font-black uppercase tracking-wider px-2.5 py-1.5 rounded-xl bg-gray-50 hover:bg-gray-100 text-gray-500 border border-gray-200 transition-colors disabled:opacity-50"
                      >
                        ✕ Auto A–Z
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {showForm && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white w-full max-w-sm rounded-3xl p-6 shadow-2xl">
            <div className="flex justify-between items-center mb-4">
              <h3 className="font-bold text-gray-900 text-lg">Nueva Colección</h3>
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="w-8 h-8 bg-gray-100 rounded-full flex items-center justify-center text-gray-500 font-bold"
              >
                ✕
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <label className="block text-[10px] font-black text-gray-400 uppercase tracking-widest mb-1">
                  Nombre de la Colección
                </label>
                <input
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Ej. Bisutería, Maquillaje, Ropa"
                  onKeyDown={(e) => e.key === "Enter" && addSession()}
                  className="w-full bg-gray-50 border border-gray-200 rounded-2xl px-4 py-3 text-sm outline-none focus:border-pink-300 font-bold"
                  autoFocus
                />
              </div>

              <label className="flex items-center gap-2.5 p-3 rounded-2xl bg-pink-50/60 border border-pink-100 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={pinNewFirst}
                  onChange={(e) => setPinNewFirst(e.target.checked)}
                  className="w-4 h-4 accent-pink-600 rounded"
                />
                <span className="text-xs font-bold text-gray-700">
                  📌 Mostrar de primero en la tienda (#1)
                </span>
              </label>

              <button
                type="button"
                onClick={addSession}
                disabled={adding}
                className="w-full py-4 rounded-2xl text-white text-xs font-black uppercase tracking-widest shadow-lg disabled:opacity-50"
                style={{ background: "var(--primary)" }}
              >
                {adding ? "Creando..." : "Crear Colección"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
