<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { storeToRefs } from 'pinia'
import { useRouter } from 'vue-router'
import WheelCanvas from '@/components/WheelCanvas.vue'
import FilterBar from '@/components/FilterBar.vue'
import FilterDrawer from '@/components/FilterDrawer.vue'
import DishActions from '@/components/DishActions.vue'
import DishCard from '@/components/DishCard.vue'
import PageHead from '@/components/PageHead.vue'
import EmptyState from '@/components/EmptyState.vue'
import ChevronIcon from '@/components/ChevronIcon.vue'
import CloseIcon from '@/components/CloseIcon.vue'
import FavoriteToggle from '@/components/FavoriteToggle.vue'
import { useDishStore, useUiStore } from '@/stores'
import { useListStore } from '@/stores/list'
import {
  MEAL_LABELS,
  MEAL_ORDER,
  type Dish,
  type MealTime,
  type WheelFilters,
} from '@/types'
import { pickRandom, shuffle } from '@/utils/common'
import { dishIcon } from '@/utils/dish-icon'

const router = useRouter()
const dishStore = useDishStore()
const listStore = useListStore()

const ui = useUiStore()

// 构建期常量，与「我的」页用的是同一个值（vite.config.ts 的 define 注入）。
const version = __APP_VERSION__

const wheelRef = ref<InstanceType<typeof WheelCanvas> | null>(null)
const filters = ref<WheelFilters>({ mealTime: '', flavors: [], categories: [] })
const drawerVisible = ref(false)
const wheelDishes = ref<Dish[]>([])
const resultDish = ref<Dish | null>(null)
const spinning = ref(false)
const size = ref(300)

/*
 * 转过一次没有。
 *
 * 「再转一次」按钮早先是跟着 resultDish 挂的：结果卡一收起，按钮跟着消失，
 * 页面退回「点 GO 开始」的初始态 —— 可转盘明明已经停在一个扇区上了，
 * 用户想再转就得去点盘心的 GO，很别扭。现在转盘转过一次就常驻这个按钮。
 */
const hasSpun = ref(false)

const wheelNames = computed(() => wheelDishes.value.map((d) => d.name))
const candidates = computed(() => dishStore.filter(filters.value))

/**
 * 只看收藏：把候选池收窄到「我的收藏」里。
 *
 * 为什么是个独立开关，而不是塞进筛选抽屉：
 * 抽屉里那三个维度（时段 / 口味 / 分类）都是「这道菜是什么」，
 * 叠起来越筛越窄；而「只看收藏」是**换一个池子**——用户的原话是
 * 「可以直接从收藏的菜谱中抽一个」，说的是「我不在乎别的菜了，
 * 就在我攒下的这些里挑」。这种「一键换池」的操作埋在抽屉里要点两次，
 * 放在筛选条旁边一次就到。
 *
 * 它和三个维度是**与**关系：先按收藏收窄，再在收藏里按口味/分类筛。
 * 顺序反过来的结果一样，但语义上「池子」先于「条件」。
 */
const onlyFavorite = ref(false)

/** 收藏池里按三维筛选后的结果；`onlyFavorite` 关掉时就是全部候选。 */
const poolDishes = computed(() =>
  onlyFavorite.value ? candidates.value.filter((d) => d.isFavorite) : candidates.value,
)

/* 收藏数读 store 的 getter（菜谱页、我的页读的是同一个），不在本页重算。 */
const { favoriteCount } = storeToRefs(dishStore)

/*
 * 原先这里有一段 `filterChips` / `hasFilter`，把筛选条件拼成一行字给
 * 旧的手写筛选条用。筛选条抽成 `FilterBar.vue` 之后，那行字的拼法跟着
 * 组件走了（它才是渲染这一段的地方），这里就不用再算一遍 ——
 * 同一段拼装逻辑留两份，就是下一个「改一处另一处歪」。
 */

/**
 * 转盘底下那行池子说明。
 *
 * 「全部」三个字只在真用了全部时才成立。开着「只看收藏」时池子可能只剩 4 道，
 * 还写「从全部 4 道候选中」就是把 4 说成了全部，读起来是错的 ——
 * 所以按来源分两种说法：收藏里就说「收藏的」，否则说「全部」。
 *
 * 三维筛选（口味/分类/时段）不改这句话：那句「全部」指的是
 * 「没有被收藏开关额外收窄的那个大盘子」，筛选条件已经在筛选条上写着了。
 *
 * 措辞只说事实（从 N 道里随机抽一道），不写「真正随机抽取」——
 * 「真正」是自己的产品夸自己可信，用户并不怀疑这一点，
 * 写了反而像在辩解什么。
 */
const poolTip = computed(() => {
  const n = poolDishes.value.length
  return onlyFavorite.value
    ? `从收藏的 ${n} 道里随机抽一道`
    : `从全部 ${n} 道里随机抽一道`
})

function resize(): void {
  /*
   * 转盘直径 = min(可用宽度, 可用高度)，两个方向都要算。
   *
   * 早先是 byHeight = innerHeight * 0.46 这种拍脑袋的比例，问题是它跟真实
   * 剩余空间无关：标题 78 + 筛选条 44 + 提示 18 + 导航 58 加起来已经吃掉
   * 快 200px，0.46 的比例再乘上去就顶穿了可视区（图一的溢出）。
   *
   * 现在改成从整屏里逐项扣掉固定开销，剩下的才是转盘能用的高度：
   *   CHROME = 导航 + 页面上下内边距 + 标题 + 筛选条 + 候选提示 + 转盘提示
   * 这样换机型、改字号、增删一行文案都不用重新调魔数。
   *
   * 结果卡已经是浮层（Teleport 到 body 的弹窗），不再占页面高度，
   * 所以这里不用再为它预留 —— 转盘从第一转到第 N 转都是同一个直径。
   */
  const CHROME = 58 + 32 + 78 + 44 + 26 + 24 // ≈ 262px
  const byWidth = window.innerWidth - 56
  const byHeight = window.innerHeight - CHROME
  size.value = Math.round(Math.min(360, Math.max(200, Math.min(byWidth, byHeight))))
}

