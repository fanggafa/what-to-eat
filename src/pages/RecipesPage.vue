<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { useDishStore } from '@/stores'
import type { Dish } from '@/types'
import DishList from '@/components/DishList.vue'
import EmptyState from '@/components/EmptyState.vue'
import PageHead from '@/components/PageHead.vue'
import ResultBar from '@/components/ResultBar.vue'
import BrowseToolbar from '@/components/BrowseToolbar.vue'
import FilterDrawer from '@/components/FilterDrawer.vue'
import { useBrowseFilters } from '@/composables/useBrowseFilters'
import { useScrollMemory } from '@/composables/useScrollMemory'

const dishStore = useDishStore()

/*
 * 返回本页时把滚动位置放回去（1.15.0）。
 *
 * 888 张卡滚到哪儿、点进详情看一眼做法、再返回 —— 原来会回到顶部，
 * 前面找的位置全白费。行为在 composable 里（和收藏/喜好两页共用一份），
 * 这里只声明「本页要记位置」。
 */
useScrollMemory('recipes')

/*
 * 搜索 + 筛选条件（1.15.1 收进 `useBrowseFilters`）。
 *
 * 收藏管理 / 喜好管理两页要的是**一模一样的七样东西**：关键词、抽屉条件、
 * 抽屉开关、hasFilter、判据、apply、reset。所以不再各存一份 ——
 * 那七样原来只长在这一页里，1.15.1 要复制两遍，复制之后必然漂移。
 *
 * 用户原话：「转盘页面的筛选菜品挺好，复用一个到菜谱页面，
 * 菜谱页面那个筛选项太丑，就不要了」。
 *
 * 这一页原本有五套东西回答「筛哪些菜」：
 *   ① 关键词搜索框
 *   ② 「只看收藏」开关胶囊
 *   ③ 「已停用」开关胶囊
 *   ④ 分类 chip 行（前 4 个 + 「更多 ▾」折叠区）
 *   ⑤ 口味 chip 行（前 5 个 + 「更多 ▾」折叠区）
 * 其中 ②③ 已经搬去「我的」下面的收藏管理 / 喜好管理两个独立页面，
 * ④⑤ 换成转盘那条筛选条 + 抽屉。于是这一页**只剩「按条件筛」这一条路**，
 * 并且用的是全站同一套控件。
 *
 * 抽屉的状态形状完全沿用 `WheelFilters`（时段 / 口味 / 分类数组）——
 * 不新造一个「菜谱页专用的筛选类型」。同一个抽屉组件、同一个
 * `matchesDish` 判据，两个页面就不可能给出不同答案。
 */
const {
  keyword,
  filters,
  drawerVisible,
  hasFilter,
  matches,
  applyFilters,
  resetFilters,
  clearFilters,
} = useBrowseFilters()

/**
 * 菜谱页列出的是「全部菜品」，与候选池同一份数据。
 *
 * 早先这里读独立的 recipes 表，内置的 224 道菜不在其中，
 * 于是候选池有菜、菜谱页却空空如也。现在一道菜一行，做法是它的字段。
 *
 * 不按「有没有做法」过滤：新加的菜可能还没写做法，
 * 但它确实是池里的菜，藏起来只会让用户以为「加了却没生效」。
 *
 * **不再有 onlyFavorite / onlyDisabled 两个收窄**：这两个开关搬去了
 * 「我的」页的收藏管理 / 喜好管理。菜谱页的定位回到「翻全部菜」，
 * 想看收藏或者看停用的，各自有专门的页面。
 */
const source = computed<readonly Dish[]>(() => dishStore.dishes)

/*
 * 判据走 `matchesDish`，不在这里重写一遍 includes。
 *
 * 这一页和转盘页的区别只有**数据源**：这里可以是全部菜（含停用），
 * 转盘只迭代启用的菜。「一条菜命中没命中」是同一个问题，答案必须只有一份 ——
 * 早先这里自建了一套单值判断（选择 chip 只存一个字符串），
 * 于是同一组条件在两个页面会给出不同结果。现在连筛选条件的形状都一致了。
 */
const filtered = computed(() => source.value.filter(matches))

const hasAnyRecipe = computed(() => dishStore.dishes.length > 0)

