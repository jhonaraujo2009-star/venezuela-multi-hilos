import { useApp } from "../../context/AppContext";

export default function AnnouncementBar() {
  const { storeData } = useApp();

  // 🔒 AISLAMIENTO ESTRICTO: Mostrar únicamente el cintillo configurado por esta tienda
  const text = storeData?.announcementText || "";

  if (!text) return null;

  return (
    <div
      className="w-full py-2 px-4 text-center text-xs font-medium text-white"
      style={{ background: "var(--primary)" }}
    >
      {text}
    </div>
  );
}