// api/store-og.js
// Vercel Serverless Function: inyecta OG tags dinámicos por tienda (y producto) para
// WhatsApp, Facebook, Telegram, X, Discord, Slack, iOS Share Sheet, etc.
// Se accede como: /api/store-og?storeId=oscar (&product=abc&v=hash)
// Crawlers reciben HTML puro 200 OK con OG tags sin redirect; navegadores humanos son redirigidos al SPA.

const FIREBASE_PROJECT =
  process.env.VITE_FIREBASE_PROJECT_ID || process.env.FIREBASE_PROJECT_ID;
const FIREBASE_API_KEY =
  process.env.VITE_FIREBASE_API_KEY || process.env.FIREBASE_API_KEY;
const CLOUDINARY_CLOUD_NAME = "cxgqjlnq";

const CRAWLER_UA_REGEX =
  /(whatsapp|facebookexternalhit|facebot|twitterbot|telegrambot|discordbot|linkedinbot|slackbot|pinterest|embedly|iframely|snapchat|applebot|google-inspectiontool)/i;

// Leer un campo string de la respuesta de la Firestore REST API
function getStr(fields, key, fallback = "") {
  const val = fields?.[key]?.stringValue;
  return typeof val === "string" && val.trim() ? val.trim() : fallback;
}

