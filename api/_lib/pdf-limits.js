const DEFAULT_PRIVATE_PDF_MAX_BYTES = 50 * 1024 * 1024;
const HARD_PRIVATE_PDF_MAX_BYTES = 150 * 1024 * 1024;

function maxPrivatePdfBytes() {
  const configured = Number(process.env.SUPABASE_STORAGE_MAX_UPLOAD_BYTES);
  if (!Number.isSafeInteger(configured) || configured < 200 || configured > HARD_PRIVATE_PDF_MAX_BYTES) {
    return DEFAULT_PRIVATE_PDF_MAX_BYTES;
  }
  return configured;
}

function isPrivatePdfSizeAllowed(size, maximum = maxPrivatePdfBytes()) {
  const bytes = Number(size);
  return Number.isSafeInteger(bytes) && bytes >= 200 && bytes <= maximum;
}

module.exports = {
  DEFAULT_PRIVATE_PDF_MAX_BYTES,
  HARD_PRIVATE_PDF_MAX_BYTES,
  maxPrivatePdfBytes,
  isPrivatePdfSizeAllowed
};
