<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useListStore } from '@/stores/list'
import { useDishStore, useUiStore } from '@/stores'
import { MEAL_LABELS, MEAL_ORDER, type MealTime } from '@/types'
import { PREP_GROUP_LABELS } from '@/utils/shopping'
import PageHead from '@/components/PageHead.vue'
import EmptyState from '@/components/EmptyState.vue'
import ChevronIcon from '@/components/ChevronIcon.vue'
import CloseIcon from '@/components/CloseIcon.vue'
import GoLink from '@/components/GoLink.vue'

/**
 * 清单页：一份「这顿吃什么」，每条记录点开就是这道菜要买的料。
 *
 * ## 为什么只有一个区
 *
 * 1.13.4 之前这里是**两**个区：上面「这顿吃什么」列便签，下面「采购清单」
 * 再按菜把食材重列一遍。同一道菜因此出现两次 —— 用户原话
 * 「清单不能优化到记录里面吗，点框显示清单，空白处收起」。
 * 现在便签就是清单：每条记录自带它的食材，点开才展开。
 * 页面高度从「便签 + 完整清单」降到「一列记录」，一道菜只占一行。
 *
 * ## 为什么不合并同名食材
 *
 * 用户明确要求「食材不合并……按菜分组」。这个选择是对的：
 * 宫保鸡丁的花生米和鱼香肉丝的花生米是两笔采购（80 克 / 30 克），
 * 合并成一行后勾掉一边，另一边的进度会跟着跳，看起来像买好了其实没买。
 */
const listStore = useListStore()
const dishStore = useDishStore()
const ui = useUiStore()
const route = useRoute()
const router = useRouter()

const loadFailed = ref(false)

onMounted(async () => {
  try {
    await Promise.all([listStore.load(), dishStore.load()])
  } catch {
    loadFailed.value = true
    ui.showToast('买菜清单读取失败，请下拉刷新重试')
  }
})

/**
 * 哪几条记录是展开的。
 *
 * 存 id 集合而不是「当前展开的那一条」：用户可能在超市里边走边看，
 * 先开宫保鸡丁、再开鱼香肉丝对照着买，强制单开会让前一条莫名收起。
 */
const openIds = ref<Set<string>>(new Set())

function toggleOpen(planId: string): void {
  const next = new Set(openIds.value)
  if (next.has(planId)) next.delete(planId)
  else next.add(planId)
  openIds.value = next
}

/**
 * 从转盘带过来的「要展开哪一条」：`/list?open=<planId>`。
 *
 * 用户原话：「去买菜改成就吃这个!去买菜,点击后跳转到买菜页，
 * 并展开对应的菜品清单」。转盘那边点完「就吃这个！去买菜」就记一条，
 * 然后带着这条记录的 id 跳到这页 —— 这里负责把它展开并滚到眼前。
 *
 * ## 为什么用 query 而不是 pinia / sessionStorage
 *
 * 三个都是现成手段，但只有 query 能扛住这几种真实情况：
 *   - **刷新**：站是 PWA，用户在超市里锁屏再点亮，页面会重新加载一次。
 *     query 还在，内存里的临时状态已经没了；
 *   - **返回 / 前进**：浏览器后退到转盘再前进回来，query 跟着历史条目走；
 *   - **分享 / 加书签**：#/list?open=pXXX 发出去，对方打开就看到那条展开。
 * 代价是地址栏里多一截，但这页本来就是个工具页，不涉及「干净链接」。
 *
 * ## 展开之后把 query 擦掉
 *
 * `router.replace` 换成不带 query 的 `/list`。不擦的话，用户手动收起这条、
 * 或者删掉它，地址栏里还挂着 `?open=pXXX`，只要一刷新又蹦出来 ——
 * 「我明明关了，怎么又开了」。擦掉之后它只生效一次，语义正好是
 * 「这次带我看这条」。
 */
const focusPlanId = computed(() => {
  const raw = route.query.open
  const value = Array.isArray(raw) ? raw[0] : raw
  return typeof value === 'string' ? value : ''
})

