import express from "express";
import multer from "multer";
import cors from "cors";
import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";
import dotenv from "dotenv";

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 5001;

const UPLOADS_DIR = path.join(__dirname, "uploads");
if (!fs.existsSync(UPLOADS_DIR)) {
  fs.mkdirSync(UPLOADS_DIR, { recursive: true });
}

// Mapa rápido en memoria de archivos descargados por nombre base
// Esto permite que /uploads/nombre.jpg o /uploads/folder/nombre.jpg lo encuentre de inmediato
let fileIndex = new Map();

function rebuildIndex() {
  const newIndex = new Map();
  function scan(dir, relPath = "") {
    if (!fs.existsSync(dir)) return;
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      const rel = path.join(relPath, ent.name).replace(/\\/g, "/");
      if (ent.isDirectory()) {
        scan(full, rel);
      } else {
        newIndex.set(ent.name.toLowerCase(), full);
        newIndex.set(rel.toLowerCase(), full);
      }
    }
  }
  scan(UPLOADS_DIR);
  fileIndex = newIndex;
  console.log(`📦 Índice de archivos locales listo: ${fileIndex.size} referencias indexadas.`);
}
rebuildIndex();

const ALLOWED_MIME_TO_EXT = {
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/avif": ".avif",
};

const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || "http://localhost:5173,http://127.0.0.1:5173")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

app.use(cors({
  origin: (origin, callback) => {
    if (!origin || ALLOWED_ORIGINS.includes(origin)) {
      return callback(null, true);
    }
    return callback(new Error("Origen no permitido por CORS"));
  },
  methods: ["GET", "POST", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"]
}));

app.use(express.json());

// Endpoint de salud
app.get("/health", (req, res) => {
  res.json({
    status: "ok",
    timestamp: new Date().toISOString(),
    server: "Local Media Server",
    filesIndexed: fileIndex.size
  });
});

// Middleware inteligente para servir cualquier imagen solicitada con aislamiento de carpeta por tienda
app.use("/uploads", (req, res, next) => {
  const reqSubPath = decodeURIComponent(req.path.replace(/^\//, "")).replace(/\\/g, "/");
  if (reqSubPath.includes("..")) {
    return res.status(400).send("Ruta inválida");
  }
  const directPath = path.resolve(UPLOADS_DIR, reqSubPath);
  if (!directPath.startsWith(path.resolve(UPLOADS_DIR))) {
    return res.status(403).send("Acceso denegado");
  }

  // Cabeceras de seguridad para evitar ejecución de scripts embebidos (Stored XSS)
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Security-Policy", "default-src 'none'; img-src 'self'; style-src 'none'; script-src 'none'");

  // 1. Si existe en la ruta exacta solicitada
  if (fs.existsSync(directPath) && fs.statSync(directPath).isFile()) {
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    res.setHeader("Cache-Control", "public, max-age=604800");
    return res.sendFile(directPath);
  }

  // 2. Fallback por nombre base SOLO si no se solicitó una carpeta específica de otra tienda
  const normalizedRel = reqSubPath.toLowerCase();
  const matchedByRel = fileIndex.get(normalizedRel);
  if (matchedByRel && fs.existsSync(matchedByRel) && fs.statSync(matchedByRel).isFile()) {
    res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
    res.setHeader("Cache-Control", "public, max-age=604800");
    return res.sendFile(matchedByRel);
  }

  if (!reqSubPath.includes("/")) {
    const filename = path.basename(reqSubPath).toLowerCase();
    const matchedPath = fileIndex.get(filename);
    if (matchedPath && fs.existsSync(matchedPath) && fs.statSync(matchedPath).isFile()) {
      res.setHeader("Cross-Origin-Resource-Policy", "cross-origin");
      res.setHeader("Cache-Control", "public, max-age=604800");
      return res.sendFile(matchedPath);
    }
  }

  return res.status(404).send("Imagen no encontrada");
});

// Configuración de Multer para almacenamiento en disco
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const rawFolder = req.query.folder || req.body?.folder || "general";
    const folder = String(rawFolder).replace(/[^a-zA-Z0-9_\-\/]/g, "") || "general";
    const targetDir = path.join(UPLOADS_DIR, folder);
    if (!fs.existsSync(targetDir)) {
      fs.mkdirSync(targetDir, { recursive: true });
    }
    cb(null, targetDir);
  },
  filename: (req, file, cb) => {
    const safeExt = ALLOWED_MIME_TO_EXT[String(file.mimetype || "").toLowerCase()] || ".jpg";
    const origExt = path.extname(file.originalname);
    const cleanBase = path.basename(file.originalname, origExt).replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 30) || "img";
    const uniqueSuffix = `${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
    cb(null, `${cleanBase}_${uniqueSuffix}${safeExt}`);
  }
});

const upload = multer({
  storage,
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const mime = String(file.mimetype || "").toLowerCase();
    if (!ALLOWED_MIME_TO_EXT[mime]) {
      return cb(new Error("Formato no permitido. Usa JPG, PNG, WEBP, GIF o AVIF (SVG bloqueado por seguridad)."));
    }
    cb(null, true);
  }
});

// Endpoint para subir imagen
app.post("/api/upload", upload.single("file"), (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: "No se proporcionó ningún archivo." });
    }

    const rawFolder = req.query.folder || req.body?.folder || "general";
    const folder = String(rawFolder).replace(/[^a-zA-Z0-9_\-\/]/g, "") || "general";

    // Si por orden del stream Multer guardó primero en general pero el body traía otra carpeta, movemos el archivo al instante
    const expectedDir = path.join(UPLOADS_DIR, folder);
    const expectedPath = path.join(expectedDir, req.file.filename);
    if (req.file.path !== expectedPath) {
      if (!fs.existsSync(expectedDir)) {
        fs.mkdirSync(expectedDir, { recursive: true });
      }
      fs.renameSync(req.file.path, expectedPath);
      req.file.path = expectedPath;
    }

    const relPath = `${folder}/${req.file.filename}`.replace(/\/+/g, "/");

    const protocol = req.headers["x-forwarded-proto"] || req.protocol || "http";
    const host = req.headers["x-forwarded-host"] || req.headers.host;
    const fullUrl = `${protocol}://${host}/uploads/${relPath}`;

    // Indexar nuevo archivo al vuelo
    fileIndex.set(req.file.filename.toLowerCase(), req.file.path);

    return res.json({
      success: true,
      url: fullUrl,
      secure_url: fullUrl,
      relative_path: `/uploads/${relPath}`,
      filename: req.file.filename,
      size: req.file.size
    });
  } catch (error) {
    console.error("Error al procesar subida:", error);
    res.status(500).json({ error: "Error interno al guardar la imagen." });
  }
});

const BIND_HOST = process.env.HOST || "127.0.0.1";
app.listen(PORT, BIND_HOST, () => {
  console.log(`🚀 Servidor local de medios activo en http://${BIND_HOST}:${PORT}`);
  console.log(`📁 Carpeta de almacenamiento local: ${UPLOADS_DIR}`);
});
