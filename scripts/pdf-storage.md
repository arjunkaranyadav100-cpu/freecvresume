# Optional Google Cloud Storage for PDFs

The default storage remains Supabase. Keep production and preview credentials separate.
Before creating any resources, verify the approved Google project, billing status, credit expiry, region and expected egress costs. Budget alerts do not cap usage.

1. Create a new private Standard bucket with uniform bucket-level access and enforced public access prevention. Apply scripts/pdf-cors.json to this bucket only. Never grant public read or write access.
2. Give a dedicated PDF service account only object creation and read access on this bucket (Storage Object Creator and Storage Object Viewer). Keep OCR and Google Login credentials separate.
3. In production server secrets set GCS_PDF_BUCKET to the bucket name and GCS_PDF_SERVICE_ACCOUNT_JSON to the signing account JSON. Do not commit credentials or share signed links. Keep GCS_PDF_UPLOADS unset until the bucket, access and CORS are tested.
4. Deploy the dual reader before changing any records. In an isolated staging environment enable GCS_PDF_UPLOADS=enabled and test real free and paid uploads, purchases, denied access, mobile downloads and older Supabase records. Use staging origins in the staging bucket.
5. Set GCS_PDF_UPLOADS=enabled on production and redeploy only when ready. Test the live flows again. Older clients must refresh before upload. Signed reads last 120 seconds. New uploads require a unique object name, a matching file length and PDF type.
6. To stop new cloud uploads, unset GCS_PDF_UPLOADS and redeploy. Keep the reader and credentials for existing gcs/ paths. Do not strip the prefix from cloud-only uploads. Monitor unreferenced uploads and costs before considering separate cleanup.
