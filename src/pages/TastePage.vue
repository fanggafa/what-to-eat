<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { storeToRefs } from 'pinia'
import { useDishStore } from '@/stores'
import DishList from '@/components/DishList.vue'
import EmptyState from '@/components/EmptyState.vue'
import ResultBar from '@/components/ResultBar.vue'
import TopBar from '@/components/TopBar.vue'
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
 * 停用的菜通常只有个位数（默认全启用），排在前面正好落在首屏；
 * 全启用时这一页就是一份普通的全菜谱，顺序和菜谱页一致，不会显得乱。
 */
const dishStore = useDishStore()

/* 返回本页时把滚动位置放回去（1.15.0），理由见 useScrollMemory。 */
useScrollMemory('taste')
const { enabledCount, disabledCount } = storeToRefs(dishStore)

/**
 * 副标题：两个数都给。
 *
 * 只写「停用 2 道」看不出基数，只写「886 道能转」看不出有几道被关掉了 ——
 * 这是菜谱页结果条早就算过的账，这里沿用同一个说法，
 * 免得同一个状态在两个页面上用两种句式描述。
 */
const stateText = computed(() =>
  disabledCount.value
    ? `能转 ${enabledCount.value} 道 · 不爱吃 ${disabledCount.value} 道`
    : '全部爱吃，都能转到',
)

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
  const all = dishStore.dishes
  const off = all.filter((d) => !d.isEnabled)
  const on = all.filter((d) => d.isEnabled)
  return [...off, ...on]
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
      <template #icon>💗</template>
      <p>还没有菜品</p>
      <p class="small">在「食材」里挑几样，把喜欢的做法收进来</p>
      <template #action>
        <router-link to="/ingredients" class="btn btn--soft btn--sm">去挑食材</router-link>
      </template>
    </EmptyState>
  </div>
</template>

<style scoped>
/*
 * 和收藏管理一样，这一页不留自有样式：
 * 头部、列表、空态、返回条全都走组件。
 */
</style>
