<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRouter } from 'vue-router'
import DishCard from '@/components/DishCard.vue'
import DishActions from '@/components/DishActions.vue'
import { MEAL_LABELS, type Dish } from '@/types'
import { dishIcon } from '@/utils/dish-icon'

/**
 * 一列菜品卡片。**全站只有这一套**。
 *
 * ## 为什么抽出来（1.14.3）
 *
 * 到 1.14.2 为止，「一列 DishCard + 右上角 DishActions + 点卡片进详情」
 * 这件事有三个地方各写了一遍：菜谱页、菜谱详情页（相关推荐）、
 * 我的页今日推荐卡。三处的差别只有 `removable` 一个开关 ——
 * 而这正是用户反复说的那种情况：「功能或者ui是一样的，
 * 尽量使用一套逻辑代码完成，不要一个地方写一套」。
 *
 * 1.14.3 又要加两个同构的页面（收藏管理、喜好管理），
 * 如果继续各写一遍，就成了五份。所以收进组件。
 *
 * ## 组件负责什么，页面负责什么
 *
 * 组件：怎么排（`.list` 的间距）、卡片长什么样（DishCard）、
 *       右上角放什么（DishActions）、点卡片去哪（详情页）、
 *       **一次吐出多少张**（见下）。页面：给哪些菜、要不要允许取消收藏、
 *       空了显示什么（`#empty` 插槽）。
 *
 * 点卡片进详情这一步放在组件里而不是 emit 出去，是因为三个调用点
 * 要去的地方**完全一样**（`/recipes/:id`）。emit 的话每个页面都得写
 * 同一个 `@select="router.push(...)"`，等于把这段重复搬了个地方。
 * 哪天真有个页面要跳到别处，那时再加一个 `to` prop 也不迟。
 *
 * ## 为什么分批吐（1.15.1，B2）
 *
 * 实测（`.git/measure-split.cjs`，888 道菜）：
 *
 * ```
 *           数据就绪   888 张卡挂完   其中「挂载」占
 *   CPU 1x    171ms        358ms            187ms
 *   CPU 6x    709ms       2583ms           1874ms
 * ```
 *
 * 也就是说慢设备上，数据早就到手了，页面却还要空白近两秒 ——
 * 因为 Vue 在**同一个 tick 里**创建 888 个 `DishCard`，DOM 要等整个 patch
 * 跑完才第一次绘制。滚动其实一点不卡（另测：2 秒连滚，中位 16.7ms/帧，
 * 6x 降速下也 0 掉帧），所以问题不在滚动性能，而在**首次可见太晚**。
 *
 * 试过 `content-visibility: auto`，几乎无效（2366ms → 2274ms）：它省的是
 * 布局和绘制，而这一千多毫秒花在 JS 创建组件实例上，省不到。
 *
 * 所以分批：先吐第一屏（40 张 ≈ 2.5 屏），剩下的每帧塞一块，
 * 用户立刻就看见内容，剩下的在下面继续长出来。每块大小按上一帧的
 * 实际耗时自适应（见 `STEP_*`），慢设备自动变小块、保持可交互，
 * 快设备几帧就填满。
 *
 * **最终 DOM 和一次性渲染完全一样**（888 张卡、同样的高度），
 * 只是「什么时候出现」不同。故意不做虚拟滚动：那会改变 DOM 数量、
 * 高度要另外用占位撑，而滚动本来就不卡 —— 为了一个不存在的问题
 * 去改掉列表的真实结构，代价远大于收益。
 */

const props = withDefaults(
  defineProps<{
    dishes: readonly Dish[]
    /**
     * 允许点星取消收藏。
     *
     * 菜谱页开、列表页开（管理收藏就该能取消），详情页也开。
     * 转盘结果卡那边不用这个组件（它是一张单独的深色卡）。
     */
    removable?: boolean
  }>(),
  { removable: false },
)

const router = useRouter()

/*
 * 停用的菜在这里传 dimmed（1.16.0）。
 *
 * 不传的话，停用和启用的卡**完全一样** —— 用户只看见右上角那颗心是空的，
 * 而那是个 17px 的图标，在一张 132px 高的卡上根本不成判据。
 * 三页（菜谱 / 收藏 / 喜好）共用这个组件，所以这里传一次三页都有。
 */

/** 卡片上改完状态后，store 换了对象，视图自己更新 —— 页面不需要接手。 */
const emit = defineEmits<{ changed: [dish: Dish] }>()

function open(dish: Dish): void {
  void router.push(`/recipes/${dish.id}`)
}

