# SoloOps

Freelance command center: pipeline, CV studio, planner, invoicing with FX/FIRC, and Indian tax vault.
One Cloud Run service (`api`, us-east1) serves both the API (`/api/*`) and the web app (everything else),
behind Identity-Aware Proxy. One URL, one Google sign-in, no CORS.

```
apps/api         Express API (source recovered from the deployed image's source map, then fixed/extended)
apps/web         React + Vite + Tailwind client built from the Stitch designs
packages/shared  Zod schemas shared by both
Dockerfile       Builds web + API into one small image
```

## Deploy (PowerShell, from this folder)

The existing service already has the Cloud SQL attachment, the `DATABASE_URL` secret and IAP.
`gcloud run deploy` keeps all of that and only swaps the image:

```powershell
cd C:\Users\Admin\Documents\Biplab\Apps\SoloOps\soloops
gcloud run deploy api --source . --region us-east1 `
  --update-env-vars "OWNER_EMAIL=biplab.das@gmail.com,OWNER_NAME=Biplab Das"
```

- First run asks to create an Artifact Registry repo (`cloud-run-source-deploy`): answer **Y**.
- If the build fails with a permission error, grant the build role and retry:
  ```powershell
  gcloud projects add-iam-policy-binding vivid-brand-182819 `
    --member "serviceAccount:266127504874-compute@developer.gserviceaccount.com" --role roles/run.builder
  ```

Then open **https://api-266127504874.us-east1.run.app**, sign in with Google, and the app loads.
On a phone, "Add to Home Screen" gives it an app icon.

No database migration is needed for this release. The `soloops-migrate` job still works for the 4 existing migrations.

## Optional integrations

**Claude CV rewriting** (without a key, Studio still scores and ranks using heuristics):
```powershell
# Set-Secret helper from earlier, or: create the secret in Secret Manager
gcloud run services update api --region us-east1 --update-secrets "ANTHROPIC_API_KEY=soloops-anthropic-key:latest"
```

**Google Drive** (invoices, CVs and receipts filed under `SoloOps/` in your Drive):
1. Enable the Google Drive API. Create an OAuth client (Web application) with redirect URI
   `https://api-266127504874.us-east1.run.app/api/drive/auth/callback`
2. Set the config:
   ```powershell
   gcloud run services update api --region us-east1 `
     --update-env-vars "GOOGLE_CLIENT_ID=<id>,GOOGLE_REDIRECT_URI=https://api-266127504874.us-east1.run.app/api/drive/auth/callback" `
     --update-secrets "GOOGLE_CLIENT_SECRET=soloops-google-client-secret:latest,DRIVE_TOKEN_KEY=soloops-drive-token-key:latest"
   ```
3. In the app: **Settings → Connect Google Drive**.

## Local development

```powershell
npm install
# terminal 1 - API on :8080 against any Postgres with the 4 migrations applied
$env:DATABASE_URL="postgresql://user:pass@localhost:5432/soloops"; npm run dev:api
# terminal 2 - web on :5173, proxies /api to :8080
npm run dev:web
```

## Changes from the recovered API

- **Fixed:** moving an opportunity between stages always failed (`inconsistent types deduced for parameter $3`).
- **Fixed:** browser requests from the bundled client were rejected by CORS (same-origin `Origin` header).
- **Added:** owner user + default CV profile created on start-up (nothing seeded one, so the first create failed).
- **Added:** `PATCH /api/cv/profile`, `POST /api/cv/blocks`, `DELETE /api/cv/blocks/:id`, and more editable block fields.
- **Added:** serves the web client with its own CSP; the API keeps its strict JSON-only CSP.
- **Changed:** the Drive OAuth callback redirects a browser back to Settings instead of showing JSON.

Auth stays `AUTH_MODE=dev` (single owner). This is safe only because IAP admits just your Google account.
Keep IAP on. `AUTH_MODE=jwt` is still unimplemented in `apps/api/src/middleware/index.ts`.
