import { useDishStore, useUiStore } from '@/stores'
import type { Dish } from '@/types'

/**
 * 菜品上的两个动作：启用 / 停用、收藏 / 取消收藏。
 *
 * ## 为什么要有这个文件
 *
 * 这两件事一开始在各页面各写了一遍。1.9.4 加「结果卡上也能停用」时，
 * `WheelPage` 里又是一份几乎逐字复制 `RecipesPage` 的实现 —— 用户当场指出来：
 * 「所有功能做成组件复用最好，不要一个页面一个逻辑，一套代码的」。
 *
 * 当时「启用 / 停用」这套逻辑散在 **4 处**（菜谱页、菜谱详情页、转盘结果卡、
 * 以及即将要写的第 4 个入口），收藏散在 **3 处**，每处都自带一份 toast 文案
 * 和一份「改完要不要回填」的判断。改一句提示语要改四个文件，
 * 漏一个就会出现「菜谱页说『不会出现在转盘里』、结果卡只说『已停用』」这种不一致。
 *
 * 现在收成一处。页面只负责「什么时候调」，不负责「调完说什么」。
 *
 * ## 刻意收进来的三件事
 *
 * 1. **toast 文案**。文案不是视图的一部分 —— 「停用的后果是不再被抽到」
 *    这件事由数据和业务决定，不该由碰巧渲染它的那个页面决定。
 * 2. **回填快照**。转盘把开转那一刻的菜品存进 `wheelDishes`，那是**快照**，
 *    store 里换了新对象它不会跟着变，按钮点了就像没反应。
 *    回填逻辑放这儿，调用方拿返回值即可，不用各自再写一遍 `findIndex`。
 * 3. **失败兜底**。写库失败时给一句人能看懂的话，而不是让按钮静默不动。
 *
 * ## 不放进来的
 *
 * 位置、尺寸、图标、是否深色 —— 那些是视图，归组件。
 */
export function useDishActions() {
  const dishStore = useDishStore()
  const ui = useUiStore()

  /**
   * 切启用状态，返回**最新的菜品对象**（不是布尔）。
   *
   * 返回对象而不是 `void` 是有原因的：调用方手里那份 `dish` 已经过期了，
   * 它需要把新对象塞回去才能让界面跟着变。返回 `Dish` 让这件事变成一个
   * 表达式（`dish.value = await toggleEnabled(d)`），不用每处再查一次 store。
   *
   * 参数是**目标状态**而不是「切一下」：两段式开关的语义就是
   * 「我要它变成启用 / 停用」，传入目标值比宿主自己取反更不容易错
   * （点得快两下时，取反会连错两次，传目标值不会）。
   */
  async function setEnabled(dish: Dish, enabled: boolean): Promise<Dish> {
    if (dish.isEnabled === enabled) return dish
    try {
      await dishStore.toggle(dish.id, enabled)
    } catch {
      ui.showToast('操作失败，请重试')
      return dish
    }
    // store 里已经是新对象了，取回来给调用方
    const fresh = dishStore.byId(dish.id) ?? dish
    /*
     * 文案要说后果，不能只说「已停用」—— 用户会问「停了会怎样」。
     *
     * 1.14.3 起按钮是心形（红心 = 爱吃 / 灰心 = 不爱吃），所以这里也换成
     * 同一套说法。但「不会出现在转盘里」这半句一个字都不能少：
     * 那才是这个操作的真实后果，e2e 也盯着它。
     */
    ui.showToast(
      fresh.isEnabled
        ? `爱吃「${fresh.name}」，转盘又转得到它了`
        : `不爱吃「${fresh.name}」，不会出现在转盘里`,
    )
    return fresh
  }

  /** 切到「停用 / 启用」的相反状态（不给目标值时用） */
  async function toggleEnabled(dish: Dish): Promise<Dish> {
    return setEnabled(dish, !dish.isEnabled)
  }

  /**
   * 切收藏。
   *
   * 默认**只收藏、不取消** —— 列表卡和转盘结果卡上，
   * 星星挨着「就吃这个」「看做法」，误触一下就把攒的收藏清了，
   * 而且列表里看不出刚取消的是哪道。
   *
   * 1.9.8 起菜谱页和详情页都开 `removable`：用户原话
   * 「这里就是菜谱页了，这里和详情应该都可以取消收藏」。
   * 菜谱页的星星本来就带菜名（`取消收藏红烧肉`），
   * 而且那一行下方就写着菜名 —— 取消后立刻能对上刚点的是哪道，
   * 当初「看不出取消的是哪道」这个顾虑在菜谱页不成立。
   *
   * 仍然不加 `removable` 的只剩转盘结果卡：那道菜是转盘刚抽出来的，
   * 用户此刻的意图通常是「吃掉它」或「别再抽到它」，取消收藏是第三种意图，
   * 混在一个 34px 的圆里不合适。
   *
   * ## 收藏会顺手点亮红心（1.14.3）
   *
   * 用户原话：「是收藏变金星，收藏不就代表喜欢，所以红心也跟着啊」。
   *
   * 星和心本来是两根轴（收藏 / 爱吃），但在用户脑子里它们是**一件事**：
   * 点了收藏就是「我喜欢这道」，旁边那颗心还灰着就自相矛盾 ——
   * 同一张卡上金星配灰心，读起来像「收藏了但不喜欢」。
   *
   * 所以收藏成功、且当前是灰心时，顺手标成爱吃。三条边界：
   *   - **只单向**：取消收藏**不**把红心改回去 —— 「不想收藏了」和「不爱吃了」
   *     是两件事，而且取消收藏往往是清理列表，不该顺手改掉口味偏好；
   *   - 只在新收藏时触发（原本已收藏的走上面的早退分支）；
   *   - 写库失败时整个操作回落到「收藏失败」，不留半截状态。
   */
  async function toggleFavorite(dish: Dish, opts: { removable?: boolean } = {}): Promise<Dish> {
    if (dish.isFavorite && !opts.removable) {
      ui.showToast('已经收藏过了，去菜谱页可以取消')
      return dish
    }
    // 是否顺带点亮了红心，决定最后说哪句话
    let alsoLiked = false
    try {
      await dishStore.toggleFavorite(dish.id)
      const after = dishStore.byId(dish.id)
      // 刚收藏 + 现在是灰心 → 点亮。取消收藏（isFavorite 为 false）不碰。
      if (after?.isFavorite && !after.isEnabled) {
        await dishStore.toggle(dish.id, true)
        alsoLiked = true
      }
    } catch {
      ui.showToast('收藏失败，请重试')
      return dish
    }
    const fresh = dishStore.byId(dish.id) ?? dish
    // 取消（只有 removable 时会发生）说「已取消收藏」，加收藏说菜名
    ui.showToast(
      !fresh.isFavorite
        ? `已取消收藏「${fresh.name}」`
        : alsoLiked
          ? `已收藏「${fresh.name}」，红心也点亮了`
          : `已收藏「${fresh.name}」`,
    )
    return fresh
  }

  return { setEnabled, toggleEnabled, toggleFavorite }
}