/**
 * 预填盘面。
 *
 * `wheelDishes` 早先只在 `spinNow()` 里赋值，于是首屏的转盘是一张白盘 ——
 * 没有扇区、没有字，只有一个 GO 孤零零地悬在中间。用户看到的第一眼不是
 * 「一个转盘」，而是「一个圆」，下面还得配一句「点中间的 GO 开始」来救场。
 *
 * 现在挂载时先随机摆 12 格进去：进来就是一只摆满了菜的转盘，一眼看懂
 * 这东西是干什么的。点 GO 时再重新洗一次牌 —— 每次转仍然是真随机，
 * 预填的这一盘只是「待转的初始状态」，不参与抽取，也不影响随机性。
 */
function primeWheel(): void {
  if (wheelDishes.value.length) return
  const pool = poolDishes.value
  if (!pool.length) return
  wheelDishes.value = shuffle(pool).slice(0, 12)
}

/**
 * 转动转盘。
 *
 * 这里只负责「选谁、把扇区排好、开转」——注意不设置 resultDish。
 * 早先在这里就把 resultDish 赋好了，于是卡片在动效开始的那一刻就挂出来，
 * 转盘还在转、下面已经摆着结果了，看起来像是「没转就出结果」。
 * 现在结果一律等 WheelCanvas 的 spin-end 事件（动画真正结束时）再落地。
 */
async function spinNow(): Promise<void> {
  if (spinning.value) return
  if (!poolDishes.value.length) {
    ui.showToast('当前筛选没有候选菜品')
    return
  }
  spinning.value = true
  // 每次重转先把旧结果收起来，避免上一张卡片停留在屏幕上
  resultDish.value = null
  const chosen = pickRandom(poolDishes.value) as Dish
  const rest = shuffle(poolDishes.value.filter((d) => d.id !== chosen.id)).slice(0, 11)
  wheelDishes.value = shuffle([chosen, ...rest])
  await nextTick()
  const index = wheelDishes.value.findIndex((d) => d.id === chosen.id)
  wheelRef.value?.spin(index)
}

function handleSpinEnd(_item: string, index: number): void {
  spinning.value = false
  hasSpun.value = true
  /*
   * 用 index 回查盘面，而不是把 chosen 存起来直接给。
   *
   * 这样拿到的一定是**盘面上真实停在指针那一格的菜**：理论上转完时
   * wheelDishes 不该被动过，但万一有别的路径重摆了盘面，index 就会
   * 指到另一道菜或越界。越界时宁可不弹结果，也不能弹一张对不上的卡。
   */
  const dish = wheelDishes.value[index]
  if (dish) {
    resultDish.value = dish
    // 新结果一定还没记过 —— 不清的话上一道的「已记下」会把按钮锁死
    resetSaveState()
  } else {
    // 盘面和这次转动对不上了（中途被重摆），这次结果作废，让用户重转
    resultDish.value = null
  }
}

/**
 * 关掉结果弹窗，回到转盘。
 *
 * 点空白处、按 Esc、点「再转一次」都走这里 —— 关掉之后转盘还停在原来的角度，
 * 用户能看到刚转到的是哪一格，再点 GO 就接着转。
 */
function closeResult(): void {
  resultDish.value = null
}

function handleCenterClick(): void {
  void spinNow()
}

/**
 * 候选池换了之后必须一起做的收尾动作。
 *
 * 五个动作要么全做、要么别做：清空盘面（`wheelDishes`）、收掉结果卡、
 * 复位 `spinning`、重摆 12 格、把「转过没」置回 false。
 * 少做任何一步都会留下不一致 —— 最典型的是「盘面还是旧池子的 12 道、
 * 而候选已经换了」，用户点 GO 转出来的和看到的对不上。
 *
 * 抽出来的直接原因是这段逻辑原本在 `applyFilters` / `resetFilters` /
 * `toggleOnlyFavorite` 里**各抄了一遍**，第三次出现时就该合并了：
 * 上面 `toggleOnlyFavorite` 的注释自己都写着「抽一小段公共逻辑是因为这几个
 * 动作必须一起做」，但只抽了一半 —— 说明知道该抽，只是没抽完。
 *
 * 三个入口现在各自只改自己那一两个 `ref`（筛选条件 / 收藏开关），
 * 然后调这里。以后谁再加一个「换池子」的入口，也不会漏步。
 */
function resetWheel(): void {
  wheelDishes.value = []
  resultDish.value = null
  /*
   * 兜底：把 spinning 复位。
   *
   * 筛选入口在转动期间已经 disabled，正常点不到这里。但抽屉可能是在开转前
   * 就打开的（用户先开筛选、再点 GO 也能走到），或者将来有别的入口调用它 ——
   * 一旦这里把 wheelDishes 清空、而 spinning 还停在 true，就没有任何路径
   * 再把它置回 false，转盘按钮会永久失效。宁可让这一转作废，也不能锁死。
   */
  spinning.value = false
  // 候选换了就重摆一盘：盘面上出现的必须是新的候选，不能留着旧的 12 道
  primeWheel()
  hasSpun.value = false
}

function applyFilters(next: WheelFilters): void {
  filters.value = next
  drawerVisible.value = false
  resetWheel()
}

function resetFilters(): void {
  filters.value = { mealTime: '', flavors: [], categories: [] }
  // 「重置」是回到「什么条件都没有」，收藏开关也该一起关掉，
  // 否则用户点了重置，盘面却还是只有收藏那几道，看着像没生效
  onlyFavorite.value = false
  drawerVisible.value = false
  resetWheel()
}

/** 切换「只看收藏」：换池子，收尾同上。 */
function toggleOnlyFavorite(): void {
  if (spinning.value) return
  onlyFavorite.value = !onlyFavorite.value
  resetWheel()
}

