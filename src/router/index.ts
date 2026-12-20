import { createRouter, createWebHashHistory, type RouteRecordRaw } from 'vue-router'

const routes: RouteRecordRaw[] = [
  {
    path: '/',
    name: 'wheel',
    component: () => import('@/pages/WheelPage.vue'),
    meta: { nav: true, title: '转盘' },
  },
  {
    path: '/ingredients',
    name: 'ingredients',
    component: () => import('@/pages/IngredientsPage.vue'),
    meta: { nav: true, title: '食材选做法' },
  },
  {
    path: '/list',
    name: 'list',
    component: () => import('@/pages/ShoppingPage.vue'),
    meta: { nav: true, title: '买菜' },
  },
  {
    path: '/recipes',
    name: 'recipes',
    component: () => import('@/pages/RecipesPage.vue'),
    meta: { nav: true, title: '菜谱', ownScroll: true },
  },
  {
    path: '/recipes/:id/edit',
    name: 'recipe-edit',
    component: () => import('@/pages/RecipeEditPage.vue'),
    meta: { nav: false, title: '编辑菜谱' },
  },
  {
    path: '/recipes/:id',
    name: 'recipe-detail',
    component: () => import('@/pages/RecipeDetailPage.vue'),
    meta: { nav: false, title: '菜谱详情' },
  },
  {
    path: '/my',
    name: 'my',
    component: () => import('@/pages/MyPage.vue'),
    meta: { nav: true, title: '我的' },
  },
  /*
   * 收藏管理 / 喜好管理（1.14.3）。
   *
   * 这两个是从菜谱页搬出来的两个独立功能页，用户的原话是
   * 「菜谱的只看收藏和启停改到我的页面，单做一个功能页面，
   * 文案分别是收藏管理和喜好管理」。
   *
   * `nav: false` —— 它们不在底部 tab 里，靠 TopBar 返回；
   * `fallback: '/my'` —— 用户是从「我的」点进来的，刷新或直接进
   * （history 里没有上一页）时该回「我的」，而不是被弹回首页。
   * 这和 `/settings` 的 meta 完全一致，也是子页面的既定写法。
   */
  {
    path: '/favorites',
    name: 'favorites',
    component: () => import('@/pages/FavoritesPage.vue'),
    meta: { nav: false, title: '收藏管理', fallback: '/my', ownScroll: true },
  },
  {
    path: '/taste',
    name: 'taste',
    component: () => import('@/pages/TastePage.vue'),
    meta: { nav: false, title: '喜好管理', fallback: '/my', ownScroll: true },
  },
  {
    path: '/settings',
    name: 'settings',
    component: () => import('@/pages/SettingsPage.vue'),
    meta: { nav: false, title: '设置', fallback: '/my' },
  },
  { path: '/:pathMatch(.*)*', redirect: '/' },
]

const router = createRouter({
  history: createWebHashHistory(),
  routes,
  /*
   * 默认换页归零。
   *
   * `ownScroll: true` 的页面（菜谱 / 收藏管理 / 喜好管理）返回 `false`：
   * 这几页是几百上千行的长列表，位置由 `useScrollMemory` 自己管
   * （它要等 IndexedDB 读完、文档长够高才滚得动，同步滚在这里只会被夹回 0）。
   * 这里再滚一次 top:0，就会把它刚恢复的位置冲掉。
   */
  scrollBehavior(to) {
    if (to.meta.ownScroll === true) return false
    return { top: 0 }
  },
})

router.afterEach((to) => {
  const title = (to.meta.title as string) || '今天吃什么'
  document.title = title === '转盘' ? '今天吃什么' : `${title} · 今天吃什么`
})

export default router
