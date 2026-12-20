import { onBeforeUnmount, onMounted } from 'vue'

/**
 * 长列表的滚动位置记忆。菜谱 / 收藏管理 / 喜好管理三页共用这一份。
 *
 * ## 为什么要它（1.15.0）
 *
 * 用户在这一版开场说的是「使用逻辑上有很多问题，帮我优化」。实测抓到的一条：
 *
 *   菜谱页滚到 4000px → 点进一道菜的详情 → 点返回 → **回到 0px**。
 *
 * 888 张卡的长列表里，这等于每次看一道菜的做法就得从头再找一遍。
 * `App.vue` 里那条 `watch(route.fullPath) → scrollTo(0)` 是为「换页要从头看」
 * 写的，但「返回列表」也被它一并归零了 —— 两种情况在它眼里没区别。
 *
 * ## 为什么不用 vue-router 的 `scrollBehavior` + `savedPosition`
 *
 * 那条路对同步页面是标准做法，但这三个页面的内容是**异步**来的：
 * 组件挂载时 IndexedDB 还没读完，列表高度接近 0，`scrollBehavior` 那一刻
 * 去滚 4000px 会被浏览器夹回 0 —— 位置「恢复了」，但恢复在一个还不存在的页面上。
 * 要它可用就得让路由等数据，那是把加载时序塞进路由，更糟。
 *
 * ## 为什么必须在滚动时记，而不能在离开时读一次
 *
 * 这一条是**打了三轮探针才定下来的**，前面的两种写法都是错的：
 *
 * 写法 A「卸载时读 `scrollY`」—— `App.vue` 的归零 watch 和卸载谁先跑不保证。
 *
 * 写法 B「`onBeforeRouteLeave` 里读一次」—— 看着最像标准答案，实测仍然错：
 *
 *     滚到 4000 → 点进详情 → 返回，恢复成了 **2761**。
 *
 * 给 `window.scrollY` 装了 getter 打点才看清：`onBeforeRouteLeave` 执行时
 * 读到的**就已经是 2761**，不是 4000。原因是点击卡片的那一帧，路由已经开始
 * 导航、DOM 换成了矮得多的详情页，浏览器立刻把 `scrollY` 从 4000 夹到
 * 新页面的可滚上限（128607 → 2761），`scrollY` 于是变成了 2761。
 * 换句话说：**等到「要离开」的时候，真值已经不存在了**。
 *
 * 所以只能平时就记。但「平时就记」有个陷阱：上面那个 clamp 也会派发
 * 一个 scroll 事件，记下来照样是 2761。区别在于 **clamp 只发生一次、
 * 而且紧接着页面就没了**；用户的真实滚动则会连续发生、并在某处停住。
 * 于是这里用「停稳才算数」：滚动停下 `SETTLE_MS` 之后才落盘。
 * clamp 那条没有停稳的机会，就被丢掉了。
 */
const memory = new Map<string, number>()

/** 滚动停下多久才算「用户停在这儿」。比一次惯性滚动长，比读完一段字短。 */
const SETTLE_MS = 120

export function useScrollMemory(key: string): void {
  let timer: number | undefined
  let lastY = 0
  /*
   * 恢复过程中要把记录关掉。
   *
   * 恢复本身会派发 scroll 事件 —— 从 0 滚到 4000 的途中会经过 2761 之类的
   * 中间值，不关掉就会把自己刚恢复的位置改成中间值，下次返回又不对了。
   */
  let restoring = false

  function onScroll(): void {
    if (restoring) return
    lastY = window.scrollY
    window.clearTimeout(timer)
    timer = window.setTimeout(() => {
      timer = undefined
      if (!restoring) memory.set(key, lastY)
    }, SETTLE_MS)
  }

  onMounted(() => {
    const saved = memory.get(key)
    if (saved && saved > 0) {
      restoring = true
      /*
       * 最多等 60 帧（约 1 秒）等文档长够高再滚。
       * 等不到就放弃 —— 用户宁可看到顶部，也不要页面在他看着的时候
       * 突然自己跳一下。
       */
      let tries = 0
      const settle = (): void => {
        const enough = document.documentElement.scrollHeight >= saved + window.innerHeight
        if (enough || tries > 60) {
          if (enough) window.scrollTo({ top: saved })
          // 让这一帧的 scroll 事件先过去，再恢复记账
          requestAnimationFrame(() => {
            restoring = false
          })
          return
        }
        tries++
        requestAnimationFrame(settle)
      }
      requestAnimationFrame(settle)
    }
    window.addEventListener('scroll', onScroll, { passive: true })
  })

  onBeforeUnmount(() => {
    window.clearTimeout(timer)
    window.removeEventListener('scroll', onScroll)
  })
}
