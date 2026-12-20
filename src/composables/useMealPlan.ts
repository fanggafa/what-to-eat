import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { MEAL_ORDER, type MealTime } from '@/types'
import { useListStore } from '@/stores/list'
import { useUiStore } from '@/stores'

/**
 * 纯按时钟猜一个餐次。**这只是兜底**，正常情况下走 `recommendMeal`。
 *
 * 边界取 10 / 15 / 21 点：早餐到十点、午餐到三点、晚餐到九点。
 * 这四个数是「多数人还在吃这一顿」的粗分界，不需要更精确 ——
 * 猜错也只是便签落在隔壁分组，食材一模一样。
 */
export function mealByClock(now = new Date()): MealTime {
  const h = now.getHours()
  if (h < 10) return 'breakfast'
  if (h < 15) return 'lunch'
  if (h < 21) return 'dinner'
  return 'snack'
}

/**
 * 「记到哪一餐」的默认值：**先看这道菜适合哪一餐，再看现在几点**。
 *
 * 用户原话：「餐断要根据菜谱有个默认高亮推荐，优化」。
 *
 * ## 原来为什么是错的
 *
 * 原来只有 `mealByClock()` 一个信号源 —— 纯按当前时钟猜，完全不看抽到的是
 * 哪道菜。实测这个错得很实在：
 *
 * 一天里 21:00 之后打开结果卡，默认高亮的是**夜宵**，而全库 **888 道菜里
 * 没有一道标了夜宵**（`mealTimes` 分布：午餐+晚餐 576、早餐+午餐 174、
 * 早餐 47、晚餐 37、早餐+晚餐 34、三餐 17、午餐 3 —— 夜宵 **0** 道）。
 * 也就是说晚间打开这张卡，默认选中的那一格**必然是一道菜都不对的**，
 * 用户每次都得自己改一下才敢点「记下来」。
 *
 * 白天也不准：抽到「水果燕麦酸奶杯」（只有早餐）却在下午三点看到
 * 默认高亮「午餐」，点下去就记进了午餐便签。
 *
 * ## 现在的顺序
 *
 * 1. 这道菜**没标餐次**（用户自建菜没填）→ 按时钟猜，也就是原行为。
 * 2. 当前时段正好在菜标里 → 就用它。
 * 3. 否则在菜标里取**离当前时段最近的那一顿**：把四餐排成一条时间线，
 *    取当前时段之前最近的一顿；如果菜标全在之后（比如下午抽到只有晚餐的菜），
 *    取最早的那一顿。
 *
 * 第 3 条是关键，一开始写成「取菜标的第一个」是错的：晚上九点抽到
 * 「午餐+晚餐」的菜，会因为数组里午餐在前而默认到**午餐**，
 * 明明晚餐离得更近。也不能用 `mealTimes` 里存的原顺序 —— 那只是写入时的
 * 偶然结果，同一个组合可能存成 `['dinner','lunch']` 也可能反过来，
 * 两道一样的菜会给出不同的默认值。
 *
 * 不做「按菜过滤掉不合适的格子」：四个餐次整整齐齐排着才好读，
 * 少一格会让这一行忽长忽短（而且用户可能就想把它记到夜宵）。
 * 推荐是**高亮**，不是**限制**。
 */
export function recommendMeal(
  dish: { mealTimes?: MealTime[] } | null | undefined,
  now = new Date(),
): MealTime {
  const clock = mealByClock(now)
  const marked = dish?.mealTimes ?? []
  if (!marked.length) return clock
  if (marked.includes(clock)) return clock

  const at = MEAL_ORDER.indexOf(clock)
  // 时间线顺序取 `MEAL_ORDER`（早 → 午 → 晚 → 夜宵），不是 `mealTimes` 的存储顺序
  const inOrder = MEAL_ORDER.filter((m) => marked.includes(m))
  if (!inOrder.length) return clock

  // 当前时段之前最近的一顿；全在之后就用最早的一顿
  const before = inOrder.filter((m) => MEAL_ORDER.indexOf(m) <= at)
  return before.length ? before[before.length - 1] : inOrder[0]
}

/**
 * 记一道菜要的字段。`PlanEntry` 只存快照，不需要整条 `Dish`。
 *
 * 故意写成结构类型而不是 `Pick<Dish, ...>`：这里只关心「有没有这几样」，
 * 不关心调用方传的是完整 `Dish` 还是别的东西。
 */
export type PlanTarget = {
  id: string
  name: string
  prep: string
  ingredientTags?: string[]
  mealTimes?: MealTime[]
}

/** 可选的餐次顺序，模板里 v-for 用。 */
export const MEAL_PICKERS = MEAL_ORDER