/**
 * 展开并滚动到目标记录。
 *
 * 等 `nextTick` 让展开后的 `v-if` 内容先渲染出来，`scrollIntoView` 才量得到
 * 真实高度；不然滚到的是「收起态那一行」，展开后清单会把它顶下去半屏。
 *
 * `block: 'center'` 而不是 `'start'`：这一行展开后可能比视口还高，
 * 贴顶的话上面的菜名会被页头压住，居中能保证「展开的可点是中间那段」。
 */
async function focusPlan(planId: string): Promise<void> {
  if (!planId) return
  const exists = listStore.plans.some((p) => p.id === planId)
  if (exists) {
    const next = new Set(openIds.value)
    next.add(planId)
    openIds.value = next
    await nextTick()
    document
      .querySelector(`[data-plan-id="${CSS.escape(planId)}"]`)
      ?.scrollIntoView({ block: 'center', behavior: 'smooth' })
  }
  /*
   * 不管这条记录还在不在，都把 query 擦掉。
   *
   * 「不在」是真会发生的：用户记完直接刷了页面、或者这条被别处删了，
   * id 就成了死的。留着它会让每次刷新都白跑一遍展开逻辑。
   */
  await router.replace({ path: '/list' })
}

/*
 * 数据加载完再展开。
 *
 * 不能只写在 `onMounted` 里：`load()` 是异步的，`onMounted` 返回时
 * `plans` 还是空的，`exists` 会判成 false —— 于是 query 被擦掉、清单没展开，
 * 也就是「点了就吃这个，跳过去什么也没展开」。
 *
 * 所以盯着两个信号：数据到位（`loaded`）和 query 到位（`focusPlanId`）。
 * `immediate` 让首次进入也能触发；两个都为真才动手，且 `focusPlan`
 * 自己会把 query 擦掉，`watch` 随之回到假，不会重复执行。
 */
watch(
  [() => listStore.loaded, focusPlanId],
  ([loaded, planId]) => {
    if (loaded && planId) void focusPlan(planId)
  },
  { immediate: true },
)

/**
 * 「空白处收起」。
 *
 * 监听挂在 `window` 上而不是列表容器：容器只有 452px 高，容器外的
 * 页面空白（标题行、页头、卡片之间）都在它外面 —— 用户点那些地方
 * 也认为是「点了空白」，挂容器上会毫无反应。
 *
 * 判定只排除两种东西：
 * - `.plan` 内的点击：交给行自己（展开 / 勾选 / 看做法 / 删除）
 * - 抽屉、弹窗：它们浮在最上层，不属于「空白」
 * 其余一律收起。只点一次空白就收起全部，不做「逐条关」。
 */
function onDocumentClick(event: MouseEvent): void {
  if (!openIds.value.size) return
  const target = event.target as HTMLElement | null
  if (target?.closest('.plan, .drawer, .modal, .result')) return
  openIds.value = new Set()
}

onMounted(() => document.addEventListener('click', onDocumentClick))
onBeforeUnmount(() => document.removeEventListener('click', onDocumentClick))

/** 便签区用「按餐次分组」展示，每组里的每条记录带上它的采购清单。 */
const mealGroups = computed(() =>
  listStore.byMeal.map((g) => ({
    meal: g.meal,
    rows: g.plans.map((plan) => ({
      plan,
      group: listStore.groups.find((item) => item.plan.id === plan.id)!,
    })),
  })),
)

/** 有没有便签。空态和汇总都要看它。 */
const hasPlans = computed(() => listStore.planCount > 0)

type PlanGroup = (typeof listStore.groups)[number]
type GroupItem = PlanGroup['items'][number]

/**
 * 某一桶里**还要买**的项。
 *
 * 判据只有 `checked` 一个。不要写成 `usage !== 'pantry'` —— 那样用户把
 * 家里确实没有的盐点成「要买」之后，它反而从清单上消失了。
 * 调料里除盐 / 油 / 生抽之外全都默认要买，所以更不能按组过滤。
 */
function bucketNeed(items: GroupItem[]): GroupItem[] {
  return items.filter((i) => !i.checked)
}

/**
 * 展开后显示的几组。
 *
 * 空组不显示：调料组在「盐 / 油 / 生抽都齐了、其余也买完了」时会空，
 * 留一个空标题只是噪音。
 *
 * **不做组内折叠。** 早先「调料默认全勾」时折叠是有意义的（五六行已勾的调料
 * 会把它要买的东西挤出屏幕），但这个前提已经被用户推翻了 ——
 * 「不是所有调料都默认勾选」，现在调料组里大部分是真的要买，
 * 折叠就等于把要买的东西藏起来。一条规则跟着另一条规则走，前提没了就一起删。
 */
