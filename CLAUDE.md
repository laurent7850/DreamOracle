# DreamOracle - Instructions Claude Code

## Branches Git

- **`develop`** : branche de travail (par défaut). Tous les commits de dev vont ici.
- **`master`** : branche de production. Ne jamais commit directement — uniquement via merge depuis `develop`.

## Déploiement Production

**La production se construit depuis `develop`, pas depuis `master`.** Le
`docker-compose.yml` du VPS fait `git clone` sans `-b`, ce qui prend la branche par
défaut du dépôt — et celle-ci est `develop` (`origin/HEAD -> origin/develop`).
Merger vers `master` n'a donc aucun effet sur le site en ligne. Vérifié le 13/08/2026.

1. Push sur `develop` — tout ce qui y est poussé partira au prochain déploiement
2. Redéployer via : `VPS_updateProjectV1(virtualMachineId: 767464, projectName: "dreamoracle")`
3. Vérifier les logs : `VPS_getProjectLogsV1(virtualMachineId: 767464, projectName: "dreamoracle")`

Le container reconstruit tout au démarrage (`npm ci` + `next build`) : compter
plusieurs minutes d'indisponibilité à chaque déploiement.

### Ce que fait réellement le container (vérifié le 19/12/2026)

- **Il reclone `develop` à chaque redémarrage**, pas seulement au redéploiement. Si le
  build échoue, le container redémarre en boucle (toutes les 3-4 min) et le site répond
  **502** jusqu'à ce qu'un commit corrigé arrive sur `develop`. Incident du 19/12/2026 :
  502 de 08:47 à 12:23 UTC.
- **`npm ci` tourne avec `NODE_ENV=production` : les devDependencies ne sont PAS
  installées.** La CI, elle, les installe : une CI verte ne garantit pas le build prod.
  - `next build` vérifie les types via `tsconfig.build.json` (exclut `tests/` et
    `vitest.config.mts`, qui dépendent de Vitest). Le `tsc --noEmit` de la CI garde
    `tsconfig.json` complet.
  - Tout ce que le code de l'app importe, `@types/*` compris, doit être en
    `dependencies`.
  - **Avant de merger vers `develop`** un changement de dépendances, de `tsconfig` ou de
    fichiers `.ts` hors de l'app : dans un clone propre,
    `NODE_ENV=production npm ci && npm run build`.

### Le compose du VPS n'est pas celui du dépôt

- Fichier réel : `/docker/dreamoracle/docker-compose.yml` sur le VPS (+ `.env` à côté).
  `docker-compose.hostinger.yml` dans le dépôt n'est qu'une copie de référence :
  **le modifier ne change rien en prod**. Reporter toute modification des deux côtés.
- Images en prod : app `node:22-alpine` (Node 22 en fin de vie le 30/04/2027 → prévoir
  Node 24), `postgres:16-alpine`, cron construit depuis `docker/cron/Dockerfile`
  (`alpine:3.25`). Le Dockerfile du cron sur le VPS est en fins de ligne **CRLF** : un
  `sed` ancré sur `$` ne matche pas.
- Modifier le compose : par SSH (alias `rampa`, ssh de Windows), avec une sauvegarde
  datée à côté (`docker-compose.yml.bak-AAAAMMJJ-HHMMSS`), puis
  `docker compose config --quiet`, `docker compose pull <service>`,
  `docker compose up -d --no-deps <service>`. L'API Hostinger ne sait pas éditer le
  compose en place (`VPS_createNewProjectV1` remplace le projet et exige tout le `.env`).
- Depuis PowerShell 5.1, les guillemets passés à `ssh.exe` sont cassés : envoyer le
  script sur l'entrée standard depuis Git Bash
  (`/c/Windows/System32/OpenSSH/ssh.exe -o BatchMode=yes rampa 'bash -s' <<'EOF' … EOF`).
- Ne jamais afficher le `.env` du VPS ; vérifier une variable par
  `grep -c '^NOM=' .env`.

### Variables obligatoires (les routes refusent tout si absentes)

- `CRON_SECRET` : routes appelées par le container cron (`lib/bearer-auth.ts`).
- `BLOG_WEBHOOK_SECRET` : webhook SEOPilot `POST /api/blog`, sinon 401. Valeur dans
  1Password ; l'ancien secret par défaut a été publié dans le dépôt public, ne jamais le
  réutiliser.

### Vérifier après un déploiement

- Logs : `VPS_getProjectLogsV1` — chercher `Ready`, et l'absence de `Failed to type check`.
- Pages : `/`, `/login`, `/blog`, un article → 200 ; `/api/dreams` sans session → 401 ;
  `POST /api/blog` sans token → 401.
- Cron : depuis `dreamoracle-cron-1`, `GET /api/maintenance` (lecture seule) avec
  `CRON_SECRET` → 200. Ne pas appeler `send-reminders` à la main : rappels push en double.

