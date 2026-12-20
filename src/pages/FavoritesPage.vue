<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { storeToRefs } from 'pinia'
import { useDishStore } from '@/stores'
import DishList from '@/components/DishList.vue'
import EmptyState from '@/components/EmptyState.vue'
import ResultBar from '@/components/ResultBar.vue'
import TopBar from '@/components/TopBar.vue'
import BrowseToolbar from '@/components/BrowseToolbar.vue'
import FilterDrawer from '@/components/FilterDrawer.vue'
import { useBrowseFilters } from '@/composables/useBrowseFilters'
import { useScrollMemory } from '@/composables/useScrollMemory'

/**
 * 收藏管理。
 *
 * ## 为什么单独一页（1.14.3）
 *
 * 用户原话：「菜谱的只看收藏和启停改到我的页面，单做一个功能页面，
 * 文案分别是收藏管理和喜好管理」。
 *
 * 「只看收藏」原先只是菜谱页上一枚开关胶囊：它不改变任何数据，
 * 只把列表收窄成十几道。这个动作有两个问题 ——
 *   1. 它是**浏览意图**，不是**筛选条件**。筛选条件回答「这道菜是什么」，
 *      而它回答「我要看哪一堆菜」，混在筛选条旁边属于层级错配；
 *   2. 取消收藏是一件要看得清、点得准的事，而菜谱页上星星挨着卡片边缘，
 *      列表里也看不出「刚取消的是哪一道」。
 *
 * 单独一页之后，这一页只干一件事：把收藏的菜列出来，允许在这里取消。
 * 所以 `removable` 传 true —— 这一页就是整理收藏的正式入口。
 *
 * ## 为什么 1.15.1 终于加了搜索和筛选
 *
 * 上一版这里写着「收藏是用户自己攒的，量级最多几十道，滑两屏能到底，
 * 不需要搜索」—— 那是**猜的**。同一份数据在喜好管理页是 888 道、152 屏，
 * 而收藏量直接取决于用户点过多少次星星，没有理由假设它只有几十。
 *
 * 更要紧的不是数量，而是**这一页原本没有搜索框**：
 * 用户在这页的诉求只有一个 ——「把我记得的那道找出来」，
 * 而全站别处都能搜，唯独「我自己的收藏」搜不了。
 * 收藏越多，这页越没法用。
 *
 * 排序仍然不做：那需要在 `Dish` 上加 `favoritedAt` 并处理老数据的空值，
 * 而搜索已经解决了「找得到」这个真问题。
 *
 * ## 搜索/筛选的逻辑不在这页里
 *
 * 状态和行为都在 `useBrowseFilters`，控件长相在 `BrowseToolbar` ——
 * 菜谱页、喜好管理页用的是同一份。理由和 `ResultBar.vue` 里写的一样：
 * 同一件事各写一份，就会各漂移一点。
 */
const dishStore = useDishStore()

/* 返回本页时把滚动位置放回去（1.15.0），理由见 useScrollMemory。 */
useScrollMemory('favorites')
const { favorites, favoriteCount, totalCount } = storeToRefs(dishStore)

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
 * 这一页列出的菜。
 *
 * 判据走 `matches`（内部是 `useBrowseFilters` 封装的 `matchesDish`），
 * 不在页面里再拼一次条件对象 —— 少一次拼装就少一次「漏传一个维度」的机会，
 * 也保证这一页「筛出这道菜」和菜谱页用的是同一个函数。
 */
const list = computed(() => favorites.value.filter(matches))

/**
 * 概况行右半边那句话。
 *
 * 三种情况说三句不同的话，因为它们回答的是不同的问题：
 *   · 一道都没收藏 —— 「还没有收藏」，这是常态空态；
 *   · 有收藏但筛住了 —— 报出「筛出几道（共收藏几道）」，
 *     让用户知道收藏没丢、只是被条件挡住了；
 *   · 没筛 —— 「从全部 N 道里挑出来的」，说清这堆菜的占比。
 *
 * 上一版只有前两种，因为那时不能筛。加了搜索之后如果还写
 * 「从全部 888 道里挑出来的」，在筛不到东西时就成了答非所问。
 */
