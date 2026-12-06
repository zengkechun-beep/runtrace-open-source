import { createRouter, createWebHistory } from 'vue-router'
import { getAdminKey } from './api/client.js'
import LoginView from './views/LoginView.vue'
import EventListView from './views/EventListView.vue'
import EventFormView from './views/EventFormView.vue'
import ImportView from './views/ImportView.vue'
import DiscoveryView from './views/DiscoveryView.vue'
import ResearchView from './views/ResearchView.vue'

const routes = [
  { path: '/', redirect: '/events' },
  { path: '/login', name: 'login', component: LoginView, meta: { public: true } },
  { path: '/events', name: 'events', component: EventListView },
  { path: '/events/new', name: 'event-new', component: EventFormView },
  { path: '/events/:id', name: 'event-detail', component: EventFormView },
  { path: '/import', name: 'import', component: ImportView },
  { path: '/discovery', name: 'discovery', component: DiscoveryView },
  { path: '/research', name: 'research', component: ResearchView },
  { path: '/:pathMatch(.*)*', redirect: '/events' }
]

const router = createRouter({
  // base 与 vite base 保持一致：生产环境通过 /admin/ 访问
  history: createWebHistory('/admin/'),
  routes
})

router.beforeEach((to) => {
  const key = getAdminKey()
  if (to.meta.public) return true
  if (!key) return { name: 'login', query: { redirect: to.fullPath } }
  return true
})

export default router
