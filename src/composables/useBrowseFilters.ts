import { computed, ref } from 'vue'
import type { Dish, WheelFilters } from '@/types'
import { matchesDish } from '@/utils/filter'

/**
 * 「在菜里找菜」的那套状态：关键词 + 抽屉条件 + 重置口径。
 *
 * ## 为什么抽出来（1.15.1）
 *
 * 到 1.15.0 为止，菜谱页自己攒了这么一小套：`keyword`、`filters`、
 * `drawerVisible`、`hasFilter`、`applyFilters`、`resetFilters`、`clearFilters`。
 * 1.15.1 要给收藏管理 / 喜好管理也加上搜索和筛选 —— 这两页要的
 * 是**一模一样的七样东西**，差一个字都不会：同一个抽屉、同一个判据、
 * 同一套「点了重置之后关键词要不要清」的规矩。
 *
 * 复制两份的后果不是「多写几行」，而是**它们会各自漂移**：
 * 改菜谱页的 `hasFilter` 判据（比如忽略只含空格的搜索词），
 * 另外两页不会跟着改，于是同一句话在三页上有三种行为。
 * 用户的原话就是「尽量使用一套逻辑代码完成，不要一个地方写一套」。
 *
 * ## 为什么「重置清关键词」这件事写在这里而不是各页决定
 *
 * 1.15.0 为此纠结过：抽屉底部的「重置」在用户心里是「把这页的筛选
 * 恢复原样」，而他刚在搜索框里打过字 —— 只清抽屉的话列表几乎没变，
 * 看起来像没生效。这个判断和页面无关，是**同一个控件的同一份语义**，
 * 所以留在这里的一份就是答案。（D1「要不要拆成两个按钮」仍待产品裁定，
 * 届时也只改这一处。）
 */
export function useBrowseFilters() {
  const keyword = ref('')
  const filters = ref<WheelFilters>({ mealTime: '', flavors: [], categories: [] })
  const drawerVisible = ref(false)

  /** 有没有生效的条件。搜索词去掉首尾空格再判 —— 只打空格不算筛。 */
  const hasFilter = computed(
    () =>
      Boolean(keyword.value.trim()) ||
      Boolean(filters.value.mealTime) ||
      filters.value.flavors.length > 0 ||
      filters.value.categories.length > 0,
  )

  /**
   * 一道菜是否命中当前条件。
   *
   * 三页都调它，而不是各自拼一次 `matchesDish({...})` ——
   * 少一次拼装就少一次「漏传一个维度」的机会。
   */
  function matches(dish: Dish): boolean {
    return matchesDish(dish, {
      keyword: keyword.value,
      mealTime: filters.value.mealTime,
      flavors: filters.value.flavors,
      categories: filters.value.categories,
    })
  }

  /** 抽屉点了「确定」：落条件、收起抽屉。 */
  function applyFilters(next: WheelFilters): void {
    filters.value = next
    drawerVisible.value = false
  }

  /** 抽屉点了「重置」：回到「什么条件都没有」，关键词也一起清掉。 */
  function resetFilters(next: WheelFilters): void {
    filters.value = next
    keyword.value = ''
    drawerVisible.value = false
  }

  /** 结果为空时那个「清空筛选」按钮。 */
  function clearFilters(): void {
    keyword.value = ''
    filters.value = { mealTime: '', flavors: [], categories: [] }
  }

  return {
    keyword,
    filters,
    drawerVisible,
    hasFilter,
    matches,
    applyFilters,
    resetFilters,
    clearFilters,
  }
}