// Escapar caracteres especiales para HTML (previene XSS)
function escapeHtml(text) {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

// Normalizar URL de imagen OG: solo HTTP/HTTPS, migra Cloudinary antiguo y fuerza JPG optimizado para WhatsApp
function normalizeOgImageUrl(candidate, fallback, origin = "") {
  if (!candidate || typeof candidate !== "string") return fallback;
  let url = candidate.trim();
  if (!url) return fallback;

  if (url.startsWith("/")) {
    return origin ? `${origin}${url}` : fallback;
  }
  if (!/^https?:\/\//i.test(url)) return fallback;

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

export default async function handler(req, res) {
  // Solo aceptar GET y HEAD
  if (req.method !== "GET" && req.method !== "HEAD") {
    return res.status(405).json({ error: "Method not allowed" });
  }

  const rawStoreId = Array.isArray(req.query?.storeId)
    ? req.query.storeId[0]
    : req.query?.storeId;
  const rawProduct = Array.isArray(req.query?.product)
    ? req.query.product[0]
    : req.query?.product;

  const cleanStoreId = String(rawStoreId || "").trim().toLowerCase();

  // Validar que storeId sea alfanumérico (evitar path traversal / inyección)
  if (!cleanStoreId || !/^[a-z0-9_-]{1,50}$/.test(cleanStoreId)) {
    return res.redirect(302, "/");
  }

  const cleanProduct =
    typeof rawProduct === "string" && /^[a-zA-Z0-9_-]{1,80}$/.test(rawProduct.trim())
      ? rawProduct.trim()
      : "";

  const protocolHeader = req.headers?.["x-forwarded-proto"];
  const protocol = String(protocolHeader || "https").split(",")[0].trim() || "https";
  const host = String(req.headers?.["host"] || "localhost").trim();
  const origin = `${protocol}://${host}`;
  const defaultImage = `${origin}/logo512.png`;

  const targetRedirect = cleanProduct
    ? `/${encodeURIComponent(cleanStoreId)}?product=${encodeURIComponent(cleanProduct)}`
    : `/${encodeURIComponent(cleanStoreId)}`;

  const reqPath =
    typeof req.url === "string" && req.url.startsWith("/") ? req.url : targetRedirect;
  const canonicalRequestUrl = `${origin}${reqPath}`;

  const userAgent = String(req.headers?.["user-agent"] || "");
  const isCrawler = CRAWLER_UA_REGEX.test(userAgent);

  // ---------- VALORES POR DEFECTO (NEUTROS, NUNCA DE OTRA TIENDA) ----------
  let storeDisplayName = "Tienda Online";
  let ogTitle = "Tienda Online";
  let ogDescription = "Descubre nuestros productos exclusivos.";
  let ogImage = defaultImage;

  // ---------- CONSULTAR FIRESTORE REST API ----------
  const firebaseProject =
    process.env.VITE_FIREBASE_PROJECT_ID ||
    process.env.FIREBASE_PROJECT_ID ||
    FIREBASE_PROJECT;
  const firebaseApiKey =
    process.env.VITE_FIREBASE_API_KEY ||
    process.env.FIREBASE_API_KEY ||
    FIREBASE_API_KEY;

  try {
    if (firebaseProject && firebaseApiKey) {
      const storeRes = await fetch(
        `https://firestore.googleapis.com/v1/projects/${firebaseProject}/databases/(default)/documents/stores/${encodeURIComponent(
          cleanStoreId
        )}?key=${encodeURIComponent(firebaseApiKey)}`
      );

      if (storeRes.ok) {
        const storeDoc = await storeRes.json();
        const f = storeDoc.fields || {};
        storeDisplayName =
          getStr(f, "nombre", "") || getStr(f, "heroTitle", "") || storeDisplayName;
        ogTitle = storeDisplayName;
        ogDescription = getStr(f, "heroDescription", ogDescription);

        // Prioridad estricta del logo de ESTA tienda únicamente
        const profileImg = getStr(f, "profileImage", "");
        const storeLogo = getStr(f, "logo", "");
        const appLogo512 = f?.appLogos?.mapValue?.fields?.icon512?.stringValue || "";
        const appLogo192 = f?.appLogos?.mapValue?.fields?.icon192?.stringValue || "";
        const chosenLogo = profileImg || storeLogo || appLogo512 || appLogo192;
        if (chosenLogo) {
          ogImage = normalizeOgImageUrl(chosenLogo, defaultImage, origin);
        }
      }

      if (cleanProduct) {
        const prodRes = await fetch(
          `https://firestore.googleapis.com/v1/projects/${firebaseProject}/databases/(default)/documents/products/${encodeURIComponent(
            cleanProduct
          )}?key=${encodeURIComponent(firebaseApiKey)}`
        );
        if (prodRes.ok) {
          const prodDoc = await prodRes.json();
          const pf = prodDoc.fields || {};
          const prodStoreId = getStr(pf, "storeId", "").toLowerCase();
          // 🔒 AISLAMIENTO MULTI-INQUILINO: Solo mostrar OG del producto si pertenece estrictamente a este storeId
          if (prodStoreId && prodStoreId === cleanStoreId) {
            const pName = getStr(pf, "name", "");
            const pDesc = getStr(pf, "description", "");
            const pImg =
              getStr(pf, "image", "") ||
              getStr(pf, "imageUrl", "") ||
              pf?.images?.arrayValue?.values?.[0]?.stringValue ||
              "";
            if (pName) ogTitle = `${pName} | ${storeDisplayName}`;
            if (pDesc) ogDescription = pDesc;
            if (pImg) ogImage = normalizeOgImageUrl(pImg, ogImage, origin);
          }
        }
      }
    }
  } catch (err) {
    console.error("[store-og] Error al consultar Firestore:", err?.message || err);
  }

  // ---------- RESPUESTA HTML CON OG TAGS ----------
  const safeSiteName = escapeHtml(storeDisplayName);
  const safeTitle = escapeHtml(ogTitle);
  const safeDesc = escapeHtml(ogDescription);
  const safeUrl = escapeHtml(canonicalRequestUrl);
  const resolvedSafeImage = normalizeOgImageUrl(ogImage, defaultImage, origin);
  const safeImage = escapeHtml(resolvedSafeImage);
  const ogImageType = /\.png(\?|$)/i.test(resolvedSafeImage) ? "image/png" : "image/jpeg";
  const safeRedirectHref = escapeHtml(targetRedirect);

  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0");
  res.setHeader("Pragma", "no-cache");
  res.setHeader("Vary", "User-Agent");

  // Los crawlers (WhatsApp, Facebook, Telegram, etc.) reciben OG tags puros sin redirect
  const redirectScript = isCrawler
    ? ""
    : `\n  <script>window.location.replace(${JSON.stringify(targetRedirect)});</script>`;

  const html = `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <title>${safeTitle}</title>
  <link rel="icon" href="${safeImage}" />
  <link rel="apple-touch-icon" href="${safeImage}" />

  <!-- Open Graph (WhatsApp, Facebook, Telegram, Discord, Slack) -->
  <meta property="og:type"             content="website" />
  <meta property="og:site_name"        content="${safeSiteName}" />
  <meta property="og:url"              content="${safeUrl}" />
  <meta property="og:title"            content="${safeTitle}" />
  <meta property="og:description"      content="${safeDesc}" />
  <meta property="og:image"            content="${safeImage}" />
  <meta property="og:image:secure_url" content="${safeImage}" />
  <meta property="og:image:type"       content="${ogImageType}" />
  <meta property="og:image:alt"        content="${safeTitle}" />
  <meta property="og:image:width"      content="800" />
  <meta property="og:image:height"     content="800" />

  <!-- Twitter / X Card -->
  <meta name="twitter:card"        content="summary_large_image" />
  <meta name="twitter:title"       content="${safeTitle}" />
  <meta name="twitter:description" content="${safeDesc}" />
  <meta name="twitter:image"       content="${safeImage}" />${redirectScript}
</head>
<body style="font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;background:#fafafa;color:#555;">
  <p>Abriendo <a href="${safeRedirectHref}" style="color:#ec4899;font-weight:bold;text-decoration:none;">${safeTitle}</a>...</p>
</body>
</html>`;

  if (req.method === "HEAD") {
    return res.status(200).end();
  }
  return res.status(200).send(html);
}
