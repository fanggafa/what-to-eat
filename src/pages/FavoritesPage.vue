<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { storeToRefs } from 'pinia'
import { useDishStore } from '@/stores'
import { matchesDish } from '@/utils/filter'
import DishList from '@/components/DishList.vue'
import EmptyState from '@/components/EmptyState.vue'
import ResultBar from '@/components/ResultBar.vue'
import TopBar from '@/components/TopBar.vue'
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
 * ## 为什么不分页 / 不加排序
 *
 * 收藏是用户自己攒的，量级最多几十道，滑两屏能到底。
 * 加排序（按菜名 / 按收藏时间）意味着要在 `Dish` 上加 `favoritedAt`、
 * 要处理老数据的空值 —— 而这几十道菜的顺序问题，用户从没提过。
 */
const dishStore = useDishStore()

/* 返回本页时把滚动位置放回去（1.15.0），理由见 useScrollMemory。 */
useScrollMemory('favorites')
const { favorites, favoriteCount, totalCount } = storeToRefs(dishStore)

/**
 * 副标题：说清「几道 / 占多少」。
 *
 * 只写「N 道」看不出比例，只写比例没有基数。两个都给，
 * 用户才知道自己收藏得算多还是少 —— 这也是我的页那张收藏卡在说的同一件事，
 * 那里是概览，这里是明细。
 */
const stateText = computed(() =>
  favoriteCount.value
    ? `从全部 ${totalCount.value} 道里挑出来的`
    : '还没有收藏',
)

/*
 * 空态文案分两种，不能共用一句。
 *
 * 「一道都没收藏」和「收藏过但现在空了」在这一页看起来一样，
 * 但用户的心态不同：前者是「我来看看收藏什么」，后者常见于刚在这里
 * 取消掉最后一道。所以未收藏数也是 0 时说的是「去菜谱页点星星」。
 */
const emptyHint = computed(() =>
  favoriteCount.value === 0
    ? '在菜谱页点卡片右上角的星星，收藏的菜就会出现在这里'
    : '这些收藏都不满足当前条件',
)

/**
 * 这一页不做筛选，但仍然按 `matchesDish` 的空条件过一遍。
 *
 * 看起来像多此一举，其实是**故意的**：它保证这一页列出的菜和菜谱页
 * 「筛出这道菜」用的是同一个函数。某天 `matchesDish` 加了默认排除规则
 * （比如排除已停用），这里会自动跟着一致，而不是悄悄列出别处看不到的菜。
 */
const list = computed(() =>
  favorites.value.filter((d) => matchesDish(d, {})),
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

      概况行走和菜谱页同一个 `ResultBar` —— 三页说的都是
      「这一堆菜现在什么情况」，长得就该一样。
    -->
    <ResultBar :count="favoriteCount" :state="stateText" />

    <DishList v-if="list.length" :dishes="list" removable>
      <template #empty />
    </DishList>

    <EmptyState v-else card>
      <template #icon>★</template>
      <p>还没有收藏的菜</p>
      <p class="small">{{ emptyHint }}</p>
      <template #action>
        <router-link to="/recipes" class="btn btn--soft btn--sm">去菜谱挑一挑</router-link>
      </template>
    </EmptyState>
  </div>
</template>

<style scoped>
/*
 * 这一页没有自己的样式。
 *
 * 概况行在 `ResultBar.vue`，列表的排布在 `DishList.vue`，空态在
 * `EmptyState.vue`，返回条在 `TopBar.vue` —— 一条都不留是有意的。
 * 上一版收藏相关的几处各写了一点 margin，结果同一个列表在三个页面上的
 * 间距差了 2px；概况行也一样，写在页面里就是第三份。
 */
</style>
