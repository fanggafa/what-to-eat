<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { storeToRefs } from 'pinia'
import { useDishStore } from '@/stores'
import type { Dish } from '@/types'
import DishList from '@/components/DishList.vue'
import EmptyState from '@/components/EmptyState.vue'
import ResultBar from '@/components/ResultBar.vue'
import TopBar from '@/components/TopBar.vue'
import BrowseToolbar from '@/components/BrowseToolbar.vue'
import FilterDrawer from '@/components/FilterDrawer.vue'
import { useBrowseFilters } from '@/composables/useBrowseFilters'
import { useScrollMemory } from '@/composables/useScrollMemory'

/**
 * 喜好管理。
 *
 * ## 为什么单独一页（1.14.3）
 *
 * 用户原话：「菜谱的只看收藏和启停改到我的页面，单做一个功能页面，
 * 文案分别是收藏管理和喜好管理」。
 *
 * 「已停用」原先只是菜谱页上一枚灰色开关胶囊，点下去把列表收窄到
 * 那几道被关掉的菜。可它**同时**在说两件事：「哪些菜不参与抽选」
 * 和「我在这里改题」。而改题的动作（心形按钮）本来就长在每张卡片上，
 * 于是同一个概念在页面上出现了两次，一次是筛选、一次是操作。
 *
 * 现在这一页把「我改过的口味」摊开：停用的排在最前面。
 *
 * ## 为什么用「排前面」而不是再加一个筛选器
 *
 * 一个「只看不爱吃」的开关就是旧方案的翻版 —— 用户点进来是为了看
 * 自己关掉了哪些菜，那直接把它们顶到最上面，比让他再点一次要少一步，
 * 而且列表本身还是一份完整的「全部菜 + 各自的心是什么颜色」，
 * 顺便能看见哪些还开着。
 *
 * ## 为什么 1.15.1 又加了搜索和筛选
 *
 * 「排前面」只解决了「停用的那几道在哪」这一个问题。可这一页的实际内容是
 * **888 道菜、152 屏**（实测），用户要找的往往是某一道具体的菜 ——
 * 比如「我把口水鸡关掉了吗」。停用几道还好，停用几十道之后
 * 「排前面」就退化成了「还是得自己翻」。
 *
 * 搜索框解决的是这个问题。筛选用的是和菜谱页同一个抽屉 ——
 * 这两个控件与收藏管理页共用 `BrowseToolbar`，状态共用 `useBrowseFilters`。
 *
 * 差别只有一个：这一页多一条「停用排前面」的排序。它放在筛选**之后**，
 * 因为筛选决定「哪些菜进来」，排序决定「进来之后怎么排」，顺序不能反。
 */
const dishStore = useDishStore()

/* 返回本页时把滚动位置放回去（1.15.0），理由见 useScrollMemory。 */
useScrollMemory('taste')
const { enabledCount, disabledCount } = storeToRefs(dishStore)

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
 * 筛选结果（排序之前）。
 *
 * 单独留一份是因为概况行要数「筛出来的里面有几道不爱吃」，
 * 而 `list` 已经被排过序 —— 从排好序的数组里数出来是一样的，
 * 但分成两个 computed 更清楚：一个管「哪些菜」，一个管「怎么排」。
 */
const matched = computed(() => dishStore.dishes.filter(matches))

/**
 * 概况行右半边。
 *
 * 没筛选时说「能转 N 道 · 不爱吃 M 道」（这是这一页的老口径，说明的是全库）。
 * 一旦筛选生效，这两个数就必须改口 —— 它们原本是全库的，
 * 而左边那个数字已经变成筛选结果了，两个数指的不是同一批菜
 * （菜谱页 1.15.0 修过同一个毛病，见 `RecipesPage` 的 `filteredEnabled`）。
 */
const stateText = computed(() => {
  if (!hasFilter.value) {
    return disabledCount.value
      ? `能转 ${enabledCount.value} 道 · 不爱吃 ${disabledCount.value} 道`
      : '全部爱吃，都能转到'
  }
  const off = matched.value.filter((d) => !d.isEnabled).length
  return off
    ? `筛出 ${matched.value.length} 道 · 其中不爱吃 ${off} 道`
    : `筛出 ${matched.value.length} 道 · 全部爱吃`
})
/**
 * 停用的排前面，其余保持原顺序。
 *
 * 用 `[...a, ...b]` 分成两段，而不是 `sort((x, y) => Number(x.isEnabled) - Number(y.isEnabled))`：
 * `sort` 在 V8 上虽然稳定，但读代码的人得先确认这一点才敢相信
 * 「其余保持原顺序」。分成两段是显式的，也不改原数组。
 *
 * `dishStore.dishes` 是只读 getter 的结果，不在这里就地 sort ——
 * 就地排会改掉 store 里那个数组的顺序，菜谱页和转盘页跟着一起变。
 */
const list = computed(() => {
  const off = matched.value.filter((d) => !d.isEnabled)
  const on = matched.value.filter((d) => d.isEnabled)
  return [...off, ...on] as Dish[]
})

onMounted(() => {
  void dishStore.load()
})
</script>

<template>
  <div class="page">
    <TopBar title="喜好管理" fallback="/my" />

    <!--
      这里**不用 PageHead 再写一遍标题**（1.14.3）。

      顶栏已经居中写着「喜好管理」，页头再写一次「喜好管理」——
      同一句话在一屏里出现两次、字号还不一样。子页面（设置、编辑菜谱）
      一律只留 TopBar，页头位置放**内容概况**。

      概况行和菜谱页 / 收藏管理页共用 `ResultBar`。
    -->
    <ResultBar :count="list.length" :state="stateText" />

    <!-- 搜索 + 筛选（1.15.1），和收藏管理页共用同一个组件 -->
    <BrowseToolbar
      v-model:keyword="keyword"
      v-model:visible="drawerVisible"
      :filters="filters"
      :count="list.length"
      :has-filter="hasFilter"
      placeholder="搜索菜名或食材"
      label="搜索菜品"
      hint="按时段、口味、分类挑一挑"
    />

    <!--
      卡片右上角就是那颗心：红＝爱吃（会出现在转盘里），灰＝不爱吃。
      在这里点一下，这道菜立刻换到列表上半段 / 下半段 —— 位置的变化
      本身就是「改成功了」的反馈，不需要额外 toast（useDishActions 里那个
      toast 仍然会弹，说的是「不会出现在转盘里」这句更具体的话）。
    -->
    <DishList v-if="list.length" :dishes="list">
      <template #empty />
    </DishList>

    <EmptyState v-else card>
      <template #icon>{{ hasFilter ? '🔍' : '💗' }}</template>
      <p>{{ hasFilter ? '没有符合条件的菜' : '还没有菜品' }}</p>
      <p class="small">
        {{ hasFilter ? '换个关键词，或者清空筛选看看' : '在「食材」里挑几样，把喜欢的做法收进来' }}
      </p>
      <template #action>
        <button v-if="hasFilter" type="button" class="btn btn--soft btn--sm" @click="clearFilters">
          清空筛选
        </button>
        <router-link v-else to="/ingredients" class="btn btn--soft btn--sm">去挑食材</router-link>
      </template>
    </EmptyState>

    <!-- 抽屉和菜谱页 / 收藏管理页是同一个组件、同一套回调 -->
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
 * 和收藏管理一样，这一页不留自有样式：
 * 头部、搜索筛选、列表、空态、返回条全都走组件。
 */
</style>
