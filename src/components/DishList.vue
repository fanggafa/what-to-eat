<script setup lang="ts">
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
 * 而这正是用户反复说的那种情况：「功能或者 ui 是一样的，
 * 尽量使用一套逻辑代码完成，不要一个地方写一套」。
 *
 * 1.14.3 又要加两个同构的页面（收藏管理、喜好管理），
 * 如果继续各写一遍，就成了五份。所以收进组件。
 *
 * ## 组件负责什么，页面负责什么
 *
 * 组件：怎么排（`.list` 的间距）、卡片长什么样（DishCard）、
 *       右上角放什么（DishActions）、点卡片去哪（详情页）。
 * 页面：给哪些菜、要不要允许取消收藏、空了显示什么（`#empty` 插槽）。
 *
 * 点卡片进详情这一步放在组件里而不是 emit 出去，是因为三个调用点
 * 要去的地方**完全一样**（`/recipes/:id`）。emit 的话每个页面都得写
 * 同一个 `@select="router.push(...)"`，等于把这段重复搬了个地方。
 * 哪天真有个页面要跳到别处，那时再加一个 `to` prop 也不迟。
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

/** 卡片上改完状态后，store 换了对象，视图自己更新 —— 页面不需要接手。 */
const emit = defineEmits<{ changed: [dish: Dish] }>()

function open(dish: Dish): void {
  void router.push(`/recipes/${dish.id}`)
}
</script>

<template>
  <div class="list">
    <DishCard
      v-for="dish in props.dishes"
      :key="dish.id"
      class="recipe"
      :name="dish.name"
      :icon="dishIcon(dish.name, dish.ingredientTags)"
      :flavor-tags="dish.flavorTags"
      :category-tags="dish.categoryTags"
      :meal-labels="dish.mealTimes.map((m) => MEAL_LABELS[m])"
      :ingredients="dish.ingredientTags"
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