/**
 * 结果卡上的两个动作：启用 / 停用、收藏。
 *
 * **逻辑不在这儿** —— 写库和 toast 文案统一在 `composables/useDishActions.ts`，
 * 控件统一在 `components/DishActions.vue`。这一页只做一件它才知道的事：
 * 把新对象回填到**两个**地方。
 *
 * 为什么必须回填：`wheelDishes` 存的是**开转那一刻的菜品快照**，
 * 而 toggle 会写库并重新 load 一遍 dishes —— 快照不会跟着变，
 * 星标和开关就会点了没反应。所以按 id 取回最新对象，
 * 同时更新 `resultDish`（卡片上显示的那份）和 `wheelDishes`（盘面那一格），
 * 三处读到的才是同一个状态。
 *
 * 收藏**只能收藏不能取消**（与食材页推荐卡同一套规则）：转盘是「今天吃哪道」
 * 的一次决定，抽到一道没收过的顺手收下很自然；在这里取消就成了
 * 「刚收下又反悔」，多半是误触。取消归菜谱页 —— 那里一屏能看到全部收藏。
 *
 * 停用不关掉当前这张卡：用户可能只是想让下次别再抽到它，这顿还是想吃。
 */
function onDishChanged(fresh: Dish): void {
  resultDish.value = fresh
  const i = wheelDishes.value.findIndex((d) => d.id === fresh.id)
  if (i >= 0) wheelDishes.value[i] = fresh
}

/**
 * 看做法：直接跳这道菜的详情页。
 *
 * 转盘转出来的就是候选池里的某条记录，它的 id 本来就是详情页的路由参数，
 * 不需要再按菜名去菜谱表里猜。早先内置菜在菜谱表里根本不存在，
 * 所以每次都掉进「新建菜谱」，看起来就是没关联。
 */
function viewRecipe(): void {
  const dish = resultDish.value
  if (!dish) return
  router.push(`/recipes/${dish.id}`)
}

/**
 * 点结果卡空白处 → 进详情。
 *
 * 「看做法」按钮删掉之后，这是通往详情的唯一入口（见模板里的注释）。
 * 卡里所有可交互的东西都是 `button` / `a`（收藏星、启停心、餐次胶囊、
 * 「就吃这个」、关闭叉），一次 `closest` 全挡掉 —— 逐个撒 `@click.stop`
 * 会漏，而漏掉的后果是「点收藏顺手跳走」，很难在测试里发现。
 */
function onResultCardClick(event: MouseEvent): void {
  const target = event.target as HTMLElement | null
  if (target?.closest('button, a')) return
  viewRecipe()
}

/* 结果弹窗的 Esc 关闭：桌面端有键盘时不用非得点空白处。 */
function onKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape' && resultDish.value) closeResult()
}

/**
 * 纯按时钟猜一个餐次。**这只是兜底**，正常情况下走 `recommendMeal`。
 *
 * 边界取 10 / 15 / 21 点：早餐到十点、午餐到三点、晚餐到九点。
 * 这四个数是「多数人还在吃这一顿」的粗分界，不需要更精确 ——
 * 猜错也只是便签落在隔壁分组，食材一模一样。
 */
function mealByClock(): MealTime {
  const h = new Date().getHours()
  if (h < 10) return 'breakfast'
  if (h < 15) return 'lunch'
  if (h < 21) return 'dinner'
  return 'snack'
}

/**
 * 「就吃这个！去买菜」：把这道菜记进清单，然后**真的送到买菜页**。
 *
 * 餐次按这道菜的推荐值给初值，用户点一下就能改 —— 弹一个「请选择餐次」
 * 的对话框太重了，多数时候猜得对。猜错也只是便签分组位置不对，
 * 食材一模一样，不值得为它多一次点击。
 *
 * ## 1.14.3 起：记完直接跳过去
 *
 * 用户原话：「去买菜改成就吃这个!去买菜,点击后跳转到买菜页，
 * 并展开对应的菜品清单」。
 *
 * 原先点完只是往库里记一条、弹个 toast、把卡收起来 ——
 * 用户还站在转盘页上，得自己再点底部导航去「买菜」，再自己找到那道菜、
 * 再点开它。转盘替人做了决定，却在最后一步把活又交回给他。
 *
 * 现在一气做完：记下 → 跳到 `/list` → 那边按 `?open=<planId>` 自动展开
 * 这道菜的清单并滚到它。整条路径从「今天吃什么」直达「要买哪几样」，
 * 中间不用再点一下。
 *
 * 顺序仍然重要：先置 `savedPlanId`（按钮立刻变成不可点的「已记下」，
 * 挡住跳转前那几帧里的第二下），再关卡片，最后跳页。反过来的话，
 * 按钮还是「就吃这个！去买菜」的实心态，连点两下会记进两条 ——
 * `addPlan` 是刻意不去重的（中午晚上都想吃），挡不住重复。
 */