function bucketRows(group: PlanGroup) {
  return PREP_GROUP_LABELS.map(({ key, label }) => {
    const items = group.buckets[key]
    return { key, label, items, need: bucketNeed(items) }
  }).filter((r) => r.items.length > 0)
}

/**
 * 勾选态直接用 store 算好的 `item.checked`。
 *
 * 「盐 / 油 / 生抽没记录时默认已勾」这件事只在 `useListStore.groups` 里
 * 判断一次 —— 页面再判断一遍的话，两处口径迟早会不一样（这类 bug 最难查：
 * 界面上明明打着勾，进度却算成没买）。
 */
async function onToggleItem(
  group: (typeof listStore.groups)[number],
  item: { name: string; checked: boolean },
): Promise<void> {
  await listStore.toggleItem(group.plan.id, item.name, item.checked)
}

async function onRemovePlan(planId: string, name: string): Promise<void> {
  await listStore.removePlan(planId)
  ui.showToast(`已删除「${name}」`)
}

async function onResetPlan(planId: string): Promise<void> {
  await listStore.resetPlan(planId)
  ui.showToast('已重置勾选')
}

/**
 * 这条便签关联的菜品还在不在（自建菜删了就没有详情页可去）。
 *
 * 收的是 `PlanEntry` 而不是 id：它有两个 id（`id` 是便签自己的、
 * `dishId` 是关联菜品），传错一个不会报错、只会静默失效 —— 让它自己取。
 */
function planHasDish(plan: { dishId: string }): boolean {
  return dishStore.dishes.some((d) => d.id === plan.dishId)
}
</script>