/**
 * 概况行里「能转 / 停用」两个数，**必须数在当前筛选结果里**。
 *
 * 原来这两个数直接读 store 的全库 getter，于是概况行自相矛盾：
 * 搜「鸡」之后同一行写着「共 177 道 · 能转 887 道 · 停用 1 道」——
 * 左边数的是筛出来的 177 张卡，右边报的是全库 888 道的启用情况，
 * 两个数字在同一行里指的不是同一批菜。用户读起来只会觉得这行数字坏了。
 *
 * 口径统一到 `filtered` 之后，左边和右边说的就是同一批菜：
 * 没筛时仍然是 888 / 887 / 1（和改动前一模一样），筛完之后
 * 「177 道，全部启用」才是真的。
 *
 * 注意这里**不是**把 store 的 getter 再算一遍（那才是「同一个数算两遍」）：
 * store 那几个是全库的、给「我的」页用的，这两个是筛选结果的，
 * 数据源不同，是两个不同的数。
 */
const filteredEnabled = computed(() => filtered.value.filter((d) => d.isEnabled).length)
const filteredDisabled = computed(() => filtered.value.length - filteredEnabled.value)

/**
 * 概况行右半边的那句话。
 *
 * 只在筛出**停用菜**时才报两个数：只说「停用 1 道」看不出基数，
 * 只说「176 道」看不出关掉了几道；一道停用的都没筛出来时就说「全部启用」，
 * 因为左边已经说了「共 N 道」，同一个数字不必在 39px 里出现两次。
 */
const stateText = computed(() =>
  filteredDisabled.value
    ? `能转 ${filteredEnabled.value} 道 · 停用 ${filteredDisabled.value} 道`
    : '全部启用',
)

/*
 * 1.15.0 之后本页**不再**从 store 取任何计数。
 *
 * 概况行改成数筛选结果了（见 `filteredEnabled`）；「我的」页要的全库计数
 * 由那边自己读 store，本页一个都不需要。原来这里解构了四个
 * （totalCount / enabledCount / disabledCount / favoriteCount），
 * 其中三个在 1.14.3 搬走那两枚开关后就已经没人读了 ——
 * 留着四个只被解构、不被读的名字，下一个人会以为它们还在起作用。
 */

/**
 * 卡片上改完启用 / 收藏之后。
 *
 * 这里**故意是空的**：列表 `filtered` 直接算自 `dishStore.dishes`，
 * store 换了对象，视图自己就更新了。早先那版要把新对象写回某个局部数组，
 * 是因为它自己另存了一份快照 —— 现在没有快照，也就没有要同步的东西。
 *
 * 留着这个命名明确的空函数而不是 `@toggled="() => {}"`：
 * 读代码的人会先问「改完状态不用处理吗」，这里能直接回答他。
 */
function onDishChanged(): void {}

onMounted(() => {
  void dishStore.load()
})
</script>