async function saveToList(): Promise<void> {
  const dish = resultDish.value
  if (!dish || savedPlanId.value) return
  let planId = ''
  try {
    const plan = await listStore.addPlan(
      { id: dish.id, name: dish.name, prep: dish.prep, ingredientTags: dish.ingredientTags },
      pickedMeal.value,
    )
    planId = plan.id
    savedPlanId.value = plan.id
  } catch {
    ui.showToast('记录失败，请重试')
    return
  }
  closeResult()
  /*
   * 用 `router.push` 而不是 `replace`：买菜页是底部导航上的正式一页，
   * 从它返回应该回到转盘（用户刚在转盘做的决定），而不是跳过转盘。
   *
   * `?open=` 只带一个 plan id，买菜页解析完就把它当作「要展开的那条」；
   * 具体怎么用见 `ShoppingPage` 的 `focusPlanId`。
   */
  await router.push({ path: '/list', query: { open: planId } })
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
function recommendMeal(dish: Dish | null): MealTime {
  const clock = mealByClock()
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

const pickedMeal = ref<MealTime>(mealByClock())
const savedPlanId = ref<string | null>(null)

const mealOptions = MEAL_ORDER

function pickSaveMeal(meal: MealTime): void {
  pickedMeal.value = meal
}

/**
 * 转出新的结果时清掉上一条的「已记下」状态，否则按钮会一直是灰的。
 *
 * 同时把餐次重置成**这道菜**的推荐值（见 `recommendMeal`）。
 * 不重置的话会留上一道菜的选中格 —— 上一道标了早餐、这一道只有晚餐，
 * 高亮还停在早餐上，点「记下来」就记错了餐。
 */
function resetSaveState(): void {
  savedPlanId.value = null
  pickedMeal.value = recommendMeal(resultDish.value)
}
onMounted(async () => {
  resize()
  window.addEventListener('resize', resize)
  window.addEventListener('keydown', onKeydown)
  await dishStore.load()
  primeWheel()
})

/*
 * 结果改成浮层之后，出结果不再改变页面高度，原先「出结果就重算直径」的
 * watch 也就不需要了 —— 转盘尺寸现在从第一转到第 N 转完全稳定。
 */

onBeforeUnmount(() => {
  window.removeEventListener('resize', resize)
  window.removeEventListener('keydown', onKeydown)
})
</script>

<template>
  <div class="page wheel-page">
    <!--
      页面头部统一走 `PageHead`（1.12.0）。

      这里原本是 `.hero__title` 一整套：24px 渐变字 + logo + 版本徽章。
      食材页 22px、菜谱页 22px（从食材页复制的一份）、我的页 21px 彩色底卡 ——
      四个 tab 页并排看字号颜色留白全不一样，而**没有一处是故意的**。
      用户的原话是「几个页面的都不统一啊」。

      现在字号、间距、徽章位置只在 `PageHead` 里定义一次。
      渐变字仍然只在这里出现（通过 title 插槽）：品牌色浓在第一屏，
      四页都渐变等于没有强调。
    -->
    <PageHead icon="/icons/favicon.svg" :badge="`v${version}`" subtitle="转一下，交给运气决定">
      <template #title><span class="wheel-brand">今天吃什么</span></template>
    </PageHead>

    <!--
      筛选入口条（1.14.3 起抽成 `FilterBar.vue`，和菜谱页共用同一套）。

      转动期间禁掉它：转盘已经按旧候选抽签并开始动画，此时改筛选会让
      「结果卡里的菜」和「盘面下的候选」不是同一批 —— 实测能抽出一道不在
      当前筛选里的菜（筛「香」却抽到「酸甜」的蔓越莓燕麦球）。
      这一转就让它转完，`spinning` 一落回 false 立刻恢复可点。
    -->
    <FilterBar
      :filters="filters"
      :count="poolDishes.length"
      :extra-chips="onlyFavorite ? ['收藏'] : []"
      :disabled="spinning"
      hint="按口味、分类、时段挑一挑"
      @open="drawerVisible = true"
    />

    <!--
      「只看收藏」快捷开关，放在筛选条正下方、右对齐。

      为什么单独拎出来而不是塞进抽屉：抽屉里那三个维度回答的是
      「这道菜是什么」，越勾越窄；而这个按钮换的是**池子本身** ——
      「今天就在我收藏的菜里挑一个」。埋进抽屉要点两次才到，摆在
      筛选区右下角一次就够，而且它带着收藏计数，顺手能看到攒了多少。
    -->
    <div class="fav-quick">
      <FavoriteToggle
        :on="onlyFavorite"
        :count="favoriteCount"
        :disabled="spinning"
        @toggle="toggleOnlyFavorite"
      />
    </div>

    <div v-if="poolDishes.length" class="wheel-wrap" :class="{ 'wheel-wrap--grow': !hasSpun }">
      <WheelCanvas
        ref="wheelRef"
        :items="wheelNames"
        :size="size"
        @spin-end="handleSpinEnd"
        @center-click="handleCenterClick"
      />
      <!--
        转盘下面这一块是「说明信息位」，三行属于**同一组**。
        所以它们共用一个 .wheel-hint 容器、同一套行距，不是三段各自带 margin
        的独立元素 —— 之前 .pool-tip 自己写 `margin: 10px 0 2px` 挂在外面，
        和上一行之间空出一大截，看着像另一条信息。

        顺序：池子说明 → 怎么开始 → 会发生什么。
        先交代「这话是怎么来的」（从 888 道里抽一道），
        再说「怎么让它转」和「停在哪格就吃哪道」——因果在前，操作在后。
      -->
      <div class="wheel-hint">
        <!--
          候选池说明：描述的是「转盘背后的池子有多大」。
          文案跟着池子的来源走：开了「只看收藏」就说收藏，
          否则才说「全部」—— 收藏 4 道时若还写「从全部 4 道里抽」，
          把 4 说成全部，就是错的。
        -->
        <p class="wheel-hint__pool">{{ poolTip }}</p>

        <template v-if="!hasSpun">
          <p class="wheel-hint__main">点中间的 <b>GO</b> 开始</p>
          <p class="wheel-hint__sub">转盘停下是哪一格，今天就吃哪道</p>
        </template>
        <button v-else type="button" class="btn btn--primary btn--block spin-again" @click="spinNow">
          再转一次
        </button>
      </div>
    </div>
    <EmptyState v-else card>
      <template #icon>🍽️</template>
      <!--
        空池要说清是哪一种空法。
        开着「只看收藏」但一道都没收藏时，标准文案「当前筛选条件下没有候选菜品」
        会让人去抽屉里翻口味/分类，可真正的原因是收藏是空的 ——
        所以这里分开说，并且给一句「怎么才会有」。
      -->
      <template v-if="onlyFavorite">
        <p>收藏里还没有能抽的菜</p>
        <p class="small">在菜谱页点卡片右上角的星，就能把菜收进来</p>
      </template>
      <template v-else>
        <p>当前筛选条件下没有候选菜品</p>
      </template>
      <template #action>
        <button type="button" class="btn btn--soft btn--sm" @click="resetFilters">
          {{ onlyFavorite ? '看全部菜品' : '重置筛选' }}
        </button>
      </template>
    </EmptyState>

    <!--
      结果是弹窗，不是页面里的一段。

      早先它作为普通 section 挂在转盘下面，而且 spinNow 一开始就把 resultDish
      赋值了，于是转盘刚起转、卡片就已经在下面摆好了（用户报「还没停就弹出来」）。
      现在只有 handleSpinEnd（动画真正结束）才赋值，并且以居中弹窗呈现：
      点空白处 / 按 Esc 收起，回到转盘原位，转盘保持刚才停下的角度，
      再点 GO 或「再转一次」就接着转。这样「看一眼结果」和「继续转」不打架。
    -->
    <Teleport to="body">
      <Transition name="result">
        <div v-if="resultDish" class="result-mask overlay" @click.self="closeResult">
          <section class="card result" role="dialog" aria-modal="true">
            <!--
              关闭按钮：叉号是 `CloseIcon` 画出来的，不是字符 `✕`。

              用户原话「这个退出的 x 还是不好看，改」。难看的不是位置，
              是字符本身 —— 它走系统字体，笔画粗细由字体设计者定，
              和旁边 1.8px 描边的 `ChevronIcon` 不是一套线条；
              字形在 em 框里的光学中心偏上，塞进圆里怎么调都往上飘；
              部分中文字体里还没有 U+2715，会回退成乘号或豆腐块。
            -->
            <button type="button" class="result__close" aria-label="关闭" @click="closeResult">
              <CloseIcon :size="14" :weight="2" />
            </button>
            <!--
              结果卡套用食材页「最佳匹配」那套深色配色。
              两个页面在回答同一个问题（今天吃哪道），结果卡却是全站唯一
              一张纯浅粉的浮层，看起来像另一套设计。深色在这里也更合适：
              它是浮在转盘之上的「揭晓」，需要比底下的转盘重一档。

              标签顺序跟着统一成 分类 → 口味，和菜谱卡、推荐卡一致。

              ## 点卡片空白处进详情（1.14.3）

              用户原话：「结果卡片看做法都按钮不要了」——「看做法」那个
              占满一行的主按钮删掉了。但入口不能跟着消失：卡片列了菜名、
              标签、食材，想看完整步骤总得有路走。

              所以改成**点卡片任意空白处**进详情 —— 和菜谱页的卡片是同一个
              交互（`RecipesPage` 的 `.recipe` 也是整块可点）。少一个按钮，
              多一块可点区域，动作反而更顺手。

              真正需要拦住的是卡里那几个控件：收藏星、启停心、餐次胶囊、
              「就吃这个」、关闭叉。它们都是 `button` / `a`，
              所以在 `onResultCardClick` 里用 `closest('button, a')` 一次挡掉，
              不必在每个子控件上撒 `@click.stop`（漏一个就会点收藏顺带跳页）。
            -->
            <DishCard
              class="result__card"
              flat
              featured
              :name="resultDish.name"
              :icon="dishIcon(resultDish.name, resultDish.ingredientTags)"
              :category-tags="resultDish.categoryTags"
              :flavor-tags="resultDish.flavorTags"
              @click="onResultCardClick"
            >
              <!--
                收藏星 + 启用开关放进卡片右上角的 `#action` 插槽 —— 和菜谱页、
                详情页 hero 完全同一个位置、同一个组件。

                之前这里把它们塞在底部按钮行里（`#action` 空着），是这张卡
                唯一一处不用插槽的地方，后果就是截图里那副样子：一个 34px 宽、
                75px 高的竖条贴在「看做法」右边，比主按钮高 27px，右边界还
                比主按钮多探出 44px —— 右边一片参差。而 `DishCard` 早就
                为这件事留好了位置，两个页面都在用，只有这里绕开了它。
              -->
              <template #action>
                <DishActions flat :dish="resultDish" @toggled="onDishChanged" @favorited="onDishChanged" />
              </template>

              <!--
                「记到哪一餐？」「就吃这个」这一整块 1.9.5 删掉了。

                用户的原话：「卡片做记录的功能也可以删了」。它原本是
                「记下这一顿吃了什么」的入口，但饮食记录这个功能整体下掉了 ——
                没有记录页可看，记下来的东西无处可去。留着按钮只会让人点一次、
                弹一句「已记录」，然后发现根本找不到记录在哪。

                现在结果卡只回答「今天吃哪道」：想看细节就点卡片空白处，
                不想再抽到就点心，觉得好就收藏。三个动作都在这一页里闭环。
              -->
              <!--
                「记下来」+ 餐次选择。

                这一块是采购清单的入口：转盘替用户做了决定，决定之后紧接着
                就是「那要买什么」。早先抽完只能看做法，想买菜得自己记，
                转盘到超市之间断了。

                餐次用小胶囊而不是下拉框：一共四个餐次，全部摊开比藏进
                下拉里少一次点击，也不需要处理「下拉打开时点外面关掉」。

                默认高亮哪一格见 `recommendMeal` —— 看这道菜标了哪些餐次，
                再看现在几点，不是纯粹按时钟猜。

                ## 「就吃这个！去买菜」（1.14.3）

                用户原话：「去买菜改成就吃这个!去买菜,点击后跳转到买菜页，
                并展开对应的菜品清单」。

                改的是**这条路的尽头**：原先点完只是往库里记一条、弹个 toast、
                把卡片关掉，用户还停在转盘页，得自己再点底部导航去「买菜」。
                现在按一下就真的把人送到买菜页，并且直接展开这道菜的清单 ——
                站在超市里，最想看的就是「这道菜要买哪几样」。
              -->
              <div class="result__save">
                <div class="result__meals" role="group" aria-label="记到哪一餐">
                  <button
                    v-for="meal in mealOptions"
                    :key="meal"
                    type="button"
                    class="result__meal"
                    :class="{ 'result__meal--on': meal === pickedMeal }"
                    :aria-pressed="meal === pickedMeal"
                    :disabled="!!savedPlanId"
                    @click="pickSaveMeal(meal)"
                  >
                    {{ MEAL_LABELS[meal] }}
                  </button>
                </div>
                <button
                  type="button"
                  class="btn result__save-btn"
                  :class="savedPlanId ? 'result__save-btn--done' : 'result__save-btn--idle'"
                  :disabled="!!savedPlanId"
                  @click="saveToList"
                >
                  {{ savedPlanId ? '已记下' : '就吃这个！去买菜' }}
                </button>
              </div>

              <button type="button" class="result__again" @click="closeResult">不是这道，回转盘再转</button>
            </DishCard>
          </section>
        </div>
      </Transition>
    </Teleport>

    <FilterDrawer
      :visible="drawerVisible"
      :filters="filters"
      @close="drawerVisible = false"
      @apply="applyFilters"
      @reset="resetFilters"
    />
  </div>
</template>

<style scoped>
/*
 * 页面本身要能被 flex 子项撑开，否则 .wheel-wrap--grow 的 flex:1 没有参照，
 * 会退化成内容高度、底部照样留白。min-height 已在 .page 里设成 100vh。
 */
.wheel-page {
  display: flex;
  flex-direction: column;
}

/*
 * 品牌字的渐变。
 *
 * 只在这一页出现（通过 `PageHead` 的 title 插槽）。渐变靠 background-clip，
 * 所以文字必须单独包一层 span —— 直接挂在 `.page-head__title` 上会把
 * 旁边的图标也裁成透明。
 *
 * 颜色是固定的三段（树莓 → 蜜桃 → 金），没有跟 CSS 变量走：
 * 主题色可以换，但首页这个「品牌签名」换掉就不像同一个 app 了。
 */
.wheel-brand {
  background: linear-gradient(120deg, #c93e60 0%, #e0805f 60%, #c9a13f 100%);
  -webkit-background-clip: text;
  background-clip: text;
  color: transparent;
}

/*
 * 筛选条的样式已搬到 `components/FilterBar.vue`（1.14.3）。
 *
 * 它原本整块长在这一页里，是「转盘独有的一条」；现在菜谱页也要用同一条，
 * 于是按用户的「功能或者 ui 是一样的，尽量使用一套逻辑代码完成」收进组件。
 * 页面这一侧不再残留任何 `.filter-bar*` 规则 —— 留着一段没人命中的
 * scoped CSS 是最容易误导下一个人的东西：看着像有用，改了却毫无变化。
 */
/*
 * 「只看收藏」快捷开关的**位置**。
 *
 * 右对齐、贴着筛选条下沿 6px：它属于筛选区这一块，但不是筛选条的一部分
 * （筛选条点开抽屉，它直接换池子），所以不并进那一行，
 * 而是缩到右下角当附属动作 —— 拇指够得到，又不抢筛选条的主位置。
 *
 * 按钮本身的样子（大小、星形、计数徽标、禁用态）全在
 * `components/FavoriteToggle.vue` 里，和菜谱页那个是同一个组件 ——
 * 页面只负责「摆在哪」，不重复定义长什么样。
 */
.fav-quick {
  display: flex;
  justify-content: flex-end;
  margin: 6px 0 0;
}

.wheel-wrap {
  padding: 8px 0 4px;
}

/*
 * 没有结果时，转盘是页面上唯一的主角，让它吃掉剩余的竖向空间并居中。
 * 否则底部会剩下一大块死白，看起来像「页面没加载完」——
 * 有结果之后（结果卡片接在下面）就不能再撑开，否则卡片被推到屏幕外。
 *
 * 用 flex:1 而不是写死 min-height：页面本身是 flex 列，剩余空间由浏览器算，
 * 换机型、换了安装提示条高度都不用调数值。
 */
.wheel-wrap--grow {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  justify-content: center;
}

.wheel-hint {
  text-align: center;
  margin-top: 4px;
}

/*
 * 转盘底下这三行是同一组说明，**字号统一 13px**。
 *
 * 层次不靠字号大小，靠字重和颜色：
 *   主句（点 GO 开始）—— 13px / 600 / 深色 + GO 加重
 *   池子说明、结果说明 —— 13px / 常规 / 浅灰
 *
 * 之前是 14 / 12 / 12 三档，同一组话被拆成三种大小，
 * 一眼看过去像三条不相干的注释，还会让人以为后面两行是免责小字。
 */
.wheel-hint__main,
.wheel-hint__sub,
.wheel-hint__pool {
  font-size: 13px;
}

/* 主句是「动作」，靠加重和深色跳出来，不靠放大字号。 */
.wheel-hint__main {
  /*
   * 上边距给在主句身上，而不是池子说明的下边距上。
   *
   * 这样两种状态天然各归各的：没转过时是「池子说明 → 主句」（6px 由这里给），
   * 转过之后是「池子说明 → 再转一次按钮」（按钮自带 10px），
   * 不会出现两个 margin 叠成 16px 的情况，也就不需要 :has() 那种
   * 旧机型会整条忽略的选择器。
   */
  margin-top: 6px;
  font-weight: 600;
  color: var(--ink-soft);
}

.wheel-hint__main b {
  font-weight: 700;
  color: var(--primary-dark);
}

/* 另外两行是补充说明：同一字号，只用颜色退到后面 */
.wheel-hint__sub,
.wheel-hint__pool {
  color: var(--muted);
}

/*
 * 主句之后的副句。
 *
 * 间距和上一行（池→主）保持一致，都是 6px。
 * 原先这里写的是 2px —— 那时主句是 14px、副句是 12px，字号有差，
 * 靠「副句贴紧主句」能读成一组。现在三行同字号，上下间距却一个 6px
 * 一个 2px，看着就是中间那行莫名其妙往下坠、下面又挤在一起。
 * 同一组话，行距就该一致。
 */
.wheel-hint__sub {
  margin-top: 6px;
}

/*
 * 第一行（池子说明）什么都不用加，它上面的间距由 .wheel-hint 的 margin-top 管。
 * 但转过之后池子说明下面接的是「再转一次」按钮，那是实心块，
 * 2px 太挤，所以按钮自己带 8px 上边距。
 */

.spin-again {
  /* .btn 是 inline-flex（行内级盒子），margin: auto 对行内级盒子不生效，
     所以按钮会被 max-width 卡在左边 —— 实测左边距 16、右边距 54。
     这里改成块级 flex，margin auto 才真的能居中。 */
  display: flex;
  margin: 10px auto 0;
  max-width: 320px;
}

/* —— 结果弹窗 ---------------------------------------------------------- */

/* 遮罩本体在全局 `.overlay`；这里只剩层级和留白。
   点遮罩本身（self）收起，回到底下的转盘。 */
.result-mask {
  padding: 24px 20px;
  z-index: 80;
}

/*
 * 结果卡用「最佳匹配」那套深色。
 *
 * 它和食材页的最佳匹配卡是同一件事：全站唯一一块深色，就是「现在这道」。
 * 浅粉底上再叠浅粉描边，浮在转盘上会糊成一片，反而看不出哪张是结果。
 * 深色 + 大阴影把它从底下的转盘里拎起来，一打开就知道「揭晓了」。
 *
 * ## 尺寸（1.9.5 放大过一轮）
 *
 * 用户说「转盘结果卡太小了」。原来 max-width 340px、内边距 20/18/14，
 * 在 390px 屏上左右各留 25px 空 —— 而它底下那个转盘占满 358px，
 * 结果卡比自己的背景还窄，看着像缩在中间的一张小纸条。
 *
 * 现在放到 358px（和转盘同宽，左右各留 16px 呼吸），内边距加到 26/22/18：
 *   - 菜名从 16px 提到 20px（`.result__card` 里改，见下）；
 *   - 图标底托 42 → 52px；
 *   - 主按钮高度 44 → 48px。
 * 放大之后整卡约 300px 高，仍然远小于视口（844px），不会顶到屏幕边。
 */
.result {
  position: relative;
  width: 100%;
  max-width: 358px;
  margin: 0;
  /*
   * 上内边距 46px（原 26）：关闭按钮现在占卡片左上角（见 `.result__close`），
   * 它 30px 高、距顶 10px，占到 y=40；内容从这里往下才开始，两者留 6px 不碰。
   * 多出来的 20px 由底部动作行省回来 —— 动作区搬进卡头之后那一行少了 27px。
   */
  padding: 46px 22px 18px;
  border-radius: 22px;
  background: linear-gradient(140deg, #3a2f33 0%, #4a3a3f 100%);
  border: 1px solid rgba(255, 255, 255, 0.1);
  color: #fff;
  box-shadow: 0 18px 48px rgba(38, 26, 30, 0.5);
}

/*
 * 关闭按钮在**左上角**。
 *
 * 它原先在右上角，但那正是 `DishCard` 的 `#action` 插槽 —— 收藏星和启停
 * 搬进去之后两者会叠在一起。三个页面里就这一张卡有「关闭」（另外两个是
 * 独立页面，靠返回），所以该让路的是关闭按钮：动作区的位置是全站统一的，
 * 不能为一个弹窗破例。
 *
 * 左上角也是弹窗关闭的常见位置（iOS 的活动视图、安卓的底部表单都这样），
 * 而且它离右上角那两个圆钮远，误触不到。
 */
.result__close {
  position: absolute;
  top: 10px;
  left: 10px;
  z-index: 2;
  width: 30px;
  height: 30px;
  display: grid;
  place-items: center;
  border: none;
  border-radius: 50%;
  background: rgba(255, 255, 255, 0.16);
  color: #ffe3ea;
  font-size: 14px;
  cursor: pointer;
}

/* 弹窗底部的「再转一次」：比主按钮轻，避免和「就吃这个」抢注意力 */
.result__again {
  width: 100%;
  margin-top: 10px;
  padding: 8px;
  border: none;
  background: transparent;
  /* 深色底上用浅字：--muted 在这里读不出来 */
  color: #ecd9dd;
  font-size: 13px;
  cursor: pointer;
  opacity: 0.85;
}

.result-enter-active,
.result-leave-active {
  transition: opacity 0.2s ease;
}

.result-enter-active .result,
.result-leave-active .result {
  transition: transform 0.2s ease;
}

.result-enter-from,
.result-leave-to {
  opacity: 0;
}

.result-enter-from .result,
.result-leave-to .result {
  transform: scale(0.94) translateY(8px);
}

/*
 * 卡头由 <DishCard> 负责（图标底托、菜名、分类→口味的标签行）。
 * 这一页只补一件事：深色底上的星要换成半透明白底 ——
 * 粉色圆底在深墨上会糊成一团（`FavoriteButton` 的 `flat`）。
 *
 * 这里**不再需要给卡头留右内边距**。控制关闭按钮时曾用 `padding-right: 30px`
 * 让它不压到菜名；现在右上角这列由 `#action` 插槽占位，它是 `.dishcard__head`
 * 的 flex 子元素，本身就把宽度让出来了。再加内边距就是**重复让位** ——
 * 实测标签被挤成三行（55px，原来 25px），动作区还停在离右边 44px 的地方，
 * 右边凭空空出一条。
 */
/*
 * 动作区在卡头里的对齐：`DishCard` 的 `.dishcard__head` 是 `align-items: flex-start`，
 * 图标底托 52px、动作区竖排 75px（34 + 7 + 34），不补一条就会贴着卡片顶边。
 * 这里把动作区往下压 4px，让它和图标底托的视觉中心对齐。
 */
.result__card :deep(.dishcard__actions) {
  margin-top: 4px;
}

/*
 * 结果卡里的「菜名 + 标签 + 图标」整体放大一档（1.9.5）。
 *
 * 这三条只在转盘结果卡上生效，**不动 DishCard 本身** ——
 * 菜谱页和食材页的卡片是列表里的密集信息，跟着放大整页会变得很松。
 * 这里放大是因为结果卡是「一屏只有这一道」的场合：它就是主角，
 * 字大一点才配得上刚转出来的仪式感。
 */
.result__card :deep(.dishcard__name) {
  font-size: 21px;
  font-weight: 800;
}

.result__card :deep(.dishcard__emoji) {
  width: 52px;
  height: 52px;
  border-radius: 16px;
  font-size: 28px;
}

.result__card :deep(.dishcard__tags) {
  margin-top: 8px;
  gap: 5px;
}

.result__card :deep(.tag) {
  font-size: 12px;
  padding: 3px 9px;
}

/* 深色底上不能再用 --muted，它在 #3a2f33 上只有 2.6:1。
   #ecd9dd 是同一族的浅色，对深墨底 7.9:1。
   保留给这一段的标签类文字（若后续再加说明行）。 */
.result__label {
  font-size: 13px;
  color: #ecd9dd;
  font-weight: 600;
  margin: 14px 0 8px;
}

/*
 * 动作行：现在整行只有「看做法」一个按钮。
 *
 * 收藏星和启停已经搬进卡头右上角的 `#action` 插槽（和菜谱页、详情页同一处）。
 * 这一行不再需要 `display: flex` 去分配左右宽度，也不需要 `align-items` 去
 * 对齐那列 75px 高的竖条 —— 之前正是它让主按钮比竖条矮、右边界还错位。
 */
.result__actions {
  margin-top: 18px;
}

/*
 * 主按钮：撑满整行，48px 高。
 * 48px 是拇指最容易命中的高度（iOS HIG 建议 44 以上），
 * 放在弹窗里也撑得住「这是主动作」的分量。
 */
.result__actions .btn--primary {
  width: 100%;
  height: 48px;
  font-size: 16px;
  font-weight: 700;
  border-radius: 13px;
}

/*
 * 「记下来」这一块。
 *
 * 紧跟在主动作下面，中间留 14px：比 `.result__actions` 里两个按钮之间的
 * 10px 松一点，表明这是另一组动作，而不是「看做法」的兄弟按钮。
 */
.result__save {
  margin-top: 14px;
  display: flex;
  flex-direction: column;
  gap: 9px;
}

/*
 * 餐次小胶囊排一行，四个均分。
 *
 * 用 `flex: 1` 均分而不是 `gap` + 自适应宽度：四个标签都是两个字
 * （早餐/午餐/晚餐/夜宵），自适应宽度会得到四个一模一样宽的按钮，
 * 均分反而更省事，也不会因为将来加一个「下午茶」就整排错位。
 */
.result__meals {
  display: flex;
  gap: 7px;
}

.result__meal {
  flex: 1;
  min-width: 0;
  height: 32px;
  padding: 0 2px;
  font-size: 13px;
  border-radius: 9px;
  /*
   * 深色卡上的未选中态：半透明白底 + 浅字。
   * 不用 `--fill`（浅粉）—— 那在深色卡上会跳出来像四个亮块。
   */
  background: rgba(255, 255, 255, 0.12);
  color: rgba(255, 255, 255, 0.72);
  border: 1px solid transparent;
  transition: background 0.15s, color 0.15s, border-color 0.15s;
}

/* 选中态：白底深字，一眼看出记到哪一餐 */
.result__meal--on {
  background: #fff;
  color: var(--accent-ink);
  font-weight: 700;
  border-color: #fff;
}

.result__meal:disabled {
  opacity: 0.5;
}

/*
 * 「记下来，去买菜」：**粉末薄荷渐变 + 深墨字**，和背景明确区分开。
 *
 * ## 为什么不再是半透明白
 *
 * 用户原话：「那个记下来去买菜，灰色的以为不能点击，也得改」。
 *
 * 原来它是 `rgba(255, 255, .2)` —— 和正上方**未选中的餐次胶囊**
 * （`rgba(255, 255, .12)`）几乎同一个颜色，只差 0.08 的透明度。
 * 那四个胶囊本来就不是「按钮该有的样子」，而是「几个可选项」；
 * 紧挨着它们排一个同色的长条，眼睛读到的自然是「这一整块都是选项区」，
 * 而不是「底下这个是可以按下去的下一步」。
 *
 * 更要紧的是它在深色卡上的**明度关系是反的**：卡片越靠近边缘越深，
 * 而按钮只是把白往上提了 20%，看起来像是在背景上蒙了一层 —— 那正是
 * 禁用态的做法。全站其他 `:disabled` 就是 `opacity: .45`。
 *
 * ## 现在
 *
 * 用 `--candy-mint` 那套（薄荷绿 + 深绿字），和上方「看做法」的
 * 粉末糖果渐变、下方灰白的「不是这道」形成三级层次：
 *
 *   - 「看做法」：粉末/蜜桃渐变 + 莓墨字 —— 主动作，最亮
 *   - 「记下来」：薄荷渐变 + 深绿字 —— 次动作，同「实心」等级但换了色相
 *   - 四个餐次：半透明白 —— 选项，不是动作
 *
 * **换色相而不是只调明度**是这次的关键：在深色卡上继续加白终究会撞到
 * 「一片灰」，而薄荷绿和卡片底色没有任何歧义，一眼就是「这里能点」。
 * 深绿字 `#276341`（`--candy-mint-ink`）压在 `#b8e6ce` 上是 5.6:1，
 * 过 AA。
 *
 * 高度保持 42px —— 比「看做法」的 48px 矮一档，权重靠**色相和层级**降，
 * 不靠降低对比度。
 */
.result__save-btn {
  height: 42px;
  font-size: 15px;
  font-weight: 700;
  border-radius: 12px;
  border: none;
}

.result__save-btn--idle {
  background: linear-gradient(135deg, var(--candy-mint) 0%, #cdeedd 100%);
  color: var(--candy-mint-ink);
  box-shadow: 0 4px 12px rgba(39, 99, 65, 0.2);
}

.result__save-btn--idle:active {
  filter: brightness(0.96);
}

/* 已记下：弱化成「状态」而不是「可点的按钮」（关闭动画的 200ms 里兜底） */
.result__save-btn--done {
  background: transparent;
  color: rgba(255, 255, 255, 0.6);
  border: 1px solid rgba(255, 255, 255, 0.22);
}
</style>