<template>
  <div class="page list-page">
    <PageHead title="买菜" subtitle="记下这顿吃什么，照着清单去采购" />

    <p v-if="loadFailed" class="load-error">买菜清单读取失败，请刷新页面重试</p>

    <!-- ————— 「这顿吃什么」= 记录即清单 ————— -->
    <section class="block">
      <div class="block__head">
        <h2 class="block__title">这顿吃什么</h2>
        <!--
          汇总只说「还剩 N 样要买」。
          不显示「已完成 3/8」这种比例：调料默认就勾上了，分母里混着调料的话
          这个比例永远好看得没意义，而用户真正要知道的就是「还要买几样」。
        -->
        <span class="block__count" :class="{ 'block__count--done': !listStore.remaining }">
          <template v-if="hasPlans">
            {{ listStore.remaining ? `还差 ${listStore.remaining} 样` : '全买齐了' }}
          </template>
          <template v-else>{{ listStore.planCount }} 道</template>
        </span>
      </div>

      <EmptyState v-if="!hasPlans" card>
        还没有记下要做的菜。去<a class="empty__link" href="#/">转盘</a>转一道，
        点结果卡上的「就吃这个！去买菜」，或者去<a class="empty__link" href="#/recipes">菜谱</a>里挑。
      </EmptyState>

      <!--
        点行展开它的清单，点页面空白收起（监听在 window 上，见 onDocumentClick）。
      -->
      <div v-else class="meals">
        <div v-for="group in mealGroups" :key="group.meal" class="meal">
          <h3 class="meal__title">
            <span class="meal__name">{{ MEAL_LABELS[group.meal] }}</span>
            <span class="meal__count">{{ group.rows.length }}</span>
          </h3>

          <ul class="plans">
            <li
              v-for="row in group.rows"
              :key="row.plan.id"
              class="plan card"
              :class="{ 'plan--open': openIds.has(row.plan.id) }"
              :data-plan-id="row.plan.id"
            >
              <div class="plan__head">
                <button
                  type="button"
                  class="plan__toggle"
                  :aria-expanded="openIds.has(row.plan.id)"
                  :aria-label="`${openIds.has(row.plan.id) ? '收起' : '展开'} ${row.plan.name} 的采购清单`"
                  @click="toggleOpen(row.plan.id)"
                >
                  <span class="plan__name" :class="{ 'plan__name--stale': !planHasDish(row.plan) }">
                    {{ row.plan.name }}
                  </span>
                  <!--
                    进度贴在名字旁边：收起时这就是唯一的「这道菜买完没」的线索。
                    分母是「要买的项数」，不含默认勾上的盐 / 油 / 生抽。
                  -->
                  <span v-if="row.group.needCount" class="plan__progress">
                    {{ row.group.doneCount }}/{{ row.group.needCount }}
                  </span>
                  <span v-else class="plan__progress plan__progress--none">无需采购</span>
                  <ChevronIcon class="plan__arrow" :open="openIds.has(row.plan.id)" />
                </button>

                <!--
                  菜名和「看做法」是两个独立目标，所以不能把整行做成链接。
                  用户原话「点名称跳转菜谱没提示，优化下」—— 加了这个可见文字，
                  不用猜哪里能点。
                -->
                <GoLink
                  v-if="planHasDish(row.plan)"
                  :to="`/recipes/${row.plan.id}`"
                  :label="`看 ${row.plan.name} 的做法`"
                  class="plan__link"
                >看做法</GoLink>

                <button
                  type="button"
                  class="plan__del"
                  :aria-label="`删除 ${row.plan.name}`"
                  @click="onRemovePlan(row.plan.id, row.plan.name)"
                >
                  <CloseIcon :size="12" :weight="2.2" />
                </button>
              </div>

              <!-- 展开的清单 -->
              <div v-if="openIds.has(row.plan.id)" class="plan__body">
                <p v-if="!row.group.needCount" class="plan__none">
                  这道菜的食材都是常备调料，不用专门买
                </p>

                <template v-else>
                  <div v-for="bucket in bucketRows(row.group)" :key="bucket.key" class="bucket">
                    <div class="bucket__head">
                      <span class="bucket__title">{{ bucket.label }}</span>
                      <span v-if="!bucket.need.length" class="bucket__done">齐了</span>
                      <span v-else class="bucket__num">还差 {{ bucket.need.length }} 样</span>
                    </div>
                    <ul class="items">
                      <li
                        v-for="item in bucket.items"
                        :key="item.name"
                        class="item"
                        :class="{ 'item--checked': item.checked }"
                        role="checkbox"
                        :aria-checked="item.checked"
                        tabindex="0"
                        @click="onToggleItem(row.group, item)"
                        @keydown.space.prevent="onToggleItem(row.group, item)"
                        @keydown.enter.prevent="onToggleItem(row.group, item)"
                      >
                        <span class="item__box" aria-hidden="true">
                          <span v-if="item.checked" class="item__tick">✓</span>
                        </span>
                        <span class="item__name">{{ item.name }}</span>
                        <span v-if="item.amount" class="item__amount">{{ item.amount }}</span>
                      </li>
                    </ul>
                  </div>

                  <div class="plan__foot">
                    <button
                      type="button"
                      class="plan__reset"
                      :aria-label="`重置 ${row.plan.name} 的勾选`"
                      @click="onResetPlan(row.plan.id)"
                    >重置勾选</button>
                  </div>
                </template>
              </div>
            </li>
          </ul>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.list-page {
  display: flex;
  flex-direction: column;
  gap: 18px;
}

.block {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.block__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  padding: 0 2px;
}

.block__title {
  font-size: 15px;
  font-weight: 700;
  color: var(--text);
}

.block__count {
  font-size: 12px;
  color: var(--muted);
}

.block__count--done {
  color: #276341;
  font-weight: 600;
}

.load-error {
  font-size: 13px;
  color: var(--danger);
  padding: 8px 12px;
  background: #fdecea;
  border-radius: 10px;
}

/*
 * 买菜页的空态比别处紧一档（20px vs 全局 36px）。
 *
 * 这是**密度差异，不是重复**：其余五处的空态占着半屏空白页，
 * 值得用大留白把「这里什么都没有」说清楚；而这里是「这顿吃什么」区块内部、
 * 记下第一道菜之后就再也不出现的一句话提示，撑太高反而把区块推得不像空。
 *
 * 全局 `.empty` 仍是唯一的基础定义（字号、居中等），这里只覆盖留白和字号。
 */
.empty {
  padding: 20px 16px;
  font-size: 13px;
  line-height: 1.8;
  color: var(--muted);
  text-align: center;
}

