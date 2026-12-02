import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import fs from 'node:fs'
import path from 'node:path'
import tls from 'node:tls'
import { fileURLToPath } from 'node:url'
import { renderCalculatorPage } from './src/public-pages/calculatorView.js'
import { GUIDE_TOP, GUIDE_FOOT } from './src/public-pages/partials.js'

// Dev only: serve the Vercel functions in api/ from the Vite dev server, so
// the whole app (including /api/* and the public /book/<slug> page) works
// with `npm run dev`. In production Vercel runs api/ itself and this plugin
// is never used.
//
// Server-side secrets come from api/.env and ../backend/.env (both
// gitignored). Emails are NOT sent locally unless DEV_SEND_EMAILS=1, so
// testing bookings doesn't email real agents.
function vercelApiDev() {
  return {
    name: 'vercel-api-dev',
    apply: 'serve',
    configureServer(server) {
      const root = server.config.root

      // Corporate networks often re-sign TLS with their own root CA, which
      // Node doesn't trust by default (Supabase calls then fail with
      // "self-signed certificate in chain"). Also trust the OS store.
      try {
        tls.setDefaultCACertificates([
          ...tls.getCACertificates('default'),
          ...tls.getCACertificates('system'),
        ])
      } catch {
        // Older Node: no-op; set NODE_USE_SYSTEM_CA=1 instead.
      }
      const envFiles = [path.join(root, 'api/.env'), path.join(root, '../backend/.env')]

      for (const file of envFiles) {
        if (!fs.existsSync(file)) continue
        for (const [key, value] of Object.entries(loadEnvFile(file))) {
          if (process.env[key] === undefined) process.env[key] = value
        }
      }

      Object.assign(process.env, loadEnv('development', root, ''), {
        ...(process.env.DEV_SEND_EMAILS === '1' ? {} : { RESEND_API_KEY: '' }),
      })

      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url, 'http://localhost')
        const match = url.pathname.match(/^\/api\/([a-z0-9-]+)\/?$/)
        if (!match) return next()

        const file = path.join(root, 'api', `${match[1]}.js`)
        if (!fs.existsSync(file)) return next()

        try {
          const { default: handler } = await server.ssrLoadModule(file)

          let raw = ''
          for await (const chunk of req) raw += chunk
          req.body = raw ? JSON.parse(raw) : {}
          req.query = Object.fromEntries(url.searchParams)

          res.status = (code) => {
            res.statusCode = code
            return res
          }
          res.json = (body) => {
            res.setHeader('Content-Type', 'application/json')
            res.end(JSON.stringify(body))
            return res
          }

          await handler(req, res)
        } catch (error) {
          console.error(`[api/${match[1]}]`, error)
          res.statusCode = 500
          res.end(JSON.stringify({ error: 'Dev server error' }))
        }
      })
    },
  }
}

function loadEnvFile(file) {
  const out = {}
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
  return out
}

// Universal links: tell iPhones that links to this site (booking links in
// emails, viewing pages...) should open the ViewPal app when it's
// installed. Apple fetches /.well-known/apple-app-site-association from the
// site; it names the app as "<Team ID>.<bundle ID>". The Team ID comes from
// APNS_TEAM_ID (already set in Vercel for push), so nothing is hard-coded.
// The app side is the associated-domains entitlement in
// ios/App/App/App.entitlements; links arrive in src/lib/sharedLinks.js.
const BUNDLE_ID = 'com.wallman97.propertysearch'

// Public guide pages (see publicPages below). They're web pages, not app
// screens, so they must open in Safari even when the app is installed.
const PUBLIC_PAGES = ['house-viewing-checklist', 'cost-of-buying-calculator']

function appleAppSiteAssociation() {
  return {
    name: 'apple-app-site-association',
    apply: 'build',
    generateBundle() {
      const teamId = (process.env.APPLE_TEAM_ID || process.env.APNS_TEAM_ID || '').trim()
      if (!/^[A-Z0-9]{10}$/.test(teamId)) {
        this.warn('APNS_TEAM_ID not set: skipping apple-app-site-association (links open in Safari)')
        return
      }
      const appID = `${teamId}.${BUNDLE_ID}`
      this.emitFile({
        type: 'asset',
        fileName: '.well-known/apple-app-site-association',
        source: JSON.stringify(
          {
            applinks: {
              apps: [],
              details: [
                {
                  appIDs: [appID],
                  // Everything except the API and the public guide pages
                  // opens in the app. Excludes must come before the '*'.
                  components: [
                    { '/': '/api/*', exclude: true },
                    ...PUBLIC_PAGES.flatMap((name) => [
                      { '/': `/${name}`, exclude: true },
                      { '/': `/${name}/*`, exclude: true },
                    ]),
                    { '/': '*' },
                  ],
                  // Older iOS versions read this instead.
                  appID,
                  paths: ['NOT /api/*', ...PUBLIC_PAGES.flatMap((name) => [`NOT /${name}`, `NOT /${name}/*`]), '*'],
                },
              ],
            },
          },
          null,
          2
        ),
      })
    },
  }
}

// Public, search-friendly pages: each is its own HTML entry, built to
// dist/<page>/index.html with all its content in the HTML (no React), so
// Google and people without JS see the whole page. The app stays the SPA at
// index.html. vercel.json rewrites /<page> to these files before its
// catch-all. Add new public pages here and in public/sitemap.xml.
const root = path.dirname(fileURLToPath(import.meta.url))

function publicPages() {
  // Same as the rewrites in vercel.json: /<page> serves /<page>/index.html,
  // so `npm run dev` and `npm run preview` match production.
  const rewrite = (req, _res, next) => {
    const [pathname, query] = req.url.split('?')
    const page = PUBLIC_PAGES.find((name) => pathname === `/${name}` || pathname === `/${name}/`)
    if (page) req.url = `/${page}/index.html${query ? `?${query}` : ''}`
    next()
  }
  return {
    name: 'public-pages',
    configureServer(server) {
      server.middlewares.use(rewrite)
    },
    configurePreviewServer(server) {
      server.middlewares.use(rewrite)
    },
    transformIndexHtml: {
      order: 'pre',
      handler(html, ctx) {
        const page = PUBLIC_PAGES.find((name) => ctx.path.replace(/\\/g, '/').startsWith(`/${name}/`))
        if (!page) return html
        let out = html.replace('<!--guide-top-->', GUIDE_TOP).replace('<!--guide-foot-->', GUIDE_FOOT)
        if (page === 'cost-of-buying-calculator') out = renderCalculatorPage(out)
        return out
      },
    },
  }
}

export default defineConfig({
  plugins: [react(), vercelApiDev(), appleAppSiteAssociation(), publicPages()],
  build: {
    rollupOptions: {
      input: {
        main: path.join(root, 'index.html'),
        ...Object.fromEntries(PUBLIC_PAGES.map((name) => [name, path.join(root, name, 'index.html')])),
      },
    },
  },
  server: {
    port: 5173,
    open: false,
  },
})
