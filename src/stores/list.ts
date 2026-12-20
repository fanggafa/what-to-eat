import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import type { MealTime, PlanCheck, PlanEntry } from '@/types'
import { MEAL_ORDER } from '@/types'
import * as db from '@/db'
import { classifyPrep, type PrepUsage, type ShoppingItem } from '@/utils/shopping'

/** 清单里的一道菜：便签条目 + 它自己的食材（带勾选态、带用途）。 */
export interface PlanGroup {
  plan: PlanEntry
  items: Array<ShoppingItem & { checked: boolean; usage: PrepUsage }>
  /** 按用途分好桶的项。桶内保持 prep 原始顺序。 */
  buckets: Record<PrepUsage, Array<ShoppingItem & { checked: boolean; usage: PrepUsage }>>
  /** 要买的项数（不含调料） */
  needCount: number
  /** 已买好的要买项数 */
  doneCount: number
}

export const useListStore = defineStore('list', () => {
  const plans = ref<PlanEntry[]>([])
  /** 勾选状态，键是 `${planId}::${itemName}` */
  const checks = ref<Record<string, boolean>>({})
  const loaded = ref(false)

  /**
   * 便签列表，按记下的时间倒序。
   *
   * 倒序而不是正序：最近一次的打算最可能还用得上，昨天的多半已经做完了。
   * 用 `createdAt` 排而不是数组顺序，是因为 IndexedDB 的 getAll 不保证顺序，
   * 而删除后重加也不该跳到最后 —— 时间才是它的身份。
   */
  const sortedPlans = computed(() =>
    [...plans.value].sort((a, b) => b.createdAt - a.createdAt),
  )

  async function load(force = false): Promise<void> {
    if (loaded.value && !force) return
    const [p, c] = await Promise.all([db.getAllPlans(), db.getAllChecks()])
    plans.value = p
    checks.value = Object.fromEntries(c.map((x) => [x.id, x.checked]))
    loaded.value = true
  }

  /** 勾选状态的键。同一种食材在两道菜里是两个键 —— 这就是「不合并」。 */
  function checkId(planId: string, itemName: string): string {
    return `${planId}::${itemName}`
  }

  /**
   * 按菜分组算出采购清单。
   *
   * 为什么不合并同名食材：用户明确要求「食材不合并……按菜分组」。
   * 合并看起来省事，实际会出事 —— 宫保鸡丁要花生米、鱼香肉丝也要花生米，
   * 合并成一行后勾掉它，两边的进度就一起跳了；而它们本来是**两笔**采购
   * （宫保的 80 克和鱼香的 30 克可能分两次买）。分开记，勾哪边是哪边。
   */
  const groups = computed<PlanGroup[]>(() =>
    sortedPlans.value.map((plan) => {
      /*
       * 用和详情页**同一个**分类器：`classifyPrep`。
       *
       * 这里用 `classifyPrep` 而不是 `groupPrep` 是有意的 —— 后者会把
       * 「香菜和葱花」这种复合行去重成一条（详情页不能显示两遍），
       * 但买菜**两样都得买**，去重就少买一样。分类规则共用，去重各自决定。
       */
      const items = classifyPrep(plan.prep, plan.ingredientTags ?? []).map((item) => ({
        ...item,
        /*
         * 勾选态 = 有记录就按记录，没记录就看它是不是那三样常备品。
         *
         * 默认勾选的**只有盐 / 食用油 / 生抽**（`item.staple`），不是全部调料。
         * 用户原话：「不是所有调料都默认勾选，我只说了盐油生抽是默认勾选」。
         * 所以火锅底料、冬阴功酱、沙茶酱这些默认是**要买**的 ——
         * 做冬阴功汤当然得去买冬阴功酱，默认打勾等于让人空手回家。
         *
         * 用户点一下会显式记成 `false` / `true`，从那以后以记录为准。
         * 这个初值只在这里算一次，页面上不要再自己判断一遍，
         * 否则两处口径迟早会不一样。
         */
        checked: checks.value[checkId(plan.id, item.name)] ?? item.staple,
      }))
      /*
       * 进度只统计「要买」的项。
       *
       * 「要买」= 不是那三样常备品。**不能**用 `usage !== 'pantry'` 来算 ——
       * 调料里除了盐 / 油 / 生抽，其余（底料、酱料、香料）都得买，
       * 排除掉的话进度条会漏算一半，而且那些东西永远不会出现在清单上。
       */
      const need = items.filter((i) => !i.staple)
      return {
        plan,
        items,
        buckets: {
          main: items.filter((i) => i.usage === 'main'),
          side: items.filter((i) => i.usage === 'side'),
          pantry: items.filter((i) => i.usage === 'pantry'),
          other: items.filter((i) => i.usage === 'other'),
        },
        needCount: need.length,
        doneCount: need.filter((i) => i.checked).length,
      }
    }),
  )

  /** 所有分组加起来还剩几样要买 —— 底部汇总条读它。 */
  const remaining = computed(() =>
    groups.value.reduce((sum, g) => sum + (g.needCount - g.doneCount), 0),
  )

  /** 已记下的菜数。 */
  const planCount = computed(() => plans.value.length)

  /**
   * 记一道菜。
   *
   * `prep` 原样存快照，不存引用 —— 理由见 `PlanEntry` 的注释。
   *
   * ## 去重只针对「同一道菜 + 同一餐」（1.16.0，C5）
   *
   * 早先这里写的是「同一道菜可以记多次（中午和晚上都想吃），所以不做去重」。
   * 前半句对，结论错了一个层次：
   *
   *   - 不同餐次 —— 中午想吃、晚上也想吃，**该记两条**，各进各的桶；
   *   - 同一餐次 —— 同一道菜在「午餐」里出现两次，买菜页就会把
   *     番茄、鸡蛋各列两遍，用户得勾两次才划得掉。两条记录长得**一模一样**，
   *     连时间都一样（前后几百毫秒），屏幕上没有任何东西能告诉你
   *     「这是刚刚重复记的」还是「我确实记了两顿」。
   *
   * 所以去重的判据是 `(dishId, meal)` 这一对，不是 `dishId` 单列。
   * 命中时直接返回已有那条，调用方照常拿到一个 plan id（可以继续
   * 跳 `/list?open=`），按钮照常变「已记下」—— 对用户来说，
   * 「我记过了」和「我刚刚又记了一次」的区别本来也不该有。
   */
  async function addPlan(
    dish: { id: string; name: string; prep: string; ingredientTags?: string[] },
    meal: MealTime,
  ): Promise<PlanEntry> {
    /*
     * 同一个 (菜, 餐) 已经记过：把那条还回去，不写库。
     *
     * 注意这里**不 load**：没有任何写入，盘面没变，多读一次库纯属浪费。
     */
    const dup = plans.value.find((p) => p.dishId === dish.id && p.meal === meal)
    if (dup) return dup

    const plan: PlanEntry = {
      /*
       * id 用「时间戳 + 随机后缀」而不是自增：
       * 自增要读一遍最大值，两次快速点击会拿到同一个号，
       * 而 IndexedDB 的 put 遇到同 id 是**覆盖**，第二条会把第一条顶掉。
       * 时间戳保证单调，随机后缀兜住同毫秒内的连点。
       */
      id: `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
      dishId: dish.id,
      name: dish.name,
      prep: dish.prep,
      /*
       * 必须**深拷贝**成普通数组，不能直接把 `dish.ingredientTags` 存进去。
       *
       * 传进来的 `dish` 是 Vue 的响应式对象，它的数组字段是 Proxy。
       * IndexedDB 用结构化克隆算法写盘，Proxy 不可克隆，会直接抛
       * `DataCloneError: [object Object] could not be cloned` ——
       * 而这在转盘页被 `catch` 吞成一句「记录失败，请重试」，看不到真因。
       * `[...]` 展开就得到一个干净的普通数组。
       */
      ingredientTags: dish.ingredientTags ? [...dish.ingredientTags] : undefined,
      meal,
      createdAt: Date.now(),
    }
    await db.putPlan(plan)
    await load(true)
    return plan
  }

  async function removePlan(id: string): Promise<void> {
    await db.deletePlan(id)
    await load(true)
  }

  /**
   * 一次删掉多条（1.15.1 批次管理用）。
   *
   * 和逐条调 `removePlan` 的区别只有一处：**只在最后重新加载一次**。
   * 逐条调会把整张表读回来 N 遍，删 30 条就是 30 次全表读；
   * 而更重要的是删到一半时的中间态（删了 5 条、还剩 25 条）会各渲染一遍，
   * 列表在那一秒里反复缩短。
   *
   * 用 `Promise.all` 并发写而不是串行：这几条之间没有任何依赖，
   * 而串行删 30 条在慢设备上能有几百毫秒的空白等待。
   *
   * 不做「一条都删不掉就报错」的原子性 —— 单条 put/delete 各自是原子的，
   * 真要卡在中间（极少见），`load(true)` 会把真实结果读回来，
   * 列表和数据库仍然一致，只是没删干净。这比假装事务安全更诚实。
   */
  async function removePlans(ids: readonly string[]): Promise<void> {
    if (!ids.length) return
    await Promise.all(ids.map((id) => db.deletePlan(id)))
    await load(true)
  }

  /**
   * 切换某项的买入状态。常备品也可以点 —— 用户可能正好盐用完了。
   *
   * `current` 由调用方给出「现在显示的是什么」，而不是这里查 `checks`：
   * 盐 / 油 / 生抽在没有任何记录时的显示态是 `true`（家里有），
   * 如果这里按 `checks[id] === true` 取反，第一次点会算出 `true → false`，
   * 看着对，其实是把「没记录」当成了「已勾」而蒙对的。
   * 让页面把当前显示态传进来，两边就永远同源。
   */
  async function toggleItem(planId: string, itemName: string, current: boolean): Promise<void> {
    const id = checkId(planId, itemName)
    const next = !current
    checks.value = { ...checks.value, [id]: next }
    await db.putCheck({
      id,
      planId,
      itemName,
      checked: next,
      updatedAt: Date.now(),
    } satisfies PlanCheck)
  }

  /**
   * 把一条便签的勾选全部重置。
   *
   * 只清这一条，不动别的 —— 用户可能刚买完宫保鸡丁，鱼香肉丝还没买。
   */
  async function resetPlan(id: string): Promise<void> {
    await db.clearChecksOfPlan(id)
    await load(true)
  }

  /** 按餐次分组（便签区用）。空餐次不显示。 */
  const byMeal = computed(() => {
    const buckets = new Map<MealTime, PlanEntry[]>()
    for (const plan of sortedPlans.value) {
      const list = buckets.get(plan.meal) ?? []
      list.push(plan)
      buckets.set(plan.meal, list)
    }
    return MEAL_ORDER.filter((m) => buckets.has(m)).map((m) => ({
      meal: m,
      plans: buckets.get(m)!,
    }))
  })

  return {
    plans,
    checks,
    loaded,
    sortedPlans,
    groups,
    remaining,
    planCount,
    byMeal,
    load,
    addPlan,
    removePlan,
    removePlans,
    toggleItem,
    resetPlan,
  }
})
