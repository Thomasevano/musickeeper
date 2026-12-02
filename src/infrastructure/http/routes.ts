/*
|--------------------------------------------------------------------------
| Routes file
|--------------------------------------------------------------------------
|
| The routes file is used for defining the HTTP routes.
|
*/

import env from '../env.js'
import router from '@adonisjs/core/services/router'
const HomeController = () => import('./controllers/home_controller.js')
const ListenLaterListController = () => import('./controllers/listen_later_list_controller.js')
const LegacyLinkController = () => import('./controllers/legacy_link_controller.js')
const LinkController = () => import('./controllers/link_controller.js')
const LinksController = () => import('./controllers/links_controller.js')

router.get('/', [HomeController, 'index'])

router.get('/app-version', ({ inertia, response }) => {
  return response.header('Cache-Control', 'no-store').json({ version: inertia.getVersion() })
})

router.post('/api/link/metadata', [LegacyLinkController, 'metadata'])
router.post('/api/platform-metadata', [LinkController, 'platformMetadata'])
router.get('/api/links', [LinksController, 'index'])

router
  .group(() => {
    router.get('/listen-later', [ListenLaterListController, 'index'])
  })
  .prefix('/library')

// Use the server's bind address, not the Host header supplied by a client.
if (env.get('E2E_TEST_ROUTES', false) && process.env.HOST === '127.0.0.1') {
  router.get('/__test/error-500', () => {
    throw new Error('deliberate test error')
  })
}