## Stack

- Next.js 16.5 + React 19.3 + TypeScript, Node 22 (prod et CI)
- Prisma ORM (SQLite dev / PostgreSQL prod)
- Vitest (`npm test`, devDependency — base SQLite jetable `prisma/vitest.db`)
- NextAuth.js v5 (JWT)
- Tailwind CSS 4 + shadcn/ui
- OpenRouter API (Claude Sonnet 4) pour l'interprétation IA
- Stripe pour les paiements
- PWA avec service worker

## Architecture Auth & Trial

- Deux chemins d'inscription : credentials (`/api/register`) et Google OAuth (`lib/auth.ts` signIn callback)
- Les deux activent l'essai Oracle+ 7j — toute modification trial doit couvrir les deux
- UTM tracking : `UTMCapture` component (layout racine) → sessionStorage + cookies → lu par les deux flux
- Trial lifecycle events dans table `TrialEvent` : trial_started → trial_converted | trial_expired
- CRON expiration trial : POST `/api/trial/expire` (protégé par CRON_SECRET)

## Sécurité applicative (audit du 18/12/2026)

- **`proxy.ts` n'est pas une frontière d'autorisation** (position officielle de Next.js
  depuis décembre 2026), et un layout peut être sauté lors d'un rendu partiel. Chaque
  Server Component, Route Handler ou Server Action qui lit des données utilisateur
  vérifie lui-même l'utilisateur via `lib/dal.ts` : `requireUserId()` (pages) puis
  `ownerScope(userId)` dans chaque `where`.
- **Jamais `where: { userId: session?.user?.id }`** : Prisma ignore un filtre
  `undefined` et renverrait les données de tous les utilisateurs.
- Ressource d'un autre utilisateur → 404, comme une ressource absente.
- Routes à secret partagé : `isCronAuthorized()` / `isAuthorizedBearer()` de
  `lib/bearer-auth.ts` (refus si le secret manque, comparaison en temps constant).
- HTML du blog filtré par `lib/sanitize-blog-html.ts`, à l'écriture et à l'affichage.
- Tests d'isolation A/B : `tests/authorization.test.ts`, à étendre pour toute nouvelle
  route ou page qui lit des données utilisateur.
- Serveur de dev lié à `localhost` (`next dev` écoute sinon sur `0.0.0.0`) ; seul
  `npm run dev:mobile` l'expose sur le réseau local.

## Email Funnel (Trial Nurturing)

- Séquence 4 emails automatiques pour convertir les utilisateurs trial → payants
- Templates + logique d'envoi : `lib/funnel-emails.ts`
- Modèle `FunnelEmail` en DB : `@@unique([userId, step])` anti-duplicatas
- **Jour 0** : envoyé inline à l'inscription (credentials + Google OAuth) — fire-and-forget
- **Jours 1, 3, 4** : envoyés par CRON quotidien POST `/api/emails/funnel` (protégé par CRON_SECRET)
- Jour 4 contient code promo -30% annuel (`FUNNEL_PROMO_CODE` env var, défaut: `ORACLE2026`)
- Les emails ne sont envoyés qu'aux users en trial (pas encore convertis en payants)
- Toute modification trial/inscription doit aussi vérifier l'impact sur le funnel

## Admin CRM

- Page admin : `app/(admin)/admin/page.tsx` — stats cards, revenue, trial funnel, users table
- APIs admin : `/api/admin/stats`, `/api/admin/trial-analytics`, `/api/admin/users`
- Interface `Stats` dans la page admin doit matcher la réponse de `/api/admin/stats`

## Gotchas Next.js 16

- `useSearchParams()` requiert `<Suspense>` boundary sinon build fail (prerender error)
- `cookies()` de `next/headers` est async (requiert `await`)
- Prisma dev : `npx prisma db push` (pas migrate dev — SQLite)

## RGPD — dette ouverte (13/08/2026)

Le Meta Pixel a été retiré de `app/layout.tsx` le 13/08/2026 : il déposait le cookie
publicitaire `_fbp` dès la première visite, sans consentement.

**Reste non conforme** : `GoogleAnalytics` est toujours chargé sans consentement, et
dépose `_ga` / `_ga_43MDBYPN9M` dès l'arrivée sur le site. Aucune bannière n'existe.

À faire — voir `RGPD-BRIEF.md` à la racine pour le détail et la vérification :
- store de consentement (catégories `necessary` / `analytics` / `marketing`)
- bannière + modal préférences, refus aussi accessible que l'acceptation
- remonter `MetaPixel` (conservé dans `components/tracking/`) derrière le consentement
- mettre à jour `app/(marketing)/privacy/page.tsx` avec la liste réelle des traceurs

## Conventions

- UI en français
- Commits en anglais
- Prisma schema prod : `prisma/schema.prod.prisma`
- Fichiers statiques : `public/`
- Composants par feature : `components/{feature}/`