const stateText = computed(() => {
  if (!favoriteCount.value) return '还没有收藏'
  if (hasFilter.value) return `筛出 ${list.value.length} 道 · 共收藏 ${favoriteCount.value} 道`
  return `从全部 ${totalCount.value} 道里挑出来的`
})

/**
 * 空态文案分三种，不能共用一句。
 *
 * 「一道都没收藏」和「有收藏但筛不出来」在这一页长得一样，
 * 但该做的事完全不同：前者要去菜谱页点星星，后者该换个词或清空条件。
 * 上一版两类还能共用一句「这些收藏都不满足当前条件」，
 * 因为那时没有搜索、用户唯一能做的就是取消筛选；现在有了搜索框，
 * 同一句话会让用户不知道该改搜索词还是改抽屉。
 */
const emptyHint = computed(() =>
  favoriteCount.value
    ? '收藏里没有符合当前条件的，换个词或者清空筛选试试'
    : '在菜谱页点卡片右上角的星星，收藏的菜就会出现在这里',
)

onMounted(() => {
  void dishStore.load()
})
</script>

<template>
  <div class="page">
    <!--
      子页面统一走 TopBar：这一页不在底部 tab 里，必须有个明确的返回。
      fallback 指 /my —— 用户从「我的」点进来，直接进（比如从收藏卡跳转或
      刷新后 history 里没有上一页）时也该回「我的」，而不是回首页。
    -->
    <TopBar title="收藏管理" fallback="/my" />

    <!--
      这里**不用 PageHead 再写一遍标题**（1.14.3）。

      顶栏已经居中写着「收藏管理」，页头再写一次「收藏管理」——
      同一句话在一屏里出现两次、字号还不一样。这不是配色问题，
      是同一条信息被两套规格各讲了一遍。照抄其它子页面（设置、编辑菜谱）：
      子页面只留 TopBar，页头位置放**内容概况**。
    -->
    <ResultBar :count="list.length" :state="stateText" />

    <!--
      搜索 + 筛选（1.15.1）。

      只在**有收藏**时出现：一道都没收藏时摆个搜索框，用户搜什么都是空的，
      那不是功能，是噪音。空态里已经写清了该去干什么。
    -->
    <BrowseToolbar
      v-if="favoriteCount"
      v-model:keyword="keyword"
      v-model:visible="drawerVisible"
      :filters="filters"
      :count="list.length"
      :has-filter="hasFilter"
      placeholder="搜索收藏的菜"
      label="搜索收藏的菜"
      hint="按时段、口味、分类挑一挑"
    />

    <DishList v-if="list.length" :dishes="list" removable>
      <template #empty />
    </DishList>

    <EmptyState v-else card>
      <template #icon>{{ favoriteCount ? '🔍' : '★' }}</template>
      <p>{{ favoriteCount ? '收藏里没有符合的菜' : '还没有收藏的菜' }}</p>
      <p class="small">{{ emptyHint }}</p>
      <template #action>
        <button
          v-if="favoriteCount && hasFilter"
          type="button"
          class="btn btn--soft btn--sm"
          @click="clearFilters"
        >清空筛选</button>
        <router-link v-else to="/recipes" class="btn btn--soft btn--sm">去菜谱挑一挑</router-link>
      </template>
    </EmptyState>

    <!-- 抽屉和菜谱页 / 喜好管理页是同一个组件、同一套回调 -->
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
 * 这一页没有自己的样式。
 *
 * 概况行在 `ResultBar.vue`，搜索筛选在 `BrowseToolbar.vue`，列表的排布在
 * `DishList.vue`，空态在 `EmptyState.vue`，返回条在 `TopBar.vue` ——
 * 一条都不留是有意的。上一版收藏相关的几处各写了一点 margin，
 * 结果同一个列表在三个页面上的间距差了 2px。
 */
</style>