/**
 * 「记到买菜清单」这一整套动作，'转盘结果卡' 和 '菜谱详情页' 共用。
 *
 * ## 为什么抽出来（1.15.0）
 *
 * 用户在这一版开场说的是「使用逻辑上有很多问题，帮我优化」。
 * 其中一条是实测出来的：**菜谱详情页根本没法把一道菜变成采购清单** ——
 * 全仓 `addPlan` 只有转盘页一处在调。也就是说，用户翻菜谱看到一道想做的菜，
 * 唯一能买菜的办法是回到转盘，让机器替他重新抽一次，抽到才算数。
 * 转盘是「帮我决定」，它不该是唯一的入口。
 *
 * 详情页要加这个按钮时，面临两条路：
 *   ① 把转盘页那套（餐次推荐 + 写库 + 防连点 + 跳 `/list?open=`）抄一遍；
 *   ② 抽出来两边共用。
 * 按用户反复说过的「功能或者 ui 是一样的，尽量使用一套逻辑代码完成」，
 * 只有 ② 是对的。抄一遍的后果不是「多几行」，而是**两份会漂**：
 * 餐次推荐规则一改，转盘上猜得准、详情页还按老规则猜。
 *
 * ## 为什么不是组件而是 composable
 *
 * 两处的**样子**不一样：转盘是一整行四个餐次胶囊 + 一个大按钮（浮在深色卡上），
 * 详情页是页面底部一块白卡（和「删除这道菜」同一个位置层级）。
 * 抽成一个 `.vue` 组件就得塞一堆 `variant` prop 进去，两边都变糊；
 * 而真正重复的是**行为**（推荐哪一餐、怎么记、记完去哪），不是外观。
 * 所以这里只抽行为，外观各留各的。
 *
 * ## `options.to`：记完去哪
 *
 * 转盘页是「决定完了，顺势去买菜」，所以记完**跳过去**（1.14.3 的一条龙）。
 * 详情页是「我在翻菜谱，先存下来」，跳走会打断他继续翻 —— 所以详情页传
 * `null`，只记下 + 弹 toast，留在原地。这个差别由调用方决定，不由这里假设。
 */
export function useMealPlan(target: () => PlanTarget | null | undefined) {
  const listStore = useListStore()
  const ui = useUiStore()
  const router = useRouter()

  /** 当前选中的餐次。切换目标菜时要跟着重算，见 `resetMeal`。 */
  const pickedMeal = ref<MealTime>(mealByClock())
  /** 记下的那条便签 id；非空表示「已记下」，按钮该变灰挡第二下。 */
  const savedPlanId = ref<string | null>(null)
  const saving = ref(false)

  /** 这道菜的推荐餐次（只读，给模板做「推荐」标记用）。 */
  const recommendedMeal = computed(() => recommendMeal(target()))

  /**
   * 换了一道菜：清掉上一条的「已记下」，餐次落到**这道菜**的推荐值。
   *
   * 不重置的话会留上一道菜的选中格 —— 上一道标了早餐、这一道只有晚餐，
   * 高亮还停在早餐上，点下去就记错了餐。
   */
  function resetMeal(): void {
    savedPlanId.value = null
    pickedMeal.value = recommendMeal(target())
  }

  function pickMeal(meal: MealTime): void {
    pickedMeal.value = meal
  }

  /**
   * 记下这道菜。
   *
   * `options.to` 决定记完的去向：
   *   - `'/list'`（默认）：跳过去，并带上 `?open=<planId>` 展开刚记的那条；
   *   - `null`：留在原地，只弹 toast。
   *
   * 返回记下的便签 id；失败或已记过返回 `''`。
   *
   * ## 顺序为什么重要（沿用转盘页 1.14.3 的写法）
   *
   * 先置 `savedPlanId`（按钮立刻变成不可点的「已记下」，
   * 挡住跳转前那几帧里的第二下），再跳页。反过来的话，按钮还是实心态，
   * 连点两下会记进两条 —— `addPlan` 是刻意不去重的（中午晚上都想吃），
   * 挡不住重复。
   */
  async function saveToList(options: { to?: string | null; meal?: MealTime } = {}): Promise<string> {
    const dish = target()
    if (!dish || savedPlanId.value || saving.value) return ''
    saving.value = true
    const meal = options.meal ?? pickedMeal.value
    let planId = ''
    try {
      const plan = await listStore.addPlan(
        {
          id: dish.id,
          name: dish.name,
          prep: dish.prep,
          ingredientTags: dish.ingredientTags,
        },
        meal,
      )
      planId = plan.id
      savedPlanId.value = plan.id
    } catch {
      ui.showToast('记录失败，请重试')
      return ''
    } finally {
      saving.value = false
    }

    const to = options.to === undefined ? '/list' : options.to
    if (to === null) {
      ui.showToast(`已记到${MEAL_LABEL_TEXT[meal]}清单`)
      return planId
    }
    /*
     * 用 `router.push` 而不是 `replace`：买菜页是底部导航上的正式一页，
     * 从它返回应该回到来处（用户刚做的那个决定），而不是跳过它。
     *
     * `?open=` 只带一个 plan id，买菜页解析完就把它当作「要展开的那条」；
     * 具体怎么用见 `ShoppingPage` 的 `focusPlanId`。
     */
    await router.push({ path: to, query: { open: planId } })
    return planId
  }

  return {
    pickedMeal,
    savedPlanId,
    saving,
    recommendedMeal,
    resetMeal,
    pickMeal,
    saveToList,
  }
}

/** toast 里用的餐次名。短一点，读起来像人话（「已记到晚餐清单」）。 */
const MEAL_LABEL_TEXT: Record<MealTime, string> = {
  breakfast: '早餐',
  lunch: '午餐',
  dinner: '晚餐',
  snack: '夜宵',
}
