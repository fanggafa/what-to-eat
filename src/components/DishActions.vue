<script setup lang="ts">
import EnabledSwitch from '@/components/EnabledSwitch.vue'
import FavoriteButton from '@/components/FavoriteButton.vue'
import { useDishActions } from '@/composables/useDishActions'
import type { Dish } from '@/types'

/**
 * 菜品卡片上的动作区：收藏星 + 启用 / 停用。
 *
 * ## 为什么单独抽一个组件
 *
 * 这两个控件在菜谱卡、详情页、转盘结果卡上长得一模一样，之前是各页面各写一遍的
 * `<template #action>`，差别只有几个 class 名。用户指出「所有功能做成组件复用最好，
 * 不要一个页面一个逻辑，一套代码的」，这块正是最典型的一处：
 * 同一个「星星 + 启停」的组合，三处维护，一处改了另外两处就歪。
 *
 * 现在哪张卡片都只写：
 * `<DishActions :dish="dish" @toggled="dish = $event" />`
 *
 * ## 只有一种排布：竖排（1.9.5）
 *
 * 用户的原话：「启停按钮也做成和收藏按钮一样大小的圆形，统一一下，
 * 然后上下排列，菜谱页是一样的，复用，别又搞几套代码」。
 *
 * 所以这里**没有** layout 开关。一度加过 `layout?: 'row' | 'stack'`，
 * 但那是为了「保留列表卡的横排」—— 用户明确说三处都要一样，
 * 留着那个 prop 就是留着一套没人用的分支，下一个人还得先读它才知道该传什么。
 * 现在统共一种排法：**星在上、启停在下**，34px 一列的竖条。
 *
 * 竖排还有个实际好处：这一组只占 34px 宽。
 * 横排时它要吃掉 76px（34 + 8 + 34），在转盘结果卡那一行里和
 * 「看做法」抢同一段宽度，把主按钮挤到 238px；在列表卡右上角，
 * 横排又让菜名能用的宽度少了同样多。
 *
 * ## 动作逻辑不在这里
 *
 * 写库 + toast 文案在 `composables/useDishActions.ts`。
 * 组件只管「长什么样、点了抛给谁」，页面只管「接到新对象往哪放」。
 * 三层各管一件事，改文案不用碰任何 `.vue`。
 *
 * ## 为什么 emit 最新对象而不是自己改
 *
 * 组件**不拥有** `dish`（props 是只读的）。转盘那儿的 `dish` 还在
 * `resultDish` 和 `wheelDishes` 两个 ref 里各存了一份快照，
 * 只有调用方知道该把新对象塞回哪儿，所以组件把结果往外扔。
 */
const props = withDefaults(
  defineProps<{
    dish: Dish
    /** 深色底（转盘结果卡 / 详情页 hero） */
    flat?: boolean
    /**
     * 允许点星取消收藏。
     *
     * 只有菜谱详情页开这个 —— 它是「整理我的收藏」的正式入口，
     * 一屏能看到这道菜的全部信息，误点也能马上看见状态变了。
     * 列表卡和转盘结果卡上都关（默认）：那里星星挨着「看做法」「就吃这个」，
     * 点错一下就把攒的收藏清了，而且列表里看不出「刚取消的是哪道」。
     */
    removable?: boolean
    /** 收藏星尺寸（详情页 hero 用 17，卡片默认 18） */
    starSize?: number
  }>(),
  { flat: false, removable: false, starSize: 18 },
)

const emit = defineEmits<{
  toggled: [dish: Dish]
  favorited: [dish: Dish]
}>()

const { setEnabled, toggleFavorite } = useDishActions()

async function onToggle(next: boolean): Promise<void> {
  emit('toggled', await setEnabled(props.dish, next))
}

async function onFavorite(): Promise<void> {
  emit('favorited', await toggleFavorite(props.dish, { removable: props.removable }))
}
</script>

<template>
  <div class="dish-actions">
    <!--
      星在上、启停在下的 DOM 顺序就是视觉顺序 —— 不靠 `order` 翻转。
      翻转那套等于「写的是 A 看到的是 B」，调试时对着 DOM 一格格数很别扭；
      顺序本来就没有别的约束（两个都是独立按钮），直接按看到的写。
    -->
    <FavoriteButton
      :on="dish.isFavorite"
      :flat="flat"
      :size="starSize"
      :label="dish.isFavorite ? (removable ? `取消收藏${dish.name}` : '已收藏') : '收藏'"
      @click="onFavorite"
    />
    <!--
      两颗 34×34 的圆（见 EnabledSwitch 的注释）—— 星在上、心在下，
      所以这里不需要 align-items 之类的补偿：一列两个等大的圆。
    -->
    <EnabledSwitch
      :on="dish.isEnabled"
      :label="`${dish.name} 喜欢吃`"
      :flat="flat"
      @toggle="onToggle"
    />
  </div>
</template>

<style scoped>
/*
 * 一列。两个控件都是 34×34 的圆，间距 7px —— 比 8 略窄一点，
 * 读起来更「一组」而不是「两个碰巧排在一起的东西」。
 *
 * 两个控件自己的外观（深色卡配色、禁用态、状态色）分别写在
 * FavoriteButton / EnabledSwitch 里，这里只负责「怎么排」。
 */
.dish-actions {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 7px;
  flex-shrink: 0;
}
</style>
