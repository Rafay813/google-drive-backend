require("dotenv").config();

const config = {
  port: process.env.PORT || 5000,
  nodeEnv: process.env.NODE_ENV || "development",
  pixeldrainApiKey: process.env.PIXELDRAIN_API_KEY,
  googleApiKey: process.env.GOOGLE_API_KEY,
  googleClientId: process.env.GOOGLE_CLIENT_ID,
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET,
  googleRefreshToken: process.env.GOOGLE_REFRESH_TOKEN,
  mongoUri: process.env.MONGODB_URI,
  maxFileSizeBytes: Infinity,
  allowedMimeTypes: [
    "image/jpeg", "image/jpg", "image/png", "image/gif", "image/webp",
    "image/svg+xml", "image/bmp", "image/tiff", "image/x-icon",
    "video/mp4", "video/mkv", "video/avi", "video/webm", "video/mov",
    "video/wmv", "video/flv", "video/x-matroska", "video/x-msvideo",
    "video/quicktime", "video/3gpp", "video/mpeg",
    "audio/mpeg", "audio/mp3", "audio/wav", "audio/ogg", "audio/aac",
    "audio/flac", "audio/x-flac", "audio/webm", "audio/mp4", "audio/x-wav",
    "application/pdf", "application/msword",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.ms-excel",
    "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.ms-powerpoint",
    "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "application/vnd.oasis.opendocument.text",
    "application/vnd.oasis.opendocument.spreadsheet",
    "application/zip", "application/x-zip-compressed",
    "application/x-rar-compressed", "application/x-7z-compressed",
    "application/x-tar", "application/gzip", "application/x-gzip",
    "application/x-bzip2",
    "text/plain", "text/html", "text/css", "text/javascript",
    "text/csv", "text/xml", "text/markdown",
    "application/json", "application/xml", "application/javascript",
    "application/typescript",
    "font/ttf", "font/otf", "font/woff", "font/woff2",
    "application/octet-stream", "application/x-binary",
    "application/x-download", "binary/octet-stream",
  ],
};

const requiredKeys = ["pixeldrainApiKey"];
requiredKeys.forEach((key) => {
  if (!config[key]) {
    console.error(`❌ Missing required env variable: ${key}`);
    process.exit(1);
  }
});

module.exports = config;