/*
 * ————— 分批吐 —————
 *
 * FIRST：第一次就吐这么多。
 *
 * 一张卡实测 132px + 12px 间距 = 144px，视口 844px 一屏装 5~6 张。
 * 所以 16 张 ≈ 2.3 屏 —— 首屏铺满、下面还有半屏在，用户往下滑
 * 不会立刻撞到空白，又不用等太多卡渲染完才看见第一张。
 *
 * 这个数定得比「正好一屏」略大一点是故意的：第一帧之后就交给
 * 分帧续上，但如果第一帧恰好碰上慢设备，多出来的几张能兜住
 * 「滑一下就看到白」的观感。
 */
const FIRST = 16
const STEP_MIN = 40
const STEP_MAX = 400
/** 一帧里干活的预算。留一点余量给浏览器自己的布局和绘制。 */
const FRAME_BUDGET_MS = 8

const shown = ref(0)

/** 当前这一块多大。按上一帧实测耗时调整，慢设备自动缩小。 */
let step = 120
let raf = 0
let stopped = false

const visible = computed(() => props.dishes.slice(0, shown.value))

function schedule(): void {
  if (stopped || raf || shown.value >= props.dishes.length) return
  raf = requestAnimationFrame(() => {
    raf = 0
    if (stopped) return
    const budget = FRAME_BUDGET_MS
    const t0 = performance.now()

    shown.value = Math.min(props.dishes.length, shown.value + step)

    const spent = performance.now() - t0
    /*
     * 自适应：这一块干得太久就减半，很快干完就翻倍。
     *
     * 为什么不用固定块大小：同一条代码要在「旗舰手机」和「降速模拟的老设备」
     * 上都好用。固定 120 在快设备上要 8 帧才填满 888，白白多等；
     * 在 6x 降速设备上又会让单帧超过 100ms，滚动就真的开始掉了。
     */
    if (spent > budget * 2.5) step = Math.max(STEP_MIN, Math.floor(step / 2))
    else if (spent < budget / 2) step = Math.min(STEP_MAX, step * 2)

    schedule()
  })
}

/**
 * 列表换了（换页、改筛选词）就从头吐。
 *
 * 必须监听 `dishes` 而不是 `dishes.length`：搜索「鸡」和「鸭」结果都是 177 道，
 * 长度一样但内容不同 —— 只盯长度会在这种情况下**不重置**，
 * 于是上一轮已经吐到底的 shown 直接套用到新列表上，
 * 新列表就变成一次性全出来（分批失效，慢设备又卡回去）。
 */
watch(
  () => props.dishes,
  () => {
    stopped = false
    step = 120
    shown.value = Math.min(props.dishes.length, FIRST)
    if (raf) {
      cancelAnimationFrame(raf)
      raf = 0
    }
    schedule()
  },
  { immediate: true },
)

onBeforeUnmount(() => {
  stopped = true
  if (raf) cancelAnimationFrame(raf)
  raf = 0
})
</script>

<template>
  <div class="list">
    <DishCard
      v-for="dish in visible"
      :key="dish.id"
      class="recipe"
      :name="dish.name"
      :icon="dishIcon(dish.name, dish.ingredientTags)"
      :flavor-tags="dish.flavorTags"
      :category-tags="dish.categoryTags"
      :meal-labels="dish.mealTimes.map((m) => MEAL_LABELS[m])"
      :ingredients="dish.ingredientTags"
      :dimmed="!dish.isEnabled"
      @click="open(dish)"
    >
      <template #action>
        <!--
          卡片上的两个控件由 DishActions 统一：星在上、心在下，34px 一列。
          页面只要说「这里要不要允许取消收藏」。
        -->
        <DishActions
          :dish="dish"
          :removable="props.removable"
          @toggled="emit('changed', $event)"
          @favorited="emit('changed', $event)"
        />
      </template>
    </DishCard>

    <!-- 空态由页面给文案：三个页面的「没有菜」说的不是同一件事 -->
    <slot name="empty" />
  </div>
</template>

<style scoped>
.list {
  margin-top: 14px;
}

/*
 * 卡片本体是 <DishCard>，图标底托、标签配色、深色「最佳匹配」都在组件里。
 * 这里只剩列表项自己的两件事：间距，和按下时的一下回弹。
 *
 * 按下缩 0.99 而不是 0.97：整列卡片一起缩太明显，0.99 只是「按下去了一点」。
 */
.recipe {
  margin-bottom: 12px;
  cursor: pointer;
  transition: transform 0.12s ease, box-shadow 0.15s ease;
}

.recipe:active {
  transform: scale(0.99);
  box-shadow: var(--shadow-lift);
}
</style>
