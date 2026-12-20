<script setup lang="ts">
/*
 * 概况行：「共 N 道 · …」。
 *
 * ## 为什么抽成组件（1.14.3）
 *
 * 这行字原本只长在菜谱页里（`RecipesPage` 的 `.resultbar`）。新增的
 * 收藏管理 / 喜好管理两页也要说同一件事 ——「这一堆菜现在什么情况」——
 * 于是问题来了：
 *
 *   · 把那几条 CSS 复制到另外两页，就有了三份「同一行字」的定义。
 *     这正是用户反复说的那句「功能或者ui是一样的，尽量使用一套逻辑代码完成，
 *     不要一个地方写一套，屎山代码」。改一次漏两处，三页的间距还会各差 1~2px。
 *
 *   · 让别的页面去 import 菜谱页的 scoped 样式也不可能 ——
 *     scoped CSS 跟着组件的 `data-v-` 走，别的模板用不上。
 *
 * 所以做成组件：样式在这里定义一次，三个页面只传数字。
 *
 * ## 规格是**照抄**的，不是重写的
 *
 * 下面这些值是菜谱页原来那份的行内取值，一个没改：`baseline` 对齐
 * （数字 14px 和说明 11px 字号不同，按基线对齐才不上下错开）、
 * `flex-wrap`（说明长时换行而不是被挤没）、数字 `--primary` + 800、
 * 说明 11px `--muted`。抽组件时**先把值量出来再搬**，不能凭印象重写一遍 ——
 * 那样三页"统一"了，却统一到了一个新的错误值上。
 *
 * ## 为什么不传「一整句话」
 *
 * `count` 是结构化的数字（单独加粗、单独配色），`state` 才是那半句自由文本。
 * 若只传一整句话，排版就得由调用方拼 HTML 进来，组件就只剩一个 `<p>` 了。
 */
withDefaults(
  defineProps<{
    /** 左边那个数字，会以 14px / 800 / --primary 显示。 */
    count: number
    /**
     * 右边那半句概况。
     *
     * 三页说的内容不同（菜谱页说启停、收藏页说从多少道里挑的、
     * 喜好页说能不能转），所以是自由文本 —— 但位置、分隔符、字号统一，
     * 那才是"同一套"的部分。空串时不渲染（连分隔点一起去掉）。
     */
    state?: string
  }>(),
  { state: '' },
)
</script>

<template>
  <p class="resultbar">
    <span class="resultbar__count">共 <strong>{{ count }}</strong> 道</span>
    <template v-if="state">
      <span class="resultbar__sep" aria-hidden="true">·</span>
      <span class="resultbar__state">{{ state }}</span>
    </template>
  </p>
</template>

<style scoped>
/*
 * 结果条：「共 N 道 · …」。
 *
 * 右侧原先挂着「只看收藏」和「已停用」两枚开关胶囊，占掉约 174px，
 * 逼得左边那行字只能压到 11px 才排得下。两个开关搬去「我的」页之后，
 * 这一行终于可以只做一件事：说清现在有多少、其中多少能转。
 */
.resultbar {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 6px;
  padding: 0 4px;
  margin: 0;
}

.resultbar__count {
  font-size: 12px;
  color: var(--muted);
  white-space: nowrap;
}

.resultbar__count strong {
  font-size: 14px;
  color: var(--primary);
  font-weight: 800;
}

/* 分隔点：纯装饰，读屏跳过（见模板上的 aria-hidden） */
.resultbar__sep {
  color: var(--muted);
  opacity: 0.55;
}

/*
 * 概况那半句：11px、muted 色。
 *
 * 对比度按 --muted 在 --bg(#fff9f5) 上算约 4.6:1，过 AA。
 * 不用 --primary：这一行的作用是提供基数，不是催用户注意。
 */
.resultbar__state {
  font-size: 11px;
  line-height: 15px;
  color: var(--muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
</style>