/* 「去转盘」「去菜谱」这两个行内链接：它们是空态里唯一能点的地方。 */
.empty__link {
  color: var(--primary);
  font-weight: 600;
  text-decoration: none;
}

/* —— 便签区 —— */
/*
 * 餐次组之间要留白。
 *
 * 这个 div 是 1.13.4 合并两区时加的：早先每个 `.meal` 直接挂在 `.block` 下，
 * 靠 `.block` 的 `gap: 10px` 分隔；加了一层包裹后父元素变了，
 * 不给 `.meals` 自己的 gap 的话，「早餐 / 午餐 / 晚餐」三组会贴成一坨。
 */
.meals {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.meal {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.meal__title {
  display: flex;
  align-items: center;
  gap: 6px;
  font-size: 12px;
  font-weight: 600;
  color: var(--muted);
  padding: 0 2px;
}

.meal__count {
  font-size: 11px;
  color: var(--muted);
  background: var(--fill);
  border-radius: 999px;
  padding: 0 6px;
  line-height: 16px;
}

.plans {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.plan {
  /*
   * 收起时是一行（约 44px），展开后往下长。
   * 早先后者在另一个区里又完整出现一遍，同一道菜占两份高度。
   */
  display: flex;
  flex-direction: column;
  padding: 0;
  overflow: hidden;
}

.plan__head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 8px 4px 4px;
}

/*
 * 展开按钮吞掉整行左侧（名字 + 进度 + 箭头），右侧「看做法 / ✕」是独立目标。
 *
 * 不给整行加 click：那样点「看做法」会同时触发展开，
 * 而跳转前又展开一下，回来就停在展开态 —— 用户没要求展开。
 */
.plan__toggle {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 6px 7px 8px;
  text-align: left;
  /* 触控目标：整行高度就是 44px，达到可点标准 */
  min-height: 36px;
}

.plan__name {
  font-size: 15px;
  font-weight: 600;
  color: var(--text);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  flex: 1;
  min-width: 0;
}

.plan__name--stale {
  color: var(--muted);
}

/*
 * 收起态也要看得见进度 —— 否则「这道菜买完没」得挨个点开才知道。
 * 数字用 tabular-nums，避免 1/7 → 2/7 时宽度跳动。
 */
.plan__progress {
  font-size: 11px;
  font-weight: 600;
  color: var(--ink-soft);
  flex-shrink: 0;
  font-variant-numeric: tabular-nums;
}

.plan__progress--none {
  color: var(--muted);
  font-weight: 400;
}

.plan__arrow {
  flex-shrink: 0;
  color: var(--muted);
}

/*
 * 「看做法」这一格：用户原话「点名称跳转菜谱没提示」。
 * 之前菜名本身就是链接，但外表和普通文字一样，没人知道能点。
 *
 * 外观（糖莓色文字 + 画出来的箭头 + 间距）在 `GoLink.vue`，全站同一份。
 * 这里只留本页特有的那一点：这一行左右都是小控件（展开箭头、删除 ✕），
 * 链接要给一点内边距撑出独立的点击区，不然会贴着 ✕ 误触。
 */
.plan__link {
  padding: 4px 6px;
  border-radius: 7px;
}

.plan__link:active {
  background: var(--fill);
}

.plan__del {
  flex-shrink: 0;
  width: 28px;
  height: 28px;
  border-radius: 50%;
  color: var(--muted);
  font-size: 13px;
  line-height: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--fill);
}

.plan__del:active {
  background: var(--chip-fill);
}

/* —— 展开的清单 —— */
.plan__body {
  padding: 0 14px 4px;
  border-top: 1px solid var(--border);
}

.plan__foot {
  display: flex;
  justify-content: flex-end;
  padding: 2px 0 4px;
}

.plan__reset {
  font-size: 11px;
  color: var(--muted);
  flex-shrink: 0;
  padding: 3px 8px;
  border-radius: 6px;
  /* 和上面食材行的右边界对齐：.plan__body 有 14px 内边距，这里退掉 8px 让文字贴齐 */
  margin-right: -6px;
}

.plan__reset:active {
  background: var(--fill);
}

.plan__none {
  font-size: 12px;
  color: var(--muted);
  padding: 12px 0 8px;
}

.items {
  list-style: none;
  margin: 0;
  padding: 0;
}

/*
 * 一行食材：勾选框 + 名字 + 用量。
 *
 * 勾选态的视觉区分有**三条**通道，不只有颜色 ——
 * 用户明确要求「勾选字体和未勾选字体颜色或者 ui 上有区分，容易分辨」。
 * 只靠颜色的话，在商场强光下（最需要看清单的场景）浅色差异根本看不出来：
 *   1. 勾选框里出现 ✓（形状变了）
 *   2. 名字加删除线（形状变了）
 *   3. 整行字色变浅（颜色）
 * 前两条是主通道，退化成黑白也能分辨。
 */
.item {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding: 5px 0;
  cursor: pointer;
  border-bottom: 1px solid rgba(246, 231, 234, 0.6);
  /*
   * 行高必须显式给，不能用默认的 1.5。
   *
   * 14px 字 × 1.5 = 21px，比 18px 的勾选框还高，于是每行都是「21px 文字
   * 撑着」而不是「18px 方框撑着」—— 实测行高 33.3px，其中 5px 纯属
   * 默认行距。写成 1.2（16.8px）之后撑行的是勾选框，行高落到 29px。
   */
  line-height: 1.2;
}

.item:last-child {
  border-bottom: none;
}

.item__box {
  flex-shrink: 0;
  width: 18px;
  height: 18px;
  border-radius: 5px;
  border: 1.5px solid #d9c4cb;
  display: flex;
  align-items: center;
  justify-content: center;
  align-self: center;
  transition: background 0.15s, border-color 0.15s;
}

.item__tick {
  font-size: 11px;
  line-height: 1;
  color: #fff;
  font-weight: 700;
}

.item__name {
  font-size: 14px;
  color: var(--text);
  font-weight: 500;
  flex-shrink: 0;
}

.item__amount {
  font-size: 12px;
  color: var(--muted);
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* 已勾选：框填满 + 打勾、名字划线变灰、用量更淡 */
.item--checked .item__box {
  background: #7fa88c;
  border-color: #7fa88c;
}

.item--checked .item__name {
  color: var(--muted);
  font-weight: 400;
  text-decoration: line-through;
  text-decoration-color: rgba(122, 107, 114, 0.55);
}

.item--checked .item__amount {
  color: #b3a6ac;
  text-decoration: line-through;
  text-decoration-color: rgba(179, 166, 172, 0.5);
}

/* —— 用途分组：主料 / 配菜 / 调料 / 其他 —— */
/*
 * 分组标题是**说明性**的，不是内容，所以压到最小还认得出的程度。
 *
 * 早先每组标题带 8px 上边距 + 20.5px 高，三道分组就是 61px ——
 * 用户的原话是「目前就几种食材这卡片就这么大」。4 样食材的卡片里
 * 标题占 31%，这显然不对：标题只是告诉你下面几行是什么，不该和食材
 * 一样占地方。现在压到 ~17px 一组，且**只保留一套渲染路径** ——
 * 没有「只有 1 样时走内联」那种特殊情况，那是把一个问题换成两个代码分支。
 */
.bucket {
  margin-top: 5px;
}

.bucket:first-of-type {
  margin-top: 7px;
}

.bucket__head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
  line-height: 1.15;
  padding: 0 0 1px;
}

/*
 * 分组标题：**故意**和详情页的 `.prepgroup__title` 不同。
 *
 * 两处都写着「主料 / 配料 / 调料」，但承担的任务不一样：
 * 详情页那是配料表的段落小标，读者已经在看这道菜了，安静即可（灰、600）；
 * 买菜页这里是你正拎着袋子逐行核对时的分界，要一眼扫到（主题色、700）。
 * 早先这行注释声称「和 `.prepgroup__title` 对齐」—— 那是假话，
 * 两边的数值从来就没一样过；写在这里免得下一个人照着注释去改错。
 */
.bucket__title {
  font-size: 12px;
  font-weight: 700;
  color: var(--primary);
  letter-spacing: 0.3px;
}

.bucket__num {
  font-size: 11px;
  color: var(--muted);
}

.bucket__done {
  font-size: 11px;
  color: #276341;
  font-weight: 600;
}
</style>
