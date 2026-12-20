/**
 * 转盘「这一转」的状态存取（1.16.0，C2，1.16.1 修正）。
 *
 * ## 问题
 *
 * 转盘转出结果后，用户点「就吃这个！去买菜」跳到 `/list`，办完事先后按返回 ——
 * 结果卡没了，「再转一次」按钮也没了，页面退回「点 GO 开始」的初始态，
 * 好像从来没转过。用户原话是「转出来的结果，去买菜回来后没了」。
 *
 * 根因是这些都是 `WheelPage` 里的 `ref`：`resultDish`、`hasSpun`、
 * `wheelDishes`、以及 `WheelCanvas` 内部的 `rotation`。`App.vue` 的
 * `<component :key="route.path">` 在路径一变就整页重挂载，`ref` 全部归零。
 *
 * ## 为什么不改成 keep-alive
 *
 * keep-alive 会保留**整个页面**，包括筛选抽屉的开合、输入框、滚动位置 ——
 * 这个页面不需要那么重的东西，而且缓存一个带 canvas 动画的页面，
 * 回来时还要处理「动画停在半路」的情况。这里要救的只是**这一次转动**，
 * 所以只存这一次转动需要的那几个值。
 *
 * ## 为什么不用 sessionStorage
 *
 * 虽然 `ShoppingPage` 用 query 存过「要展开哪条」（理由是刷新也要活），
 * 这里的情况不同：这是**从买菜页返回**才需要还原的临时状态，
 * 刷新页面时转盘回到空白反而是对的（用户重开 App，凭什么还欠他一个结果）。
 * 存内存即可，刷新即清空。
 *
 * ## 为什么不是放回 WheelPage 里的模块级变量
 *
 * 那样 `WheelPage` 既是消费者又是持有者，逻辑看着短，但**下一次要加
 * 一个还原点（比如详情页返回）就得再往里塞一份**。放进 pinia store 之后，
 * 存/取的判据（哪些值、什么条件下作废）只有一份，谁都能调。
 */
import { defineStore } from 'pinia'
import { ref } from 'vue'
import type { Dish } from '@/types'

/**
 * 一次转动的快照：够把盘面和结果卡**还原成离开时的样子**。
 *
 * `rotation` 必须存：盘面 12 格顺序一旦固定，指针停在哪个角就决定了
 * 用户看到哪一格。只还原 `resultDish` 而不还原角度，会出现
 * 「卡片写着宫保鸡丁、盘面指针却指着麻婆豆腐」—— 比不还原更糟。
 */
export interface SpinSnapshot {
  /** 盘面上的 12 道菜（按扇区顺序）。 */
  dishes: Dish[]
  /*
   * 不存「停在第几格」：它和 `rotation` 一一对应（格数固定、角度已存），
   * 两处都存就成了同一件事的两个答案，某天盘面被重排就会对不上。
   * 指针位置一律以 rotation 为准。
   */
  /** 画布累计角度。 */
  rotation: number
  /** 结果卡上那道菜；没有结果卡时为 null。 */
  result: Dish | null
}

export const useWheelStore = defineStore('wheel', () => {
  /**
   * 上一次离开转盘页时的快照。`null` = 没有可还原的转动。
   *
   * 只在**离开页面**时写、**挂载**时读并消费一次（读后即清），
   * 所以它不会变成一份跟着用户到处跑的老状态。
   */
  const snapshot = ref<SpinSnapshot | null>(null)

  function remember(next: SpinSnapshot): void {
    // 盘面是空的（候选池一道都没有）就没什么可还原的
    snapshot.value = next.dishes.length ? next : null
  }

  /** 取走快照并立刻清空 —— 一个快照只能还原一次。 */
  function take(): SpinSnapshot | null {
    const value = snapshot.value
    snapshot.value = null
    return value
  }

  /** 候选池换了：旧快照作废。 */
  function clear(): void {
    snapshot.value = null
  }

  return { snapshot, remember, take, clear }
})