<template>
  <div class="page">
    <!-- 页面头部统一走 PageHead（1.12.0），字号/间距只在那里定义一次。 -->
    <PageHead title="菜谱" subtitle="收藏的做法，随时翻出来照着做" />

    <!--
      搜索 + 筛选（1.15.1 收进 `BrowseToolbar`）。

      这一块原来只长在菜谱页上：一个 `SearchBox` + 一条 `FilterBar` +
      8px 间距。1.15.1 收藏管理 / 喜好管理也要同一套，于是收成组件 ——
      三页的间距、控件顺序、提示语位置从此只有一份定义。

      面板顺序是「搜索在上、筛选在下」：搜索是高频动作（有明确目标时
      直接打字），筛选是浏览时用来收窄的。反过来会让每次进来都得
      先跨过一条筛选条才够得到输入框。
    -->
    <BrowseToolbar
      v-if="hasAnyRecipe"
      v-model:keyword="keyword"
      v-model:visible="drawerVisible"
      :filters="filters"
      :count="filtered.length"
      :has-filter="hasFilter"
      placeholder="搜索菜名或食材"
      label="搜索菜谱"
      hint="按时段、口味、分类挑一挑"
    />

    <!--
      结果条：只剩「共 N 道」+ 启用概况。

      早先这里右侧还挂着「只看收藏」和「已停用」两个开关胶囊 ——
      它们 1.14.3 搬去了「我的」页下面的收藏管理 / 喜好管理。
      搬的理由是：筛选条回答「这道菜是什么」，那两个开关回答
      「我要看哪一堆菜」，是两种不同层级的操作，挤在一起时
      右侧 34px 的星星和左侧的计数条互相抢位置。
    -->
    <!--
      概况行（1.14.3 抽成 `ResultBar`）。

      收藏管理 / 喜好管理两页也要说「这一堆菜现在什么情况」，
      所以这一行的样式不能再只长在这一页里 —— 抽成组件，三页共用一份。

      1.15.0 修的是**数的口径**：右边那两个数原来读全库，
      于是搜「鸡」之后同一行写着「共 177 道 · 能转 887 道」，
      左边数的是筛出来的卡、右边报的是全库。现在两边都数 `filtered`，
      同一行里的数字终于指的是同一批菜（见 `filteredEnabled` 的注释）。
    -->
    <ResultBar :count="filtered.length" :state="stateText" />

    <EmptyState v-if="!hasAnyRecipe" card>
      <template #icon>📖</template>
      <p>还没有菜谱</p>
      <p class="small">在「食材」里挑几样食材，就能把喜欢的做法收进来</p>
      <template #action>
        <router-link to="/ingredients" class="btn btn--soft btn--sm">去挑食材</router-link>
      </template>
    </EmptyState>

    <EmptyState v-else-if="!filtered.length" card>
      <template #icon>🔍</template>
      <p>筛选无结果</p>
      <p class="small">换个关键词或清空筛选再试试</p>
      <template v-if="hasFilter" #action>
        <button type="button" class="btn btn--soft btn--sm" @click="clearFilters">清空筛选</button>
      </template>
    </EmptyState>

    <DishList v-else :dishes="filtered" removable @changed="onDishChanged" />

    <!--
      筛选抽屉（1.14.3）。

      和转盘页是**同一个组件、同一个 props 形状**（`WheelFilters`），
      调它的方式也一模一样（`@apply` 落条件、`@reset` 清空、`@close` 收起）。
      两页唯一不同的是「筛完之后在哪个数据源上迭代」。
    -->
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
 * `.page-head` 的三个类已经搬进 `PageHead.vue`（1.12.0）。
 * 之前这里和 `IngredientsPage.vue` 各存了一份一模一样的 22px/800 + 13px/--muted，
 * 改一处就得记得改两处 —— 现在只留组件里那一份。
 */

/*
 * `.search` / `.search__icon` / `.search__input` 三个类已删除（1.12.0）
 * —— 它们和 IngredientsPage 里那份逐字相同（连 16 行 CSS 都是复制的），
 * 现在统一走 `SearchBox.vue`。
 */

/*
 * 筛选区（1.14.3）：一条筛选条 + 一行结果。
 *
 * 这一段原来有六块：统计条、两行 chip 筛选、各自的行布局、
 * chip 尺寸补偿、「更多」箭头开关。用户说「菜谱页面那个筛选项太丑」，
 * 于是整块换成了转盘页那条 `FilterBar` + `FilterDrawer`。
 *
 * 换掉的不只是外观，还有**这段 CSS 存在的理由**：
 * 从前这里的每条数值都在跟「一行塞不塞得下」较劲 ——
 * chip 内边距收到 8px、标签只能写两个字、字号不敢上 13px、
 * 高度卡在 34px 以免整块超过 120px。那些约束全部来自
 * 「筛选条件摊在页面上」这个决定。条件搬进抽屉之后，
 * 页面上只剩一条固定高度的卡片，这些补偿一个都不需要了。
 *
 * 所以这里不再保留任何 `.filters__row` / `.filters__chips` /
 * `.chip--more` / `.stattoggle` 规则：留着没人命中的规则，
 * 下一个人会以为它们还在起作用。
 */
.filters {
  margin-top: 14px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

/*
 * `.list` / `.recipe` 两条规则已搬进 `components/DishList.vue`（1.14.3）。
 *
 * 它们管的是「一列卡片之间怎么排、按下去怎么回弹」，和这一页筛什么菜无关。
 * 收藏管理、喜好管理两个新页面要的是同一个列表，留着这份就等于让它们
 * 各抄一遍 —— 用户的原话是「功能或者 ui 是一样的，尽量使用一套逻辑代码完成」。
 */
</style>
