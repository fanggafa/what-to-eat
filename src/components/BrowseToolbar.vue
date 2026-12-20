<script setup lang="ts">
import SearchBox from '@/components/SearchBox.vue'
import FilterBar from '@/components/FilterBar.vue'
import type { WheelFilters } from '@/types'

/*
 * 收藏管理 / 喜好管理两页顶上的「找得到它」工具条（1.15.1）。
 *
 * ## 为什么是一个组件
 *
 * 用户的原话是「功能或者ui是一样的，尽量使用一套逻辑代码完成」。
 * 这两页的处境**完全一致**：都是「一堆我自己的菜」，都长着搜索框 + 筛选条，
 * 都靠 `matchesDish` 判据。各写一遍就是两份同样的模板 ——
 * 而且下一版要给其中一页加条件时，另一页必然落后。
 *
 * ## 它只管长相，不管状态
 *
 * 关键词、条件、`hasFilter`、重置口径全在 `useBrowseFilters` 里，
 * 由页面持有。这个组件只把两个控件摆好、把间距定一次。
 *
 * ## 为什么不在这里算 `hasFilter`（1.16.1 更正）
 *
 * 1.15.1 这里声明过一个 `hasFilter` prop，三个页面也都老老实实传了
 * —— 而组件内部**一次都没用过**。这不是"预留"，是死参数：读代码的人会
 * 以为筛选条的文案和主色由页面的 `hasFilter` 驱动，实际上决定它们的是
 * `FilterBar` 自己从条件算出来的那一个。同一件事两个名字，改哪边都像改错。
 *
 * 现在删掉。筛选条的主色由它自己算（它得知道自己显示了什么），
 * 页面的 `hasFilter` 只用来决定空态说哪句话 —— 两件事本来就不同，
 * 各留一个即可。
 *
 * 搜索词通过 `keyword` 显式传给筛选条：它和抽屉里的条件一起决定
 * 列表剩几道，就得一起被念出来。
 */
withDefaults(
  defineProps<{
    /** 抽屉里当前的条件。组件只显示它，改由抽屉和页面负责。 */
    filters: WheelFilters
    /** 筛完之后有多少道 —— 显示在筛选条右侧。 */
    count: number
    /** 输入框提示语。 */
    placeholder?: string
    /** 无障碍标签。 */
    label?: string
    /** 没筛选时筛选条第二行说什么。 */
    hint?: string
  }>(),
  {
    placeholder: '搜索菜名或食材',
    label: '搜索',
    hint: '按时段、口味、分类挑一挑',
  },
)

const keyword = defineModel<string>('keyword', { required: true })
const visible = defineModel<boolean>('visible', { required: true })
</script>

<template>
  <div class="browse">
    <SearchBox v-model="keyword" :placeholder="placeholder" :label="label" />

    <FilterBar
      :filters="filters"
      :count="count"
      :keyword="keyword"
      :hint="hint"
      @open="visible = true"
    />
  </div>
</template>

<style scoped>
/*
 * 搜索框和筛选条之间的间距，只在这里定一次。
 *
 * 早先这 8px 写在菜谱页自己的 `.filters` 里；如果另外两页各抄一份，
 * 三处的间距就会各差 1~2px（`ResultBar.vue` 的注释里记着同类教训）。
 */
.browse {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-top: 14px;
}
</style>
